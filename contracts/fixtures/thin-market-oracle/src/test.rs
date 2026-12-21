extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger as _},
    vec, Env,
};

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

fn round(price: i128, timestamp: u64) -> PriceData {
    PriceData { price, timestamp }
}

#[test]
fn anyone_can_stage_and_repair() {
    let (e, c, a) = setup();
    c.allow_staging(&vec![
        &e,
        StagePrice {
            asset: a.clone(),
            normal: 100,
            bad: 10_000,
        },
    ]);
    e.set_auths(&[]); // from here on nobody signs anything

    e.ledger().set_timestamp(100_000);
    c.stage(&true);
    let p = c.prices(&a, &20).unwrap();
    assert_eq!(p.len(), 20);
    assert_eq!(p.get(0).unwrap(), round(10_000, 100_000));
    assert_eq!(p.get(1).unwrap(), round(100, 99_700));
    assert_eq!(p.get(19).unwrap(), round(100, 94_300));

    // twice in one ledger, and back to normal: nothing of the bad round is left
    c.stage(&true);
    c.stage(&false);
    assert!(c.prices(&a, &20).unwrap().iter().all(|r| r.price == 100));
    assert_eq!(c.last_timestamp(), 100_000);
}

#[test]
fn staging_is_off_unless_the_admin_allows_it() {
    let (e, c, a) = setup();
    e.ledger().set_timestamp(100_000);
    assert_eq!(c.try_stage(&true), Err(Ok(Error::StagingOff.into())));
    e.set_auths(&[]);
    let p = StagePrice {
        asset: a,
        normal: 1,
        bad: 2,
    };
    assert!(c.try_allow_staging(&vec![&e, p]).is_err());
}
