//! Firebreak door: an optional admin for one Blend v2 pool.
//!
//! The pool's `min_collateral` rests at its maximum. Blend then refuses every
//! request that leaves its user in debt after borrowing, taking collateral out,
//! taking over a debt, or ending a liquidation. Requests that end without debt,
//! deposits and repayments never meet that check and need no door.
//!
//! [`Door::submit`] and [`Door::flash_loan`] are the only way past it. In one
//! transaction they judge the price of everything the user holds as collateral
//! or debt or asks for, lower the number to the owner's normal one, pass the
//! request on and raise the number again. If nothing can leave the pool, no price
//! has to pass. A failure undoes all of it, and Soroban refuses calls back into a
//! running contract, so nobody meets an open door.
//!
//! The rule for prices is the policy engine's `check`. See docs/DOOR.md.
//!
//! The feature `worst-price` adds one rule, for the day on which every source lies: what
//! leaves must also be covered at the worst prices of the last rounds. Without the feature
//! the built file stays the deployed one, byte for byte. See docs/WORST-PRICE.md.
#![no_std]

#[cfg(feature = "candidate")]
mod guard;
#[cfg(feature = "candidate")]
pub use guard::{Guard, GuardError};

use firebreak_core::{
    math::{deviation_bps, rescale},
    Reason,
};
#[cfg(feature = "worst-price")]
use soroban_sdk::I256;
use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    panic_with_error, Address, ConversionError, Env, InvokeError, Map, Symbol, Vec,
};

/// Client and types from the deployed Blend v2 pool WASM (see vendor/README.md).
#[allow(clippy::too_many_arguments)] // generated
pub mod pool {
    soroban_sdk::contractimport!(file = "../../vendor/blend-v2/pool.wasm");
}

/// Client and types from the deployed policy engine.
mod engine {
    soroban_sdk::contractimport!(file = "../../deployments/wasm/firebreak_policy.wasm");
}

/// `min_collateral` while the door is closed. No position is ever worth this much.
pub const CLOSED: i128 = i128::MAX;

const DAY: u32 = 17_280;
const TTL_MIN: u32 = 29 * DAY;
const TTL_BUMP: u32 = 30 * DAY;
/// Blend's share prices have 12 decimals.
const RATE: i128 = 1_000_000_000_000;

/// The engine's `Check::reason` when its policy asks for a reference and none is fresh.
const NO_REFERENCE: u32 = 7;

// Blend's request types.
const SUPPLY_COLLATERAL: u32 = 2;
const WITHDRAW_COLLATERAL: u32 = 3;
const BORROW: u32 = 4;
const FILL_LIQUIDATION: u32 = 6;
const FILL_BAD_DEBT: u32 = 7;
/// The ones with which nothing leaves the pool: deposits, collateral, repayments (Blend
/// sends back only what is above the debt), and the end of one's own liquidation.
const BRINGS: [u32; 4] = [0, SUPPLY_COLLATERAL, 5, 9];

/// How a SEP-40 feed names an asset.
#[contracttype]
#[derive(Clone)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

/// What the door asks a price feed.
#[contractclient(name = "FeedClient")]
pub trait Feed {
    fn lastprice(e: Env, asset: Asset) -> Option<PriceData>;
    fn decimals(e: Env) -> u32;
}

/// The rounds behind the newest price.
#[cfg(feature = "worst-price")]
#[contractclient(name = "RoundsClient")]
pub trait Rounds {
    fn prices(e: Env, asset: engine::Asset, records: u32) -> Option<Vec<PriceData>>;
}

/// What the owner sets for each asset, besides its policy in the engine.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Rule {
    /// Most tokens that may leave in any 60 minutes as new debt, borrowed or
    /// taken over from an auction, or as collateral withdrawn by somebody who
    /// stays in debt, unless in step with repaid debt. The door doesn't see
    /// liquidations at the pool. In the token's smallest unit.
    pub cap: i128,
    /// How far the price the pool uses may be from the price that was judged.
    pub max_gap_bps: u32,
    /// Decimals of the judged feed, read when the rule was set.
    pub feed_decimals: u32,
}

