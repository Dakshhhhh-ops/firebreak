//! A guarded price feed that we wrote ourselves for one comparison
//! (docs/WHY-NOT-A-FEED.md), from the idea alone. A pool that reads it gets no
//! price unless two of its sources agree. With two sources it goes silent when
//! they differ. With three it is a majority feed: one wrong source is outvoted.
//! A test version, not audited, not a product.
//!
//! It has no admin, and nothing in it can change. The pool that reads it can't
//! change its price feed either, so whoever could change this one would hold
//! every price of the pool.
#![no_std]

use firebreak_core::math::{deviation_bps, rescale};
use soroban_sdk::{
    contract, contractclient, contractimpl, contracttype, symbol_short, Address, Env, Symbol, Vec,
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
    /// Each with its decimals. The first one's are also this feed's.
    pub sources: Vec<(Address, u32)>,
    /// How far two may be apart, in basis points of the later one in the list.
    pub max_gap_bps: u32,
    /// Seconds after which a price is too old.
    pub max_age: u64,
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
    /// Fails with fewer than two sources, or with the same one twice: it would agree with itself.
    pub fn __constructor(e: Env, sources: Vec<Address>, max_gap_bps: u32, max_age: u64) {
        let mut known: Vec<(Address, u32)> = Vec::new(&e);
        for source in sources {
            assert!(known.iter().all(|(other, _)| other != source));
            let decimals = SourceClient::new(&e, &source).decimals();
            known.push_back((source, decimals));
        }
        assert!(known.len() >= 2);
        let s = Setup {
            sources: known,
            max_gap_bps,
            max_age,
        };
        e.storage().instance().set(&SETUP, &s);
    }

    pub fn decimals(e: Env) -> u32 {
        setup(&e).sources.get_unchecked(0).1
    }

    /// The price of the first source in the list that a later one agrees with. Only fresh prices count.
    pub fn lastprice(e: Env, asset: Asset) -> Option<PriceData> {
        let s = setup(&e);
        let decimals = s.sources.get_unchecked(0).1;
        let mut fresh: Vec<PriceData> = Vec::new(&e);
        for (source, its) in s.sources {
            let answer = SourceClient::new(&e, &source).try_lastprice(&asset);
            let Ok(Ok(Some(p))) = answer else { continue };
            if p.timestamp.saturating_add(s.max_age) < e.ledger().timestamp() {
                continue;
            }
            if let Some(price) = rescale(p.price, its, decimals) {
                fresh.push_back(PriceData { price, ..p });
            }
        }
        (1..).zip(fresh.iter()).find_map(|(later, p)| {
            let agrees = |q: PriceData| {
                deviation_bps(p.price, q.price).is_some_and(|gap| gap <= s.max_gap_bps)
            };
            fresh.iter().skip(later).any(agrees).then_some(p)
        })
    }
}
