//! Firebreak guardian: the admin of one or more Blend v2 pools.
//!
//! * **DAO lane.** One typed wrapper for each Blend v2 admin function. Each
//!   needs the DAO's auth and passes its arguments through unchanged. There is
//!   no generic call and no upgrade function. `return_admin` is the way out.
//! * **Policy lane.** The configured engine may set status 2 or 4, and may
//!   undo a freeze it made. It can never lower severity otherwise.
//!
//! A freeze made by the policy lane is a numbered [`Hold`]. Any DAO action on a
//! pool's status, admin or registration, and any change of engine, ends the
//! hold for good. The lane can then no longer lift that freeze.
//!
//! A pool's admin can also be a "pool-status-admin" contract that this contract
//! owns. The DAO then sets a route, and every status write for that pool goes
//! through it. Its `renounce_ownership` has no wrapper: it would leave its
//! pools without anyone who can set their status.
#![no_std]

use firebreak_core::{lane_allows, LEVEL_FROZEN, LEVEL_ON_ICE, LEVEL_UNSTABLE};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, Address,
    Env, Executable, Symbol, Vec,
};

/// Client and types from the deployed Blend v2 pool WASM (see vendor/README.md).
#[allow(clippy::too_many_arguments)] // generated
pub mod pool {
    soroban_sdk::contractimport!(file = "../../vendor/blend-v2/pool.wasm");
}

/// Client from the deployed pool-status-admin WASM (see vendor/README.md).
pub mod status_admin {
    soroban_sdk::contractimport!(file = "../../vendor/pool-status-admin/pool_status_admin.wasm");
}

/// Code hash of the only status-admin this contract works with: the vendored one.
/// It has no upgrade function, so a contract deployed with this hash keeps it.
///
/// One that borrows its code through an executable reference (CAP-85) matches
/// too, until the owner of the reference swaps it. The network resolves the
/// reference before it answers, so no contract can tell the two apart. The
/// ledger entry can: see "Borrowed code" in docs/handoff/contracts.md.
const STATUS_ADMIN_HASH: [u8; 32] = [
    0x3d, 0xcd, 0x91, 0x3e, 0x45, 0x83, 0xeb, 0x1b, 0xf5, 0xcf, 0x5d, 0xc0, 0xde, 0x19, 0x7c, 0x5a,
    0x77, 0xd9, 0x44, 0x05, 0x7c, 0xc7, 0xb4, 0xd7, 0xfa, 0xf0, 0x37, 0x9c, 0x2c, 0xb1, 0xb3, 0x48,
];

const DAY: u32 = 17_280;
const TTL_MIN: u32 = 29 * DAY;
const TTL_BUMP: u32 = 30 * DAY;
/// Blend's own frozen status. Unlike 4, the backstop can lift it.
const BACKSTOP_FROZEN: u32 = 5;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    /// The DAO has not opened the policy lane for this pool.
    UnknownTarget = 1,
    /// A freeze level other than 2 or 4.
    LevelNotAllowed = 2,
    /// Level 3 was requested. Anyone can undo it with `update_status()`.
    UnstableLevel = 3,
    /// No policy engine is configured.
    PolicyLaneDisabled = 4,
    /// The pool did not report the status that was just set.
    StatusReadbackMismatch = 5,
    /// The pool refused the status change.
    PoolRejected = 6,
    /// Not the vendored status-admin code. Another contract might take this one
    /// as its owner and have no way to give the ownership back.
    UnknownStatusAdmin = 7,
    /// The status-admin does not belong to this guardian's DAO right now.
    WrongOwner = 8,
}

/// A freeze the policy lane made and may still undo.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Hold {
    /// Counts up across all pools. Never reused.
    pub id: u32,
    /// Pool status before the first freeze under this hold.
    pub prev_status: u32,
    /// Status the lane set.
    pub set_status: u32,
}

#[contracttype]
enum Key {
    Dao,
    Engine,
    /// Id of the newest hold.
    LastHold,
    /// Holds up to this id ended when the engine changed.
    EndedHolds,
    Target(Address),
    Hold(Address),
    /// The status-admin that a pool's status writes go through.
    StatusAdmin(Address),
    /// Holds up to this id ended on every pool behind this status-admin, when
    /// its ownership changed hands.
    EndedBehind(Address),
}