/// Why a request was refused.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Why {
    /// The owner set no rule or no policy for this asset.
    NoRule = 1,
    /// The policy calls the price abnormal.
    Abnormal = 2,
    /// Missing, stale or too little price history.
    CannotJudge = 3,
    /// No second, independent source answered in time. Without one, a bad price
    /// that is held for about 50 minutes becomes its own idea of normal.
    NoSecondSource = 4,
    /// The pool's own price source says something else than the judged feed.
    PoolPriceDiffers = 5,
    /// The policy engine itself failed, so nobody judged the price.
    EngineFailed = 6,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Outcome {
    Done,
    /// Nothing happened. The first asset whose price didn't pass, and why.
    Refused(Address, Why),
}

/// Recorded without failing the transaction, so that an attack reports itself.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Refused {
    #[topic]
    pub from: Address,
    #[topic]
    pub asset: Address,
    pub why: Why,
}

/// If the pool itself refuses, the call fails with the pool's own code (1200 and up).
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    /// The door is not in charge of the pool. Borrowers call the pool directly,
    /// and `install` needs the admin role offered to the door itself.
    NotInstalled = 1,
    /// More than the asset's ceiling would leave within the hour.
    OverCeiling = 2,
    /// A list that takes over a debt from an auction may not also borrow or take
    /// collateral out, unless it ends without debt. Send two lists.
    FillAlone = 3,
    /// The number is already at the maximum, so the owner's normal one is unknown.
    AlreadyClosed = 4,
    InvalidRule = 5,
    /// The pool failed without a code of its own.
    PoolFailed = 6,
    /// The user ended up with an asset whose price was not judged.
    Unjudged = 7,
}

/// Goes on after the numbers of [`Error`], which has to stay as it is without the feature.
#[cfg(feature = "worst-price")]
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum WorstPrice {
    /// At the worst prices of the last rounds the collateral doesn't cover the debt.
    NotCovered = 8,
}

#[contracttype]
enum Key {
    Owner,
    Pool,
    Engine,
    /// The owner's own `min_collateral`. Never [`CLOSED`] by the door's doing.
    Normal,
    /// Whether the door is in charge.
    Installed,
    Rule(Address),
    /// (clock hour, left in the hour before, left in this hour). Temporary.
    Left(Address),
}

type PoolResult =
    Result<Result<pool::Positions, ConversionError>, Result<soroban_sdk::Error, InvokeError>>;

fn require_owner(e: &Env) {
    e.storage().instance().extend_ttl(TTL_MIN, TTL_BUMP);
    Door::owner(e.clone()).require_auth();
}

fn pool_client(e: &Env) -> pool::Client<'_> {
    pool::Client::new(e, &Door::pool(e.clone()))
}

fn set_min(c: &pool::Client, cfg: &pool::PoolConfig, min: i128) {
    c.update_pool(&cfg.bstop_rate, &cfg.max_positions, &min);
}

/// Positions of the reserves whose price matters for this request, as bits.
/// Blend allows 30 reserves.
fn touched(
    c: &pool::Client,
    reserves: &Vec<Address>,
    held: &pool::Positions,
    requests: &Vec<pool::Request>,
    loan: Option<&Address>,
) -> u32 {
    let mut bits = held_bits(held);
    let mut add = |asset: Address| {
        if let Some(i) = reserves.first_index_of(asset) {
            bits |= 1 << i;
        }
    };
    if let Some(asset) = loan {
        add(asset.clone());
    }
    for r in requests.iter() {
        match r.request_type {
            SUPPLY_COLLATERAL | WITHDRAW_COLLATERAL | BORROW => add(r.address),
            FILL_LIQUIDATION | FILL_BAD_DEBT => {
                let kind = r.request_type - FILL_LIQUIDATION;
                if let Ok(Ok(auction)) = c.try_get_auction(&kind, &r.address) {
                    auction.bid.keys().iter().for_each(&mut add);
                    auction.lot.keys().iter().for_each(&mut add);
                }
            }
            _ => {}
        }
    }
    bits
}

/// Reserves that count for the user's health.
fn held_bits(p: &pool::Positions) -> u32 {
    let ids = p.liabilities.keys().iter().chain(p.collateral.keys());
    ids.fold(0, |bits, i| bits | (1 << i))
}

