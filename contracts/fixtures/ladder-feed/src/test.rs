extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger as _},
    Env, TryFromVal,
};

/// Stands in for the lock: answers each `submit` with the newest price of the
/// asset of its first request, as the feed in its constructor tells it.
#[contract]
struct Lock;

#[contractimpl]
impl Lock {
    pub fn __constructor(e: Env, feed: Address) {
        e.storage().instance().set(&0u32, &feed);
    }

    pub fn submit(
        e: Env,
        _from: Address,
        _spender: Address,
        _to: Address,
        requests: Vec<Request>,
    ) -> i128 {
        let feed: Address = e.storage().instance().get(&0u32).unwrap();
        let asset = Asset::Stellar(requests.get(0).unwrap().address);
        LadderFeedClient::new(&e, &feed)
            .lastprice(&asset)
            .unwrap()
            .price
    }
}

fn setup() -> (Env, LadderFeedClient<'static>, Address) {
    let e = Env::default();
    e.ledger().set_timestamp(1_000_000);
    let id = e.register(LadderFeed, ());
    let asset = Address::generate(&e);
    (e.clone(), LadderFeedClient::new(&e, &id), asset)
}

#[test]
fn a_write_replaces_the_history_newest_first() {
    let (e, c, asset) = setup();
    let a = Asset::Stellar(asset.clone());
    assert_eq!(c.prices(&a, &20), None);
    c.write(&asset, &vec![&e, 5, 6, 7]);
    c.write(&asset, &vec![&e, 1, 2, 3]);
    let h = c.prices(&a, &20).unwrap();
    let got: std::vec::Vec<_> = h.iter().map(|p| (p.price, p.timestamp)).collect();
    assert_eq!(got, [(3, 1_000_000), (2, 999_700), (1, 999_400)]);
    assert_eq!(c.lastprice(&a).unwrap().price, 3);
    assert_eq!(c.price(&a, &999_700).unwrap().price, 2);
    assert_eq!(c.prices(&a, &21), None);
    assert_eq!(c.last_timestamp(), 1_000_000);
    assert_eq!(c.assets(), vec![&e, a]);
}

#[test]
fn junk_prices_are_refused() {
    let (e, c, asset) = setup();
    assert!(c.try_write(&asset, &vec![&e, 1, 0]).is_err());
    assert!(c.try_write(&asset, &Vec::new(&e)).is_err());
    let many: Vec<i128> = Vec::from_array(&e, [1; 21]);
    assert!(c.try_write(&asset, &many).is_err());
}

#[test]
fn the_lock_is_asked_after_every_write() {
    let (e, a, asset) = setup();
    let b = LadderFeedClient::new(&e, &e.register(LadderFeed, ()));
    let lock = e.register(Lock, (b.address.clone(),));
    let from = Address::generate(&e);
    let loan = Loan {
        from,
        requests: vec![
            &e,
            Request {
                address: asset.clone(),
                amount: 1,
                request_type: 4,
            },
        ],
    };
    let writes = vec![
        &e,
        Write {
            feed: a.address.clone(),
            asset: asset.clone(),
            prices: vec![&e, 1, 2],
        },
        Write {
            feed: b.address.clone(),
            asset: asset.clone(),
            prices: vec![&e, 7, 9],
        },
    ];
    let answers = a.attack(&writes, &lock, &vec![&e, loan.clone(), loan]);
    let got: std::vec::Vec<i128> = answers
        .iter()
        .map(|v| i128::try_from_val(&e, &v).unwrap())
        .collect();
    assert_eq!(got, [9, 9]);
    assert_eq!(a.lastprice(&Asset::Stellar(asset)).unwrap().price, 2);
}
