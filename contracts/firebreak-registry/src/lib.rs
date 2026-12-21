//! Firebreak registry: a public, trustless coverage record per pool or vault.
//!
//! `attest_coverage` can be called by anyone. It reads the target's on-chain
//! admin itself (`get_admin()` on a Blend v2 pool, `get_emergency_manager()`
//! on a DeFindex vault) and records `Covered` only if that address is a
//! contract that lists the target, with the same kind, in its `get_target`
//! view. Whether that contract really is the published Firebreak guardian
//! WASM is checked off-chain by `make census` (wasm hash), not here.
//!
//! `AdminLocked` (an admin that appears unable to sign, e.g. a classic account
//! with master weight 0 and no signers) can't be detected on-chain. Only the
//! registry DAO can record it, with the hash of the off-chain evidence.
#![no_std]

use firebreak_core::{Coverage, CoverageRecorded, Error, GuardianViewClient, TargetKind};
use soroban_sdk::{contract, contractimpl, contracttype, Address, BytesN, Env, Vec};

pub mod pool {
    soroban_sdk::contractimport!(file = "../../vendor/blend-v2/pool.wasm");
}
pub mod vault {
    soroban_sdk::contractimport!(file = "../../vendor/defindex/vault.wasm");
}

const DAY: u32 = 17_280;
const BUMP_THRESHOLD: u32 = 29 * DAY;
const BUMP_TO: u32 = 30 * DAY;

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Record {
    pub kind: TargetKind,
    pub coverage: Coverage,
    /// The admin / emergency manager read on-chain at `ledger`.
    pub admin_seen: Address,
    pub ledger: u32,
    /// Only set for `AdminLocked`: sha256 of the off-chain evidence bundle.
    pub evidence_hash: Option<BytesN<32>>,
}

#[contracttype]
enum Key {
    Dao,
    Targets,
    Record(Address),
}

#[contract]
pub struct Registry;

fn bump(e: &Env) {
    e.storage().instance().extend_ttl(BUMP_THRESHOLD, BUMP_TO);
}

fn read_admin(e: &Env, target: &Address, kind: TargetKind) -> Result<Address, Error> {
    match kind {
        TargetKind::BlendPool => match pool::Client::new(e, target).try_get_admin() {
            Ok(Ok(a)) => Ok(a),
            _ => Err(Error::CoverageReadFailed),
        },
        TargetKind::DefindexVault => {
            match vault::Client::new(e, target).try_get_emergency_manager() {
                Ok(Ok(Ok(a))) => Ok(a),
                _ => Err(Error::CoverageReadFailed),
            }
        }
    }
}

fn store(e: &Env, target: &Address, r: &Record) {
    let k = Key::Record(target.clone());
    if !e.storage().persistent().has(&k) {
        let mut ts: Vec<Address> = e
            .storage()
            .instance()
            .get(&Key::Targets)
            .unwrap_or(Vec::new(e));
        ts.push_back(target.clone());
        e.storage().instance().set(&Key::Targets, &ts);
    }
    e.storage().persistent().set(&k, r);
    e.storage().persistent().extend_ttl(&k, BUMP_THRESHOLD, BUMP_TO);
    CoverageRecorded {
        target: target.clone(),
        coverage: r.coverage,
        admin_seen: r.admin_seen.clone(),
    }
    .publish(e);
}

#[contractimpl]
impl Registry {
    /// `dao` may only record `AdminLocked` evidence. It cannot mark anything Covered.
    pub fn __constructor(e: Env, dao: Address) {
        e.storage().instance().set(&Key::Dao, &dao);
        bump(&e);
    }

    /// Anyone. Reads the admin on-chain and records Covered / NotCovered.
    /// A previous `AdminLocked` record stays locked while the admin is unchanged.
    pub fn attest_coverage(e: Env, target: Address, kind: TargetKind) -> Result<Coverage, Error> {
        bump(&e);
        let admin = read_admin(&e, &target, kind)?;
        let lists_target = matches!(
            GuardianViewClient::new(&e, &admin).try_get_target(&target),
            Ok(Ok(Some(k))) if k == kind
        );
        let prev: Option<Record> = e.storage().persistent().get(&Key::Record(target.clone()));
        let (coverage, evidence_hash) = match prev {
            _ if lists_target => (Coverage::Covered, None),
            Some(p) if p.coverage == Coverage::AdminLocked && p.admin_seen == admin => {
                (Coverage::AdminLocked, p.evidence_hash)
            }
            _ => (Coverage::NotCovered, None),
        };
        store(
            &e,
            &target,
            &Record {
                kind,
                coverage,
                admin_seen: admin,
                ledger: e.ledger().sequence(),
                evidence_hash,
            },
        );
        Ok(coverage)
    }

    /// DAO only. Labels `target` AdminLocked with the hash of off-chain evidence.
    /// The admin is still read on-chain; a target whose admin lists it is refused.
    pub fn set_admin_locked(
        e: Env,
        target: Address,
        kind: TargetKind,
        evidence_hash: BytesN<32>,
    ) -> Result<(), Error> {
        bump(&e);
        let dao: Address = e.storage().instance().get(&Key::Dao).unwrap();
        dao.require_auth();
        let admin = read_admin(&e, &target, kind)?;
        if matches!(
            GuardianViewClient::new(&e, &admin).try_get_target(&target),
            Ok(Ok(Some(_)))
        ) {
            return Err(Error::InvalidConfig);
        }
        store(
            &e,
            &target,
            &Record {
                kind,
                coverage: Coverage::AdminLocked,
                admin_seen: admin,
                ledger: e.ledger().sequence(),
                evidence_hash: Some(evidence_hash),
            },
        );
        Ok(())
    }

    pub fn get(e: Env, target: Address) -> Option<Record> {
        e.storage().persistent().get(&Key::Record(target))
    }

    /// Targets with a record, in first-attested order.
    pub fn list(e: Env, from: u32, limit: u32) -> Vec<Address> {
        let ts: Vec<Address> = e
            .storage()
            .instance()
            .get(&Key::Targets)
            .unwrap_or(Vec::new(&e));
        let end = from.saturating_add(limit).min(ts.len());
        if from >= end {
            return Vec::new(&e);
        }
        ts.slice(from..end)
    }
}

#[cfg(test)]
mod test;
