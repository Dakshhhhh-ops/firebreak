extern crate std;

use super::*;
use soroban_sdk::{testutils::Address as _, vec, Env};

fn setup() -> (Env, ThinMarketOracleClient<'static>, Asset) {
    let e = Env::default();
    e.mock_all_auths();
    let base = Asset::Other(Symbol::new(&e, "USDC"));
    let id = e.register(
        ThinMarketOracle,
        (Address::generate(&e), base, 14u32, 300u32),
    );
    let c = ThinMarketOracleClient::new(&e, &id);
    let a = Asset::Stellar(Address::generate(&e));
    (e, c, a)
}

#[test]
fn vwap_of_thin_print_is_the_print() {
    let (e, c, a) = setup();
    // one tiny trade sets the whole period's price: the Feb-2026 failure mode
    let p = c.push_trades(
        &a,
        &300,
        &vec![
            &e,
            Trade {
                price: 100,
                base_volume: 1,
            },
        ],
    );
    assert_eq!(p, 100);
    let p = c.push_trades(
        &a,
        &600,
        &vec![
            &e,
            Trade {
                price: 10,
                base_volume: 3,
            },
            Trade {
                price: 20,
                base_volume: 1,
            },
        ],
    );
    assert_eq!(p, 12); // (30 + 20) / 4 = 12 (rounded toward zero)
    assert_eq!(c.lastprice(&a).unwrap().price, 12);
}

#[test]
fn prices_newest_first_and_capped() {
    let (_e, c, a) = setup();
    for i in 1..=25u64 {
        c.set_price(&a, &(i as i128), &(i * 300));
    }
    let p = c.prices(&a, &5).unwrap();
    assert_eq!(p.len(), 5);
    assert_eq!(p.get(0).unwrap().price, 25);
    assert_eq!(p.get(4).unwrap().price, 21);
    assert!(c.prices(&a, &21).is_none());
    assert_eq!(c.last_timestamp(), 7500);
}

#[test]
#[should_panic]
fn rejects_non_increasing_timestamp() {
    let (_e, c, a) = setup();
    c.set_price(&a, &1, &600);
    c.set_price(&a, &1, &600);
}
