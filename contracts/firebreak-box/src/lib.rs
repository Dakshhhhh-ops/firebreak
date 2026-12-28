//! Firebreak box: holds one user's collateral and debt at a Blend v2 pool whose admin
//! can only set the pool's status.
//!
//! The pool asks the owner of a position for consent, and the owner of this one is this
//! contract. It obeys its user alone, and while they owe something it lets collateral out
//! only through the price door. The switch makes the boxes and lends to nobody else.
//! The user pays and receives. Tokens that land here all the same are theirs with
//! `collect`. See docs/LOAN-BOXES.md.
#![no_std]

use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contract, contractclient, contracterror, contractimpl, contracttype, symbol_short,
    token::TokenClient,
    vec, Address, Env, IntoVal, Symbol, Vec,
};

/// Client and types from the deployed Blend v2 pool WASM (see vendor/README.md).
#[allow(clippy::too_many_arguments)] // generated
pub mod pool {
    soroban_sdk::contractimport!(file = "../../vendor/blend-v2/pool.wasm");
}

/// Blend's requests with which no collateral leaves and no debt comes: deposit, withdraw
/// a deposit, add collateral, repay.
const HARMLESS: [u32; 4] = [0, 1, 2, 5];

/// The switch shows this number while a door is in charge.
const CLOSED: i128 = i128::MAX;
const DAY: u32 = 17_280;
const BOX: Symbol = symbol_short!("box");

/// What the door answers.
#[contracttype]
pub enum Outcome {
    Done,
    Refused(Address, u32),
}

/// What a box asks the switch, and the door.
#[contractclient(name = "LockClient")]
pub trait Lock {
    fn get_admin(e: Env) -> Address;
    fn get_config(e: Env) -> pool::PoolConfig;
    fn submit(
        e: Env,
        from: Address,
        spender: Address,
        to: Address,
        requests: Vec<pool::Request>,
    ) -> Outcome;
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    /// The door didn't accept a price. Nothing has happened.
    Refused = 201,
    /// This takes collateral out or adds debt, and a debt would be left. Use `submit`.
    UseTheDoor = 202,
}

/// Asks the user, and answers with this box, its user, the pool and the switch.
fn signed(e: &Env) -> (Address, Address, pool::Client<'_>, LockClient<'_>) {
    let s = e.storage().instance();
    s.extend_ttl(29 * DAY, 30 * DAY);
    let (user, pool, switch): (Address, Address, Address) = s.get(&BOX).unwrap();
    user.require_auth();
    let (pool, switch) = (pool::Client::new(e, &pool), LockClient::new(e, &switch));
    (e.current_contract_address(), user, pool, switch)
}

#[contract]
pub struct LoanBox;

#[contractimpl]
impl LoanBox {
    pub fn __constructor(e: Env, user: Address, pool: Address, switch: Address) {
        e.storage().instance().set(&BOX, &(user, pool, switch));
    }

    /// Blend's requests, through the door.
    pub fn submit(e: Env, requests: Vec<pool::Request>) -> Result<(), Error> {
        let (me, user, pool, switch) = signed(&e);
        let door = LockClient::new(&e, &switch.get_admin());
        // One consent, for exactly this call. If somebody else uses it, the door's fails.
        let context = ContractContext {
            contract: pool.address,
            fn_name: symbol_short!("submit"),
            args: (&me, &user, &user, &requests).into_val(&e),
        };
        let consent = InvokerContractAuthEntry::Contract(SubContractInvocation {
            context,
            sub_invocations: vec![&e],
        });
        e.authorize_as_current_contract(vec![&e, consent]);
        match door.submit(&me, &user, &user, &requests) {
            Outcome::Done => Ok(()),
            Outcome::Refused(..) => Err(Error::Refused),
        }
    }

    /// Straight to the pool, without the door or a price: to pay back, to add collateral,
    /// and to leave without a debt. Everything, if no door is in charge any more.
    pub fn submit_direct(e: Env, requests: Vec<pool::Request>) -> Result<(), Error> {
        let (me, user, pool, switch) = signed(&e);
        let after = pool.submit(&me, &user, &user, &requests);
        let ok = requests.iter().all(|r| HARMLESS.contains(&r.request_type));
        if !ok && !after.liabilities.is_empty() && switch.get_config().min_collateral == CLOSED {
            return Err(Error::UseTheDoor);
        }
        Ok(())
    }

    /// The pool's rewards, to the user.
    pub fn claim(e: Env, reserve_token_ids: Vec<u32>) -> i128 {
        let (me, user, pool, _) = signed(&e);
        pool.claim(&me, &reserve_token_ids, &user)
    }

    /// All of one token that is in the box, to the user. Blend pays the buyer of a bad debt
    /// here, and anybody can send something.
    pub fn collect(e: Env, token: Address) {
        let (me, user, ..) = signed(&e);
        let token = TokenClient::new(&e, &token);
        token.transfer(&me, &user, &token.balance(&me));
    }
}
