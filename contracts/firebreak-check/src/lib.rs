//! A price check for any contract that pays out by a price. docs/ANY-APP.md has the limits.
//!
//! The app has its own copy of our policy engine, unchanged, and is its owner. Before money
//! leaves, it calls [`price`]. The call fails if the price is abnormal, too old, or can't be
//! compared with a second source. This is a library and not a contract: there is nothing of
//! ours that the app has to call or to trust besides code it can read.
//!
//! Not audited. Tried on the test network only.
#![no_std]

use soroban_sdk::{
    contractclient, contracterror, contracttype, panic_with_error, vec, Address, BytesN,
    ContractExecutable, Env, Vec,
};

/// Client and types from the deployed policy engine.
pub mod engine {
    soroban_sdk::contractimport!(file = "../../deployments/wasm/firebreak_policy.wasm");
}
pub use engine::{Asset, Policy, RefCfg, RefSource};

/// sha256 of the policy engine's code. It has to be on the network already.
pub const ENGINE: [u8; 32] = [
    0x52, 0xe5, 0x6b, 0x12, 0x68, 0xd4, 0x67, 0x76, 0x97, 0xd0, 0xd3, 0xd1, 0x5f, 0xed, 0xf2, 0x55,
    0x17, 0x35, 0x8d, 0x7c, 0x95, 0x3e, 0xd3, 0x1d, 0x50, 0x03, 0x21, 0x65, 0x08, 0x64, 0x2e, 0xc5,
];

const DAY: u32 = 17_280;
const TTL_MIN: u32 = 29 * DAY;
const TTL_BUMP: u32 = 30 * DAY;
/// The engine's `Check::reason` if the price is normal.
const NORMAL: u32 = 0;
/// The same if the policy asks for a second source and none is fresh.
const NO_REFERENCE: u32 = 7;

/// Why there is no price. The numbers are high so that they can't be taken for an error of the
/// app, or of a token that it calls.
#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Refusal {
    /// The app has set no rule for this asset.
    NoRule = 7301,
    /// The price has just jumped, or the second source shows another one.
    Abnormal = 7302,
    /// The feed is silent, its price is too old, or it has too few earlier prices.
    CannotJudge = 7303,
    /// No second source has a fresh price. No setting of the rule turns this off.
    NoSecondSource = 7304,
    /// The engine didn't answer.
    EngineFailed = 7305,
}

/// A price that has passed. In units of the feed, which has `decimals`.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Price {
    pub now: i128,
    /// The lowest price in the rule's window. Count security at this one before you pay out.
    /// Never sell anybody's security because of it: a short dip that is over is still in it.
    pub low: i128,
    /// The highest price in the window. Count debt at this one before you pay out.
    pub high: i128,
    pub decimals: u32,
}

#[contracttype]
#[derive(Clone)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contractclient(name = "FeedClient")]
pub trait Feed {
    fn decimals(e: Env) -> u32;
    fn prices(e: Env, asset: Asset, records: u32) -> Option<Vec<PriceData>>;
}

/// The one line. The checked price of `asset`, or the whole call fails with a [`Refusal`].
/// `engine` must be the app's own, never an address that a caller brings along.
pub fn price(e: &Env, engine: &Address, asset: &Address) -> Price {
    try_price(e, engine, asset).unwrap_or_else(|why| panic_with_error!(e, why))
}

/// The same for an app that goes on without a price.
pub fn try_price(e: &Env, engine: &Address, asset: &Address) -> Result<Price, Refusal> {
    let app = e.current_contract_address();
    let client = engine::Client::new(e, engine);
    let check = match client.try_check(&app, asset) {
        Ok(Ok(check)) => check,
        Err(Ok(engine::Error::NoPolicy)) => return Err(Refusal::NoRule),
        _ => return Err(Refusal::EngineFailed),
    };
    if check.tripped {
        return Err(Refusal::Abnormal);
    }
    if check.reason == NO_REFERENCE || (check.reason == NORMAL && check.refs_used == 0) {
        return Err(Refusal::NoSecondSource);
    }
    if check.reason != NORMAL {
        return Err(Refusal::CannotJudge);
    }
    let Ok(Ok(Some(rule))) = client.try_policy(&app, asset) else {
        return Err(Refusal::EngineFailed);
    };
    // The engine extends the life of the rule whenever it is asked, but not its own.
    e.deployer().extend_ttl(engine.clone(), TTL_MIN, TTL_BUMP);

    let feed = FeedClient::new(e, &rule.feed);
    let Ok(Ok(decimals)) = feed.try_decimals() else {
        return Err(Refusal::CannotJudge);
    };
    let Ok(Ok(Some(rounds))) = feed.try_prices(&rule.feed_asset, &(rule.records + 1)) else {
        return Err(Refusal::CannotJudge);
    };
    let (mut low, mut high) = (check.current, check.current);
    for round in rounds.try_iter() {
        let price = round.map_err(|_| Refusal::CannotJudge)?.price;
        // As in the engine, a price that isn't above zero is no price.
        if price > 0 {
            (low, high) = (low.min(price), high.max(price));
        }
    }
    Ok(Price {
        now: check.current,
        low,
        high,
        decimals,
    })
}

/// Creates the calling contract's own engine, owned by the calling contract. For its
/// constructor. Whatever rules it can set later, and who may ask it to, is up to its own code.
pub fn own_engine(e: &Env) -> Address {
    let app = e.current_contract_address();
    let salt = BytesN::from_array(e, &[0; 32]);
    // The second address is for stopping a Blend pool. The check never calls it.
    let code = ContractExecutable::Wasm(BytesN::from_array(e, &ENGINE));
    e.deployer()
        .with_current_contract(salt)
        .deploy_contract(code, (app.clone(), app))
}

/// Writes the rule for one asset into an engine that the calling contract owns.
pub fn set_rule(e: &Env, engine: &Address, asset: &Address, rule: &Policy) {
    engine::Client::new(e, engine).set_policy(&e.current_contract_address(), asset, rule);
}

/// The settings that we tested, for feeds with a price every five minutes: at most 7.5% away
/// from the median of the 19 prices before it, at least 18 of them there, at most 6.9% away
/// from the second source, and no price older than ten minutes.
pub fn tested_rule(e: &Env, feed: Address, feed_asset: Asset, second: RefSource) -> Policy {
    Policy {
        feed,
        feed_asset,
        records: 19,
        min_history: 18,
        max_dev_bps: 750,
        max_age: 600,
        refs: vec![
            e,
            RefCfg {
                source: second,
                max_age: 600,
            },
        ],
        ref_max_dev_bps: 690,
        // A jump that the second source shows as well is a real one. `low` still remembers
        // the prices before it.
        require_ref: true,
        // The rest is for stopping a Blend pool. The check doesn't use it.
        level: 2,
        min_hold_ledgers: 360,
        normal_rounds: 6,
        band_bps: 750,
    }
}