/// The DAO called a wrapper. `func` is the wrapper's name. `pool` is the
/// status-admin for the two wrappers that change who owns one.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DaoCall {
    #[topic]
    pub pool: Address,
    #[topic]
    pub func: Symbol,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct EngineSet {
    pub engine: Option<Address>,
}

/// The policy lane raised a pool's status.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Freeze {
    #[topic]
    pub pool: Address,
    pub from_status: u32,
    pub to_status: u32,
}

/// The policy lane undid its own freeze.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Restore {
    #[topic]
    pub pool: Address,
    pub from_status: u32,
    pub to_status: u32,
}

fn bump_instance(e: &Env) {
    e.storage().instance().extend_ttl(TTL_MIN, TTL_BUMP);
}

fn require_dao(e: &Env) {
    bump_instance(e);
    Guardian::dao(e.clone()).require_auth();
}

/// An engine contract satisfies this only by being the direct invoker.
fn require_engine(e: &Env) -> Result<Address, Error> {
    bump_instance(e);
    let engine = Guardian::policy_engine(e.clone()).ok_or(Error::PolicyLaneDisabled)?;
    engine.require_auth();
    Ok(engine)
}

fn drop_hold(e: &Env, pool: &Address) {
    e.storage().persistent().remove(&Key::Hold(pool.clone()));
}

fn last_hold(e: &Env) -> u32 {
    e.storage().instance().get(&Key::LastHold).unwrap_or(0)
}

fn dao_call(e: &Env, pool: Address, func: &str) {
    let func = Symbol::new(e, func);
    DaoCall { pool, func }.publish(e);
}

fn status(c: &pool::Client) -> u32 {
    c.get_config().status
}

/// The contract that status writes for `pool` go through, if not the pool itself.
fn route<'a>(e: &Env, pool: &Address) -> Option<status_admin::Client<'a>> {
    let via = Guardian::status_admin(e.clone(), pool.clone())?;
    let k = Key::StatusAdmin(pool.clone());
    e.storage().persistent().extend_ttl(&k, TTL_MIN, TTL_BUMP);
    Some(status_admin::Client::new(e, &via))
}

fn require_known_code(e: &Env, status_admin: &Address) {
    match status_admin.executable() {
        Some(Executable::Wasm(hash)) if hash.to_array() == STATUS_ADMIN_HASH => {}
        _ => panic_with_error!(e, Error::UnknownStatusAdmin),
    }
}

/// Leaves every freeze made so far behind `status_admin` to the DAO.
fn end_holds_behind(e: &Env, status_admin: &Address) {
    let k = Key::EndedBehind(status_admin.clone());
    e.storage().persistent().set(&k, &last_hold(e));
    e.storage().persistent().extend_ttl(&k, TTL_MIN, TTL_BUMP);
}

/// Sets a status and checks that the pool itself reports it.
fn set_and_verify(e: &Env, c: &pool::Client, level: u32) -> Result<(), Error> {
    let accepted = match route(e, &c.address) {
        Some(via) => matches!(via.try_set_status(&c.address, &level), Ok(Ok(()))),
        None => matches!(c.try_set_status(&level), Ok(Ok(()))),
    };
    if !accepted {
        return Err(Error::PoolRejected);
    }
    if status(c) != level {
        return Err(Error::StatusReadbackMismatch);
    }
    Ok(())
}

#[contract]
pub struct Guardian;

#[contractimpl]
impl Guardian {
    /// Deploy with `policy_engine = None`, then deploy the engine with this
    /// contract's address, then call `set_policy_engine`.
    pub fn __constructor(e: Env, dao: Address, policy_engine: Option<Address>) {
        e.storage().instance().set(&Key::Dao, &dao);
        e.storage().instance().set(&Key::Engine, &policy_engine);
        bump_instance(&e);
    }

    // ---- DAO lane: setup and exit

    /// Opens or closes the policy lane for `pool`. Closing it leaves the pool's
    /// status as it is and hands any freeze to the DAO.
    pub fn set_target(e: Env, pool: Address, enabled: bool) {
        require_dao(&e);
        let k = Key::Target(pool.clone());
        if enabled {
            e.storage().persistent().set(&k, &true);
            e.storage().persistent().extend_ttl(&k, TTL_MIN, TTL_BUMP);
        } else {
            e.storage().persistent().remove(&k);
            drop_hold(&e, &pool);
        }
        dao_call(&e, pool, "set_target");
    }

