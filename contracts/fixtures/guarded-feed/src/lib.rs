//! A guarded price feed that we wrote ourselves for one comparison
//! (docs/WHY-NOT-A-FEED.md), from the idea alone. A pool that reads it gets no
//! price unless two sources agree. Not audited, not deployed, not a product.
//!
//! It has no admin, and nothing in it can change. The pool that reads it can't
//! change its price feed either, so whoever could change this one would hold
//! every price of the pool.
#![no_std]

use firebreak_core::math::{deviation_bps, rescale};
use soroban_sdk::{
    contract, contractclient, contractimpl, contracttype, symbol_short, Address, Env, Symbol,
};

const SETUP: Symbol = symbol_short!("setup");
const DAY: u32 = 17_280;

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

/// What this feed asks its sources, and what a Blend pool asks this feed.
#[contractclient(name = "SourceClient")]
pub trait Source {
    fn lastprice(e: Env, asset: Asset) -> Option<PriceData>;
    fn decimals(e: Env) -> u32;
}

#[contracttype]
pub struct Setup {
    pub first: Address,
    pub second: Address,
    /// How far the two may be apart, in basis points of the second.
    pub max_gap_bps: u32,
    /// Seconds after which a price is too old.
    pub max_age: u64,
    /// Of the first source, and so of this feed.
    pub decimals: u32,
    pub second_decimals: u32,
}

#[contract]
pub struct GuardedFeed;

fn setup(e: &Env) -> Setup {
    let s = e.storage().instance();
    s.extend_ttl(29 * DAY, 30 * DAY);
    s.get(&SETUP).unwrap()
}

#[contractimpl]
impl GuardedFeed {
    pub fn __constructor(e: Env, first: Address, second: Address, max_gap_bps: u32, max_age: u64) {
        let s = Setup {
            decimals: SourceClient::new(&e, &first).decimals(),
            second_decimals: SourceClient::new(&e, &second).decimals(),
            first,
            second,
            max_gap_bps,
            max_age,
        };
        e.storage().instance().set(&SETUP, &s);
    }

    pub fn decimals(e: Env) -> u32 {
        setup(&e).decimals
    }

    /// The first source's price, if both sources have a fresh one and the two agree.
    pub fn lastprice(e: Env, asset: Asset) -> Option<PriceData> {
        let s = setup(&e);
        let fresh = |source: &Address| {
            let answer = SourceClient::new(&e, source).try_lastprice(&asset);
            let p = answer.ok()?.ok()??;
            (p.timestamp.saturating_add(s.max_age) >= e.ledger().timestamp()).then_some(p)
        };
        let (first, second) = (fresh(&s.first)?, fresh(&s.second)?);
        let second = rescale(second.price, s.second_decimals, s.decimals)?;
        (deviation_bps(first.price, second)? <= s.max_gap_bps).then_some(first)
    }
}
