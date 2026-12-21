//! Test fixture: a SEP-40 feed with the Reflector Pulse read interface
//! (`base`, `assets`, `decimals`, `resolution`, `last_timestamp`, `price`,
//! `lastprice`, `prices`).
//!
//! Label: **Feb-2026 Reflector behaviour (SDEX trades only)**. Each record is
//! the volume-weighted average price of the SDEX trades in one period. It does
//! NOT model today's Reflector feed, which also folds in AMM pool reserves
//! (stellar-connector v4.3.x, added Aug–Oct 2026); there a thin SDEX print can
//! be diluted by AMM reserves. The VWAP weighting here is our model of the
//! described behaviour, not a copy of Reflector's code.
//!
//! Units follow Reflector Pulse: timestamps and `resolution` in seconds,
//! prices as `i128` with `decimals()` places, at most 20 records per `prices`.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, panic_with_error, Address, Env, Symbol,
    Vec,
};

/// Mirrors Reflector's `prices` cap (`PRICE_RECORDS_LIMIT = 20`).
pub const PRICE_RECORDS_LIMIT: u32 = 20;
/// Records kept per asset.
const KEEP: u32 = 64;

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

/// One SDEX trade in a period: price (feed decimals) and base-asset volume.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Trade {
    pub price: i128,
    pub base_volume: i128,
}

/// What `stage` writes for one asset.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct StagePrice {
    pub asset: Asset,
    pub normal: i128,
    pub bad: i128,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    InvalidPrice = 1,
    InvalidTimestamp = 2,
    NoTrades = 3,
    Overflow = 4,
    /// The admin never called `allow_staging` on this feed.
    StagingOff = 5,
}

#[contracttype]
enum Key {
    Admin,
    Base,
    Decimals,
    Resolution,
    LastTs,
    Assets,
    Hist(Asset),
    Stage,
}

#[contract]
pub struct ThinMarketOracle;

fn history(e: &Env, asset: &Asset) -> Vec<PriceData> {
    e.storage()
        .persistent()
        .get(&Key::Hist(asset.clone()))
        .unwrap_or_else(|| Vec::new(e))
}

#[contractimpl]
impl ThinMarketOracle {
    pub fn __constructor(e: Env, admin: Address, base: Asset, decimals: u32, resolution: u32) {
        let s = e.storage().instance();
        s.set(&Key::Admin, &admin);
        s.set(&Key::Base, &base);
        s.set(&Key::Decimals, &decimals);
        s.set(&Key::Resolution, &resolution);
        s.set(&Key::Assets, &Vec::<Asset>::new(&e));
    }

    pub fn base(e: Env) -> Asset {
        e.storage().instance().get(&Key::Base).unwrap()
    }

    pub fn assets(e: Env) -> Vec<Asset> {
        e.storage().instance().get(&Key::Assets).unwrap()
    }

    pub fn decimals(e: Env) -> u32 {
        e.storage().instance().get(&Key::Decimals).unwrap()
    }

    pub fn resolution(e: Env) -> u32 {
        e.storage().instance().get(&Key::Resolution).unwrap()
    }

    pub fn last_timestamp(e: Env) -> u64 {
        e.storage().instance().get(&Key::LastTs).unwrap_or(0)
    }

    pub fn lastprice(e: Env, asset: Asset) -> Option<PriceData> {
        history(&e, &asset).first()
    }

    pub fn price(e: Env, asset: Asset, timestamp: u64) -> Option<PriceData> {
        history(&e, &asset)
            .iter()
            .find(|p| p.timestamp == timestamp)
    }

    /// Newest first, like Reflector. `None` above 20 records or with no data.
    pub fn prices(e: Env, asset: Asset, records: u32) -> Option<Vec<PriceData>> {
        if records > PRICE_RECORDS_LIMIT {
            return None;
        }
        let h = history(&e, &asset);
        if h.is_empty() {
            return None;
        }
        Some(h.slice(0..records.min(h.len())))
    }

