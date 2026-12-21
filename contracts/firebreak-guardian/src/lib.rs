//! Firebreak guardian.
//!
//! Holds the Blend v2 pool admin role (as a closed, typed proxy) and/or the
//! DeFindex vault EmergencyManager role, and adds a bounded emergency lane.
//!
//! * **DAO lane.** One typed wrapper per Blend v2 admin function
//!   (`propose_admin`, `update_pool`, `queue_set_reserve`, `cancel_set_reserve`,
//!   `set_status`, `set_emissions_config`). Each requires `dao.require_auth()`
//!   and passes its arguments through unchanged. There is no generic
//!   exec/invoke and no upgrade function. `return_admin` is the exit hatch.
//! * **Keeper lane.** A k-of-n keeper quorum may set status 2 or 4 (never 3,
//!   never lower severity), pause a DeFindex strategy or rescue it.
//! * **Policy lane.** Only the configured policy-oracle contract, as the direct
//!   invoker, may set status 2. The trip expires after `policy_expiry_ledgers`
//!   unless confirmed by the keeper quorum or the DAO; a per-pool cooldown
//!   limits re-trips.
#![no_std]

use firebreak_core::{
    check_level, check_quorum_set, cooldown_elapsed, lane_allows, tally_vote, ConfigChanged,
    DaoCall, Error, Freeze, Outcome, PolicyTrip, StrategyAction, Tally, TargetKind,
    TripConfirmed, TripExpired, Vote, LEVEL_ON_ICE, LEVEL_UNSTABLE,
};
use soroban_sdk::{contract, contractimpl, contracttype, symbol_short, Address, Env, Symbol, Vec};

/// Client and types generated from the deployed Blend v2 pool WASM
/// (mainnet hash a41fc53d..., see vendor/README.md).
pub mod pool {
    soroban_sdk::contractimport!(file = "../../vendor/blend-v2/pool.wasm");
}
/// Client generated from the deployed DeFindex vault WASM (hash ae3409a4...).
pub mod vault {
    soroban_sdk::contractimport!(file = "../../vendor/defindex/vault.wasm");
}

