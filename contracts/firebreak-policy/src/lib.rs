//! Firebreak policy engine.
//!
//! The DAO writes one policy per (pool, asset). Anyone may call `trigger`,
//! which reads the evidence on-chain and opens an incident if the policy trips.
//! In Shadow mode that is all it does. In Active mode it also freezes the pool
//! through the guardian. Anyone may call `recover` once the evidence is normal.
//!
//! The rules are `firebreak_core::decide` and `recovered`. This contract only
//! reads, stores and calls the guardian. It has no upgrade function.
#![no_std]

mod evidence;
mod types;

pub use firebreak_core::{Reason, Verdict};
pub use types::*;

use firebreak_core::{
    decide, lane_allows, recovered, RecoveryCfg, LEVEL_FROZEN, LEVEL_ON_ICE, MAX_RECORDS, MAX_REFS,
};
use soroban_sdk::{
    contract, contractclient, contractimpl, contracttype, Address, Env, IntoVal, TryFromVal, Val,
};

#[allow(clippy::too_many_arguments)] // generated
mod pool {
    soroban_sdk::contractimport!(file = "../../vendor/blend-v2/pool.wasm");
}

const DAY: u32 = 17_280;
const TTL_MIN: u32 = 29 * DAY;
const TTL_BUMP: u32 = 30 * DAY;

/// The part of the guardian this contract calls.
#[contractclient(name = "GuardianClient")]
pub trait Guardian {
    fn policy_freeze(e: Env, pool: Address, level: u32) -> (u32, u32);
    fn policy_restore(e: Env, pool: Address) -> u32;
    fn policy_release(e: Env, pool: Address);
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
    Open(Address, Address),
    Incident(u32),
    /// Open Active incidents on a pool.
    ActiveOpen(Address),
}

