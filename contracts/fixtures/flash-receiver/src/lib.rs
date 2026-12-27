//! Test fixture: the receiver that Blend's `flash_loan` pays out to.
//!
//! The pool sends it the loan and then calls `exec_op`. It hands everything on
//! to the borrower, so whatever a flash loan takes out of a pool shows in the
//! borrower's own balance. scripts/attack-log.ts attacks with it.
#![no_std]

use soroban_sdk::{contract, contractimpl, token::TokenClient, Address, Env};

#[contract]
pub struct FlashReceiver;

#[contractimpl]
impl FlashReceiver {
    pub fn exec_op(e: Env, caller: Address, token: Address, amount: i128, _fee: i128) {
        TokenClient::new(&e, &token).transfer(&e.current_contract_address(), &caller, &amount);
    }
}
