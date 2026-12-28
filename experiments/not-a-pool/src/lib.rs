//! Shows one thing: a contract that is no lending pool can ask our price rule too.
//!
//! This toy creates dollar tokens against a deposit, so a price that is too high
//! costs it money. It asks the policy engine's `check` first, the call that the lock
//! makes, and counts with the price that the engine has judged. The engine stays as
//! it is: a policy belongs to an address, and any contract has one.
//!
//! It is no product. It holds no tokens, and nothing here is deployed.
#![no_std]

use firebreak_policy::PolicyEngineClient;
use soroban_sdk::{contract, contracterror, contractimpl, symbol_short, Address, Env};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum Error {
    PriceNotNormal = 1,
}

#[contract]
pub struct Mint;

#[contractimpl]
impl Mint {
    pub fn __constructor(e: Env, engine: Address, asset: Address) {
        let s = e.storage().instance();
        s.set(&symbol_short!("engine"), &engine);
        s.set(&symbol_short!("asset"), &asset);
    }

    /// Dollars for `deposit` at half its value, in the feed's decimals.
    pub fn mint(e: Env, deposit: i128) -> Result<i128, Error> {
        let s = e.storage().instance();
        let engine: Address = s.get(&symbol_short!("engine")).unwrap();
        let asset: Address = s.get(&symbol_short!("asset")).unwrap();
        let check =
            PolicyEngineClient::new(&e, &engine).check(&e.current_contract_address(), &asset);
        // Only 0 means that the price is normal. Old, missing or strange: no.
        if check.reason != 0 {
            return Err(Error::PriceNotNormal);
        }
        Ok(deposit * check.current / 2)
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use firebreak_policy::{Asset, Policy, PolicyEngine};
    use soroban_sdk::{testutils::Address as _, testutils::Ledger, vec, Vec};
    use thin_market_oracle::{
        Asset as FeedAsset, StagePrice, ThinMarketOracle, ThinMarketOracleClient,
    };

    #[test]
    fn a_contract_that_is_no_pool_refuses_at_a_false_price() {
        let e = Env::default();
        e.mock_all_auths();
        e.ledger().set_timestamp(1_000_000);
        let (owner, asset) = (Address::generate(&e), Address::generate(&e));
        let args = (
            owner.clone(),
            FeedAsset::Stellar(asset.clone()),
            14u32,
            300u32,
        );
        let feed = ThinMarketOracleClient::new(&e, &e.register(ThinMarketOracle, args));
        feed.allow_staging(&vec![
            &e,
            StagePrice {
                asset: FeedAsset::Stellar(asset.clone()),
                normal: 100,
                bad: 10_000,
            },
        ]);

        // No guardian: that part can only stop a Blend pool, and `check` never calls it.
        let nobody = Address::generate(&e);
        let engine = PolicyEngineClient::new(&e, &e.register(PolicyEngine, (&owner, &nobody)));
        let mint = MintClient::new(&e, &e.register(Mint, (&engine.address, &asset)));
        let policy = Policy {
            feed: feed.address.clone(),
            feed_asset: Asset::Stellar(asset.clone()),
            records: 19,
            min_history: 9,
            max_dev_bps: 750,
            max_age: 600,
            refs: Vec::new(&e),
            ref_max_dev_bps: 750,
            require_ref: false,
            level: 2,
            min_hold_ledgers: 360,
            normal_rounds: 6,
            band_bps: 750,
        };
        engine.set_policy(&mint.address, &asset, &policy);

        feed.stage(&false);
        assert_eq!(mint.mint(&10), 500);
        // 100 times the price in one round, as in February.
        feed.stage(&true);
        assert_eq!(mint.try_mint(&10), Err(Ok(Error::PriceNotNormal)));
        // The feed falls silent.
        feed.stage(&false);
        e.ledger().set_timestamp(1_000_000 + 601);
        assert_eq!(mint.try_mint(&10), Err(Ok(Error::PriceNotNormal)));
    }
}
