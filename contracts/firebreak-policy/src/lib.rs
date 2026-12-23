//! Firebreak policy engine.
//!
//! The DAO writes one policy per (pool, asset). Anyone may call `trigger`,
//! which reads the evidence on-chain and opens an incident if the policy trips.
//! In Shadow mode that is all it does. In Active mode it also freezes the pool
//! through the guardian. Anyone may call `recover` once the evidence is normal.
//!
//! Two rules decide every doubtful case:
//! * No stranger may reopen a pool while the evidence that closed it stands.
//!   Where a safe recovery can't be shown, only the DAO may reopen it.
//! * A DAO decision ends Firebreak's claim on the pool.
//!
//! The rules are `firebreak_core::decide` and `recovered`. This contract only
//! reads, stores and calls the guardian. It has no upgrade function.
#![no_std]

mod evidence;
mod types;

pub use firebreak_core::Reason;
pub use types::*;

use evidence::Evidence;
use firebreak_core::{
    decide, lane_allows, math::deviation_bps, recovered, RecoveryCfg, Verdict, LEVEL_FROZEN,
    LEVEL_ON_ICE, MAX_RECORDS, MAX_REFS,
};
use soroban_sdk::{
    contract, contractclient, contractimpl, contracttype, Address, Env, IntoVal, TryFromVal, Val,
    Vec,
};

#[allow(clippy::too_many_arguments)] // generated
mod pool {
    soroban_sdk::contractimport!(file = "../../vendor/blend-v2/pool.wasm");
}

const DAY: u32 = 17_280;
const TTL_MIN: u32 = 29 * DAY;
const TTL_BUMP: u32 = 30 * DAY;
/// Most policies on one pool. The last recovery reads the evidence of all of them.
pub const MAX_POLICIES: u32 = 8;

/// The part of the guardian this contract calls.
#[contractclient(name = "GuardianClient")]
pub trait Guardian {
    fn policy_freeze(e: Env, pool: Address, level: u32) -> (u32, u32, u32);
    fn policy_restore(e: Env, pool: Address) -> u32;
    fn policy_release(e: Env, pool: Address);
    fn hold_id(e: Env, pool: Address) -> u32;
    fn is_ready(e: Env, pool: Address, engine: Address) -> bool;
}

#[contracttype]
enum Key {
    Dao,
    Guardian,
    /// Incidents opened so far. Ids start at 1.
    Count,
    Policy(Address, Address),
    Mode(Address, Address),
    /// Id of the open incident.
    Open(Address, Address),
    Incident(u32),
    /// Assets with a policy on a pool.
    Assets(Address),
}

fn load<V: TryFromVal<Env, Val>>(e: &Env, k: &Key) -> Option<V> {
    let v = e.storage().persistent().get(k)?;
    e.storage().persistent().extend_ttl(k, TTL_MIN, TTL_BUMP);
    Some(v)
}

fn save<V: IntoVal<Env, Val>>(e: &Env, k: &Key, v: &V) {
    e.storage().persistent().set(k, v);
    e.storage().persistent().extend_ttl(k, TTL_MIN, TTL_BUMP);
}

fn bump_instance(e: &Env) {
    e.storage().instance().extend_ttl(TTL_MIN, TTL_BUMP);
}

fn require_dao(e: &Env) {
    bump_instance(e);
    PolicyEngine::dao(e.clone()).require_auth();
}

fn guardian(e: &Env) -> GuardianClient<'_> {
    GuardianClient::new(e, &PolicyEngine::guardian(e.clone()))
}

/// Whether two sources are really one. Two agreeing references must be two
/// parties, so a SEP-40 contract counts once, whatever asset it is asked for.
fn same_source(a: &RefSource, b: &RefSource) -> bool {
    match (a, b) {
        (RefSource::Sep40(a, _), RefSource::Sep40(b, _)) => a == b,
        _ => a == b,
    }
}

/// The median becomes the baseline if it is within `r` = `ref_max_dev_bps` of a
/// reference, so it can sit that far below the true price. Seen from there, the
/// true price is r / (1 - r) away, and that must still be inside the band.
/// Otherwise one step down would lock an honest pool. Both sides carry one bps
/// more than configured because `deviation_bps` rounds down.
fn refs_fit_band(p: &Policy) -> bool {
    let (r, band) = (p.ref_max_dev_bps as u128, p.band_bps as u128);
    (r + 1) * (10_001 + band) <= (band + 1) * 10_000
}