const DAY: u32 = 17_280;
const BUMP_THRESHOLD: u32 = 29 * DAY;
const BUMP_TO: u32 = 30 * DAY;
/// Upper bound for every ledger-count parameter (keeps temporary TTLs legal).
const MAX_PARAM: u32 = 30 * DAY;

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Params {
    /// Keeper votes for one action count only within this many ledgers.
    pub vote_window_ledgers: u32,
    /// An unconfirmed policy trip can be expired after this many ledgers.
    pub policy_expiry_ledgers: u32,
    /// Minimum ledgers between two policy trips on one pool. Must exceed the expiry.
    pub policy_cooldown_ledgers: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Trip {
    pub tripped_ledger: u32,
    pub expires_ledger: u32,
    /// Pool status just before the trip; used to restore on expiry.
    pub prev_status: u32,
    pub confirmed: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum VoteKey {
    /// (pool, epoch, level)
    Freeze(Address, u32, u32),
    /// (pool, epoch)
    Confirm(Address, u32),
    /// (vault, strategy)
    Pause(Address, Address),
    /// (vault, strategy)
    Rescue(Address, Address),
}

#[contracttype]
enum Key {
    Dao,
    Keepers,
    Quorum,
    Oracle,
    Params,
    Target(Address),
    Epoch(Address),
    Trip(Address),
    LastTrip(Address),
    Votes(VoteKey),
}

#[contract]
pub struct Guardian;

// ---------------------------------------------------------------- helpers

fn bump_instance(e: &Env) {
    e.storage().instance().extend_ttl(BUMP_THRESHOLD, BUMP_TO);
}

fn pget<V: soroban_sdk::TryFromVal<Env, soroban_sdk::Val>>(e: &Env, k: &Key) -> Option<V> {
    let v = e.storage().persistent().get(k);
    if v.is_some() {
        e.storage().persistent().extend_ttl(k, BUMP_THRESHOLD, BUMP_TO);
    }
    v
}

fn pset<V: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(e: &Env, k: &Key, v: &V) {
    e.storage().persistent().set(k, v);
    e.storage().persistent().extend_ttl(k, BUMP_THRESHOLD, BUMP_TO);
}

fn dao(e: &Env) -> Address {
    e.storage().instance().get(&Key::Dao).unwrap()
}

fn require_dao(e: &Env) -> Address {
    bump_instance(e);
    let d = dao(e);
    d.require_auth();
    d
}

fn params(e: &Env) -> Params {
    e.storage().instance().get(&Key::Params).unwrap()
}

fn check_params(p: &Params) -> Result<(), Error> {
    let ok = p.vote_window_ledgers > 0
        && p.policy_expiry_ledgers > 0
        && p.policy_cooldown_ledgers > p.policy_expiry_ledgers
        && p.vote_window_ledgers <= MAX_PARAM
        && p.policy_cooldown_ledgers <= MAX_PARAM;
    if ok {
        Ok(())
    } else {
        Err(Error::InvalidConfig)
    }
}

fn require_target(e: &Env, t: &Address, kind: TargetKind) -> Result<(), Error> {
    match pget::<TargetKind>(e, &Key::Target(t.clone())) {
        None => Err(Error::UnknownTarget),
        Some(k) if k != kind => Err(Error::WrongTargetKind),
        Some(_) => Ok(()),
    }
}

fn require_keeper(e: &Env, keeper: &Address) -> Result<(), Error> {
    bump_instance(e);
    keeper.require_auth();
    let keepers: Vec<Address> = e.storage().instance().get(&Key::Keepers).unwrap();
    if keepers.contains(keeper) {
        Ok(())
    } else {
        Err(Error::NotKeeper)
    }
}

fn epoch(e: &Env, pool: &Address) -> u32 {
    pget(e, &Key::Epoch(pool.clone())).unwrap_or(0)
}

/// Records `keeper`'s vote; returns `Executed`-ready tally when quorum is met
/// (the tally is then removed) or the vote count otherwise.
fn vote(e: &Env, key: VoteKey, target: &Address, action: Symbol, keeper: &Address) -> Result<Option<u32>, Error> {
    let k = Key::Votes(key);
    let existing: Option<Tally> = e.storage().temporary().get(&k);
    let p = params(e);
    let t = tally_vote(e, existing, keeper, e.ledger().sequence(), p.vote_window_ledgers)?;
    let n = t.voters.len();
    Vote {
        target: target.clone(),
        action,
        keeper: keeper.clone(),
        votes: n,
    }
    .publish(e);
    let quorum: u32 = e.storage().instance().get(&Key::Quorum).unwrap();
    if n >= quorum {
        e.storage().temporary().remove(&k);
        Ok(None)
    } else {
        e.storage().temporary().set(&k, &t);
        e.storage()
            .temporary()
            .extend_ttl(&k, p.vote_window_ledgers, p.vote_window_ledgers);
        Ok(Some(n))
    }
}

fn pool_status(e: &Env, pool: &Address) -> u32 {
    pool::Client::new(e, pool).get_config().status
}

/// Sets `level` on the pool and asserts the read-back equals it (and is 2 or 4).
fn set_and_verify(e: &Env, pool: &Address, level: u32) -> Result<(), Error> {
    let c = pool::Client::new(e, pool);
    match c.try_set_status(&level) {
        Ok(Ok(())) => {}
        _ => return Err(Error::PoolRejected),
    }
    let after = c.get_config().status;
    if after != level || check_level(after).is_err() {
        return Err(Error::StatusReadbackMismatch);
    }
    Ok(())
}

fn lane_freeze(e: &Env, pool: &Address, level: u32, lane: Symbol) -> Result<u32, Error> {
    let from = pool_status(e, pool);
    if !lane_allows(from, level) {
        return Err(Error::NotEscalation);
    }
    set_and_verify(e, pool, level)?;
    Freeze {
        target: pool.clone(),
        lane,
        from_status: from,
        to_status: level,
    }
    .publish(e);
    Ok(from)
}

fn dao_call(e: &Env, target: &Address, func: &str) {
    DaoCall {
        target: target.clone(),
        func: Symbol::new(e, func),
    }
    .publish(e);
}

// ---------------------------------------------------------------- contract

#[contractimpl]
impl Guardian {
    /// `policy_oracle` = the only contract allowed to call `policy_freeze`
    /// (None disables the policy lane).
    pub fn __constructor(
        e: Env,
        dao: Address,
        keepers: Vec<Address>,
        quorum: u32,
        policy_oracle: Option<Address>,
        params: Params,
    ) -> Result<(), Error> {
        check_quorum_set(&keepers, quorum)?;
        check_params(&params)?;
        let s = e.storage().instance();
        s.set(&Key::Dao, &dao);
        s.set(&Key::Keepers, &keepers);
        s.set(&Key::Quorum, &quorum);
        s.set(&Key::Oracle, &policy_oracle);
        s.set(&Key::Params, &params);
        bump_instance(&e);
        Ok(())
    }

    // ---------------- DAO lane: configuration

    /// Register a pool or vault this guardian may act on.
    pub fn set_target(e: Env, target: Address, kind: TargetKind) {
        require_dao(&e);
        pset(&e, &Key::Target(target.clone()), &kind);
        dao_call(&e, &target, "set_target");
    }

    pub fn remove_target(e: Env, target: Address) {
        require_dao(&e);
        e.storage().persistent().remove(&Key::Target(target.clone()));
        dao_call(&e, &target, "remove_target");
    }

    pub fn set_keepers(e: Env, keepers: Vec<Address>, quorum: u32) -> Result<(), Error> {
        require_dao(&e);
        check_quorum_set(&keepers, quorum)?;
        e.storage().instance().set(&Key::Keepers, &keepers);
        e.storage().instance().set(&Key::Quorum, &quorum);
        ConfigChanged {
            what: symbol_short!("keepers"),
        }
        .publish(&e);
        Ok(())
    }

    pub fn set_policy_oracle(e: Env, policy_oracle: Option<Address>) {
        require_dao(&e);
        e.storage().instance().set(&Key::Oracle, &policy_oracle);
        ConfigChanged {
            what: symbol_short!("oracle"),
        }
        .publish(&e);
    }

    pub fn set_params(e: Env, params: Params) -> Result<(), Error> {
        require_dao(&e);
        check_params(&params)?;
        e.storage().instance().set(&Key::Params, &params);
        ConfigChanged {
            what: symbol_short!("params"),
        }
        .publish(&e);
        Ok(())
    }

    /// Complete the admin hand-off after the DAO called `pool.propose_admin(guardian)`.
    pub fn accept_pool_admin(e: Env, pool: Address) {
        require_dao(&e);
        pool::Client::new(&e, &pool).accept_admin();
        dao_call(&e, &pool, "accept_admin");
    }

    /// Exit hatch: propose `to` as the pool admin; `to` then calls `accept_admin`.
    /// No keeper or oracle can block it.
    pub fn return_admin(e: Env, pool: Address, to: Address) {
        require_dao(&e);
        pool::Client::new(&e, &pool).propose_admin(&to);
        dao_call(&e, &pool, "return_admin");
    }

    /// Confirm a policy trip so it no longer expires.
    pub fn dao_confirm(e: Env, pool: Address) -> Result<(), Error> {
        let d = require_dao(&e);
        mark_confirmed(&e, &pool, d)
    }

    // ---------------- DAO lane: the six Blend v2 admin functions (typed, pass-through)

    pub fn propose_admin(e: Env, pool: Address, new_admin: Address) {
        require_dao(&e);
        pool::Client::new(&e, &pool).propose_admin(&new_admin);
        dao_call(&e, &pool, "propose_admin");
    }

    pub fn update_pool(
        e: Env,
        pool: Address,
        backstop_take_rate: u32,
        max_positions: u32,
        min_collateral: i128,
    ) {
        require_dao(&e);
        pool::Client::new(&e, &pool).update_pool(&backstop_take_rate, &max_positions, &min_collateral);
        dao_call(&e, &pool, "update_pool");
    }

    pub fn queue_set_reserve(e: Env, pool: Address, asset: Address, metadata: pool::ReserveConfig) {
        require_dao(&e);
        pool::Client::new(&e, &pool).queue_set_reserve(&asset, &metadata);
        dao_call(&e, &pool, "queue_set_reserve");
    }

    pub fn cancel_set_reserve(e: Env, pool: Address, asset: Address) {
        require_dao(&e);
        pool::Client::new(&e, &pool).cancel_set_reserve(&asset);
        dao_call(&e, &pool, "cancel_set_reserve");
    }

    /// The DAO may set any status (this is how a freeze is lifted). It clears
    /// any policy trip and bumps the pool's epoch, which voids pending keeper votes.
    pub fn set_status(e: Env, pool: Address, pool_status: u32) {
        require_dao(&e);
        pool::Client::new(&e, &pool).set_status(&pool_status);
        e.storage().persistent().remove(&Key::Trip(pool.clone()));
        pset(&e, &Key::Epoch(pool.clone()), &(epoch(&e, &pool) + 1));
        dao_call(&e, &pool, "set_status");
    }

    pub fn set_emissions_config(
        e: Env,
        pool: Address,
        res_emission_metadata: Vec<pool::ReserveEmissionMetadata>,
    ) {
        require_dao(&e);
        pool::Client::new(&e, &pool).set_emissions_config(&res_emission_metadata);
        dao_call(&e, &pool, "set_emissions_config");
    }

    // ---------------- keeper lane

    /// Vote to set `level` (2 or 4) on a registered Blend pool. Executes when the
    /// quorum is reached inside the vote window. 3 returns `UnstableLevel`.
    pub fn emergency_freeze(e: Env, keeper: Address, pool: Address, level: u32) -> Result<Outcome, Error> {
        require_keeper(&e, &keeper)?;
        check_level(level)?;
        require_target(&e, &pool, TargetKind::BlendPool)?;
        if !lane_allows(pool_status(&e, &pool), level) {
            return Err(Error::NotEscalation);
        }
        let key = VoteKey::Freeze(pool.clone(), epoch(&e, &pool), level);
        if let Some(n) = vote(&e, key, &pool, symbol_short!("freeze"), &keeper)? {
            return Ok(Outcome::Voted(n));
        }
        lane_freeze(&e, &pool, level, symbol_short!("keeper"))?;
        // A keeper-set status is not subject to policy expiry.
        e.storage().persistent().remove(&Key::Trip(pool.clone()));
        Ok(Outcome::Executed)
    }

    /// Vote to confirm the active policy trip on `pool`.
    pub fn confirm_trip(e: Env, keeper: Address, pool: Address) -> Result<Outcome, Error> {
        require_keeper(&e, &keeper)?;
        let trip: Trip = pget(&e, &Key::Trip(pool.clone())).ok_or(Error::NoActiveTrip)?;
        if trip.confirmed {
            return Err(Error::TripConfirmed);
        }
        let key = VoteKey::Confirm(pool.clone(), epoch(&e, &pool));
        if let Some(n) = vote(&e, key, &pool, symbol_short!("confirm"), &keeper)? {
            return Ok(Outcome::Voted(n));
        }
        mark_confirmed(&e, &pool, e.current_contract_address())?;
        Ok(Outcome::Executed)
    }

    /// Vote to pause `strategy` on a registered DeFindex vault (guardian = EmergencyManager).
    /// There is deliberately no unpause here: the vault Manager unpauses.
    pub fn emergency_pause_strategy(
        e: Env,
        keeper: Address,
        vault: Address,
        strategy: Address,
    ) -> Result<Outcome, Error> {
        require_keeper(&e, &keeper)?;
        require_target(&e, &vault, TargetKind::DefindexVault)?;
        let key = VoteKey::Pause(vault.clone(), strategy.clone());
        if let Some(n) = vote(&e, key, &vault, symbol_short!("pause"), &keeper)? {
            return Ok(Outcome::Voted(n));
        }
        let c = vault::Client::new(&e, &vault);
        match c.try_pause_strategy(&strategy, &e.current_contract_address()) {
            Ok(Ok(())) => {}
            _ => return Err(Error::VaultRejected),
        }
        StrategyAction {
            vault,
            action: symbol_short!("pause"),
            strategy,
        }
        .publish(&e);
        Ok(Outcome::Executed)
    }

    /// Vote to `rescue` `strategy`: the vault unwinds it (funds return to the
    /// vault, not to the guardian) and pauses it. Can fail if the underlying
    /// Blend pool is at 100% utilization.
    pub fn emergency_rescue(
        e: Env,
        keeper: Address,
        vault: Address,
        strategy: Address,
    ) -> Result<Outcome, Error> {
        require_keeper(&e, &keeper)?;
        require_target(&e, &vault, TargetKind::DefindexVault)?;
        let key = VoteKey::Rescue(vault.clone(), strategy.clone());
        if let Some(n) = vote(&e, key, &vault, symbol_short!("rescue"), &keeper)? {
            return Ok(Outcome::Voted(n));
        }
        let c = vault::Client::new(&e, &vault);
        match c.try_rescue(&strategy, &e.current_contract_address()) {
            Ok(Ok(())) => {}
            _ => return Err(Error::VaultRejected),
        }
        StrategyAction {
            vault,
            action: symbol_short!("rescue"),
            strategy,
        }
        .publish(&e);
        Ok(Outcome::Executed)
    }

    // ---------------- policy lane

    /// Set status 2 on `pool`. Only the configured policy-oracle contract may
    /// call this (it must be the direct invoker). Returns the expiry ledger.
    pub fn policy_freeze(e: Env, pool: Address) -> Result<u32, Error> {
        bump_instance(&e);
        let oracle: Address = e
            .storage()
            .instance()
            .get::<_, Option<Address>>(&Key::Oracle)
            .unwrap()
            .ok_or(Error::PolicyLaneDisabled)?;
        oracle.require_auth();
        require_target(&e, &pool, TargetKind::BlendPool)?;
        let now = e.ledger().sequence();
        let p = params(&e);
        if !cooldown_elapsed(pget(&e, &Key::LastTrip(pool.clone())), now, p.policy_cooldown_ledgers) {
            return Err(Error::Cooldown);
        }
        let prev = lane_freeze(&e, &pool, LEVEL_ON_ICE, symbol_short!("policy"))?;
        let expires = now + p.policy_expiry_ledgers;
        pset(
            &e,
            &Key::Trip(pool.clone()),
            &Trip {
                tripped_ledger: now,
                expires_ledger: expires,
                prev_status: prev,
                confirmed: false,
            },
        );
        pset(&e, &Key::LastTrip(pool.clone()), &now);
        PolicyTrip {
            pool,
            expires_ledger: expires,
        }
        .publish(&e);
        Ok(expires)
    }

    /// Anyone may lift an unconfirmed policy trip once it has expired. The
    /// pool is returned to its pre-trip state: admin-active (0) if it was 0
    /// and the pool accepts it, otherwise permissionless on-ice (3) followed by
    /// `update_status()`, which lets Blend's backstop rules pick 1, 3 or 5.
    /// If the status is no longer 2 (the DAO or keepers changed it), the record
    /// is dropped and the pool is not touched. Returns the status after.
    pub fn expire_trip(e: Env, pool: Address) -> Result<u32, Error> {
        bump_instance(&e);
        let k = Key::Trip(pool.clone());
        let trip: Trip = pget(&e, &k).ok_or(Error::NoActiveTrip)?;
        if trip.confirmed {
            return Err(Error::TripConfirmed);
        }
        if e.ledger().sequence() < trip.expires_ledger {
            return Err(Error::TripNotExpired);
        }
        e.storage().persistent().remove(&k);
        let c = pool::Client::new(&e, &pool);
        let mut after = c.get_config().status;
        if after == LEVEL_ON_ICE {
            let restored_active = trip.prev_status == 0 && matches!(c.try_set_status(&0), Ok(Ok(())));
            if !restored_active {
                match c.try_set_status(&LEVEL_UNSTABLE) {
                    Ok(Ok(())) => {}
                    _ => return Err(Error::PoolRejected),
                }
                c.update_status();
            }
            after = c.get_config().status;
        }
        TripExpired {
            pool,
            status_after: after,
        }
        .publish(&e);
        Ok(after)
    }

    // ---------------- views

    pub fn get_target(e: Env, target: Address) -> Option<TargetKind> {
        pget(&e, &Key::Target(target))
    }
    pub fn get_dao(e: Env) -> Address {
        dao(&e)
    }
    pub fn get_keepers(e: Env) -> (Vec<Address>, u32) {
        let s = e.storage().instance();
        (s.get(&Key::Keepers).unwrap(), s.get(&Key::Quorum).unwrap())
    }
    pub fn get_policy_oracle(e: Env) -> Option<Address> {
        e.storage().instance().get(&Key::Oracle).unwrap()
    }
    pub fn get_params(e: Env) -> Params {
        params(&e)
    }
    pub fn get_trip(e: Env, pool: Address) -> Option<Trip> {
        pget(&e, &Key::Trip(pool))
    }
    pub fn get_epoch(e: Env, pool: Address) -> u32 {
        epoch(&e, &pool)
    }
    pub fn get_votes(e: Env, key: VoteKey) -> Option<Tally> {
        e.storage().temporary().get(&Key::Votes(key))
    }
}

fn mark_confirmed(e: &Env, pool: &Address, by: Address) -> Result<(), Error> {
    let k = Key::Trip(pool.clone());
    let mut trip: Trip = pget(e, &k).ok_or(Error::NoActiveTrip)?;
    if trip.confirmed {
        return Err(Error::TripConfirmed);
    }
    trip.confirmed = true;
    pset(e, &k, &trip);
    TripConfirmed {
        pool: pool.clone(),
        by,
    }
    .publish(e);
    Ok(())
}
