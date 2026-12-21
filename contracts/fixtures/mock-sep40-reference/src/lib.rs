//! Test fixture: a sane, independent SEP-40 reference feed (stand-in for e.g.
//! RedStone's SEP-40 contract). Read side: `base`, `decimals`, `resolution`,
//! `lastprice`, `prices` (Reflector Pulse shapes; timestamps in seconds).
//! It keeps only the latest record per asset.
#![no_std]

use soroban_sdk::{contract, contractimpl, contracttype, vec, Address, Env, Symbol, Vec};

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq, Ord, PartialOrd)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq, Ord, PartialOrd)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contracttype]
enum Key {
    Admin,
    Base,
    Decimals,
    Last(Asset),
}

#[contract]
pub struct MockSep40Reference;

#[contractimpl]
impl MockSep40Reference {
    pub fn __constructor(e: Env, admin: Address, base: Asset, decimals: u32) {
        let s = e.storage().instance();
        s.set(&Key::Admin, &admin);
        s.set(&Key::Base, &base);
        s.set(&Key::Decimals, &decimals);
    }

    pub fn base(e: Env) -> Asset {
        e.storage().instance().get(&Key::Base).unwrap()
    }

    pub fn decimals(e: Env) -> u32 {
        e.storage().instance().get(&Key::Decimals).unwrap()
    }

    pub fn resolution(_e: Env) -> u32 {
        300
    }

    pub fn lastprice(e: Env, asset: Asset) -> Option<PriceData> {
        e.storage().persistent().get(&Key::Last(asset))
    }

    pub fn prices(e: Env, asset: Asset, records: u32) -> Option<Vec<PriceData>> {
        if records == 0 {
            return None;
        }
        Self::lastprice(e.clone(), asset).map(|p| vec![&e, p])
    }

    pub fn set_price(e: Env, asset: Asset, price: i128, timestamp: u64) {
        let admin: Address = e.storage().instance().get(&Key::Admin).unwrap();
        admin.require_auth();
        e.storage()
            .persistent()
            .set(&Key::Last(asset), &PriceData { price, timestamp });
    }
}

#[cfg(test)]
mod test {
    extern crate std;
    use super::*;
    use soroban_sdk::testutils::Address as _;

    #[test]
    fn set_and_read() {
        let e = Env::default();
        e.mock_all_auths();
        let id = e.register(
            MockSep40Reference,
            (Address::generate(&e), Asset::Other(Symbol::new(&e, "USD")), 7u32),
        );
        let c = MockSep40ReferenceClient::new(&e, &id);
        let a = Asset::Other(Symbol::new(&e, "XLM"));
        assert!(c.lastprice(&a).is_none());
        c.set_price(&a, &1_234_567, &42);
        assert_eq!(c.lastprice(&a).unwrap().price, 1_234_567);
        assert_eq!(c.prices(&a, &5).unwrap().len(), 1);
        assert_eq!(c.decimals(), 7);
    }
}
