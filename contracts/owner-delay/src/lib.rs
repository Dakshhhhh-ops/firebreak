//! Firebreak owner delay: an owner for lock v3 and its policy engine that makes their owner's changes wait.
//!
//! Make this contract the lock's owner and the engine's DAO (and guardian), and every
//! owner call of the lock, `install` (taking the pool's admin role) included, and every
//! DAO call of the engine, `set_policy` included, goes through here: the admin queues
//! one, and anybody can run it once `delay` seconds have passed and for `grace` seconds
//! after that. Later it is refused: a stale call has to be queued again, and wait again.
//! The admin can cancel a queued call at any time. The one call that does not wait is
//! `freeze`: the admin may make the pool's status stricter at once. Every other change,
//! including any that lifts a freeze, waits the delay.
//! The admin itself is changed only by a queued call (`Target::Delay`, `set_admin`), which waits the delay like
//! every other change. Nothing changes the lock, the engine, the delay or the grace. Not audited, on testnet only.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, Address, Env, IntoVal, Map,
    Symbol, TryFromVal, Val, Vec,
};

/// The lock's owner functions and how many arguments each takes. Nothing else can be queued.
/// `install` is here so that a lock owned by this contract can take a pool's admin role at all:
/// it waits the delay like every other change.
const OWNER_CALLS: [(&str, u32); 9] = [
    ("install", 0),
    ("set_rule", 3),
    ("give_back", 1),
    ("set_status", 1),
    ("update_pool", 3),
    ("queue_set_reserve", 2),
    ("cancel_set_reserve", 1),
    ("set_emissions_config", 1),
    ("set_require_all_refs", 1),
];

/// The policy engine's DAO functions and how many arguments each takes. Nothing else can be
/// queued for the engine. Its guardian is only the contract it calls to freeze, never a signer.
const ENGINE_CALLS: [(&str, u32); 4] = [
    ("set_policy", 3),
    ("set_mode", 3),
    ("remove_policy", 2),
    ("resolve", 2),
];

/// The owner delay's own queued calls: only a new admin. It is run here, not by calling a contract.
const DELAY_CALLS: [(&str, u32); 1] = [("set_admin", 1)];

/// Which contract a queued call is made to. `Delay` is this contract itself.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Target {
    Lock,
    Engine,
    Delay,
}

/// A call that the owner may make: to the lock one of `OWNER_CALLS`, to the engine one of
/// `ENGINE_CALLS`, to this contract one of `DELAY_CALLS`, with its arguments.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Call {
    pub target: Target,
    pub name: Symbol,
    pub args: Vec<Val>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Queued {
    pub call: Call,
    /// The ledger time from which `run` may make the call.
    pub runs_at: u64,
    /// The last ledger time at which `run` may make it: `runs_at` plus the grace.
    pub expires_at: u64,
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
    // 5 is left out: on the ledger, a multisig signed by too few shows as contract #5.
    /// Not one of the lock's owner functions, or not its number of arguments.
    NotAnOwnerCall = 6,
    /// `freeze` takes only a status that stops more than the pool's status now.
    NotStricter = 7,
    /// The constructor refuses a delay of 0.
    NoDelay = 8,
    /// The call's grace is over: it was not run in time, and can only be cancelled.
    Expired = 9,
    /// The constructor refuses a grace of 0.
    NoGrace = 10,
    /// `set_admin`'s argument is not an address.
    NotAnAddress = 11,
}

/// The admin queued call `id`.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct QueueCall {
    #[topic]
    pub id: u32,
    pub call: Call,
    pub runs_at: u64,
    pub expires_at: u64,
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

/// Call `id`, a queued `set_admin`, made `admin` the owner delay's admin in place of `was`.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SetAdmin {
    #[topic]
    pub id: u32,
    pub admin: Address,
    pub was: Address,
}

/// The admin set the pool's status from `was` to `pool_status`, at once.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Freeze {
    #[topic]
    pub pool_status: u32,
    pub was: u32,
}

#[contracttype]
enum Key {
    Admin,
    Lock,
    Engine,
    Delay,
    Grace,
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
    /// `grace`: how long a call may still run after its delay. A call that waited longer is stale (what the
    /// admin meant then may not hold now), so it must be queued again in public; scripts/install-lock.ts takes 7 days.
    pub fn __constructor(
        e: Env,
        admin: Address,
        lock: Address,
        engine: Address,
        delay: u64,
        grace: u64,
    ) -> Result<(), Error> {
        if delay == 0 {
            return Err(Error::NoDelay);
        }
        if grace == 0 {
            return Err(Error::NoGrace);
        }
        let s = e.storage().instance();
        s.set(&Key::Admin, &admin);
        s.set(&Key::Lock, &lock);
        s.set(&Key::Engine, &engine);
        s.set(&Key::Delay, &delay);
        s.set(&Key::Grace, &grace);
        s.set(&Key::Next, &0u32);
        s.extend_ttl(TTL_MIN, TTL_BUMP);
        Ok(())
    }

