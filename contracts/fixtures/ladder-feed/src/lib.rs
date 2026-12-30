//! Test fixture, for the test network only: a SEP-40 test feed that anyone may
//! rewrite, and the attack harness of the ladder on the page "Try to steal".
//!
//! `attack` writes one rung's prices into this feed and others of its kind, then
//! asks the lock for loans, all in one call. A dry run of that one call runs the
//! lock's real code on those prices, and nothing is stored. Not an oracle.
//!
//! Units follow Reflector Pulse, as contracts/fixtures/thin-market-oracle does:
//! timestamps and `resolution` in seconds, prices with 14 decimals, at most 20
//! records per `prices`.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, panic_with_error, vec, Address, Env,
    IntoVal, Symbol, Val, Vec,
};

pub const PRICE_RECORDS_LIMIT: u32 = 20;
pub const RESOLUTION: u32 = 300;
pub const DECIMALS: u32 = 14;

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

/// Blend's own request.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Request {
    pub address: Address,
    pub amount: i128,
    pub request_type: u32,
}

/// The prices of one asset in one feed, oldest first. The last is dated now,
/// each one before it a `resolution` earlier.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Write {
    pub feed: Address,
    pub asset: Address,
    pub prices: Vec<i128>,
}

/// One `submit` at the lock, by `from` for itself.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Loan {
    pub from: Address,
    pub requests: Vec<Request>,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    /// 1 to 20 prices, each above 0.
    InvalidPrices = 1,
}

#[contracttype]
enum Key {
    Assets,
    LastTs,
    Hist(Asset),
}

#[contract]
pub struct LadderFeed;

fn history(e: &Env, asset: &Asset) -> Vec<PriceData> {
    e.storage()
        .persistent()
        .get(&Key::Hist(asset.clone()))
        .unwrap_or_else(|| Vec::new(e))
}

#[contractimpl]
impl LadderFeed {
    pub fn base(e: Env) -> Asset {
        Asset::Other(Symbol::new(&e, "USD"))
    }

    pub fn assets(e: Env) -> Vec<Asset> {
        e.storage()
            .instance()
            .get(&Key::Assets)
            .unwrap_or_else(|| Vec::new(&e))
    }

    pub fn decimals(_e: Env) -> u32 {
        DECIMALS
    }

    pub fn resolution(_e: Env) -> u32 {
        RESOLUTION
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

    /// Anyone: replaces the whole history of `asset` with `prices`, oldest first,
    /// the last one dated now. So whatever an earlier caller wrote, the next write
    /// decides alone.
    pub fn write(e: Env, asset: Address, prices: Vec<i128>) {
        if prices.is_empty() || prices.len() > PRICE_RECORDS_LIMIT || prices.iter().any(|p| p <= 0)
        {
            panic_with_error!(&e, Error::InvalidPrices);
        }
        let now = e.ledger().timestamp();
        let mut h = Vec::new(&e);
        for (age, price) in (0u64..).zip(prices.iter().rev()) {
            h.push_back(PriceData {
                price,
                timestamp: now - age * RESOLUTION as u64,
            });
        }
        let asset = Asset::Stellar(asset);
        let s = e.storage().instance();
        let mut assets = Self::assets(e.clone());
        if !assets.contains(&asset) {
            assets.push_back(asset.clone());
            s.set(&Key::Assets, &assets);
        }
        s.set(&Key::LastTs, &now);
        e.storage().persistent().set(&Key::Hist(asset), &h);
    }

    /// One rung of the ladder: first every write, into this feed or another
    /// `LadderFeed`, then each loan as `submit` at `lock`, in order. Returns what
    /// the lock answered to each. A loan that the lock fails fails the whole call,
    /// with the lock's error.
    pub fn attack(e: Env, writes: Vec<Write>, lock: Address, loans: Vec<Loan>) -> Vec<Val> {
        let me = e.current_contract_address();
        for w in writes.iter() {
            if w.feed == me {
                Self::write(e.clone(), w.asset, w.prices);
            } else {
                let args = vec![&e, w.asset.into_val(&e), w.prices.into_val(&e)];
                e.invoke_contract::<()>(&w.feed, &Symbol::new(&e, "write"), args);
            }
        }
        let submit = Symbol::new(&e, "submit");
        let mut answers = Vec::new(&e);
        for l in loans.iter() {
            let from: Val = l.from.into_val(&e);
            let args = vec![&e, from, from, from, l.requests.into_val(&e)];
            answers.push_back(e.invoke_contract::<Val>(&lock, &submit, args));
        }
        answers
    }
}

#[cfg(test)]
mod test;