/// An open incident keeps the policy it opened under. A later policy change
/// can then neither block its recovery nor loosen it.
#[contracttype]
struct Open {
    id: u32,
    policy: Policy,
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

fn valid(p: &Policy) -> bool {
    let independent = |r: &RefCfg| !matches!(&r.source, RefSource::Sep40(a, _) if *a == p.feed);
    (1..=MAX_RECORDS).contains(&p.records)
        && (1..=p.records).contains(&p.min_history)
        && p.max_dev_bps > 0
        && p.max_age > 0
        && p.refs.len() <= MAX_REFS
        && p.refs.iter().all(|r| r.max_age > 0 && independent(&r))
        && p.ref_max_dev_bps > 0
        && !(p.require_ref && p.refs.is_empty())
        && (p.level == LEVEL_ON_ICE || p.level == LEVEL_FROZEN)
        && p.min_hold_ledgers > 0
        && (1..=MAX_RECORDS + 1).contains(&p.normal_rounds)
        && (1..=p.max_dev_bps).contains(&p.band_bps)
}

fn verdict(e: &Env, p: &Policy) -> Verdict {
    let ev = evidence::read(e, p);
    decide(e.ledger().timestamp(), ev.rounds(), ev.refs(), &ev.cfg)
}

fn load_open(e: &Env, pool: &Address, asset: &Address) -> Option<(Open, Incident)> {
    let open: Open = load(e, &Key::Open(pool.clone(), asset.clone()))?;
    let incident = load(e, &Key::Incident(open.id))?;
    Some((open, incident))
}

/// Closes an incident. Returns true if it was the pool's last open Active one.
fn close(e: &Env, incident: &mut Incident, outcome: Outcome) -> bool {
    incident.closed_ledger = e.ledger().sequence();
    incident.outcome = outcome;
    save(e, &Key::Incident(incident.id), incident);
    let (pool, asset) = (incident.pool.clone(), incident.asset.clone());
    let open = Key::Open(pool.clone(), asset.clone());
    e.storage().persistent().remove(&open);
    IncidentClosed {
        pool: pool.clone(),
        asset,
        incident: incident.clone(),
    }
    .publish(e);
    if incident.mode == Mode::Shadow {
        return false;
    }
    let k = Key::ActiveOpen(pool);
    let left = load::<u32>(e, &k).unwrap_or(1) - 1;
    if left == 0 {
        e.storage().persistent().remove(&k);
    } else {
        save(e, &k, &left);
    }
    left == 0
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
    /// Active one. An open incident keeps the policy it opened under.
    pub fn set_policy(e: Env, pool: Address, asset: Address, policy: Policy) -> Result<(), Error> {
        require_dao(&e);
        if !valid(&policy) {
            return Err(Error::InvalidPolicy);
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

    /// Promotion to Active fails unless a freeze would work right now.
    pub fn set_mode(e: Env, pool: Address, asset: Address, mode: Mode) -> Result<(), Error> {
        require_dao(&e);
        if Self::policy(e.clone(), pool.clone(), asset.clone()).is_none() {
            return Err(Error::NoPolicy);
        }
        if mode == Mode::Active {
            let ready = guardian(&e).try_is_ready(&pool, &e.current_contract_address());
            if !matches!(ready, Ok(Ok(true))) {
                return Err(Error::GuardianNotReady);
            }
        }
        save(&e, &Key::Mode(pool.clone(), asset.clone()), &mode);
        ModeSet { pool, asset, mode }.publish(&e);
        Ok(())
    }

    /// An open incident stays open and can still recover.
    pub fn remove_policy(e: Env, pool: Address, asset: Address) {
        require_dao(&e);
        let s = e.storage().persistent();
        s.remove(&Key::Policy(pool.clone(), asset.clone()));
        s.remove(&Key::Mode(pool.clone(), asset.clone()));
        PolicyRemoved { pool, asset }.publish(&e);
    }

    /// Closes an incident by hand. The pool's status stays; the DAO changes it
    /// through the guardian. If this was the pool's last Active incident, the
    /// freeze becomes the DAO's and no later recovery can lift it.
    pub fn resolve(e: Env, pool: Address, asset: Address) -> Result<Incident, Error> {
        require_dao(&e);
        let (_, mut incident) = load_open(&e, &pool, &asset).ok_or(Error::NoOpenIncident)?;
        if close(&e, &mut incident, Outcome::Resolved) {
            // Fails if the guardian dropped this engine, which also ends the
            // engine's right to lift the freeze.
            let _ = guardian(&e).try_policy_release(&pool);
        }
        Ok(incident)
    }

    // ---- anyone

    /// What `trigger` would see now.
    pub fn check(e: Env, pool: Address, asset: Address) -> Result<Verdict, Error> {
        let p = Self::policy(e.clone(), pool, asset).ok_or(Error::NoPolicy)?;
        Ok(verdict(&e, &p))
    }

    /// Opens an incident if the policy trips, and in Active mode freezes the
    /// pool. If an Active incident is already open but the pool is no longer
    /// frozen, it freezes again under the same incident and baseline.
    pub fn trigger(e: Env, pool: Address, asset: Address) -> Result<Incident, Error> {
        bump_instance(&e);
        let policy = Self::policy(e.clone(), pool.clone(), asset.clone()).ok_or(Error::NoPolicy)?;
        let mode = Self::mode(e.clone(), pool.clone(), asset.clone()).ok_or(Error::NoPolicy)?;
        let v = verdict(&e, &policy);
        if !v.tripped {
            return Err(Error::NotTripped);
        }
        let open = Self::open_incident(e.clone(), pool.clone(), asset.clone());
        if mode == Mode::Shadow && open.is_some() {
            return Err(Error::AlreadyOpen);
        }

        let (prev_status, new_status) = match mode {
            Mode::Shadow => {
                let status = pool::Client::new(&e, &pool).get_config().status;
                if lane_allows(status, policy.level) {
                    (status, policy.level)
                } else {
                    (status, status)
                }
            }
            Mode::Active => match guardian(&e).try_policy_freeze(&pool, &policy.level) {
                Ok(Ok(change)) => change,
                _ => return Err(Error::GuardianRejected),
            },
        };

        match open {
            Some(active) if active.mode == Mode::Active => {
                if prev_status == new_status {
                    return Err(Error::AlreadyOpen);
                }
                IncidentRefrozen {
                    pool,
                    asset,
                    id: active.id,
                    from_status: prev_status,
                    to_status: new_status,
                }
                .publish(&e);
                return Ok(active);
            }
            Some(mut shadow) => {
                close(&e, &mut shadow, Outcome::Superseded);
            }
            None => {}
        }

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
            opened_ledger: e.ledger().sequence(),
            opened_ts: e.ledger().timestamp(),
            prev_status,
            new_status,
            closed_ledger: 0,
            outcome: Outcome::Open,
        };
        save(&e, &Key::Incident(id), &incident);
        let open_key = Key::Open(pool.clone(), asset.clone());
        save(&e, &open_key, &Open { id, policy });
        if mode == Mode::Active {
            let k = Key::ActiveOpen(pool.clone());
            save(&e, &k, &(load::<u32>(&e, &k).unwrap_or(0) + 1));
        }
        IncidentOpened {
            pool,
            asset,
            incident: incident.clone(),
        }
        .publish(&e);
        Ok(incident)
    }

    /// Closes the open incident if the evidence is normal again, judged by the
    /// policy and baseline stored at the trip. Closing the pool's last Active
    /// incident also undoes the freeze.
    pub fn recover(e: Env, pool: Address, asset: Address) -> Result<Incident, Error> {
        bump_instance(&e);
        let (open, mut incident) = load_open(&e, &pool, &asset).ok_or(Error::NoOpenIncident)?;
        let p = open.policy;
        if e.ledger().sequence() < incident.opened_ledger.saturating_add(p.min_hold_ledgers) {
            return Err(Error::HoldNotElapsed);
        }
        let ev = evidence::read(&e, &p);
        let rec = RecoveryCfg {
            normal_rounds: p.normal_rounds,
            band_bps: p.band_bps,
        };
        let (now, baseline) = (e.ledger().timestamp(), incident.baseline);
        if !recovered(now, ev.rounds(), ev.refs(), baseline, &rec, &ev.cfg) {
            return Err(Error::NotRecovered);
        }
        if close(&e, &mut incident, Outcome::Recovered)
            && !matches!(guardian(&e).try_policy_restore(&pool), Ok(Ok(_)))
        {
            return Err(Error::GuardianRejected);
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
        load_open(&e, &pool, &asset).map(|(_, i)| i)
    }

    /// Ids run from 1 to this.
    pub fn incident_count(e: Env) -> u32 {
        e.storage().instance().get(&Key::Count).unwrap_or(0)
    }
}

#[cfg(test)]
mod test;
