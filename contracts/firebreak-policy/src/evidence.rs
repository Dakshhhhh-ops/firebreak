//! Reads the feed and the references.
//!
//! Every value from another contract is checked by hand. A generated client
//! would trap on a struct with unexpected fields, and one broken reference
//! could then block every trip.
//!
//! A failed read counts as no evidence, but it is also remembered: a stranger
//! can make reads fail by calling from deep inside a call stack, and must not
//! gain a recovery that way.
//!
//! A fresh timestamp does not prove a fresh trade: when an asset doesn't trade,
//! Reflector repeats the last price in every new round.

use crate::{Policy, RefSource};
use firebreak_core::{math::rescale, DecideCfg, RefPrice, Round, MAX_RECORDS, MAX_REFS};
use soroban_sdk::{vec, Address, Env, Error, IntoVal, Map, Symbol, TryFromVal, Val, Vec, I256};

/// Chainlink's proxy rescales to the decimals the caller asks for.
const CHAINLINK_DECIMALS: u32 = 18;
/// Reflector returns at most this many records.
const MAX_ROUNDS: usize = MAX_RECORDS as usize + 1;

pub struct Evidence {
    pub cfg: DecideCfg,
    /// Every read went through and had the expected type.
    pub complete: bool,
    rounds: [Round; MAX_ROUNDS],
    rounds_len: usize,
    refs: [RefPrice; MAX_REFS as usize],
    refs_len: usize,
}

impl Evidence {
    pub fn rounds(&self) -> &[Round] {
        &self.rounds[..self.rounds_len]
    }

    pub fn refs(&self) -> &[RefPrice] {
        &self.refs[..self.refs_len]
    }
}

fn call<T: TryFromVal<Env, Val>>(e: &Env, to: &Address, func: &str, args: Vec<Val>) -> Option<T> {
    match e.try_invoke_contract::<Val, Error>(to, &Symbol::new(e, func), args) {
        Ok(Ok(v)) => T::try_from_val(e, &v).ok(),
        _ => None,
    }
}

fn field<T: TryFromVal<Env, Val>>(e: &Env, record: &Map<Val, Val>, name: &str) -> Option<T> {
    let v = record.get(Symbol::new(e, name).to_val())?;
    T::try_from_val(e, &v).ok()
}

fn price_data(e: &Env, record: Val) -> Option<Round> {
    let record = Map::try_from_val(e, &record).ok()?;
    Some(Round {
        price: field(e, &record, "price")?,
        ts: field(e, &record, "timestamp")?,
    })
}

/// Latest price of a reference, rescaled to `decimals`.
fn read_ref(e: &Env, source: &RefSource, decimals: u32) -> Option<Round> {
    let (round, from) = match source {
        RefSource::Sep40(addr, asset) => {
            let record = call(e, addr, "lastprice", vec![e, asset.into_val(e)])?;
            (price_data(e, record)?, call(e, addr, "decimals", vec![e])?)
        }
        RefSource::Chainlink(addr, data_id) => {
            let args = vec![e, data_id.into_val(e), CHAINLINK_DECIMALS.into_val(e)];
            let record = call(e, addr, "latest_round", args)?;
            let answer: I256 = field(e, &record, "answer")?;
            let round = Round {
                price: answer.to_i128()?,
                ts: field(e, &record, "timestamp")?,
            };
            (round, CHAINLINK_DECIMALS)
        }
    };
    Some(Round {
        price: rescale(round.price, from, decimals)?,
        ts: round.ts,
    })
}

/// A feed or reference that fails or returns junk leaves its part empty, which
/// `decide` treats as no evidence.
pub fn read(e: &Env, p: &Policy) -> Evidence {
    let resolution = call::<u32>(e, &p.feed, "resolution", vec![e]);
    let mut ev = Evidence {
        cfg: DecideCfg {
            records: p.records,
            min_history: p.min_history,
            max_dev_bps: p.max_dev_bps,
            max_age: p.max_age,
            resolution: resolution.unwrap_or(0) as u64,
            ref_max_dev_bps: p.ref_max_dev_bps,
            require_ref: p.require_ref,
        },
        complete: resolution.is_some(),
        rounds: [Round { price: 0, ts: 0 }; MAX_ROUNDS],
        rounds_len: 0,
        refs: [RefPrice {
            price: 0,
            ts: 0,
            max_age: 0,
        }; MAX_REFS as usize],
        refs_len: 0,
    };

    let want = p.normal_rounds.max(p.records + 1);
    let args = vec![e, p.feed_asset.into_val(e), want.into_val(e)];
    // A feed with no price for the asset answers with nothing. That is an answer.
    let records = call::<Option<Vec<Val>>>(e, &p.feed, "prices", args);
    ev.complete &= records.is_some();
    for record in records.flatten().into_iter().flatten().take(MAX_ROUNDS) {
        let Some(round) = price_data(e, record) else {
            ev.complete = false;
            break;
        };
        ev.rounds[ev.rounds_len] = round;
        ev.rounds_len += 1;
    }

    if p.refs.is_empty() {
        return ev;
    }
    let decimals = call(e, &p.feed, "decimals", vec![e]);
    for r in p.refs.iter().take(MAX_REFS as usize) {
        let price = decimals.and_then(|d| read_ref(e, &r.source, d));
        let Some(Round { price, ts }) = price else {
            ev.complete = false;
            continue;
        };
        ev.refs[ev.refs_len] = RefPrice {
            price,
            ts,
            max_age: r.max_age,
        };
        ev.refs_len += 1;
    }
    ev
}