    /// The admin only. Returns the call's number.
    pub fn queue(e: Env, call: Call) -> Result<u32, Error> {
        admin(&e)?.require_auth();
        let allowed: &[(&str, u32)] = match call.target {
            Target::Lock => &OWNER_CALLS,
            Target::Engine => &ENGINE_CALLS,
            Target::Delay => &DELAY_CALLS,
        };
        let known = allowed
            .iter()
            .any(|(name, n)| call.name == Symbol::new(&e, name) && call.args.len() == *n);
        if !known {
            return Err(Error::NotAnOwnerCall);
        }
        if call.target == Target::Delay {
            new_admin(&e, &call)?;
        }
        let s = e.storage().instance();
        let id: u32 = s.get(&Key::Next).ok_or(Error::NotSet)?;
        let delay: u64 = s.get(&Key::Delay).ok_or(Error::NotSet)?;
        let grace: u64 = s.get(&Key::Grace).ok_or(Error::NotSet)?;
        let runs_at = e
            .ledger()
            .timestamp()
            .checked_add(delay)
            .ok_or(Error::TooBig)?;
        let expires_at = runs_at.checked_add(grace).ok_or(Error::TooBig)?;
        let next = id.checked_add(1).ok_or(Error::TooBig)?;
        let k = Key::Call(id);
        let p = e.storage().persistent();
        p.set(
            &k,
            &Queued {
                call: call.clone(),
                runs_at,
                expires_at,
            },
        );
        p.extend_ttl(&k, TTL_MIN, TTL_BUMP);
        s.set(&Key::Next, &next);
        s.extend_ttl(TTL_MIN, TTL_BUMP);
        e.events().publish_event(&QueueCall {
            id,
            call,
            runs_at,
            expires_at,
        });
        Ok(id)
    }

    /// The admin only, also after the call's grace is over.
    pub fn cancel(e: Env, id: u32) -> Result<(), Error> {
        admin(&e)?.require_auth();
        take(&e, id)?;
        e.events().publish_event(&CancelCall { id });
        Ok(())
    }

    /// Anybody, from `runs_at` to `expires_at`. The lock or the engine sees this contract, its owner, as the caller.
    pub fn run(e: Env, id: u32) -> Result<(), Error> {
        let Queued {
            call,
            runs_at,
            expires_at,
        } = Self::get(e.clone(), id).ok_or(Error::NotQueued)?;
        let now = e.ledger().timestamp();
        if now < runs_at {
            return Err(Error::TooEarly);
        }
        if now > expires_at {
            return Err(Error::Expired);
        }
        take(&e, id)?;
        let to = match call.target {
            Target::Lock => lock(&e)?,
            Target::Engine => engine(&e)?,
            Target::Delay => {
                let (admin, was) = (new_admin(&e, &call)?, admin(&e)?);
                e.storage().instance().set(&Key::Admin, &admin);
                e.events().publish_event(&SetAdmin { id, admin, was });
                e.events().publish_event(&RunCall { id });
                return Ok(());
            }
        };
        // Val: the engine's `resolve` returns the incident it closed.
        e.invoke_contract::<Val>(&to, &call.name, call.args);
        e.events().publish_event(&RunCall { id });
        Ok(())
    }

    /// The admin only, at once: the lock's `set_status`, for a status that stops more than
    /// the pool's status now. Only 2 (on ice, set by the admin) and 4 (frozen, set by the admin).
    pub fn freeze(e: Env, pool_status: u32) -> Result<(), Error> {
        admin(&e)?.require_auth();
        let lock = lock(&e)?;
        let pool: Address = e.invoke_contract(&lock, &Symbol::new(&e, "pool"), Vec::new(&e));
        let config: Map<Symbol, Val> =
            e.invoke_contract(&pool, &Symbol::new(&e, "get_config"), Vec::new(&e));
        let was = config
            .try_get(Symbol::new(&e, "status"))
            .ok()
            .flatten()
            .and_then(|v| u32::try_from_val(&e, &v).ok())
            .ok_or(Error::NotSet)?;
        if !stricter(pool_status, was) {
            return Err(Error::NotStricter);
        }
        let args = (pool_status,).into_val(&e);
        e.invoke_contract::<()>(&lock, &Symbol::new(&e, "set_status"), args);
        e.events().publish_event(&Freeze { pool_status, was });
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

/// The new admin of a queued `set_admin`, its only argument.
fn new_admin(e: &Env, call: &Call) -> Result<Address, Error> {
    let v = call.args.get(0).ok_or(Error::NotAnAddress)?;
    Address::try_from_val(e, &v).map_err(|_| Error::NotAnAddress)
}

fn lock(e: &Env) -> Result<Address, Error> {
    e.storage().instance().get(&Key::Lock).ok_or(Error::NotSet)
}

fn engine(e: &Env) -> Result<Address, Error> {
    e.storage()
        .instance()
        .get(&Key::Engine)
        .ok_or(Error::NotSet)
}

/// How much a Blend v2 pool status stops, from nothing to most. 0 and 1 are active.
/// 3 stops loans, and the pool's `update_status` may lift it; 2 stops loans until the
/// admin lifts it. 5 also stops deposits and `update_status` may lift it; 4 and 6
/// (set up, not yet active) stop the same until the admin lifts them.
fn tightness(status: u32) -> Option<u32> {
    match status {
        0 | 1 => Some(0),
        3 => Some(1),
        2 => Some(2),
        5 => Some(3),
        4 | 6 => Some(4),
        _ => None,
    }
}

/// `freeze` may only set 2 or 4, and only above the status now.
fn stricter(to: u32, was: u32) -> bool {
    match (tightness(to), tightness(was)) {
        (Some(to_t), Some(was_t)) => matches!(to, 2 | 4) && to_t > was_t,
        _ => false,
    }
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
