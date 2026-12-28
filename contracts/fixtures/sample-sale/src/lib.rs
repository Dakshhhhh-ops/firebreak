//! Test fixture: a sale of one token, paid with another whose price comes from a feed.
//!
//! The second sample app of the price check, `firebreak_check::price`, and no lender. The buyer's
//! money counts at the lowest price of the window. So nobody gets the tokens for a false high price.
//!
//! Kept small on purpose, so not for real money: the seller can't stop it, change the price or
//! take unsold tokens back.
#![no_std]

use firebreak_check::{Asset, RefSource};
use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, panic_with_error, token::TokenClient,
    Address, Env, Symbol,
};

const DAY: u32 = 17_280;
const SETUP: Symbol = soroban_sdk::symbol_short!("setup");

#[contracttype]
#[derive(Clone)]
pub struct Setup {
    /// Gets the money.
    pub seller: Address,
    /// The token for sale, and the token people pay with. Both with the same decimals.
    pub token: Address,
    pub money: Address,
    /// What one token costs, in the unit and with the decimals of the feed.
    pub price: i128,
    /// The sale's own engine.
    pub engine: Address,
}

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    BadAmount = 1,
    /// The money buys fewer tokens than the buyer wants at least.
    TooFew = 2,
}

#[contract]
pub struct SampleSale;

#[contractimpl]
impl SampleSale {
    /// `feed` and `second` name the money by its token address.
    pub fn __constructor(
        e: Env,
        seller: Address,
        token: Address,
        money: Address,
        price: i128,
        feed: Address,
        second: Address,
    ) {
        if price <= 0 {
            panic_with_error!(&e, Error::BadAmount);
        }
        let engine = firebreak_check::own_engine(&e);
        let name = Asset::Stellar(money.clone());
        let second = RefSource::Sep40(second, name.clone());
        let rule = firebreak_check::tested_rule(&e, feed, name, second);
        firebreak_check::set_rule(&e, &engine, &money, &rule);
        let setup = Setup {
            seller,
            token,
            money,
            price,
            engine,
        };
        e.storage().instance().set(&SETUP, &setup);
    }

    pub fn setup(e: Env) -> Setup {
        e.storage().instance().get(&SETUP).unwrap()
    }

    /// Pays `amount` of the money and returns how many tokens it bought, never fewer than `least`.
    pub fn buy(e: Env, who: Address, amount: i128, least: i128) -> i128 {
        who.require_auth();
        let s = Self::setup(e.clone());
        if amount <= 0 {
            panic_with_error!(&e, Error::BadAmount);
        }
        let price = firebreak_check::price(&e, &s.engine, &s.money);
        // Rounded down, for the seller.
        let bought = amount.checked_mul(price.low).unwrap() / s.price;
        if bought < least.max(1) {
            panic_with_error!(&e, Error::TooFew);
        }
        e.storage().instance().extend_ttl(29 * DAY, 30 * DAY);
        TokenClient::new(&e, &s.money).transfer(&who, &s.seller, &amount);
        TokenClient::new(&e, &s.token).transfer(&e.current_contract_address(), &who, &bought);
        bought
    }
}

#[cfg(test)]
mod test;