/// `a * b / c`, rounded up. An overflow fails the call in every build.
fn mul_div_up(a: i128, b: i128, c: i128) -> i128 {
    let x = a.checked_mul(b).unwrap();
    x / c + (x % c != 0) as i128
}

/// The largest part of any one debt that is still owed, rounded up, in units of
/// 1 / [`RATE`]. All of it if a debt grew or is new.
fn still_owed(before: &Map<u32, i128>, after: &Map<u32, i128>) -> i128 {
    let parts = after.iter().map(|(i, now)| match before.get(i) {
        Some(was) if now < was => mul_div_up(now, RATE, was),
        _ => RATE,
    });
    parts.max().unwrap_or(0)
}

/// Shares of reserve `i` that count against its ceiling: new debt, and collateral
/// that left out of step with the debt. If every debt is at most the part `owed`
/// of what it was, and at least that part of every collateral is still there, the
/// user is covered as well as before at any price, true or false.
fn counted(before: &pool::Positions, after: &pool::Positions, owed: i128, i: u32) -> (i128, i128) {
    let of = |m: &Map<u32, i128>| m.get(i).unwrap_or(0);
    let debt = of(&after.liabilities) - of(&before.liabilities);
    let in_step = mul_div_up(of(&before.collateral), owed, RATE);
    (debt.max(0), (in_step - of(&after.collateral)).max(0))
}

fn judge(e: &Env, pool: &Address, oracle: &FeedClient, asset: &Address) -> Result<(), Why> {
    let rule = Door::rule(e.clone(), asset.clone()).ok_or(Why::NoRule)?;
    let engine = engine::Client::new(e, &Door::engine(e.clone()));
    let check = match engine.try_check(pool, asset) {
        Ok(Ok(check)) => check,
        Err(Ok(engine::Error::NoPolicy)) => return Err(Why::NoRule),
        _ => return Err(Why::EngineFailed),
    };
    if check.tripped {
        return Err(Why::Abnormal);
    }
    let ok = check.reason == Reason::Ok as u32;
    if check.reason == NO_REFERENCE || (ok && check.refs_used == 0) {
        return Err(Why::NoSecondSource);
    }
    if !ok {
        return Err(Why::CannotJudge);
    }
    #[cfg(feature = "candidate")]
    if let Some(guard) = Door::guard(e.clone(), asset.clone()) {
        // Recheck after any engine policy or pool oracle change.
        let Ok(Ok(Some(policy))) = engine.try_policy(pool, asset) else {
            return Err(Why::CannotJudge);
        };
        if guard.max_age > policy.max_age
            || guard.gap_bps > policy.ref_max_dev_bps
            || !guard.distinct(&policy, &oracle.address)
        {
            return Err(Why::NoSecondSource);
        }
        let Ok(Ok(scale)) = FeedClient::new(e, &policy.feed).try_decimals() else {
            return Err(Why::CannotJudge);
        };
        if scale != rule.feed_decimals {
            return Err(Why::CannotJudge);
        }
        guard.verify(e, asset, check.current, scale)?;
    }
    // The pool may read its price elsewhere, or one round later than the feed.
    let Ok(Ok(Some(used))) = oracle.try_lastprice(&Asset::Stellar(asset.clone())) else {
        return Err(Why::CannotJudge);
    };
    let Ok(Ok(decimals)) = oracle.try_decimals() else {
        return Err(Why::CannotJudge);
    };
    let gap = rescale(used.price, decimals, rule.feed_decimals)
        .and_then(|price| deviation_bps(price, check.current));
    match gap {
        Some(gap) if gap <= rule.max_gap_bps => Ok(()),
        _ => Err(Why::PoolPriceDiffers),
    }
}

/// The lowest and the highest price in the rounds that the engine has judged, with the
/// newest one. As in the engine, a price that isn't above zero is no price.
#[cfg(feature = "worst-price")]
fn price_range(e: &Env, pool: &Address, asset: &Address) -> Option<(i128, i128)> {
    let engine = engine::Client::new(e, &Door::engine(e.clone()));
    let policy = engine.try_policy(pool, asset).ok()?.ok()??;
    let feed = RoundsClient::new(e, &policy.feed);
    let rounds = feed.try_prices(&policy.feed_asset, &(policy.records + 1));
    let (mut low, mut high) = (i128::MAX, 0);
    for round in rounds.ok()?.ok()??.try_iter() {
        let price = round.ok()?.price;
        if price > 0 {
            (low, high) = (low.min(price), high.max(price));
        }
    }
    (high > 0).then_some((low, high))
}

