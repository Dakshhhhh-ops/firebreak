//! Firebreak guardian account: the P27 (CAP-71 delegated auth) variant for
//! pools whose admin is a multisig or passkey DAO.
//!
//! The account itself is the pool admin. It has two ways to authorize:
//!
//! * **DAO scope (`__check_auth`).** The DAO's existing signer contracts or
//!   accounts are attached to the auth entry as delegated signers. The
//!   account checks each one against its registered signer set (the host
//!   does not sanitize them), requires `threshold` distinct signers, and then
//!   calls `delegate_auth` for each. The DAO then calls the pool directly
//!   (`set_status`, `accept_admin`, `propose_admin`, ...) with this account as
//!   the admin, and changes this account's own config the same way.
//! * **Keeper lane (`emergency_freeze`).** A k-of-n keeper quorum makes the
//!   account call `pool.set_status(2|4)` as the direct invoker, so no
//!   `__check_auth` is involved. Same lane rules as `firebreak-guardian`.
//!
//! The proxy (`firebreak-guardian`) is the core path; a soroban-governor is a
//! contract, not a signer, so it can't use this variant.
#![no_std]

use firebreak_core::{
    check_level, check_quorum_set, lane_allows, tally_vote, ConfigChanged, Error, Freeze, Outcome,
    Tally, Vote,
};
use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    contract, contractimpl, contracttype,
    crypto::Hash,
    symbol_short, Address, Env, Vec,
};

pub mod pool {
    soroban_sdk::contractimport!(file = "../../vendor/blend-v2/pool.wasm");
}

const DAY: u32 = 17_280;
const BUMP_THRESHOLD: u32 = 29 * DAY;
const BUMP_TO: u32 = 30 * DAY;

#[contracttype]
enum Key {
    Signers,
    Threshold,
    Keepers,
    Quorum,
    Window,
    Target(Address),
    /// (pool, level)
    Votes(Address, u32),
}

#[contract]
pub struct GuardianAccount;

fn bump(e: &Env) {
    e.storage().instance().extend_ttl(BUMP_THRESHOLD, BUMP_TO);
}

fn require_self(e: &Env) {
    bump(e);
    e.current_contract_address().require_auth();
}

#[contractimpl]
impl GuardianAccount {
    pub fn __constructor(
        e: Env,
        dao_signers: Vec<Address>,
        dao_threshold: u32,
        keepers: Vec<Address>,
        quorum: u32,
        vote_window_ledgers: u32,
    ) -> Result<(), Error> {
        check_quorum_set(&dao_signers, dao_threshold)?;
        check_quorum_set(&keepers, quorum)?;
        if vote_window_ledgers == 0 || vote_window_ledgers > BUMP_TO {
            return Err(Error::InvalidConfig);
        }
        let s = e.storage().instance();
        s.set(&Key::Signers, &dao_signers);
        s.set(&Key::Threshold, &dao_threshold);
        s.set(&Key::Keepers, &keepers);
        s.set(&Key::Quorum, &quorum);
        s.set(&Key::Window, &vote_window_ledgers);
        bump(&e);
        Ok(())
    }

    // ---- DAO scope (authorized through __check_auth)

    pub fn set_target(e: Env, pool: Address, enabled: bool) {
        require_self(&e);
        let k = Key::Target(pool);
        if enabled {
            e.storage().persistent().set(&k, &true);
            e.storage().persistent().extend_ttl(&k, BUMP_THRESHOLD, BUMP_TO);
        } else {
            e.storage().persistent().remove(&k);
        }
        ConfigChanged {
            what: symbol_short!("target"),
        }
        .publish(&e);
    }

    pub fn set_keepers(e: Env, keepers: Vec<Address>, quorum: u32) -> Result<(), Error> {
        require_self(&e);
        check_quorum_set(&keepers, quorum)?;
        e.storage().instance().set(&Key::Keepers, &keepers);
        e.storage().instance().set(&Key::Quorum, &quorum);
        ConfigChanged {
            what: symbol_short!("keepers"),
        }
        .publish(&e);
        Ok(())
    }

