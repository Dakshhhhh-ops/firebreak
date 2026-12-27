//! Firebreak switch: lets the price door check every new loan of a Blend v2 pool
//! whose admin can only set the pool's status.
//!
//! The door closes a pool by raising `min_collateral`. A "pool-status-admin"
//! contract has no such right. So this contract owns the status admin and stands
//! between the door and the pool. To the door it looks like a pool. When the door
//! raises the number to its maximum, this contract puts the pool on ice (status 2),
//! where Blend refuses every new loan. When the door lowers it, the pool gets the
//! status its owners chose. The door does both around each request, inside one
//! transaction.
//!
//! On ice stops less than the door's number does. People in debt can take
//! collateral out straight at the pool, at any price. See docs/DOOR.md.
#![no_std]

use firebreak_core::{LEVEL_FROZEN, LEVEL_ON_ICE, LEVEL_UNSTABLE};
use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, Address, Env, IntoVal, TryFromVal, Val,
    Vec,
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

/// The door's number while it is closed.
pub const CLOSED: i128 = i128::MAX;

/// Blend's status of a pool that was never opened.
const SETUP: u32 = 6;

const DAY: u32 = 17_280;
const TTL_MIN: u32 = 29 * DAY;
const TTL_BUMP: u32 = 30 * DAY;

/// The door's own codes end at 7 and Blend's pool codes start at 1200.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    /// The pool's admin can set its status and nothing else, for good.
    StatusOnly = 101,
    /// The status admin does not belong to this contract yet.
    NotReady = 102,
    /// Nobody was offered the role.
    NoOffer = 103,
    /// The door is not in charge, so there is nothing to close.
    NotClosed = 104,
}

#[contracttype]
enum Key {
    /// The pool's owners. They get the status admin back together with the role.
    Owner,
    /// Who this contract obeys: the owners, or the door.
    Admin,
    /// Who may take that role with `accept_admin`.
    Offer,
    Pool,
    StatusAdmin,
    /// Whether the door's number is at [`CLOSED`].
    Closed,
    /// What the owners last wanted: 0, 2 or 4 as in Blend, or 3 for Blend's own rule.
    Status,
}

fn get<T: TryFromVal<Env, Val>>(e: &Env, k: Key) -> T {
    e.storage().instance().get(&k).unwrap()
}

fn set(e: &Env, k: Key, v: impl IntoVal<Env, Val>) {
    e.storage().instance().set(&k, &v);
}

/// The door passes this by being the direct caller.
fn require_admin(e: &Env) {
    e.storage().instance().extend_ttl(TTL_MIN, TTL_BUMP);
    get::<Address>(e, Key::Admin).require_auth();
}

fn pool_client(e: &Env) -> pool::Client<'_> {
    pool::Client::new(e, &get(e, Key::Pool))
}

fn status_admin_client(e: &Env) -> status_admin::Client<'_> {
    status_admin::Client::new(e, &get(e, Key::StatusAdmin))
}

/// Gives the pool the status that the door and the owners ask for together.
/// Closing works or the whole call fails. Opening may be refused by Blend's own
/// rule, when many of those who insure the pool want to leave. Then the pool stays
/// as it is, so the way out never depends on them.
fn settle(e: &Env) {
    let (c, via) = (pool_client(e), status_admin_client(e));
    let owners: u32 = get(e, Key::Status);
    if owners == LEVEL_FROZEN {
        via.set_status(&c.address, &LEVEL_FROZEN);
    } else if get(e, Key::Closed) {
        via.set_status(&c.address, &LEVEL_ON_ICE);
    } else if via.try_set_status(&c.address, &owners).is_ok() && owners == LEVEL_UNSTABLE {
        c.update_status(); // Blend's own rule decides: active, on ice or frozen
    }
}

#[contract]
pub struct Switch;

#[contractimpl]
impl Switch {
    /// One switch for one pool, whose admin is a status admin that serves no other
    /// pool. It does nothing until `hand_over`.
    pub fn __constructor(e: Env, owner: Address, pool: Address) {
        let status_admin = pool::Client::new(&e, &pool).get_admin();
        set(&e, Key::Owner, owner.clone());
        set(&e, Key::Admin, owner);
        set(&e, Key::Pool, pool);
        set(&e, Key::StatusAdmin, status_admin);
        set(&e, Key::Closed, false);
        e.storage().instance().extend_ttl(TTL_MIN, TTL_BUMP);
    }

    // ---- the owners

    /// Makes this contract the owner of the status admin and offers its own role to
    /// `door`, whose `install` is the next and last step. Whoever owns the status
    /// admin today has to sign this very call, with the transfer inside it. The pool
    /// keeps its status. `live_until_ledger` is any ledger from now on.
    pub fn hand_over(e: Env, door: Address, live_until_ledger: u32) {
        require_admin(&e);
        let c = status_admin_client(&e);
        c.transfer_ownership(&e.current_contract_address(), &live_until_ledger);
        c.accept_ownership();
        let status = match pool_client(&e).get_config().status {
            // An admin set these.
            s @ (0 | LEVEL_ON_ICE | LEVEL_FROZEN) => s,
            // No loan may be what opens it.
            SETUP => LEVEL_FROZEN,
            _ => LEVEL_UNSTABLE,
        };
        set(&e, Key::Status, status);
        set(&e, Key::Offer, door);
    }

    /// The way out is the door's `give_back`. This one is for owners who stop before
    /// `install`, and for a successor who got the role. If `to` doesn't sign this
    /// call as well, the ownership stays on offer until `live_until_ledger`, for the
    /// status admin's own `accept_ownership`.
    pub fn return_status_admin(e: Env, to: Address, live_until_ledger: u32) {
        require_admin(&e);
        let c = status_admin_client(&e);
        c.transfer_ownership(&to, &live_until_ledger);
        let _ = c.try_accept_ownership();
    }

