//! Tests for the mistakes that cargo-mutants planted and that no other test noticed:
//! eval/planted-bugs/README.md

use super::{ceiling::cap, *};
use firebreak_fixtures::reserve_config;
use soroban_sdk::{testutils::storage::Instance as _, token::StellarAssetClient};

/// What the door remembers expires when nobody uses it for a month, and anybody can bring it
/// back then. Every loan and every call of the owner puts that off to 30 days from now, as soon
/// as less than 29 are left.
#[test]
fn every_use_renews_the_door() {
    let t = setup();
    let e = &t.w.e;
    let left = || e.as_contract(&t.door.address, || e.storage().instance().get_ttl());
    let wait = |until| {
        let ledgers = left() - until;
        e.ledger().with_mut(|l| l.sequence_number += ledgers);
        assert_eq!(left(), until);
    };
    let day = 86_400 / 5;
    let uses: [&dyn Fn(); 2] = [
        &|| assert_eq!(t.through(&t.user, &[(BORROW, &t.w.usdc, 1)]), DONE),
        &|| t.door.set_status(&0),
    ];
    for used in uses {
        wait(29 * day - 1);
        used();
        assert_eq!(left(), 30 * day);
        wait(29 * day + 1); // too early to pay for it again
        used();
        assert_eq!(left(), 29 * day + 1);
    }
}

/// Blend keeps no debt of zero shares. If a pool did, nothing of it was repaid.
#[test]
fn a_debt_of_nothing_counts_as_not_repaid() {
    let e = Env::default();
    let of = |shares| Map::from_array(&e, [(0, shares)]);
    assert_eq!(still_owed(&of(0), &of(0)), RATE);
    assert_eq!(still_owed(&of(7), &of(7)), RATE);
    assert_eq!(still_owed(&of(4), &of(1)), RATE / 4);
}

/// The owner sets a ceiling below what has left already. That stops more of this asset, and
/// nobody who leaves it as it is.
#[test]
fn a_lowered_ceiling_stops_only_its_own_asset() {
    let t = setup();
    let (usdc, ustry) = (&t.w.usdc, &t.w.ustry);
    assert_eq!(t.through(&t.user, &[(BORROW, usdc, 60)]), DONE);
    cap(&t, 10);
    let out = [(WITHDRAW_COLLATERAL, ustry, 1)];
    assert_eq!(t.through(&t.user, &out), DONE);
    assert_eq!(t.through(&t.user, &[(REPAY, usdc, 1)]), DONE);
    assert_eq!(t.through(&t.user, &[(BORROW, usdc, 1)]), over_ceiling());
}

/// An asset that nobody can borrow has a borrowing factor of zero. As collateral it is as
/// good as any other.
#[test]
fn an_asset_that_nobody_can_borrow_is_good_collateral() {
    let t = setup();
    let e = &t.w.e;
    let only_collateral = e
        .register_stellar_asset_contract_v2(t.w.admin.clone())
        .address();
    let mut config = reserve_config(3);
    config.l_factor = 0;
    t.door.give_back(&t.w.admin);
    t.w.pool.queue_set_reserve(&only_collateral, &config);
    e.ledger().with_mut(|l| l.timestamp += 7 * 86_400);
    t.pool.set_reserve(&only_collateral);
    t.pool.propose_admin(&t.door.address);
    t.door.install();
    for _ in 0..20 {
        t.round(ONE);
        let now = e.ledger().timestamp() - 20;
        for feed in [&t.w.feed, &t.second] {
            feed.set_price(&FeedAsset::Stellar(only_collateral.clone()), &ONE, &now);
        }
    }
    if firebreak_fixtures::has_price_contract() {
        let oracle = t.pool.get_config().oracle;
        let list = [(&only_collateral, 20)];
        firebreak_fixtures::blnt::list(e, &oracle, &t.w.feed.address, &list);
    }
    t.set_policy(&only_collateral, &t.w.feed.address, false);
    t.door.set_rule(&only_collateral, &CAP, &100);

    let who = &t.spare.address;
    StellarAssetClient::new(e, &only_collateral).mint(who, &(1_000 * UNIT));
    let ask = |list: &Requests| answer(t.door.try_submit(who, who, who, &t.requests(list)));
    // 1,000 dollars are good for 675.
    let list = |n| {
        [
            (SUPPLY_COLLATERAL, &only_collateral, 1_000),
            (BORROW, &t.w.usdc, n),
        ]
    };
    assert_eq!(ask(&list(676)), Err(Some(INVALID_HF)));
    assert_eq!(ask(&list(674)), DONE);
}

/// Answers only whoever asks for at least 20 rounds, and with an empty list everybody else.
#[cfg(feature = "worst-price")]
#[contract]
struct Fussy;

#[cfg(feature = "worst-price")]
#[contractimpl]
impl Fussy {
    pub fn decimals(_e: Env) -> u32 {
        14
    }

    pub fn resolution(_e: Env) -> u32 {
        300
    }

    pub fn prices(e: Env, _asset: Asset, records: u32) -> Option<Vec<PriceData>> {
        let mut all = Vec::new(&e);
        for i in 0..if records < 20 { 0 } else { 20 } {
            all.push_back(PriceData {
                price: ONE,
                timestamp: e.ledger().timestamp() - 20 - i * 300,
            });
        }
        Some(all)
    }
}

/// The engine may ask for more rounds than the lock does. A feed that has none for the lock
/// leaves it without a worst price, so nothing is lent. An empty list is not a high price.
#[cfg(feature = "worst-price")]
#[test]
fn a_feed_with_nothing_for_the_lock_stops_loans() {
    let t = setup();
    let ustry = &t.w.ustry;
    t.set_policy(ustry, &t.w.e.register(Fussy, ()), false);
    let mut policy = t.engine.policy(&t.pool.address, ustry).unwrap();
    policy.normal_rounds = 20;
    t.engine.set_policy(&t.pool.address, ustry, &policy);
    t.door.set_rule(ustry, &CAP, &100);
    let loan = [(BORROW, &t.w.usdc, 1)];
    assert_eq!(t.through(&t.user, &loan), DONE); // 20 for both
    (policy.records, policy.min_history) = (9, 9);
    t.engine.set_policy(&t.pool.address, ustry, &policy);
    assert_eq!(t.engine.check(&t.pool.address, ustry).reason, 0);
    assert_eq!(t.through(&t.user, &loan), refused(ustry, Why::CannotJudge));
}
