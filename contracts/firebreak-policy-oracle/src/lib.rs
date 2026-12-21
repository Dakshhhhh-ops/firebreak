//! Firebreak policy oracle: the permissionless, on-chain-verified trip.
//!
//! `check(pool, asset)` reads the pool's own SEP-40 feed (Reflector Pulse
//! interface): `lastprice(asset)` and `prices(asset, N + 1)` from the SAME
//! feed. It takes the median of the N records strictly older than the current
//! one and trips when |current - median| / median > `max_dev_bps`, or when
//! every fresh independent reference (SEP-40 or a Chainlink proxy) disagrees
//! with the current price by more than `ref_max_dev_bps`.
//!
//! `permissionless_trip(pool, asset)` lets anyone fire the trip: the contract
//! re-runs `check` and, only if it trips, calls `guardian.policy_freeze(pool)`.
//! Level (2), expiry and cooldown live in the guardian.
//!
//! Known blind spots (SPEC 10.2, by design): slow drift moves the median with
//! the price; a feed poisoned from the start agrees with its own history
//! unless a reference is configured; a real crash looks like a deviation.
//!
//! Units: Reflector Pulse returns timestamps and `resolution` in seconds and
//! prices as i128 with `decimals()` places (verified in reflector-contract
//! `oracle/src/price_oracle.rs` and `prices.rs`). History vs current never
//! needs rescaling (same feed); references are rescaled to the larger decimals
//! before comparing. Chainlink answers are requested at 18 decimals.
//!
//! No upgrade function: the WASM is immutable once deployed.
#![no_std]

pub mod math;

use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype, Address,
    BytesN, Env, IntoVal, Symbol, Val, Vec, I256,
};

/// Reflector caps `prices` at 20 records; we ask for N + 1.
pub const MAX_RECORDS: u32 = 19;
pub const MAX_REFS: u32 = 4;
/// Decimals we ask the Chainlink proxy for ("Answers are stored at 18 decimal places").
pub const CHAINLINK_DECIMALS: u32 = 18;

const DAY_LEDGERS: u32 = 17_280;
const TTL_BUMP: u32 = 30 * DAY_LEDGERS;
const TTL_MIN: u32 = TTL_BUMP - DAY_LEDGERS;

// ---- external interfaces -------------------------------------------------

/// Reflector Pulse / SEP-40 asset (same XDR shape as Reflector's `Asset`).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq, Ord, PartialOrd)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq, Ord, PartialOrd)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

/// Read subset of the Reflector Pulse client interface (README "Pulse contract interface").
#[contractclient(name = "Sep40Client")]
pub trait Sep40 {
    fn decimals(e: Env) -> u32;
    fn resolution(e: Env) -> u32;
    fn lastprice(e: Env, asset: Asset) -> Option<PriceData>;
    fn prices(e: Env, asset: Asset, records: u32) -> Option<Vec<PriceData>>;
}

/// Chainlink Data Feeds proxy `Round` (smartcontractkit/chainlink-stellar,
/// `contracts/common/interfaces/src/data_feeds_proxy.rs`).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Round {
    pub answer: I256,
    pub round_id: u64,
    pub timestamp: u64,
}

#[contractclient(name = "ChainlinkProxyClient")]
pub trait ChainlinkProxy {
    fn latest_round(e: Env, data_id: BytesN<32>, decimals: u32) -> Round;
}

// ---- config and results ----------------------------------------------------

/// One independent reference for a (pool, asset).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum RefSource {
    /// SEP-40 contract (e.g. RedStone) and the asset as that feed names it.
    Sep40(Address, Asset),
    /// Chainlink proxy and the feed's 32-byte data_id.
    Chainlink(Address, BytesN<32>),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RefCfg {
    pub source: RefSource,
    /// Seconds after which this reference is ignored (RedStone heartbeats can be hours).
    pub max_age: u64,
}

/// Governance-set policy for one pool. Thresholds are placeholders until the
/// replay agent's Jan–Jun backfill picks them (TODO(backfill)).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PoolCfg {
    /// The pool's own SEP-40 feed (the oracle the pool prices with).
    pub feed: Address,
    /// N: prior records the median uses, 1..=19.
    pub records: u32,
    /// Prior records required before the check may trip, 1..=records.
    pub min_history: u32,
    /// X: deviation from the median that trips, in basis points.
    pub max_dev_bps: u32,
    /// Seconds after which the feed's current price is stale (no trip).
    pub max_age: u64,
    /// Divergence from every fresh reference that trips, in basis points.
    pub ref_max_dev_bps: u32,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Reason {
    Ok = 0,
    Deviation = 1,
    RefDivergence = 2,
    Stale = 3,
    ShortHistory = 4,
    NoPrice = 5,
    BadData = 6,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CheckResult {
    pub tripped: bool,
    pub reason: Reason,
    pub current: i128,
    pub median: i128,
    /// |current - median| in bps of median.
    pub dev_bps: u32,
    /// Prior records the median used.
    pub history: u32,
    /// Fresh references read.
    pub refs_used: u32,
    /// Smallest divergence across fresh references, in bps (0 if none).
    pub ref_dev_bps: u32,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NotConfigured = 1,
    InvalidConfig = 2,
    NotTripped = 3,
}

#[contractevent(topics = ["trip"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Trip {
    #[topic]
    pub pool: Address,
    pub asset: Asset,
    pub reason: Reason,
    pub current: i128,
    pub median: i128,
    pub dev_bps: u32,
    pub ref_dev_bps: u32,
}