    /// Writes one raw record (the arena attacker script uses this).
    pub fn set_price(e: Env, asset: Asset, price: i128, timestamp: u64) {
        Self::admin(&e).require_auth();
        Self::push(&e, asset, price, timestamp);
    }

    /// Writes one record as the VWAP of the period's SDEX trades
    /// (sum(price * volume) / sum(volume), rounded toward zero).
    pub fn push_trades(e: Env, asset: Asset, timestamp: u64, trades: Vec<Trade>) -> i128 {
        Self::admin(&e).require_auth();
        if trades.is_empty() {
            panic_with_error!(&e, Error::NoTrades);
        }
        let mut notional: i128 = 0;
        let mut volume: i128 = 0;
        for t in trades.iter() {
            if t.price <= 0 || t.base_volume <= 0 {
                panic_with_error!(&e, Error::InvalidPrice);
            }
            let n = t
                .price
                .checked_mul(t.base_volume)
                .and_then(|n| notional.checked_add(n));
            let v = volume.checked_add(t.base_volume);
            match (n, v) {
                (Some(n), Some(v)) => {
                    notional = n;
                    volume = v;
                }
                _ => panic_with_error!(&e, Error::Overflow),
            }
        }
        let price = notional / volume;
        Self::push(&e, asset, price, timestamp);
        price
    }

    /// Opens `stage` to everyone, for a demo pool. Only these prices can be staged.
    pub fn allow_staging(e: Env, prices: Vec<StagePrice>) {
        Self::admin(&e).require_auth();
        if prices.iter().any(|p| p.normal <= 0 || p.bad <= 0) {
            panic_with_error!(&e, Error::InvalidPrice);
        }
        e.storage().instance().set(&Key::Stage, &prices);
    }

    /// Anyone, if the admin allowed it. Rewrites every staged asset's history as 20
    /// normal rounds ending now, the newest one bad if `bad`. It replaces whatever was
    /// there, so one call repairs any state an earlier caller left.
    pub fn stage(e: Env, bad: bool) {
        let s = e.storage().instance();
        let Some(prices) = s.get::<_, Vec<StagePrice>>(&Key::Stage) else {
            panic_with_error!(&e, Error::StagingOff);
        };
        let now = e.ledger().timestamp();
        let resolution = Self::resolution(e.clone()) as u64;
        for p in prices.iter() {
            let mut h = Vec::new(&e);
            for i in 0..PRICE_RECORDS_LIMIT {
                h.push_back(PriceData {
                    price: if bad && i == 0 { p.bad } else { p.normal },
                    timestamp: now - i as u64 * resolution,
                });
            }
            Self::save(&e, p.asset, &h);
        }
        s.set(&Key::LastTs, &now);
    }
}

impl ThinMarketOracle {
    fn admin(e: &Env) -> Address {
        e.storage().instance().get(&Key::Admin).unwrap()
    }

    fn push(e: &Env, asset: Asset, price: i128, timestamp: u64) {
        if price <= 0 {
            panic_with_error!(e, Error::InvalidPrice);
        }
        let mut h = history(e, &asset);
        if let Some(last) = h.first() {
            if timestamp <= last.timestamp {
                panic_with_error!(e, Error::InvalidTimestamp);
            }
        }
        h.push_front(PriceData { price, timestamp });
        if h.len() > KEEP {
            h.pop_back();
        }
        let s = e.storage().instance();
        if timestamp > s.get(&Key::LastTs).unwrap_or(0u64) {
            s.set(&Key::LastTs, &timestamp);
        }
        Self::save(e, asset, &h);
    }

    fn save(e: &Env, asset: Asset, h: &Vec<PriceData>) {
        let s = e.storage().instance();
        let mut assets: Vec<Asset> = s.get(&Key::Assets).unwrap();
        if !assets.contains(&asset) {
            assets.push_back(asset.clone());
            s.set(&Key::Assets, &assets);
        }
        e.storage().persistent().set(&Key::Hist(asset), h);
    }
}

#[cfg(test)]
mod test;
