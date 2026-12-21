//! Shared rules for the Firebreak contracts.
//!
//! * The emergency lane's status rules (`severity`, `lane_allows`, `check_level`).
//! * The per-target rate limit (`cooldown_elapsed`).
//! * The k-of-n keeper tally (`tally_vote`).
//! * Shared types, the shared error enum and the shared events.
//!
//! Blend v2 pool statuses (blend-contracts-v2 `pool/src/pool/status.rs`):
//! 0 admin active, 1 active, 2 admin on-ice, 3 on-ice, 4 admin frozen,
//! 5 frozen, 6 setup. Status numbers do not sort by severity, and status 3 is
//! not sticky (`update_status()` is permissionless and returns a healthy pool at
//! 3 to 1), so the emergency lane may only set 2 or 4.
#![no_std]

use soroban_sdk::{
    contractclient, contracterror, contractevent, contracttype, Address, Env, Symbol, Vec,
};

/// Admin on-ice: borrow and auction-cancel blocked; supply, withdraw, repay open.
pub const LEVEL_ON_ICE: u32 = 2;
/// Backstop on-ice. Never set by the lane: `update_status()` can undo it.
pub const LEVEL_UNSTABLE: u32 = 3;
/// Admin frozen: supply also blocked; only the admin can lift it.
pub const LEVEL_FROZEN: u32 = 4;

/// Severity class of a Blend v2 status: 0 active, 1 on-ice, 2 frozen or setup.
/// `None` for a status Blend v2 does not define.
pub fn severity(status: u32) -> Option<u8> {
    match status {
        0 | 1 => Some(0),
        2 | 3 => Some(1),
        // Setup (6) blocks the same actions as frozen (status > 3).
        4..=6 => Some(2),
        _ => None,
    }
}

/// Whether the emergency lane may move a pool from `current` to `target`.
///
/// * `target` must be 2 or 4. Never 0, 1 or 3.
/// * 2 only from {0, 1, 3}: an escalation, or the protective 3 -> 2.
/// * 4 from any defined status except 4.
///
/// The result never lowers severity (proptest in `test.rs`).
pub fn lane_allows(current: u32, target: u32) -> bool {
    match target {
        LEVEL_ON_ICE => matches!(current, 0 | 1 | 3),
        LEVEL_FROZEN => current != LEVEL_FROZEN && severity(current).is_some(),
        _ => false,
    }
}

/// Validates a requested lane level: 3 is `UnstableLevel`, anything else
/// outside {2, 4} is `LevelNotAllowed`.
pub fn check_level(level: u32) -> Result<(), Error> {
    match level {
        LEVEL_ON_ICE | LEVEL_FROZEN => Ok(()),
        LEVEL_UNSTABLE => Err(Error::UnstableLevel),
        _ => Err(Error::LevelNotAllowed),
    }
}

/// Rate limit: true when there was no previous action or `cooldown` ledgers
/// have passed since it.
pub fn cooldown_elapsed(last: Option<u32>, now: u32, cooldown: u32) -> bool {
    match last {
        None => true,
        Some(l) => now >= l.saturating_add(cooldown),
    }
}

/// Votes for one action. Votes only count inside `window` ledgers from `opened`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Tally {
    pub opened: u32,
    pub voters: Vec<Address>,
}

/// Adds `voter` to `existing`. A tally older than `window` ledgers is dropped
/// and a new one opened. `DuplicateVote` if `voter` already voted.
pub fn tally_vote(
    env: &Env,
    existing: Option<Tally>,
    voter: &Address,
    now: u32,
    window: u32,
) -> Result<Tally, Error> {
    let mut t = match existing {
        Some(t) if now <= t.opened.saturating_add(window) => t,
        _ => Tally {
            opened: now,
            voters: Vec::new(env),
        },
    };
    if t.voters.contains(voter) {
        return Err(Error::DuplicateVote);
    }
    t.voters.push_back(voter.clone());
    Ok(t)
}

/// Validates a k-of-n set: 1 <= quorum <= n, no duplicates.
pub fn check_quorum_set(members: &Vec<Address>, quorum: u32) -> Result<(), Error> {
    if quorum == 0 || quorum > members.len() {
        return Err(Error::InvalidConfig);
    }
    for (i, m) in members.iter().enumerate() {
        if members.iter().skip(i + 1).any(|o| o == m) {
            return Err(Error::InvalidConfig);
        }
    }
    Ok(())
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum TargetKind {
    BlendPool,
    DefindexVault,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Coverage {
    /// The target's on-chain admin / emergency manager is the claimed guardian,
    /// and that guardian lists the target with the same kind.
    Covered,
    /// It is not.
    NotCovered,
    /// Off-chain evidence (hash recorded) says the admin can't sign.
    /// Submitted by the registry DAO; labelled, not verified on-chain.
    AdminLocked,
}

/// Result of a keeper-lane call.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Outcome {
    /// Vote recorded; the value is the number of votes so far.
    Voted(u32),
    /// Quorum reached and the action ran.
    Executed,
}

/// Read-only view every Firebreak guardian exposes. The registry uses it.
#[contractclient(name = "GuardianViewClient")]
pub trait GuardianView {
    fn get_target(env: Env, target: Address) -> Option<TargetKind>;
}

/// One error enum for all Firebreak contracts, so a code means the same thing
/// everywhere.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NotKeeper = 1,
    UnknownTarget = 2,
    WrongTargetKind = 3,
    LevelNotAllowed = 4,
    /// Status 3 was requested. `update_status()` can undo it, so it is banned.
    UnstableLevel = 5,
    /// The move would not raise severity (or is 2 while already 2).
    NotEscalation = 6,
    DuplicateVote = 7,
    Cooldown = 8,
    PolicyLaneDisabled = 9,
    /// The pool's status after the set was not the level requested.
    StatusReadbackMismatch = 10,
    /// The pool refused the call (for example q4w >= 75% blocks status 2).
    PoolRejected = 11,
    NoActiveTrip = 12,
    TripNotExpired = 13,
    TripConfirmed = 14,
    InvalidConfig = 15,
    VaultRejected = 16,
    NoDelegates = 17,
    UnknownDelegate = 18,
    BelowThreshold = 19,
    ContextNotAllowed = 20,
    CoverageReadFailed = 21,
}

// ---- events (first topic = snake_case struct name) ----

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Vote {
    #[topic]
    pub target: Address,
    #[topic]
    pub action: Symbol,
    pub keeper: Address,
    pub votes: u32,
}

/// A status set by the emergency lane. `lane` is `keeper` or `policy`.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Freeze {
    #[topic]
    pub target: Address,
    #[topic]
    pub lane: Symbol,
    pub from_status: u32,
    pub to_status: u32,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PolicyTrip {
    #[topic]
    pub pool: Address,
    pub expires_ledger: u32,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TripConfirmed {
    #[topic]
    pub pool: Address,
    pub by: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TripExpired {
    #[topic]
    pub pool: Address,
    pub status_after: u32,
}

/// `action` is `pause` or `rescue`.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct StrategyAction {
    #[topic]
    pub vault: Address,
    #[topic]
    pub action: Symbol,
    pub strategy: Address,
}

/// A DAO call passed through a typed wrapper. `func` is the pool function name.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DaoCall {
    #[topic]
    pub target: Address,
    #[topic]
    pub func: Symbol,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ConfigChanged {
    #[topic]
    pub what: Symbol,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CoverageRecorded {
    #[topic]
    pub target: Address,
    pub coverage: Coverage,
    pub admin_seen: Address,
}

#[cfg(test)]
mod test;