#[contractevent(topics = ["pool_set"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PoolSet {
    #[topic]
    pub pool: Address,
    pub cfg: PoolCfg,
}

#[contractevent(topics = ["refs_set"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RefsSet {
    #[topic]
    pub pool: Address,
    pub asset: Asset,
    pub refs: Vec<RefCfg>,
}

#[contracttype]
enum Key {
    Admin,
    Guardian,
    Pool(Address),
    Refs(Address, Asset),
}

#[contract]
pub struct PolicyOracle;

fn result(reason: Reason, current: i128) -> CheckResult {
    CheckResult {
        tripped: false,
        reason,
        current,
        median: 0,
        dev_bps: 0,
        history: 0,
        refs_used: 0,
        ref_dev_bps: 0,
    }
}

#[contractimpl]
impl PolicyOracle {
    /// `admin` = governance (the guardian's timelocked lane or the DAO).
    /// `guardian` = the Firebreak guardian whose `policy_freeze` we call.
    pub fn __constructor(e: Env, admin: Address, guardian: Address) {
        e.storage().instance().set(&Key::Admin, &admin);
        e.storage().instance().set(&Key::Guardian, &guardian);
    }

    pub fn admin(e: Env) -> Address {
        e.storage().instance().get(&Key::Admin).unwrap()
    }

    pub fn guardian(e: Env) -> Address {
        e.storage().instance().get(&Key::Guardian).unwrap()
    }

    pub fn set_pool(e: Env, pool: Address, cfg: PoolCfg) -> Result<(), Error> {
        Self::admin(e.clone()).require_auth();
        let ok = (1..=MAX_RECORDS).contains(&cfg.records)
            && (1..=cfg.records).contains(&cfg.min_history)
            && cfg.max_dev_bps > 0
            && cfg.ref_max_dev_bps > 0
            && cfg.max_age > 0;
        if !ok {
            return Err(Error::InvalidConfig);
        }
        let k = Key::Pool(pool.clone());
        e.storage().persistent().set(&k, &cfg);
        e.storage().persistent().extend_ttl(&k, TTL_MIN, TTL_BUMP);
        PoolSet { pool, cfg }.publish(&e);
        Ok(())
    }

    pub fn remove_pool(e: Env, pool: Address) {
        Self::admin(e.clone()).require_auth();
        e.storage().persistent().remove(&Key::Pool(pool));
    }

    pub fn set_refs(e: Env, pool: Address, asset: Asset, refs: Vec<RefCfg>) -> Result<(), Error> {
        Self::admin(e.clone()).require_auth();
        if refs.len() > MAX_REFS || refs.iter().any(|r| r.max_age == 0) {
            return Err(Error::InvalidConfig);
        }
        let k = Key::Refs(pool.clone(), asset.clone());
        e.storage().persistent().set(&k, &refs);
        e.storage().persistent().extend_ttl(&k, TTL_MIN, TTL_BUMP);
        RefsSet { pool, asset, refs }.publish(&e);
        Ok(())
    }

    pub fn get_pool(e: Env, pool: Address) -> Option<PoolCfg> {
        e.storage().persistent().get(&Key::Pool(pool))
    }

    pub fn get_refs(e: Env, pool: Address, asset: Asset) -> Vec<RefCfg> {
        e.storage()
            .persistent()
            .get(&Key::Refs(pool, asset))
            .unwrap_or_else(|| Vec::new(&e))
    }