fn valid(p: &Policy) -> bool {
    let repeated = |i: u32, r: &RefCfg| {
        let mut earlier = p.refs.iter().take(i as usize);
        earlier.any(|o| same_source(&o.source, &r.source))
    };
    let independent = |r: &RefCfg| !matches!(&r.source, RefSource::Sep40(a, _) if *a == p.feed);
    (1..=MAX_RECORDS).contains(&p.records)
        && (1..=p.records).contains(&p.min_history)
        && p.max_dev_bps > 0
        && p.max_age > 0
        && p.refs.len() <= MAX_REFS
        && p.refs.iter().all(|r| r.max_age > 0 && independent(&r))
        && !(0..).zip(p.refs.iter()).any(|(i, r)| repeated(i, &r))
        && p.ref_max_dev_bps > 0
        && (p.refs.is_empty() || refs_fit_band(p))
        && !(p.require_ref && p.refs.is_empty())
        && (p.level == LEVEL_ON_ICE || p.level == LEVEL_FROZEN)
        && p.min_hold_ledgers > 0
        && (1..=MAX_RECORDS + 1).contains(&p.normal_rounds)
        && (1..=p.max_dev_bps).contains(&p.band_bps)
}

fn judge(e: &Env, ev: &Evidence) -> Verdict {
    decide(e.ledger().timestamp(), ev.rounds(), ev.refs(), &ev.cfg)
}

/// `require_ref` is set and no reference is fresh. `decide` then says Ok at any price.
fn no_reference(p: &Policy, v: &Verdict) -> bool {
    p.require_ref && v.refs_used == 0
}

/// Whether the evidence was enough to call the price normal or not. Silence is
/// not a good price.
fn judged(p: &Policy, v: &Verdict) -> bool {
    v.tripped || (v.reason == Reason::Ok && !no_reference(p, v))
}

fn assets(e: &Env, pool: &Address) -> Vec<Address> {
    load(e, &Key::Assets(pool.clone())).unwrap_or_else(|| Vec::new(e))
}

fn close(e: &Env, incident: &mut Incident, outcome: Outcome) {
    incident.closed_ledger = e.ledger().sequence();
    incident.outcome = outcome;
    save(e, &Key::Incident(incident.id), incident);
    let (pool, asset) = (incident.pool.clone(), incident.asset.clone());
    let open = Key::Open(pool.clone(), asset.clone());
    e.storage().persistent().remove(&open);
    IncidentClosed {
        pool,
        asset,
        incident: incident.clone(),
    }
    .publish(e);
}

/// Closes an incident for the DAO. If a freeze still stands behind it, the DAO
/// takes that over, also when other incidents share it: nobody else may lift it
/// any more. A later freeze that belongs to other incidents is left alone.
///
/// The status stays, but backstop depositors can still lift level 2 and nothing
/// refreezes it now. For a freeze that lasts, the DAO sets status 4 first.
fn close_for_dao(e: &Env, incident: &mut Incident) {
    close(e, incident, Outcome::Resolved);
    if holds(e, incident) {
        guardian(e).policy_release(&incident.pool);
    }
}

/// Whether the DAO has left the freeze behind this incident alone. Panics if the
/// guardian can't be reached: a stranger can cause that by calling from deep
/// inside a call stack, and it must not pass for a DAO decision.
fn holds(e: &Env, incident: &Incident) -> bool {
    incident.hold != 0 && guardian(e).hold_id(&incident.pool) == incident.hold
}

#[contract]
pub struct PolicyEngine;

#[contractimpl]
impl PolicyEngine {
    /// Shadow mode never calls `guardian`, so it needs no authority over the pool.
    pub fn __constructor(e: Env, dao: Address, guardian: Address) {
        e.storage().instance().set(&Key::Dao, &dao);
        e.storage().instance().set(&Key::Guardian, &guardian);
        bump_instance(&e);
    }

    // ---- DAO

