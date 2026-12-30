//! Firebreak owner delay: an owner for lock v3 that makes its owner's changes wait.
//!
//! Lock v3 lets its owner call `set_rule` and `give_back` at once. Make this
//! contract the lock's owner and those calls go through here: the admin queues
//! one, and anybody can run it once `delay` seconds have passed. The admin can
//! cancel a queued call before then. Nothing here changes the admin, the lock or
//! the delay, and nothing runs early. Not audited, on testnet only.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, Address, Env, IntoVal,
    Symbol,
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
    /// A value the constructor stores is missing. It can't be, but the call stops with a number, not a panic.
    NotSet = 3,
    /// The ledger time plus the delay, or the next number, does not fit.
    TooBig = 4,
}

/// The admin queued call `id`.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct QueueCall {
    #[topic]
    pub id: u32,
    pub call: Call,
    pub runs_at: u64,
}

/// The admin cancelled call `id`.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CancelCall {
    #[topic]
    pub id: u32,
}

/// Call `id` was made to the lock.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RunCall {
    #[topic]
    pub id: u32,
}

#[contracttype]
enum Key {
    Admin,
    Lock,
    Delay,
    Next,
    /// One persistent entry for each waiting call.
    Call(u32),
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
        s.extend_ttl(TTL_MIN, TTL_BUMP);
    }

    /// The admin only. Returns the call's number.
    pub fn queue(e: Env, call: Call) -> Result<u32, Error> {
        admin(&e)?.require_auth();
        let s = e.storage().instance();
        let id: u32 = s.get(&Key::Next).ok_or(Error::NotSet)?;
        let delay: u64 = s.get(&Key::Delay).ok_or(Error::NotSet)?;
        let runs_at = e
            .ledger()
            .timestamp()
            .checked_add(delay)
            .ok_or(Error::TooBig)?;
        let next = id.checked_add(1).ok_or(Error::TooBig)?;
        let k = Key::Call(id);
        let p = e.storage().persistent();
        p.set(
            &k,
            &Queued {
                call: call.clone(),
                runs_at,
            },
        );
        p.extend_ttl(&k, TTL_MIN, TTL_BUMP);
        s.set(&Key::Next, &next);
        s.extend_ttl(TTL_MIN, TTL_BUMP);
        e.events().publish_event(&QueueCall { id, call, runs_at });
        Ok(id)
    }

    /// The admin only.
    pub fn cancel(e: Env, id: u32) -> Result<(), Error> {
        admin(&e)?.require_auth();
        take(&e, id)?;
        e.events().publish_event(&CancelCall { id });
        Ok(())
    }

    /// Anybody, once the delay has passed. The lock sees this contract, its owner, as the caller.
    pub fn run(e: Env, id: u32) -> Result<(), Error> {
        let Queued { call, runs_at } = Self::get(e.clone(), id).ok_or(Error::NotQueued)?;
        if e.ledger().timestamp() < runs_at {
            return Err(Error::TooEarly);
        }
        take(&e, id)?;
        let lock: Address = e
            .storage()
            .instance()
            .get(&Key::Lock)
            .ok_or(Error::NotSet)?;
        let (name, args) = match call {
            Call::SetRule(asset, cap, gap) => ("set_rule", (asset, cap, gap).into_val(&e)),
            Call::GiveBack(to) => ("give_back", (to,).into_val(&e)),
        };
        e.invoke_contract::<()>(&lock, &Symbol::new(&e, name), args);
        e.events().publish_event(&RunCall { id });
        Ok(())
    }

    /// The number the next queued call gets. Calls below it are waiting if `get` finds them.
    pub fn next(e: Env) -> u32 {
        e.storage().instance().get(&Key::Next).unwrap_or(0)
    }

    pub fn get(e: Env, id: u32) -> Option<Queued> {
        e.storage().persistent().get(&Key::Call(id))
    }
}

fn admin(e: &Env) -> Result<Address, Error> {
    e.storage().instance().get(&Key::Admin).ok_or(Error::NotSet)
}

fn take(e: &Env, id: u32) -> Result<Queued, Error> {
    let k = Key::Call(id);
    let item = OwnerDelay::get(e.clone(), id).ok_or(Error::NotQueued)?;
    e.storage().persistent().remove(&k);
    e.storage().instance().extend_ttl(TTL_MIN, TTL_BUMP);
    Ok(item)
}

#[cfg(test)]
mod test;
