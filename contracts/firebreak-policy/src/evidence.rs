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
//! Reflector used to repeat the last price, and one small trade can set a round.

use crate::{Policy, RefSource};
use firebreak_core::{math::rescale, DecideCfg, RefPrice, Round, MAX_RECORDS, MAX_REFS};
use soroban_sdk::{
    vec, Address, Bytes, BytesN, Env, Error, IntoVal, Map, Symbol, TryFromVal, Val, Vec, I256,
};

/// Chainlink's proxy rescales to the decimals the caller asks for.
const CHAINLINK_DECIMALS: u32 = 18;
/// Reflector returns at most this many records.
const MAX_ROUNDS: usize = MAX_RECORDS as usize + 1;
/// First bytes of the hashed evidence. A new layout needs a new number.
const LAYOUT: &[u8; 8] = b"FBEVID01";
/// Longest hashed evidence: 72 bytes, 24 for each round, 4, and 36 for each reference.
const MAX_BYTES: usize = 72 + MAX_ROUNDS * 24 + 4 + MAX_REFS as usize * 36;

pub struct Evidence {
    pub cfg: DecideCfg,
    /// Every read went through and had the expected type.
    pub complete: bool,
    rounds: [Round; MAX_ROUNDS],
    rounds_len: usize,
    refs: [RefPrice; MAX_REFS as usize],
    /// Position in the policy's list of each reference that answered.
    ref_ids: [u32; MAX_REFS as usize],
    refs_len: usize,
}

impl Evidence {
    pub fn rounds(&self) -> &[Round] {
        &self.rounds[..self.rounds_len]
    }

    pub fn refs(&self) -> &[RefPrice] {
        &self.refs[..self.refs_len]
    }

    /// SHA-256 of everything `decide` was given, and the policy's other numbers.
    /// The layout is public: docs/handoff/contracts.md, "Evidence hash".
    pub fn fingerprint(&self, e: &Env, p: &Policy) -> BytesN<32> {
        let mut buf = [0u8; MAX_BYTES];
        let mut n = 0;
        let mut put = |bytes: &[u8]| {
            buf[n..n + bytes.len()].copy_from_slice(bytes);
            n += bytes.len();
        };
        put(LAYOUT);
        put(&e.ledger().timestamp().to_be_bytes());
        put(&p.records.to_be_bytes());
        put(&p.min_history.to_be_bytes());
        put(&p.max_dev_bps.to_be_bytes());
        put(&p.max_age.to_be_bytes());
        put(&self.cfg.resolution.to_be_bytes());
        put(&p.ref_max_dev_bps.to_be_bytes());
        put(&(p.require_ref as u32).to_be_bytes());
        put(&p.level.to_be_bytes());
        put(&p.min_hold_ledgers.to_be_bytes());
        put(&p.normal_rounds.to_be_bytes());
        put(&p.band_bps.to_be_bytes());
        put(&(self.rounds_len as u32).to_be_bytes());
        for r in self.rounds() {
            put(&r.price.to_be_bytes());
            put(&r.ts.to_be_bytes());
        }
        put(&(self.refs_len as u32).to_be_bytes());
        for (id, r) in self.ref_ids.iter().zip(self.refs()) {
            put(&id.to_be_bytes());
            put(&r.price.to_be_bytes());
            put(&r.ts.to_be_bytes());
            put(&r.max_age.to_be_bytes());
        }
        let bytes = Bytes::from_slice(e, &buf[..n]);
        e.crypto().sha256(&bytes).to_bytes()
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
        ref_ids: [0; MAX_REFS as usize],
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
    for (id, r) in (0..).zip(p.refs.iter()).take(MAX_REFS as usize) {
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
        ev.ref_ids[ev.refs_len] = id;
        ev.refs_len += 1;
    }
    ev
}