    /// Writes a policy. It always starts in Shadow, also when it replaces an
    /// Active one. An open incident is closed as if by `resolve`.
    pub fn set_policy(e: Env, pool: Address, asset: Address, policy: Policy) -> Result<(), Error> {
        require_dao(&e);
        if !valid(&policy) {
            return Err(Error::InvalidPolicy);
        }
        let mut assets = assets(&e, &pool);
        if !assets.contains(&asset) {
            if assets.len() == MAX_POLICIES {
                return Err(Error::TooManyPolicies);
            }
            assets.push_back(asset.clone());
            save(&e, &Key::Assets(pool.clone()), &assets);
        }
        if let Some(mut i) = Self::open_incident(e.clone(), pool.clone(), asset.clone()) {
            close_for_dao(&e, &mut i);
        }
        save(&e, &Key::Policy(pool.clone(), asset.clone()), &policy);
        save(&e, &Key::Mode(pool.clone(), asset.clone()), &Mode::Shadow);
        PolicySet {
            pool,
            asset,
            policy,
        }
        .publish(&e);
        Ok(())
    }

    /// Going Active fails unless a freeze would work right now and the feed and
    /// every reference give a usable price. Going back to Shadow closes an open
    /// Active incident as if by `resolve`.
    pub fn set_mode(e: Env, pool: Address, asset: Address, mode: Mode) -> Result<(), Error> {
        require_dao(&e);
        let policy = Self::policy(e.clone(), pool.clone(), asset.clone()).ok_or(Error::NoPolicy)?;
        match mode {
            Mode::Active => {
                let ready = guardian(&e).try_is_ready(&pool, &e.current_contract_address());
                if !matches!(ready, Ok(Ok(true))) {
                    return Err(Error::GuardianNotReady);
                }
                let ev = evidence::read(&e, &policy);
                let v = judge(&e, &ev);
                if !ev.complete || !judged(&policy, &v) || v.refs_used != policy.refs.len() {
                    return Err(Error::EvidenceUnusable);
                }
            }
            Mode::Shadow => match Self::open_incident(e.clone(), pool.clone(), asset.clone()) {
                Some(mut i) if i.mode == Mode::Active => close_for_dao(&e, &mut i),
                _ => {}
            },
        }
        save(&e, &Key::Mode(pool.clone(), asset.clone()), &mode);
        ModeSet { pool, asset, mode }.publish(&e);
        Ok(())
    }

    /// Closes an open incident as if by `resolve`.
    pub fn remove_policy(e: Env, pool: Address, asset: Address) {
        require_dao(&e);
        if let Some(mut i) = Self::open_incident(e.clone(), pool.clone(), asset.clone()) {
            close_for_dao(&e, &mut i);
        }
        let mut assets = assets(&e, &pool);
        if let Some(i) = assets.first_index_of(&asset) {
            assets.remove(i);
            save(&e, &Key::Assets(pool.clone()), &assets);
        }
        let s = e.storage().persistent();
        s.remove(&Key::Policy(pool.clone(), asset.clone()));
        s.remove(&Key::Mode(pool.clone(), asset.clone()));
        PolicyRemoved { pool, asset }.publish(&e);
    }

    /// Closes an incident by hand. The pool's status stays; the DAO changes it
    /// through the guardian. If the incident was Active, the freeze is the DAO's
    /// from now on, even while other incidents are open on the pool.
    pub fn resolve(e: Env, pool: Address, asset: Address) -> Result<Incident, Error> {
        require_dao(&e);
        let mut incident =
            Self::open_incident(e.clone(), pool, asset).ok_or(Error::NoOpenIncident)?;
        close_for_dao(&e, &mut incident);
        Ok(incident)
    }

    // ---- anyone

    /// What `trigger` would see now. Only `reason` 0 means the price is normal.
    pub fn check(e: Env, pool: Address, asset: Address) -> Result<Check, Error> {
        let p = Self::policy(e.clone(), pool, asset).ok_or(Error::NoPolicy)?;
        let v = judge(&e, &evidence::read(&e, &p));
        let unjudged = v.reason == Reason::Ok && no_reference(&p, &v);
        Ok(Check {
            tripped: v.tripped,
            reason: if unjudged {
                NO_REFERENCE
            } else {
                v.reason as u32
            },
            current: v.current,
            median: v.median,
            baseline: v.baseline,
            dev_bps: v.dev_bps,
            history: v.history,
            refs_used: v.refs_used,
            ref_dev_bps: v.ref_dev_bps,
        })
    }

