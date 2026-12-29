//! Ours, for one record on the test network (deployments/testnet-reflector.json). Reflector's feed of
//! outside prices knows XLM as the short name `XLM`. The sample vault and our check ask for a token by
//! its address. This contract asks Reflector for that one token by its short name, and passes on
//! what Reflector answers, unchanged. Any other asset gets no price.
//!
//! It has no owner, and nothing in it can change. Test network only, not audited.
#![no_std]

use soroban_sdk::{
    contract, contractclient, contractimpl, contracttype, Address, Env, Symbol, Vec,
};

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contracttype]
#[derive(Clone)]
pub struct Setup {
    pub reflector: Address,
    pub token: Address,
    pub name: Symbol,
}

#[contractclient(name = "ReflectorClient")]
pub trait Reflector {
    fn decimals(e: Env) -> u32;
    fn resolution(e: Env) -> u32;
    fn lastprice(e: Env, asset: Asset) -> Option<PriceData>;
    fn prices(e: Env, asset: Asset, records: u32) -> Option<Vec<PriceData>>;
}

const DAY: u32 = 17_280;

#[contract]
pub struct ReflectorName;

fn stored(e: &Env) -> Setup {
    let s = e.storage().instance();
    s.extend_ttl(29 * DAY, 30 * DAY);
    s.get(&0u32).unwrap()
}

/// Reflector's client and its name for `asset`, if it is our token.
fn ask(e: &Env, asset: &Asset) -> Option<(ReflectorClient<'static>, Asset)> {
    let s = stored(e);
    (*asset == Asset::Stellar(s.token))
        .then(|| (ReflectorClient::new(e, &s.reflector), Asset::Other(s.name)))
}

#[contractimpl]
impl ReflectorName {
    pub fn __constructor(e: Env, reflector: Address, token: Address, name: Symbol) {
        e.storage().instance().set(
            &0u32,
            &Setup {
                reflector,
                token,
                name,
            },
        );
    }

    pub fn setup(e: Env) -> Setup {
        stored(&e)
    }

    pub fn decimals(e: Env) -> u32 {
        ReflectorClient::new(&e, &stored(&e).reflector).decimals()
    }

    pub fn resolution(e: Env) -> u32 {
        ReflectorClient::new(&e, &stored(&e).reflector).resolution()
    }

    pub fn lastprice(e: Env, asset: Asset) -> Option<PriceData> {
        let (feed, name) = ask(&e, &asset)?;
        feed.lastprice(&name)
    }

    pub fn prices(e: Env, asset: Asset, records: u32) -> Option<Vec<PriceData>> {
        let (feed, name) = ask(&e, &asset)?;
        feed.prices(&name, &records)
    }
}

#[cfg(test)]
mod test {
    extern crate std;
    use super::*;
    use soroban_sdk::testutils::{Address as _, Ledger as _};
    use thin_market_oracle::{Asset as Name, ThinMarketOracle, ThinMarketOracleClient};

    #[test]
    fn passes_on_what_reflector_says_for_the_one_token_only() {
        let e = Env::default();
        e.mock_all_auths();
        e.ledger().with_mut(|l| l.timestamp = 10_000);
        let usd = Name::Other(Symbol::new(&e, "USD"));
        let id = e.register(
            ThinMarketOracle,
            (Address::generate(&e), usd, 14u32, 300u32),
        );
        let reflector = ThinMarketOracleClient::new(&e, &id);
        let xlm = Name::Other(Symbol::new(&e, "XLM"));
        for (i, price) in [11, 12, 13].into_iter().enumerate() {
            reflector.set_price(&xlm, &price, &(9_000 + 300 * i as u64));
        }
        reflector.set_price(&Name::Other(Symbol::new(&e, "BTC")), &99, &9_600);
        let token = Address::generate(&e);
        let me = ReflectorNameClient::new(
            &e,
            &e.register(ReflectorName, (&id, &token, Symbol::new(&e, "XLM"))),
        );

        assert_eq!((me.decimals(), me.resolution()), (14, 300));
        let ours = Asset::Stellar(token);
        assert_eq!(
            me.lastprice(&ours),
            Some(PriceData {
                price: 13,
                timestamp: 9_600
            })
        );
        let all: std::vec::Vec<i128> = me
            .prices(&ours, &5)
            .unwrap()
            .iter()
            .map(|p| p.price)
            .collect();
        assert_eq!(all, [13, 12, 11]);
        for other in [
            Asset::Stellar(Address::generate(&e)),
            Asset::Other(Symbol::new(&e, "XLM")),
        ] {
            assert_eq!((me.lastprice(&other), me.prices(&other, &5)), (None, None));
        }
    }
}
