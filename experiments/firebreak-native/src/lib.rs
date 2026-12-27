//! Experimental Blend price adapter. No fallback to stale prices.
//! The reporter is trusted to attest executable bid depth in USD cents.
//! Only for new pools with compatible USD feeds keyed by Stellar token.
#![no_std]

use firebreak_core::math::{deviation_bps, rescale};
use soroban_sdk::{
    contract, contractclient, contractimpl, contracttype, symbol_short, Address, Env, Symbol,
};

#[contracttype]
#[derive(Clone, PartialEq, Eq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contractclient(name = "FeedClient")]
pub trait Feed {
    fn lastprice(e: Env, asset: Asset) -> Option<PriceData>;
    fn decimals(e: Env) -> u32;
    fn base(e: Env) -> Asset;
}

#[contracttype]
#[derive(Clone)]
pub struct Config {
    pub primary: Address,
    pub reference: Address,
    pub reporter: Address,
    pub max_age: u64,
    pub max_gap_bps: u32,
    pub min_depth_cents: u64,
}

#[contracttype]
#[derive(Clone)]
pub struct Depth {
    pub cents: u64,
    pub timestamp: u64,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Decision {
    Accepted(PriceData),
    MissingPrice,
    InvalidFeed,
    StalePrice,
    Disagreement,
    MissingDepth,
    StaleDepth,
    ThinMarket,
}

#[contract]
pub struct FirebreakNative;

fn config(e: &Env) -> Config {
    e.storage().instance().get(&symbol_short!("cfg")).unwrap()
}

fn fresh(now: u64, ts: u64, max_age: u64) -> bool {
    ts > 0 && ts <= now && now - ts <= max_age
}

#[contractimpl]
impl FirebreakNative {
    pub fn __constructor(e: Env, cfg: Config) {
        assert!(
            cfg.primary != cfg.reference
                && cfg.reporter != cfg.primary
                && cfg.reporter != cfg.reference
        );
        assert!((1..=3600).contains(&cfg.max_age));
        assert!(cfg.max_gap_bps < 10_000 && cfg.min_depth_cents > 0);
        e.storage().instance().set(&symbol_short!("cfg"), &cfg);
    }

    pub fn settings(e: Env) -> Config {
        config(&e)
    }

    pub fn decimals(_e: Env) -> u32 {
        14
    }

    pub fn base(_e: Env) -> Asset {
        Asset::Other(symbol_short!("USD"))
    }

    /// Single authorized reporter, one latest observation per token.
    pub fn report(e: Env, token: Address, observation: Depth) {
        let cfg = config(&e);
        cfg.reporter.require_auth();
        assert!(fresh(
            e.ledger().timestamp(),
            observation.timestamp,
            cfg.max_age
        ));
        let storage = e.storage().temporary();
        if let Some(previous) = storage.get::<_, Depth>(&token) {
            assert!(observation.timestamp > previous.timestamp);
        }
        storage.set(&token, &observation);
        storage.extend_ttl(&token, 4096, 4096);
    }

    pub fn assess(e: Env, token: Address) -> Decision {
        let cfg = config(&e);
        let now = e.ledger().timestamp();
        let a = FeedClient::new(&e, &cfg.primary);
        let b = FeedClient::new(&e, &cfg.reference);
        let usd = Self::base(e.clone());
        if a.base() != usd || b.base() != usd {
            return Decision::InvalidFeed;
        }
        let asset = Asset::Stellar(token.clone());
        let (Some(p), Some(r)) = (a.lastprice(&asset), b.lastprice(&asset)) else {
            return Decision::MissingPrice;
        };
        if !fresh(now, p.timestamp, cfg.max_age) || !fresh(now, r.timestamp, cfg.max_age) {
            return Decision::StalePrice;
        }
        let (Some(price), Some(reference)) = (
            rescale(p.price, a.decimals(), 14),
            rescale(r.price, b.decimals(), 14),
        ) else {
            return Decision::InvalidFeed;
        };
        let Some(gap) = deviation_bps(price, reference) else {
            return Decision::InvalidFeed;
        };
        if gap > cfg.max_gap_bps {
            return Decision::Disagreement;
        }
        let Some(depth) = e.storage().temporary().get::<_, Depth>(&token) else {
            return Decision::MissingDepth;
        };
        if !fresh(now, depth.timestamp, cfg.max_age) {
            return Decision::StaleDepth;
        }
        if depth.cents < cfg.min_depth_cents {
            return Decision::ThinMarket;
        }
        Decision::Accepted(PriceData {
            price,
            timestamp: p.timestamp.min(r.timestamp).min(depth.timestamp),
        })
    }

    pub fn lastprice(e: Env, asset: Asset) -> Option<PriceData> {
        let Asset::Stellar(token) = asset else {
            return None;
        };
        match Self::assess(e, token) {
            Decision::Accepted(data) => Some(data),
            _ => None,
        }
    }
}

#[cfg(test)]
mod test;