    /// Opens an incident if the policy trips, and in Active mode freezes the
    /// pool.
    ///
    /// While an Active incident is open, its freeze is due whatever the price
    /// does: if anyone but the DAO got the pool out of it, this freezes it again
    /// under the same incident and baseline. If the DAO moved the pool, the old
    /// incident counts for nothing and the evidence is judged afresh.
    pub fn trigger(e: Env, pool: Address, asset: Address) -> Result<Incident, Error> {
        bump_instance(&e);
        let policy = Self::policy(e.clone(), pool.clone(), asset.clone()).ok_or(Error::NoPolicy)?;
        let mode = Self::mode(e.clone(), pool.clone(), asset.clone()).ok_or(Error::NoPolicy)?;
        let open = Self::open_incident(e.clone(), pool.clone(), asset.clone());
        let freeze = || match guardian(&e).try_policy_freeze(&pool, &policy.level) {
            Ok(Ok(change)) => Ok(change),
            _ => Err(Error::GuardianRejected),
        };

        if let Some(i) = open.as_ref().filter(|i| holds(&e, i)) {
            let (from_status, to_status, _) = freeze()?;
            if from_status == to_status {
                return Err(Error::AlreadyOpen);
            }
            IncidentRefrozen {
                pool: pool.clone(),
                asset,
                id: i.id,
                from_status,
                to_status,
            }
            .publish(&e);
            return Ok(i.clone());
        }

        let ev = evidence::read(&e, &policy);
        let v = judge(&e, &ev);
        if !judged(&policy, &v) {
            return Err(Error::EvidenceUnusable);
        }
        if !v.tripped {
            return Err(Error::NotTripped);
        }
        if mode == Mode::Shadow && open.is_some() {
            return Err(Error::AlreadyOpen);
        }
        let (prev_status, new_status, hold) = match mode {
            Mode::Shadow => {
                let status = pool::Client::new(&e, &pool).get_config().status;
                if lane_allows(status, policy.level) {
                    (status, policy.level, 0)
                } else {
                    (status, status, 0)
                }
            }
            Mode::Active => freeze()?,
        };
        if mode == Mode::Active && hold == 0 {
            return Err(Error::AlreadyFrozen);
        }
        if let Some(mut old) = open {
            close(&e, &mut old, Outcome::Superseded);
        }

        // `decide` takes the baseline from the references when they all contradict
        // the median. One reference, or two that differ, is too little to reopen on.
        let agrees =
            |price| deviation_bps(price, v.baseline).is_some_and(|d| d <= policy.ref_max_dev_bps);
        let dao_only = v.baseline != v.median
            && (v.refs_used < 2 || !ev.refs().iter().all(|r| agrees(r.price)));

        let id = Self::incident_count(e.clone()) + 1;
        e.storage().instance().set(&Key::Count, &id);
        let incident = Incident {
            id,
            pool: pool.clone(),
            asset: asset.clone(),
            mode,
            reason: v.reason,
            price: v.current,
            baseline: v.baseline,
            dev_bps: v.dev_bps,
            refs: v.refs_used,
            dao_only,
            hold,
            opened_ledger: e.ledger().sequence(),
            opened_ts: e.ledger().timestamp(),
            prev_status,
            new_status,
            closed_ledger: 0,
            outcome: Outcome::Open,
            evidence_hash: ev.fingerprint(&e, &policy),
        };
        save(&e, &Key::Incident(id), &incident);
        save(&e, &Key::Open(pool.clone(), asset.clone()), &id);
        IncidentOpened {
            pool: pool.clone(),
            asset,
            incident: incident.clone(),
        }
        .publish(&e);
        Ok(incident)
    }