/// Whether the collateral covers the debt, by Blend's own factors, at every mix of prices
/// from these ranges. What somebody has and owes of the same asset has the same price, so
/// only the difference counts: at the lowest price if it is theirs, else at the highest.
#[cfg(feature = "worst-price")]
fn covered(
    e: &Env,
    c: &pool::Client,
    reserves: &Vec<Address>,
    p: &pool::Positions,
    ranges: &Map<u32, (i128, i128)>,
) -> bool {
    /// Blend's factors have 7 decimals.
    const FACTOR: i128 = 10_000_000;
    /// Room for 18 of the feed and 18 of the token. With more of them no loan passes.
    const DECIMALS: u32 = 36;
    let mut sum = I256::from_i32(e, 0);
    for (i, asset) in (0..).zip(reserves.iter()) {
        let of = |m: &Map<u32, i128>| m.get(i).unwrap_or(0);
        let (owes, has) = (of(&p.liabilities), of(&p.collateral));
        if owes == 0 && has == 0 {
            continue;
        }
        let r = c.get_reserve(&asset);
        let mut net = has * r.data.b_rate / RATE * r.config.c_factor as i128 / FACTOR;
        if owes > 0 {
            let tokens = mul_div_up(owes, r.data.d_rate, RATE);
            net -= mul_div_up(tokens, FACTOR, r.config.l_factor as i128);
        }
        let (low, high) = ranges.get_unchecked(i);
        let price = if net > 0 { low } else { high };
        // The feeds of two assets may count in different decimals.
        let feed_decimals = Door::rule(e.clone(), asset).unwrap().feed_decimals;
        let unit = I256::from_i32(e, 10).pow(DECIMALS - feed_decimals - r.config.decimals);
        let value = I256::from_i128(e, net).mul(&I256::from_i128(e, price));
        sum = sum.add(&value.mul(&unit));
    }
    sum >= I256::from_i32(e, 0)
}