    // ---- anyone

    /// Blend's public `update_status` can lift status 2 when many of those who
    /// insure the pool want to leave. This puts the pool back on ice, or freezes it
    /// if its owners wanted that.
    pub fn close(e: Env) -> Result<(), Error> {
        if !get::<bool>(&e, Key::Closed) {
            return Err(Error::NotClosed);
        }
        settle(&e);
        Ok(())
    }

    // ---- what the door asks of a pool

    pub fn get_admin(e: Env) -> Address {
        get(&e, Key::Admin)
    }

    pub fn propose_admin(e: Env, new_admin: Address) {
        require_admin(&e);
        set(&e, Key::Offer, new_admin);
    }

    /// The owners get the status admin back in the same call. Fails while that isn't
    /// this contract's. Otherwise a door could close the pool with its owner's
    /// signature and never open it.
    pub fn accept_admin(e: Env) -> Result<(), Error> {
        let offer = e.storage().instance().get(&Key::Offer);
        let offer: Address = offer.ok_or(Error::NoOffer)?;
        offer.require_auth();
        let (c, me) = (status_admin_client(&e), e.current_contract_address());
        if c.get_owner() != Some(me.clone()) {
            return Err(Error::NotReady);
        }
        let owner: Address = get(&e, Key::Owner);
        let home = offer == owner;
        // This also ends an offer that `return_status_admin` left open.
        c.transfer_ownership(if home { &owner } else { &me }, &e.ledger().sequence());
        if home {
            let _ = c.try_accept_ownership();
        }
        set(&e, Key::Admin, offer);
        e.storage().instance().remove(&Key::Offer);
        Ok(())
    }

    /// The pool's own answer, with the door's number while that is at its maximum.
    pub fn get_config(e: Env) -> pool::PoolConfig {
        let mut cfg = pool_client(&e).get_config();
        if get(&e, Key::Closed) {
            cfg.min_collateral = CLOSED;
        }
        cfg
    }

    /// `min_collateral` is [`CLOSED`], which puts the pool on ice, or the pool's own
    /// number, which gives it the owners' status. Nothing else can change.
    pub fn update_pool(
        e: Env,
        backstop_take_rate: u32,
        max_positions: u32,
        min_collateral: i128,
    ) -> Result<(), Error> {
        require_admin(&e);
        let cfg = pool_client(&e).get_config();
        let closed = min_collateral == CLOSED;
        let same = (cfg.bstop_rate, cfg.max_positions) == (backstop_take_rate, max_positions);
        if !same || !(closed || min_collateral == cfg.min_collateral) {
            return Err(Error::StatusOnly);
        }
        set(&e, Key::Closed, closed);
        settle(&e);
        Ok(())
    }

    /// The owners' own status. While the door is in charge, 2 and 4 hold through
    /// every request, and 0 and 3 count for as long as a request passes through.
    pub fn set_status(e: Env, pool_status: u32) {
        require_admin(&e);
        let pool: Address = get(&e, Key::Pool);
        status_admin_client(&e).set_status(&pool, &pool_status); // Blend checks it
        set(&e, Key::Status, pool_status);
        settle(&e);
    }

    /// Only for the door. Anybody else calls the pool itself.
    pub fn submit(
        e: Env,
        from: Address,
        spender: Address,
        to: Address,
        requests: Vec<pool::Request>,
    ) -> pool::Positions {
        require_admin(&e);
        pool_client(&e).submit(&from, &spender, &to, &requests)
    }

    /// Only for the door. Anybody else calls the pool itself.
    pub fn flash_loan(
        e: Env,
        from: Address,
        flash_loan: pool::FlashLoan,
        requests: Vec<pool::Request>,
    ) -> pool::Positions {
        require_admin(&e);
        pool_client(&e).flash_loan(&from, &flash_loan, &requests)
    }

    pub fn get_positions(e: Env, address: Address) -> pool::Positions {
        pool_client(&e).get_positions(&address)
    }

    pub fn get_reserve(e: Env, asset: Address) -> pool::Reserve {
        pool_client(&e).get_reserve(&asset)
    }

    pub fn get_reserve_list(e: Env) -> Vec<Address> {
        pool_client(&e).get_reserve_list()
    }

    pub fn get_auction(e: Env, auction_type: u32, user: Address) -> pool::AuctionData {
        pool_client(&e).get_auction(&auction_type, &user)
    }

    // ---- what a status admin can't do

    pub fn queue_set_reserve(
        _e: Env,
        _asset: Address,
        _metadata: pool::ReserveConfig,
    ) -> Result<(), Error> {
        Err(Error::StatusOnly)
    }

    pub fn cancel_set_reserve(_e: Env, _asset: Address) -> Result<(), Error> {
        Err(Error::StatusOnly)
    }

    pub fn set_emissions_config(
        _e: Env,
        _res_emission_metadata: Vec<pool::ReserveEmissionMetadata>,
    ) -> Result<(), Error> {
        Err(Error::StatusOnly)
    }

    // ---- views

    pub fn pool(e: Env) -> Address {
        get(&e, Key::Pool)
    }

    pub fn status_admin(e: Env) -> Address {
        get(&e, Key::StatusAdmin)
    }

    /// What the owners last wanted. Fails before `hand_over`.
    pub fn owners_status(e: Env) -> u32 {
        get(&e, Key::Status)
    }
}

#[cfg(test)]
mod test;
