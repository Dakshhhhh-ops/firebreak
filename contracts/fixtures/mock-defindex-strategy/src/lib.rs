//! Test fixture: a minimal DeFindex strategy for the vault leg when no testnet
//! DeFindex deployment is usable.
//!
//! Function signatures follow `DeFindexStrategyTrait` in paltalabs/defindex
//! `apps/contracts/strategies/core/src/lib.rs` (main, read 16 Dec 2026):
//! `__constructor(asset, init_args)`, `asset`, `deposit(amount, from)`,
//! `harvest(from, data)`, `balance(from)`, `withdraw(amount, from, to)`.
//! `get_keeper` matches the Blend strategy (`strategies/blend/src/lib.rs`).
//! Error codes reuse `StrategyError` values from `strategies/core/src/error.rs`.
//! It holds tokens 1:1 (HODL-style): no yield, no protocol underneath.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, token, Address, Bytes, Env, Val, Vec,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum StrategyError {
    NotInitialized = 401,
    InvalidArgument = 411,
    InsufficientBalance = 412,
    UnderflowOverflow = 413,
    OnlyPositiveAmountAllowed = 417,
    NotAuthorized = 418,
}

#[contracttype]
enum Key {
    Asset,
    Keeper,
    Bal(Address),
}

#[contract]
pub struct MockDefindexStrategy;

fn bal(e: &Env, who: &Address) -> i128 {
    e.storage()
        .persistent()
        .get(&Key::Bal(who.clone()))
        .unwrap_or(0)
}

fn positive(amount: i128) -> Result<(), StrategyError> {
    if amount <= 0 {
        return Err(StrategyError::OnlyPositiveAmountAllowed);
    }
    Ok(())
}

#[contractimpl]
impl MockDefindexStrategy {
    /// `init_args[0]` must be the keeper address.
    pub fn __constructor(e: Env, asset: Address, init_args: Vec<Val>) {
        let keeper: Address = soroban_sdk::TryFromVal::try_from_val(
            &e,
            &init_args.get(0).expect("init_args[0] = keeper"),
        )
        .expect("keeper must be an Address");
        e.storage().instance().set(&Key::Asset, &asset);
        e.storage().instance().set(&Key::Keeper, &keeper);
    }

    pub fn asset(e: Env) -> Result<Address, StrategyError> {
        e.storage()
            .instance()
            .get(&Key::Asset)
            .ok_or(StrategyError::NotInitialized)
    }

    pub fn get_keeper(e: Env) -> Result<Address, StrategyError> {
        e.storage()
            .instance()
            .get(&Key::Keeper)
            .ok_or(StrategyError::NotInitialized)
    }

    pub fn deposit(e: Env, amount: i128, from: Address) -> Result<i128, StrategyError> {
        positive(amount)?;
        from.require_auth();
        let asset = Self::asset(e.clone())?;
        token::Client::new(&e, &asset).transfer(&from, e.current_contract_address(), &amount);
        let b = bal(&e, &from)
            .checked_add(amount)
            .ok_or(StrategyError::UnderflowOverflow)?;
        e.storage().persistent().set(&Key::Bal(from), &b);
        Ok(b)
    }

    /// Keeper-only, like the Blend strategy. A no-op here: the mock earns nothing.
    pub fn harvest(e: Env, from: Address, _data: Option<Bytes>) -> Result<(), StrategyError> {
        from.require_auth();
        if from != Self::get_keeper(e)? {
            return Err(StrategyError::NotAuthorized);
        }
        Ok(())
    }

    pub fn balance(e: Env, from: Address) -> Result<i128, StrategyError> {
        Ok(bal(&e, &from))
    }

    pub fn withdraw(
        e: Env,
        amount: i128,
        from: Address,
        to: Address,
    ) -> Result<i128, StrategyError> {
        positive(amount)?;
        from.require_auth();
        let b = bal(&e, &from);
        if amount > b {
            return Err(StrategyError::InsufficientBalance);
        }
        let asset = Self::asset(e.clone())?;
        e.storage().persistent().set(&Key::Bal(from), &(b - amount));
        token::Client::new(&e, &asset).transfer(&e.current_contract_address(), &to, &amount);
        Ok(b - amount)
    }
}

#[cfg(test)]
mod test {
    extern crate std;
    use super::*;
    use soroban_sdk::{testutils::Address as _, vec, IntoVal};

    #[test]
    fn deposit_balance_withdraw_harvest() {
        let e = Env::default();
        e.mock_all_auths();
        let issuer = Address::generate(&e);
        let sac = e.register_stellar_asset_contract_v2(issuer);
        let keeper = Address::generate(&e);
        let init: Vec<Val> = vec![&e, keeper.into_val(&e)];
        let id = e.register(MockDefindexStrategy, (sac.address(), init));
        let c = MockDefindexStrategyClient::new(&e, &id);
        let vault = Address::generate(&e);
        token::StellarAssetClient::new(&e, &sac.address()).mint(&vault, &1_000);

        assert_eq!(c.asset(), sac.address());
        assert_eq!(c.get_keeper(), keeper);
        assert_eq!(c.deposit(&600, &vault), 600);
        assert_eq!(c.balance(&vault), 600);
        let to = Address::generate(&e);
        assert_eq!(c.withdraw(&200, &vault, &to), 400);
        assert_eq!(token::Client::new(&e, &sac.address()).balance(&to), 200);
        assert_eq!(
            c.try_withdraw(&401, &vault, &to),
            Err(Ok(StrategyError::InsufficientBalance))
        );
        assert_eq!(
            c.try_deposit(&0, &vault),
            Err(Ok(StrategyError::OnlyPositiveAmountAllowed))
        );
        c.harvest(&keeper, &None);
        assert_eq!(
            c.try_harvest(&vault, &None),
            Err(Ok(StrategyError::NotAuthorized))
        );
    }
}