/// Judges, opens, passes `call` on, closes and counts.
fn forward(
    e: &Env,
    from: &Address,
    requests: &Vec<pool::Request>,
    loan: Option<&Address>,
    call: impl Fn(&pool::Client) -> PoolResult,
) -> Result<Outcome, Error> {
    e.storage().instance().extend_ttl(TTL_MIN, TTL_BUMP);
    if !Door::installed(e.clone()) {
        return Err(Error::NotInstalled);
    }
    let c = pool_client(e);
    let cfg = c.get_config();
    let reserves = c.get_reserve_list();
    let before = c.get_positions(from);
    let bits = touched(&c, &reserves, &before, requests, loan);
    // Nothing can leave then, so no price has to pass. The pool checks the rest itself,
    // as without a door.
    let brings = loan.is_none() && requests.iter().all(|r| BRINGS.contains(&r.request_type));

    let oracle = FeedClient::new(e, &cfg.oracle);
    #[cfg(feature = "worst-price")]
    let mut ranges = Map::new(e);
    for (i, asset) in (0..).zip(reserves.iter()) {
        if brings || bits & (1 << i) == 0 {
            continue;
        }
        let verdict = judge(e, &c.address, &oracle, &asset);
        #[cfg(feature = "worst-price")]
        let verdict = verdict.and_then(|()| {
            let range = price_range(e, &c.address, &asset).ok_or(Why::CannotJudge)?;
            ranges.set(i, range);
            Ok(())
        });
        if let Err(why) = verdict {
            // The door stays closed. Blend still lets through what ends without
            // debt, so the price stops nobody who doesn't depend on it.
            #[cfg(not(feature = "candidate"))]
            if matches!(call(&c), Ok(Ok(_))) {
                return Ok(Outcome::Done);
            }
            #[cfg(feature = "candidate")]
            if let Ok(Ok(end)) = call(&c) {
                // A status-only pool may permit an exit even with debt. Revert
                // its transfers atomically instead of recording a false refusal.
                if !end.liabilities.is_empty()
                    && (end
                        .liabilities
                        .iter()
                        .any(|(i, n)| n > before.liabilities.get(i).unwrap_or(0))
                        || before
                            .collateral
                            .iter()
                            .any(|(i, n)| n > end.collateral.get(i).unwrap_or(0)))
                {
                    panic_with_error!(e, GuardError::UnsafeExit);
                }
                return Ok(Outcome::Done);
            }
            Refused {
                from: from.clone(),
                asset: asset.clone(),
                why,
            }
            .publish(e);
            return Ok(Outcome::Refused(asset, why));
        }
    }

    set_min(&c, &cfg, Door::normal(e.clone()));
    let after = match call(&c) {
        Ok(Ok(positions)) => positions,
        Err(Ok(code)) => panic_with_error!(e, code),
        _ => return Err(Error::PoolFailed),
    };
    set_min(&c, &cfg, CLOSED);

    if after.liabilities.is_empty() {
        return Ok(Outcome::Done);
    }
    if held_bits(&after) & !bits != 0 {
        return Err(Error::Unjudged);
    }
    let has = |kinds: &[u32]| requests.iter().any(|r| kinds.contains(&r.request_type));
    let takes = loan.is_some() || has(&[BORROW, WITHDRAW_COLLATERAL]);
    // What an auction brings would hide what leaves in the same list. The debt
    // it brings counts below like a loan: it may have left good collateral for bad.
    if takes && has(&[FILL_LIQUIDATION, FILL_BAD_DEBT]) {
        return Err(Error::FillAlone);
    }
    let owed = still_owed(&before.liabilities, &after.liabilities);
    for (i, asset) in (0..).zip(reserves.iter()) {
        let (debt, taken) = counted(&before, &after, owed, i);
        if debt > 0 || taken > 0 {
            let r = c.get_reserve(&asset).data;
            // Rounded up: a ceiling may count one unit too many, never too few.
            let tokens = (debt * r.d_rate + taken * r.b_rate + RATE - 1) / RATE;
            #[cfg(feature = "candidate")]
            if let Some(guard) = Door::guard(e.clone(), asset.clone()) {
                guard.charge(e, &asset, from, tokens)?;
            }
            count(e, asset, tokens)?;
        }
    }
    #[cfg(feature = "worst-price")]
    if (0..reserves.len()).any(|i| counted(&before, &after, owed, i) != (0, 0))
        && !covered(e, &c, &reserves, &after, &ranges)
    {
        panic_with_error!(e, WorstPrice::NotCovered);
    }
    Ok(Outcome::Done)
}

/// Adds to what left this clock hour. The hour before counts in full, so no 60
/// minutes, wherever they start, see more than the cap.
fn count(e: &Env, asset: Address, tokens: i128) -> Result<(), Error> {
    let cap = Door::rule(e.clone(), asset.clone()).map_or(0, |r| r.cap);
    let (earlier, now) = left(e, &asset);
    #[cfg(not(feature = "candidate"))]
    let now = now + tokens;
    #[cfg(not(feature = "candidate"))]
    if earlier + now > cap {
        return Err(Error::OverCeiling);
    }
    #[cfg(feature = "candidate")]
    let now = now.checked_add(tokens).ok_or(Error::OverCeiling)?;
    #[cfg(feature = "candidate")]
    if now > cap.saturating_sub(earlier) {
        return Err(Error::OverCeiling);
    }
    let (k, s) = (Key::Left(asset), e.storage().temporary());
    s.set(&k, &(hour(e), earlier, now));
    s.extend_ttl(&k, DAY, DAY);
    Ok(())
}

fn hour(e: &Env) -> u64 {
    e.ledger().timestamp() / 3600
}

/// Tokens that left in the clock hour before this one, and in this one.
fn left(e: &Env, asset: &Address) -> (i128, i128) {
    let stored = e.storage().temporary().get(&Key::Left(asset.clone()));
    roll(stored.unwrap_or((0, 0, 0)), hour(e))
}

/// Moves (clock hour, left in the hour before it, left in it) on to `hour`.
fn roll((then, earlier, now): (u64, i128, i128), hour: u64) -> (i128, i128) {
    match hour.saturating_sub(then) {
        0 => (earlier, now),
        1 => (now, 0),
        _ => (0, 0),
    }
}

#[contract]
pub struct Door;