    pub fn set_signers(e: Env, dao_signers: Vec<Address>, dao_threshold: u32) -> Result<(), Error> {
        require_self(&e);
        check_quorum_set(&dao_signers, dao_threshold)?;
        e.storage().instance().set(&Key::Signers, &dao_signers);
        e.storage().instance().set(&Key::Threshold, &dao_threshold);
        ConfigChanged {
            what: symbol_short!("signers"),
        }
        .publish(&e);
        Ok(())
    }

    // ---- keeper lane

    pub fn emergency_freeze(e: Env, keeper: Address, pool: Address, level: u32) -> Result<Outcome, Error> {
        bump(&e);
        keeper.require_auth();
        let keepers: Vec<Address> = e.storage().instance().get(&Key::Keepers).unwrap();
        if !keepers.contains(&keeper) {
            return Err(Error::NotKeeper);
        }
        check_level(level)?;
        if !e.storage().persistent().has(&Key::Target(pool.clone())) {
            return Err(Error::UnknownTarget);
        }
        let c = pool::Client::new(&e, &pool);
        let from = c.get_config().status;
        if !lane_allows(from, level) {
            return Err(Error::NotEscalation);
        }
        let k = Key::Votes(pool.clone(), level);
        let window: u32 = e.storage().instance().get(&Key::Window).unwrap();
        let t: Tally = tally_vote(&e, e.storage().temporary().get(&k), &keeper, e.ledger().sequence(), window)?;
        let n = t.voters.len();
        Vote {
            target: pool.clone(),
            action: symbol_short!("freeze"),
            keeper,
            votes: n,
        }
        .publish(&e);
        let quorum: u32 = e.storage().instance().get(&Key::Quorum).unwrap();
        if n < quorum {
            e.storage().temporary().set(&k, &t);
            e.storage().temporary().extend_ttl(&k, window, window);
            return Ok(Outcome::Voted(n));
        }
        e.storage().temporary().remove(&k);
        match c.try_set_status(&level) {
            Ok(Ok(())) => {}
            _ => return Err(Error::PoolRejected),
        }
        if c.get_config().status != level {
            return Err(Error::StatusReadbackMismatch);
        }
        Freeze {
            target: pool,
            lane: symbol_short!("keeper"),
            from_status: from,
            to_status: level,
        }
        .publish(&e);
        Ok(Outcome::Executed)
    }

    // ---- views

    pub fn get_signers(e: Env) -> (Vec<Address>, u32) {
        let s = e.storage().instance();
        (s.get(&Key::Signers).unwrap(), s.get(&Key::Threshold).unwrap())
    }
    pub fn get_keepers(e: Env) -> (Vec<Address>, u32) {
        let s = e.storage().instance();
        (s.get(&Key::Keepers).unwrap(), s.get(&Key::Quorum).unwrap())
    }
    pub fn is_target(e: Env, pool: Address) -> bool {
        e.storage().persistent().has(&Key::Target(pool))
    }
}

#[contractimpl]
impl CustomAccountInterface for GuardianAccount {
    /// The account verifies no signature itself; the delegated signers do.
    type Signature = ();
    type Error = Error;

    fn __check_auth(
        e: Env,
        _signature_payload: Hash<32>,
        _signatures: (),
        auth_contexts: Vec<Context>,
    ) -> Result<(), Error> {
        // Contract calls only: the DAO scope never deploys contracts as this account.
        for c in auth_contexts.iter() {
            if !matches!(c, Context::Contract(_)) {
                return Err(Error::ContextNotAllowed);
            }
        }
        let delegates = e.custom_account().get_delegated_signers();
        if delegates.is_empty() {
            return Err(Error::NoDelegates);
        }
        // Delegated signers are unsanitized input: every one must be registered,
        // and only distinct ones count toward the threshold.
        let signers: Vec<Address> = e.storage().instance().get(&Key::Signers).unwrap();
        let threshold: u32 = e.storage().instance().get(&Key::Threshold).unwrap();
        let mut distinct: Vec<Address> = Vec::new(&e);
        for d in delegates.iter() {
            if !signers.contains(&d) {
                return Err(Error::UnknownDelegate);
            }
            if !distinct.contains(&d) {
                distinct.push_back(d);
            }
        }
        if distinct.len() < threshold {
            return Err(Error::BelowThreshold);
        }
        for d in distinct.iter() {
            e.custom_account().delegate_auth(&d);
        }
        Ok(())
    }
}

#[cfg(test)]
mod test;