    /// Read-only verdict. A misbehaving feed or reference can't make it
    /// panic: failed feed reads become `NoPrice`/`BadData`, failed
    /// reference reads are skipped.
    pub fn check(e: Env, pool: Address, asset: Asset) -> Result<CheckResult, Error> {
        let pk = Key::Pool(pool.clone());
        let cfg: PoolCfg = e
            .storage()
            .persistent()
            .get(&pk)
            .ok_or(Error::NotConfigured)?;
        e.storage().persistent().extend_ttl(&pk, TTL_MIN, TTL_BUMP);
        e.storage().instance().extend_ttl(TTL_MIN, TTL_BUMP);

        let feed = Sep40Client::new(&e, &cfg.feed);
        let now = e.ledger().timestamp();

        let cur = match feed.try_lastprice(&asset) {
            Ok(Ok(Some(p))) => p,
            _ => return Ok(result(Reason::NoPrice, 0)),
        };
        if cur.price <= 0 {
            return Ok(result(Reason::BadData, cur.price));
        }
        if cur.timestamp.saturating_add(cfg.max_age) < now {
            return Ok(result(Reason::Stale, cur.price));
        }

        // Prior window: records strictly older than the current one and no
        // older than (N + 1) resolutions, so a gap in the feed can't pull in
        // day-old prices.
        let resolution = match feed.try_resolution() {
            Ok(Ok(r)) if r > 0 => r as u64,
            _ => return Ok(result(Reason::BadData, cur.price)),
        };
        let oldest = cur
            .timestamp
            .saturating_sub(resolution.saturating_mul(cfg.records as u64 + 1));
        let mut buf = [0i128; MAX_RECORDS as usize];
        let mut n = 0usize;
        if let Ok(Ok(Some(hist))) = feed.try_prices(&asset, &(cfg.records + 1)) {
            for p in hist.iter() {
                if n == cfg.records as usize {
                    break;
                }
                if p.timestamp < cur.timestamp && p.timestamp >= oldest && p.price > 0 {
                    buf[n] = p.price;
                    n += 1;
                }
            }
        }
        if (n as u32) < cfg.min_history {
            let mut r = result(Reason::ShortHistory, cur.price);
            r.history = n as u32;
            return Ok(r);
        }
        let median = math::median(&mut buf[..n]).unwrap_or(0);
        let Some(dev_bps) = math::deviation_bps(cur.price, median) else {
            return Ok(result(Reason::BadData, cur.price));
        };

        // References are optional and independent. Divergence trips only if
        // ALL fresh references disagree, so one broken reference can't grief.
        let mut refs_used = 0u32;
        let mut ref_dev_bps = u32::MAX;
        let refs = Self::get_refs(e.clone(), pool, asset);
        if !refs.is_empty() {
            let Ok(Ok(feed_dec)) = feed.try_decimals() else {
                return Ok(result(Reason::BadData, cur.price));
            };
            for r in refs.iter() {
                let Some((price, dec, ts)) = read_ref(&e, &r.source) else {
                    continue;
                };
                if ts.saturating_add(r.max_age) < now {
                    continue;
                }
                if let Some(d) = math::deviation_bps_mixed(cur.price, feed_dec, price, dec) {
                    refs_used += 1;
                    ref_dev_bps = ref_dev_bps.min(d);
                }
            }
        }
        if refs_used == 0 {
            ref_dev_bps = 0;
        }

        let deviation = dev_bps > cfg.max_dev_bps;
        let divergence = refs_used > 0 && ref_dev_bps > cfg.ref_max_dev_bps;
        let reason = if deviation {
            Reason::Deviation
        } else if divergence {
            Reason::RefDivergence
        } else {
            Reason::Ok
        };
        Ok(CheckResult {
            tripped: deviation || divergence,
            reason,
            current: cur.price,
            median,
            dev_bps,
            history: n as u32,
            refs_used,
            ref_dev_bps,
        })
    }

    /// Anyone may call. Re-checks on-chain; only if `check` trips does it call
    /// `guardian.policy_freeze(pool)`, with this contract as the direct
    /// invoker. The guardian enforces level 2, expiry and cooldown.
    pub fn permissionless_trip(e: Env, pool: Address, asset: Asset) -> Result<CheckResult, Error> {
        let r = Self::check(e.clone(), pool.clone(), asset.clone())?;
        if !r.tripped {
            return Err(Error::NotTripped);
        }
        // Raw invoke: accepts whatever the guardian returns; a guardian error
        // (cooldown, wrong level, unknown pool) aborts the whole trip.
        let args: Vec<Val> = (pool.clone(),).into_val(&e);
        let _: Val = e.invoke_contract(
            &Self::guardian(e.clone()),
            &Symbol::new(&e, "policy_freeze"),
            args,
        );
        Trip {
            pool,
            asset,
            reason: r.reason,
            current: r.current,
            median: r.median,
            dev_bps: r.dev_bps,
            ref_dev_bps: r.ref_dev_bps,
        }
        .publish(&e);
        Ok(r)
    }
}

/// (price, decimals, timestamp) from a reference, or None if any read fails
/// or the price is not positive.
fn read_ref(e: &Env, src: &RefSource) -> Option<(i128, u32, u64)> {
    let (price, dec, ts) = match src {
        RefSource::Sep40(addr, asset) => {
            let c = Sep40Client::new(e, addr);
            let p = c.try_lastprice(asset).ok()?.ok()??;
            (p.price, c.try_decimals().ok()?.ok()?, p.timestamp)
        }
        RefSource::Chainlink(addr, data_id) => {
            let r = ChainlinkProxyClient::new(e, addr)
                .try_latest_round(data_id, &CHAINLINK_DECIMALS)
                .ok()?
                .ok()?;
            // TODO(verify): Round.timestamp units are not documented; seconds assumed.
            (r.answer.to_i128()?, CHAINLINK_DECIMALS, r.timestamp)
        }
    };
    (price > 0).then_some((price, dec, ts))
}

#[cfg(test)]
mod test;