    /// `None` turns the policy lane off. Every freeze made so far can then only
    /// be lifted by the DAO, even if the same engine is set again.
    pub fn set_policy_engine(e: Env, engine: Option<Address>) {
        require_dao(&e);
        e.storage().instance().set(&Key::Engine, &engine);
        let ended = last_hold(&e);
        e.storage().instance().set(&Key::EndedHolds, &ended);
        EngineSet { engine }.publish(&e);
    }

    /// Second half of the hand-over, after the old admin proposed this contract.
    pub fn accept_pool_admin(e: Env, pool: Address) {
        require_dao(&e);
        pool::Client::new(&e, &pool).accept_admin();
        drop_hold(&e, &pool);
        dao_call(&e, pool, "accept_pool_admin");
    }

    /// Way out: proposes `to` as the pool's admin. `to` finishes with the
    /// pool's own `accept_admin`. The policy lane can still freeze until then,
    /// but a freeze it made before this call is the DAO's from now on.
    pub fn return_admin(e: Env, pool: Address, to: Address) {
        require_dao(&e);
        pool::Client::new(&e, &pool).propose_admin(&to);
        drop_hold(&e, &pool);
        dao_call(&e, pool, "return_admin");
    }

    // ---- DAO lane: a pool whose admin is a status-admin contract

    /// Sends every status write for `pool` through `status_admin`, or straight
    /// to the pool again with `None`. Refuses code other than the vendored
    /// status-admin, but not one that is the wrong one for this pool: that makes
    /// `is_ready` false and every status write fail. Ends the pool's hold.
    pub fn set_status_admin(e: Env, pool: Address, status_admin: Option<Address>) {
        require_dao(&e);
        let k = Key::StatusAdmin(pool.clone());
        if let Some(status_admin) = status_admin {
            require_known_code(&e, &status_admin);
            e.storage().persistent().set(&k, &status_admin);
            e.storage().persistent().extend_ttl(&k, TTL_MIN, TTL_BUMP);
        } else {
            e.storage().persistent().remove(&k);
        }
        drop_hold(&e, &pool);
        dao_call(&e, pool, "set_status_admin");
    }

    /// Second half of the hand-over, after the DAO called the status-admin's
    /// `transfer_ownership` with this contract's address. Refuses code other than
    /// the vendored status-admin, and any owner but this contract's own DAO, so
    /// that nobody loses the ownership to a guardian that others command.
    pub fn accept_status_admin(e: Env, status_admin: Address) {
        require_dao(&e);
        require_known_code(&e, &status_admin);
        let c = status_admin::Client::new(&e, &status_admin);
        // An open offer leaves the owner as it is until someone accepts.
        if c.get_owner() != Some(Self::dao(e.clone())) {
            panic_with_error!(&e, Error::WrongOwner);
        }
        c.accept_ownership();
        end_holds_behind(&e, &status_admin);
        dao_call(&e, status_admin, "accept_status_admin");
    }

    /// Way out: offers the ownership to `to`, who finishes with the
    /// status-admin's own `accept_ownership` by `live_until_ledger`. 0 withdraws
    /// an open offer to `to`. As with `return_admin`, the policy lane can freeze
    /// until then, but the freezes it made before this call, on every pool
    /// behind the status-admin, are the DAO's from now on.
    pub fn return_status_admin(e: Env, status_admin: Address, to: Address, live_until_ledger: u32) {
        require_dao(&e);
        status_admin::Client::new(&e, &status_admin).transfer_ownership(&to, &live_until_ledger);
        end_holds_behind(&e, &status_admin);
        dao_call(&e, status_admin, "return_status_admin");
    }

    /// Makes the status-admin accept the admin role that `pool`'s admin offered
    /// it. There is no way back: a status-admin can't propose another admin, and
    /// it can do nothing for the pool but set its status.
    pub fn status_admin_accept_pool(e: Env, status_admin: Address, pool: Address) {
        require_dao(&e);
        status_admin::Client::new(&e, &status_admin).accept_admin(&pool);
        drop_hold(&e, &pool);
        dao_call(&e, pool, "status_admin_accept_pool");
    }

