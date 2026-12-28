//! A price feed that remembers. A new lending pool takes this address as its price feed.
//! It answers like any SEP-40 feed, and says "no price" when our check refuses, or when the
//! highest and lowest price of the check's window (20 rounds, about 95 minutes) are more than
//! 15% apart.
//!
//! It has no owner, and nothing in it can change. Test network only, not audited.
//! What it costs: a real move of over 15% silences it too, and while it is silent nobody can
//! borrow, take out security or start a liquidation. A lie that grows slowly, or stays under
//! 15%, or outlasts the window, passes.
#![no_std]

use firebreak_check::{Asset, PriceData, RefSource};
use soroban_sdk::{
    contract, contractclient, contractimpl, contracttype, symbol_short, Address, Env, Symbol, Vec,
};

const SETUP: Symbol = symbol_short!("setup");
const DAY: u32 = 17_280;
/// Highest over lowest in the window, in percent.
const MAX_SPREAD_PCT: i128 = 115;

#[contractclient(name = "SourceClient")]
pub trait Source {
    fn lastprice(e: Env, asset: Asset) -> Option<PriceData>;
    fn decimals(e: Env) -> u32;
}

#[contracttype]
#[derive(Clone)]
pub struct Setup {
    pub feed: Address,
    pub decimals: u32,
    /// This contract's own copy of the check, owned by it.
    pub engine: Address,
}

#[contract]
pub struct FirebreakFeed;

fn setup(e: &Env) -> Setup {
    let s = e.storage().instance();
    s.extend_ttl(29 * DAY, 30 * DAY);
    s.get(&SETUP).unwrap()
}

#[contractimpl]
impl FirebreakFeed {
    /// `feed` and `second` name each asset by its token address. The rules are set here, once.
    pub fn __constructor(e: Env, feed: Address, second: Address, assets: Vec<Address>) {
        let engine = firebreak_check::own_engine(&e);
        for asset in assets {
            let name = Asset::Stellar(asset.clone());
            let other = RefSource::Sep40(second.clone(), name.clone());
            let rule = firebreak_check::tested_rule(&e, feed.clone(), name, other);
            firebreak_check::set_rule(&e, &engine, &asset, &rule);
        }
        let decimals = SourceClient::new(&e, &feed).decimals();
        let s = Setup {
            feed,
            decimals,
            engine,
        };
        e.storage().instance().set(&SETUP, &s);
    }

    pub fn decimals(e: Env) -> u32 {
        setup(&e).decimals
    }

    /// The feed's newest price with the feed's own time, or `None`.
    pub fn lastprice(e: Env, asset: Asset) -> Option<PriceData> {
        let s = setup(&e);
        let Asset::Stellar(token) = &asset else {
            return None;
        };
        let p = firebreak_check::try_price(&e, &s.engine, token).ok()?;
        // A product too big to count is no price either.
        if p.high.checked_mul(100)? > p.low.checked_mul(MAX_SPREAD_PCT)? {
            return None;
        }
        // `Price` has no time: ask the feed, and answer only if it still shows the checked price.
        let newest = SourceClient::new(&e, &s.feed).try_lastprice(&asset);
        let Ok(Ok(Some(newest))) = newest else {
            return None;
        };
        (newest.price == p.now).then_some(newest)
    }

    pub fn setup(e: Env) -> Setup {
        setup(&e)
    }
}

#[cfg(test)]
mod test;