#[contractimpl]
impl Door {
    /// One door for one pool. It does nothing until `install`. `engine` is a
    /// policy engine that holds a policy for every asset; Shadow mode is enough.
    pub fn __constructor(e: Env, owner: Address, pool: Address, engine: Address) {
        let s = e.storage().instance();
        s.set(&Key::Owner, &owner);
        s.set(&Key::Pool, &pool);
        s.set(&Key::Engine, &engine);
        s.set(&Key::Installed, &false);
        s.extend_ttl(TTL_MIN, TTL_BUMP);
    }

    // ---- anyone, for themselves

    /// Blend's `submit` with the same arguments. Refuses with [`Outcome`], not with
    /// an error, if a price doesn't pass, something would leave and a debt would stay.
    pub fn submit(
        e: Env,
        from: Address,
        spender: Address,
        to: Address,
        requests: Vec<pool::Request>,
    ) -> Result<Outcome, Error> {
        from.require_auth();
        if spender != from {
            spender.require_auth();
        }
        forward(&e, &from, &requests, None, |c| {
            c.try_submit(&from, &spender, &to, &requests)
        })
    }

    /// Blend's `flash_loan` with the same arguments. Only a loan that isn't
    /// repaid in the same transaction needs it.
    pub fn flash_loan(
        e: Env,
        from: Address,
        flash_loan: pool::FlashLoan,
        requests: Vec<pool::Request>,
    ) -> Result<Outcome, Error> {
        from.require_auth();
        forward(&e, &from, &requests, Some(&flash_loan.asset), |c| {
            c.try_flash_loan(&from, &flash_loan, &requests)
        })
    }

    // ---- owner: setup and exit

    /// Takes the pool's admin role, which its admin must have offered to the
    /// door with `propose_admin`, remembers the number in force and closes the
    /// door.
    pub fn install(e: Env) -> Result<(), Error> {
        require_owner(&e);
        let (c, me) = (pool_client(&e), e.current_contract_address());
        if c.get_admin() == me {
            c.propose_admin(&me); // withdraws an offer that `give_back` left open
        }
        c.accept_admin();
        // The owner's signature would also take a role offered to the owner.
        if c.get_admin() != me {
            return Err(Error::NotInstalled);
        }
        let cfg = c.get_config();
        if cfg.min_collateral == CLOSED {
            return Err(Error::AlreadyClosed);
        }
        let s = e.storage().instance();
        s.set(&Key::Normal, &cfg.min_collateral);
        s.set(&Key::Installed, &true);
        set_min(&c, &cfg, CLOSED);
        Ok(())
    }

    /// The way out, in one call: puts the owner's number back and hands the
    /// pool to `to`. It asks no price and no engine. If `to` doesn't sign this
    /// call as well, the role stays on offer until `to` calls the pool's
    /// `accept_admin`; the door is out of use from now on either way.
    pub fn give_back(e: Env, to: Address) {
        require_owner(&e);
        let c = pool_client(&e);
        set_min(&c, &c.get_config(), Self::normal(e.clone()));
        c.propose_admin(&to);
        let _ = c.try_accept_admin();
        e.storage().instance().set(&Key::Installed, &false);
    }

    /// Sets or replaces an asset's rule. The engine must already have a policy
    /// for it. An asset without a rule is refused.
    pub fn set_rule(e: Env, asset: Address, cap: i128, max_gap_bps: u32) -> Result<(), Error> {
        require_owner(&e);
        let engine = engine::Client::new(&e, &Self::engine(e.clone()));
        let policy = engine.policy(&Self::pool(e.clone()), &asset);
        let policy = policy.ok_or(Error::InvalidRule)?;
        if cap < 0 || max_gap_bps >= 10_000 || policy.refs.is_empty() {
            return Err(Error::InvalidRule);
        }
        #[cfg(feature = "candidate")]
        if let Some(guard) = Self::guard(e.clone(), asset.clone()) {
            if cap > 0 && (guard.five_minutes >= cap || guard.per_borrower >= cap) {
                return Err(Error::InvalidRule);
            }
        }
        let rule = Rule {
            cap,
            max_gap_bps,
            feed_decimals: FeedClient::new(&e, &policy.feed).decimals(),
        };
        e.storage().instance().set(&Key::Rule(asset), &rule);
        Ok(())
    }