    // ---- DAO lane: the six Blend v2 admin functions

    /// Like `return_admin`: a freeze the lane made before this is the DAO's.
    pub fn propose_admin(e: Env, pool: Address, new_admin: Address) {
        require_dao(&e);
        pool::Client::new(&e, &pool).propose_admin(&new_admin);
        drop_hold(&e, &pool);
        dao_call(&e, pool, "propose_admin");
    }

    pub fn update_pool(
        e: Env,
        pool: Address,
        backstop_take_rate: u32,
        max_positions: u32,
        min_collateral: i128,
    ) {
        require_dao(&e);
        pool::Client::new(&e, &pool).update_pool(
            &backstop_take_rate,
            &max_positions,
            &min_collateral,
        );
        dao_call(&e, pool, "update_pool");
    }

    pub fn queue_set_reserve(e: Env, pool: Address, asset: Address, metadata: pool::ReserveConfig) {
        require_dao(&e);
        pool::Client::new(&e, &pool).queue_set_reserve(&asset, &metadata);
        dao_call(&e, pool, "queue_set_reserve");
    }

    pub fn cancel_set_reserve(e: Env, pool: Address, asset: Address) {
        require_dao(&e);
        pool::Client::new(&e, &pool).cancel_set_reserve(&asset);
        dao_call(&e, pool, "cancel_set_reserve");
    }

    /// Any status Blend accepts from an admin. The policy lane can no longer
    /// lift the result, even if it equals the status the lane had set.
    pub fn set_status(e: Env, pool: Address, pool_status: u32) {
        require_dao(&e);
        let c = pool::Client::new(&e, &pool);
        match route(&e, &pool) {
            Some(via) => via.set_status(&pool, &pool_status),
            None => c.set_status(&pool_status),
        }
        if status(&c) != pool_status {
            panic_with_error!(&e, Error::StatusReadbackMismatch);
        }
        drop_hold(&e, &pool);
        dao_call(&e, pool, "set_status");
    }

    pub fn set_emissions_config(
        e: Env,
        pool: Address,
        res_emission_metadata: Vec<pool::ReserveEmissionMetadata>,
    ) {
        require_dao(&e);
        pool::Client::new(&e, &pool).set_emissions_config(&res_emission_metadata);
        dao_call(&e, pool, "set_emissions_config");
    }

    // ---- policy lane

    /// Raises `pool` to `level` (2 or 4). Returns the status before, the status
    /// after, and the hold behind the freeze. Hold 0 means the pool was already
    /// this strict without the lane, so there is nothing for it to lift later.
    ///
    /// There is no cooldown: one would let a cheap false freeze buy a trip-free
    /// window. The lane goes to 4 instead of 2 when 2 would not stick:
    /// * Blend refuses 2 while 75% of the backstop is queued to leave.
    /// * The pool is at 5, or has left the status this hold set. Backstop
    ///   depositors can do both by queueing and unqueueing.
    pub fn policy_freeze(e: Env, pool: Address, level: u32) -> Result<(u32, u32, u32), Error> {
        require_engine(&e)?;
        match level {
            LEVEL_ON_ICE | LEVEL_FROZEN => {}
            LEVEL_UNSTABLE => return Err(Error::UnstableLevel),
            _ => return Err(Error::LevelNotAllowed),
        }
        let target = Key::Target(pool.clone());
        let s = e.storage().persistent();
        if !s.has(&target) {
            return Err(Error::UnknownTarget);
        }
        s.extend_ttl(&target, TTL_MIN, TTL_BUMP);

        let c = pool::Client::new(&e, &pool);
        let from_status = status(&c);
        let hold = Self::hold(e.clone(), pool.clone());
        let evaded = hold.as_ref().is_some_and(|h| h.set_status != from_status);
        let mut level = if evaded || from_status == BACKSTOP_FROZEN {
            LEVEL_FROZEN
        } else {
            level
        };
        if !lane_allows(from_status, level) {
            return Ok((from_status, from_status, hold.map_or(0, |h| h.id)));
        }
        if set_and_verify(&e, &c, level).is_err() {
            // Blend reads the backstop before it sets any status. So a caller who
            // starves the call stack fails here too, and can't pick the harder level.
            level = LEVEL_FROZEN;
            set_and_verify(&e, &c, level)?;
        }

        let hold = Hold {
            id: hold.as_ref().map_or(last_hold(&e) + 1, |h| h.id),
            prev_status: hold.map_or(from_status, |h| h.prev_status),
            set_status: level,
        };
        e.storage()
            .instance()
            .set(&Key::LastHold, &hold.id.max(last_hold(&e)));
        let k = Key::Hold(pool.clone());
        s.set(&k, &hold);
        s.extend_ttl(&k, TTL_MIN, TTL_BUMP);
        Freeze {
            pool,
            from_status,
            to_status: level,
        }
        .publish(&e);
        Ok((from_status, level, hold.id))
    }

