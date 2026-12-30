//! Firebreak owner delay: an owner for lock v3 that makes its owner's changes wait.
//!
//! Lock v3 lets its owner call `set_rule` and `give_back` at once. Make this
//! contract the lock's owner and those calls go through here: the admin queues
//! one, and anybody can run it once `delay` seconds have passed. The admin can
//! cancel a queued call before then. Nothing here changes the admin, the lock or
//! the delay, and nothing runs early. Not audited, on testnet only.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, Address, Env, IntoVal, Map, Symbol,
};

/// A call to the lock that its owner may make.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Call {
    /// The lock's `set_rule(asset, cap, max_gap_bps)`.
    SetRule(Address, i128, u32),
    /// The lock's `give_back(to)`.
    GiveBack(Address),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Queued {
    pub call: Call,
    /// The ledger time from which `run` may make the call.
    pub runs_at: u64,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    NotQueued = 1,
    TooEarly = 2,
}

#[contracttype]
enum Key {
    Admin,
    Lock,
    Delay,
    Next,
    Queue,
}

const DAY: u32 = 17_280; // ledgers
const TTL_MIN: u32 = 30 * DAY;
const TTL_BUMP: u32 = 120 * DAY;

#[contract]
pub struct OwnerDelay;

#[contractimpl]
impl OwnerDelay {
    pub fn __constructor(e: Env, admin: Address, lock: Address, delay: u64) {
        let s = e.storage().instance();
        s.set(&Key::Admin, &admin);
        s.set(&Key::Lock, &lock);
        s.set(&Key::Delay, &delay);
        s.set(&Key::Next, &0u32);
        s.set(&Key::Queue, &Map::<u32, Queued>::new(&e));
        s.extend_ttl(TTL_MIN, TTL_BUMP);
    }

    /// The admin only. Returns the call's number.
    pub fn queue(e: Env, call: Call) -> u32 {
        admin(&e).require_auth();
        let s = e.storage().instance();
        let id: u32 = s.get(&Key::Next).unwrap();
        let delay: u64 = s.get(&Key::Delay).unwrap();
        let runs_at = e.ledger().timestamp() + delay;
        let mut q = Self::queued(e.clone());
        q.set(id, Queued { call, runs_at });
        s.set(&Key::Queue, &q);
        s.set(&Key::Next, &(id + 1));
        s.extend_ttl(TTL_MIN, TTL_BUMP);
        id
    }

    /// The admin only.
    pub fn cancel(e: Env, id: u32) -> Result<(), Error> {
        admin(&e).require_auth();
        take(&e, id).map(|_| ())
    }

    /// Anybody, once the delay has passed. The lock sees this contract, its owner, as the caller.
    pub fn run(e: Env, id: u32) -> Result<(), Error> {
        let Queued { call, runs_at } = Self::get(e.clone(), id).ok_or(Error::NotQueued)?;
        if e.ledger().timestamp() < runs_at {
            return Err(Error::TooEarly);
        }
        take(&e, id)?;
        let lock: Address = e.storage().instance().get(&Key::Lock).unwrap();
        let (name, args) = match call {
            Call::SetRule(asset, cap, gap) => ("set_rule", (asset, cap, gap).into_val(&e)),
            Call::GiveBack(to) => ("give_back", (to,).into_val(&e)),
        };
        e.invoke_contract::<()>(&lock, &Symbol::new(&e, name), args);
        Ok(())
    }

    /// Every call that waits, by number.
    pub fn queued(e: Env) -> Map<u32, Queued> {
        e.storage().instance().get(&Key::Queue).unwrap()
    }

    pub fn get(e: Env, id: u32) -> Option<Queued> {
        Self::queued(e).get(id)
    }
}

fn admin(e: &Env) -> Address {
    e.storage().instance().get(&Key::Admin).unwrap()
}

fn take(e: &Env, id: u32) -> Result<Queued, Error> {
    let mut q = OwnerDelay::queued(e.clone());
    let item = q.get(id).ok_or(Error::NotQueued)?;
    q.remove(id);
    let s = e.storage().instance();
    s.set(&Key::Queue, &q);
    s.extend_ttl(TTL_MIN, TTL_BUMP);
    Ok(item)
}

#[cfg(test)]
mod test;