    // ---- owner: Blend's admin functions

    /// `min_collateral` is the owner's normal number. The pool shows it only
    /// while the door is not in charge.
    pub fn update_pool(e: Env, backstop_take_rate: u32, max_positions: u32, min_collateral: i128) {
        require_owner(&e);
        let c = pool_client(&e);
        c.update_pool(&backstop_take_rate, &max_positions, &min_collateral); // Blend checks it
        e.storage().instance().set(&Key::Normal, &min_collateral);
        if Self::installed(e.clone()) {
            c.update_pool(&backstop_take_rate, &max_positions, &CLOSED);
        }
    }

    pub fn set_status(e: Env, pool_status: u32) {
        require_owner(&e);
        pool_client(&e).set_status(&pool_status);
    }

    pub fn queue_set_reserve(e: Env, asset: Address, metadata: pool::ReserveConfig) {
        require_owner(&e);
        pool_client(&e).queue_set_reserve(&asset, &metadata);
    }

    pub fn cancel_set_reserve(e: Env, asset: Address) {
        require_owner(&e);
        pool_client(&e).cancel_set_reserve(&asset);
    }

    pub fn set_emissions_config(e: Env, res_emission_metadata: Vec<pool::ReserveEmissionMetadata>) {
        require_owner(&e);
        pool_client(&e).set_emissions_config(&res_emission_metadata);
    }

    // ---- views

    pub fn owner(e: Env) -> Address {
        e.storage().instance().get(&Key::Owner).unwrap()
    }

    pub fn pool(e: Env) -> Address {
        e.storage().instance().get(&Key::Pool).unwrap()
    }

    pub fn engine(e: Env) -> Address {
        e.storage().instance().get(&Key::Engine).unwrap()
    }

    pub fn installed(e: Env) -> bool {
        e.storage().instance().get(&Key::Installed).unwrap()
    }

    /// The owner's own number. Fails if the door was never installed.
    pub fn normal(e: Env) -> i128 {
        e.storage().instance().get(&Key::Normal).unwrap()
    }

    pub fn rule(e: Env, asset: Address) -> Option<Rule> {
        e.storage().instance().get(&Key::Rule(asset))
    }

    /// Tokens that count against the asset's ceiling now.
    pub fn used(e: Env, asset: Address) -> i128 {
        let (earlier, now) = left(&e, &asset);
        earlier + now
    }
}

#[cfg(feature = "candidate")]
#[contractimpl]
impl Door {
    /// Enables or replaces stricter limits. Changing a guard never clears usage.
    pub fn set_guard(e: Env, asset: Address, guard: Guard) -> Result<(), Error> {
        require_owner(&e);
        let rule = Self::rule(e.clone(), asset.clone()).ok_or(Error::InvalidRule)?;
        let engine = engine::Client::new(&e, &Self::engine(e.clone()));
        let policy = engine
            .policy(&Self::pool(e.clone()), &asset)
            .ok_or(Error::InvalidRule)?;
        if guard.five_minutes <= 0
            || guard.five_minutes >= rule.cap
            || guard.per_borrower <= 0
            || guard.per_borrower >= rule.cap
            || guard.max_age == 0
            || guard.max_age > policy.max_age
            || guard.gap_bps > policy.ref_max_dev_bps
            || !guard.distinct(&policy, &pool_client(&e).get_config().oracle)
        {
            return Err(Error::InvalidRule);
        }
        e.storage()
            .instance()
            .set(&guard::Setting::Guard(asset), &guard);
        Ok(())
    }

    pub fn guard(e: Env, asset: Address) -> Option<Guard> {
        e.storage().instance().get(&guard::Setting::Guard(asset))
    }

    /// Headroom in charge units. A quote cannot reserve capacity or predict Blend rounding.
    pub fn headroom(e: Env, asset: Address, from: Address) -> i128 {
        let cap = Self::rule(e.clone(), asset.clone()).map_or(0, |r| r.cap);
        let left = cap
            .saturating_sub(Self::used(e.clone(), asset.clone()))
            .max(0);
        Self::guard(e.clone(), asset.clone())
            .map_or(left, |g| left.min(g.remaining(&e, asset, from)))
    }
}

#[cfg(test)]
mod test;
