//! Test fixture: a vault that lends one token against another, up to half of its value.
//!
//! It shows what an app adds to use the price check: `firebreak_check::price`, in [`price_of`].
//! A vault created with `checked: false` reads the newest price instead, like many apps do.
//!
//! Kept small on purpose, so not for real money: no interest, no liquidation, and nobody can
//! take out what was put in to be lent. It has no owner, and nobody can change its rule.
#![no_std]

use firebreak_check::{Asset, PriceData, RefSource};
use soroban_sdk::{
    contract, contractclient, contracterror, contractimpl, contracttype, panic_with_error,
    token::TokenClient, Address, Env,
};

const DAY: u32 = 17_280;

#[contracttype]
enum Key {
    Setup,
    Position(Address),
}

#[contracttype]
#[derive(Clone)]
pub struct Setup {
    /// The token people leave as security, and the token they borrow. Both with 7 decimals.
    pub collateral: Address,
    pub money: Address,
    pub feed: Address,
    /// The vault's own engine. None in the vault that doesn't ask.
    pub engine: Option<Address>,
}

#[contracttype]
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct Position {
    pub collateral: i128,
    pub debt: i128,
}

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    BadAmount = 1,
    /// The debt would be more than half of what the security is worth.
    NotCovered = 2,
}

#[contractclient(name = "NewestClient")]
pub trait Newest {
    fn lastprice(e: Env, asset: Asset) -> Option<PriceData>;
    fn decimals(e: Env) -> u32;
}

/// The price that counts before money leaves, and its decimals.
fn price_of(e: &Env, s: &Setup) -> (i128, u32) {
    if let Some(engine) = &s.engine {
        let price = firebreak_check::price(e, engine, &s.collateral);
        return (price.low, price.decimals);
    }
    let feed = NewestClient::new(e, &s.feed);
    let newest = feed.lastprice(&Asset::Stellar(s.collateral.clone()));
    (newest.unwrap().price, feed.decimals())
}

/// Fails unless the security is worth at least twice the debt.
fn require_covered(e: &Env, s: &Setup, p: &Position) {
    let (price, decimals) = price_of(e, s);
    let worth = p.collateral.checked_mul(price).unwrap();
    let owed = p.debt.checked_mul(2 * 10i128.pow(decimals)).unwrap();
    if worth < owed {
        panic_with_error!(e, Error::NotCovered);
    }
}

fn require(e: &Env, ok: bool) {
    if !ok {
        panic_with_error!(e, Error::BadAmount);
    }
}

fn save(e: &Env, who: &Address, p: &Position) {
    let (key, s) = (Key::Position(who.clone()), e.storage().persistent());
    s.set(&key, p);
    s.extend_ttl(&key, 29 * DAY, 30 * DAY);
    e.storage().instance().extend_ttl(29 * DAY, 30 * DAY);
}

#[contract]
pub struct SampleVault;

#[contractimpl]
impl SampleVault {
    /// `feed` and `second` name the collateral by its token address. With `checked`, the
    /// vault creates its own engine and sets the rule, once and for all.
    pub fn __constructor(
        e: Env,
        collateral: Address,
        money: Address,
        feed: Address,
        second: Address,
        checked: bool,
    ) {
        let engine = checked.then(|| {
            let engine = firebreak_check::own_engine(&e);
            let name = Asset::Stellar(collateral.clone());
            let second = RefSource::Sep40(second, name.clone());
            let rule = firebreak_check::tested_rule(&e, feed.clone(), name, second);
            firebreak_check::set_rule(&e, &engine, &collateral, &rule);
            engine
        });
        let setup = Setup {
            collateral,
            money,
            feed,
            engine,
        };
        e.storage().instance().set(&Key::Setup, &setup);
    }

    pub fn setup(e: Env) -> Setup {
        e.storage().instance().get(&Key::Setup).unwrap()
    }

    pub fn position(e: Env, who: Address) -> Position {
        let key = Key::Position(who);
        e.storage().persistent().get(&key).unwrap_or_default()
    }

    /// Leaves `collateral` as security, which may be 0, and borrows `amount`.
    pub fn borrow(e: Env, who: Address, collateral: i128, amount: i128) {
        who.require_auth();
        require(&e, collateral >= 0 && amount > 0);
        let (s, mut p) = (
            Self::setup(e.clone()),
            Self::position(e.clone(), who.clone()),
        );
        p.collateral += collateral;
        p.debt += amount;
        require_covered(&e, &s, &p);
        save(&e, &who, &p);
        let vault = e.current_contract_address();
        if collateral > 0 {
            TokenClient::new(&e, &s.collateral).transfer(&who, &vault, &collateral);
        }
        TokenClient::new(&e, &s.money).transfer(&vault, &who, &amount);
    }

    /// Pays back up to `amount`, never more than the debt. Needs no price.
    pub fn repay(e: Env, who: Address, amount: i128) -> i128 {
        who.require_auth();
        require(&e, amount > 0);
        let (s, mut p) = (
            Self::setup(e.clone()),
            Self::position(e.clone(), who.clone()),
        );
        let paid = amount.min(p.debt);
        p.debt -= paid;
        save(&e, &who, &p);
        TokenClient::new(&e, &s.money).transfer(&who, &e.current_contract_address(), &paid);
        paid
    }

    /// Takes security back. Whoever owes nothing needs no price for that.
    pub fn withdraw(e: Env, who: Address, amount: i128) {
        who.require_auth();
        let (s, mut p) = (
            Self::setup(e.clone()),
            Self::position(e.clone(), who.clone()),
        );
        require(&e, amount > 0 && amount <= p.collateral);
        p.collateral -= amount;
        if p.debt > 0 {
            require_covered(&e, &s, &p);
        }
        save(&e, &who, &p);
        TokenClient::new(&e, &s.collateral).transfer(&e.current_contract_address(), &who, &amount);
    }
}

#[cfg(test)]
mod test;