    /// Closes the open incident if the evidence is normal again, measured from
    /// the baseline stored at the trip. Closing the last incident behind a
    /// freeze also undoes the freeze, unless another Active policy on the pool
    /// trips or can't be judged.
    ///
    /// If the DAO has moved the pool since the trip, this only tidies up: the
    /// incident closes as resolved and the pool is left alone.
    pub fn recover(e: Env, pool: Address, asset: Address) -> Result<Incident, Error> {
        bump_instance(&e);
        let mut incident = Self::open_incident(e.clone(), pool.clone(), asset.clone())
            .ok_or(Error::NoOpenIncident)?;
        if incident.mode == Mode::Active && !holds(&e, &incident) {
            close(&e, &mut incident, Outcome::Resolved);
            return Ok(incident);
        }
        let p = Self::policy(e.clone(), pool.clone(), asset.clone()).ok_or(Error::NoPolicy)?;
        if incident.dao_only {
            return Err(Error::DaoOnly);
        }
        if e.ledger().sequence() < incident.opened_ledger.saturating_add(p.min_hold_ledgers) {
            return Err(Error::HoldNotElapsed);
        }
        let ev = evidence::read(&e, &p);
        if !ev.complete {
            return Err(Error::EvidenceUnusable);
        }
        let rec = RecoveryCfg {
            normal_rounds: p.normal_rounds,
            band_bps: p.band_bps,
        };
        let (now, baseline) = (e.ledger().timestamp(), incident.baseline);
        if !recovered(now, ev.rounds(), ev.refs(), baseline, &rec, &ev.cfg) {
            return Err(Error::NotRecovered);
        }
        close(&e, &mut incident, Outcome::Recovered);
        if incident.mode == Mode::Active {
            Self::reopen(&e, &incident)?;
        }
        Ok(incident)
    }

    // ---- views

    pub fn dao(e: Env) -> Address {
        e.storage().instance().get(&Key::Dao).unwrap()
    }

    pub fn guardian(e: Env) -> Address {
        e.storage().instance().get(&Key::Guardian).unwrap()
    }

    pub fn policy(e: Env, pool: Address, asset: Address) -> Option<Policy> {
        load(&e, &Key::Policy(pool, asset))
    }

    pub fn mode(e: Env, pool: Address, asset: Address) -> Option<Mode> {
        load(&e, &Key::Mode(pool, asset))
    }

    pub fn incident(e: Env, id: u32) -> Option<Incident> {
        load(&e, &Key::Incident(id))
    }

    pub fn open_incident(e: Env, pool: Address, asset: Address) -> Option<Incident> {
        let id = load(&e, &Key::Open(pool, asset))?;
        load(&e, &Key::Incident(id))
    }

    /// Assets with a policy on `pool`, at most 8.
    pub fn assets(e: Env, pool: Address) -> Vec<Address> {
        assets(&e, &pool)
    }

    /// Ids run from 1 to this.
    pub fn incident_count(e: Env) -> u32 {
        e.storage().instance().get(&Key::Count).unwrap_or(0)
    }
}

impl PolicyEngine {
    /// Undoes the freeze behind a closed incident if nothing else needs it.
    fn reopen(e: &Env, closed: &Incident) -> Result<(), Error> {
        let pool = &closed.pool;
        let assets = assets(e, pool);
        let shares_freeze = |asset| {
            Self::open_incident(e.clone(), pool.clone(), asset)
                .is_some_and(|i| i.hold == closed.hold)
        };
        if assets.iter().any(shares_freeze) {
            return Ok(());
        }
        for asset in assets.iter().filter(|a| *a != closed.asset) {
            let (pool, asset) = (pool.clone(), asset.clone());
            if Self::mode(e.clone(), pool.clone(), asset.clone()) != Some(Mode::Active) {
                continue;
            }
            let p = Self::policy(e.clone(), pool, asset).ok_or(Error::NoPolicy)?;
            let ev = evidence::read(e, &p);
            if !ev.complete {
                return Err(Error::EvidenceUnusable);
            }
            let v = judge(e, &ev);
            if v.tripped {
                return Err(Error::OtherAssetTripping);
            }
            if !judged(&p, &v) {
                return Err(Error::EvidenceUnusable);
            }
        }
        match guardian(e).try_policy_restore(pool) {
            Ok(Ok(_)) => Ok(()),
            _ => Err(Error::GuardianRejected),
        }
    }
}

#[cfg(test)]
mod test;