    /// Undoes the lane's own freeze and returns the pool's status. Leaves the
    /// pool alone if there is no hold or the status has changed since. A pool
    /// that was active goes back through Blend's backstop rules, which may keep
    /// it on ice.
    pub fn policy_restore(e: Env, pool: Address) -> Result<u32, Error> {
        require_engine(&e)?;
        let c = pool::Client::new(&e, &pool);
        let from_status = status(&c);
        let Some(hold) = Self::hold(e.clone(), pool.clone()) else {
            return Ok(from_status);
        };
        drop_hold(&e, &pool);
        if hold.set_status != from_status {
            return Ok(from_status);
        }
        if hold.prev_status == LEVEL_ON_ICE {
            // 2 -> 4 -> 2: the first freeze was not ours to lift.
            set_and_verify(&e, &c, LEVEL_ON_ICE)?;
        } else if hold.prev_status != 0 || set_and_verify(&e, &c, 0).is_err() {
            set_and_verify(&e, &c, LEVEL_UNSTABLE)?;
            c.update_status();
        }
        let to_status = status(&c);
        Restore {
            pool,
            from_status,
            to_status,
        }
        .publish(&e);
        Ok(to_status)
    }

    /// Ends the lane's hold and leaves the freeze to the DAO. The status stays.
    pub fn policy_release(e: Env, pool: Address) -> Result<(), Error> {
        require_engine(&e)?;
        drop_hold(&e, &pool);
        Ok(())
    }

    // ---- views

    pub fn dao(e: Env) -> Address {
        e.storage().instance().get(&Key::Dao).unwrap()
    }

    pub fn policy_engine(e: Env) -> Option<Address> {
        e.storage().instance().get(&Key::Engine).unwrap()
    }

    pub fn is_target(e: Env, pool: Address) -> bool {
        e.storage().persistent().has(&Key::Target(pool))
    }

    /// The contract that status writes for `pool` go through, if the DAO set one.
    pub fn status_admin(e: Env, pool: Address) -> Option<Address> {
        e.storage().persistent().get(&Key::StatusAdmin(pool))
    }

    /// The freeze the lane may still lift.
    pub fn hold(e: Env, pool: Address) -> Option<Hold> {
        let s = e.storage().persistent();
        let hold: Hold = s.get(&Key::Hold(pool.clone()))?;
        let ended: u32 = e.storage().instance().get(&Key::EndedHolds).unwrap_or(0);
        let ended_behind: u32 = Self::status_admin(e.clone(), pool)
            .and_then(|via| s.get(&Key::EndedBehind(via)))
            .unwrap_or(0);
        (hold.id > ended.max(ended_behind)).then_some(hold)
    }

    /// Id of that hold, 0 if there is none.
    pub fn hold_id(e: Env, pool: Address) -> u32 {
        Self::hold(e, pool).map_or(0, |h| h.id)
    }

    /// Whether a freeze by `engine` would work now: it is the configured
    /// engine, the lane is open for `pool`, and this contract is the pool's
    /// admin, or owns the status-admin that is both the pool's admin and its route.
    pub fn is_ready(e: Env, pool: Address, engine: Address) -> bool {
        if Self::policy_engine(e.clone()) != Some(engine)
            || !Self::is_target(e.clone(), pool.clone())
        {
            return false;
        }
        let this = e.current_contract_address();
        let admin = pool::Client::new(&e, &pool).get_admin();
        match Self::status_admin(e.clone(), pool) {
            Some(via) => {
                let owner = status_admin::Client::new(&e, &via).try_get_owner();
                admin == via && owner == Ok(Ok(Some(this)))
            }
            None => admin == this,
        }
    }
}

#[cfg(test)]
mod test;
