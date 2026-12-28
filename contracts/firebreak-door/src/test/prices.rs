//! Which prices let a request through, and which don't.

use super::*;
use firebreak_fixtures::{blnt, has_price_contract, ROUND_SECS};
use soroban_sdk::{testutils::Events as _, Event as _};

const BAD: i128 = ONE * 100;

/// A price source that has the functions and no prices.
#[contract]
pub struct Silent;

#[contractimpl]
impl Silent {
    pub fn lastprice(_e: Env, _asset: crate::Asset) -> Option<PriceData> {
        None
    }

    pub fn decimals(_e: Env) -> u32 {
        14
    }

    pub fn resolution(_e: Env) -> u32 {
        300
    }

    pub fn prices(_e: Env, _asset: crate::Asset, _records: u32) -> Option<Vec<PriceData>> {
        None
    }
}

/// A pool that answers any request with a debt. Blend's code gives nobody a debt
/// or collateral that the request doesn't name.
#[contract]
pub struct Odd;

#[contractimpl]
impl Odd {
    pub fn get_config(e: Env) -> pool::PoolConfig {
        pool::PoolConfig {
            bstop_rate: 0,
            max_positions: 4,
            min_collateral: CLOSED,
            oracle: e.current_contract_address(),
            status: 0,
        }
    }

    pub fn get_reserve_list(e: Env) -> Vec<Address> {
        vec![&e, e.current_contract_address()]
    }

    pub fn get_positions(e: Env, _address: Address) -> pool::Positions {
        pool::Positions {
            liabilities: Map::new(&e),
            collateral: Map::new(&e),
            supply: Map::new(&e),
        }
    }

    pub fn update_pool(_e: Env, _rate: u32, _positions: u32, _min: i128) {}

    pub fn submit(
        e: Env,
        from: Address,
        _spender: Address,
        _to: Address,
        _requests: Vec<pool::Request>,
    ) -> pool::Positions {
        let mut after = Self::get_positions(e, from);
        after.liabilities.set(0, 1);
        after
    }
}

/// Asks for a loan of one USDC against USTRY and for one USTRY back. Both must
/// get the same answer.
fn ask(t: &T) -> Answer {
    let before = t.holds(&t.user);
    let loan = t.through(&t.user, &[(BORROW, &t.w.usdc, 1)]);
    let out = t.through(&t.user, &[(WITHDRAW_COLLATERAL, &t.w.ustry, 1)]);
    assert_eq!(loan, out);
    assert_eq!(t.min(), CLOSED);
    let same = t.holds(&t.user) == before;
    assert_eq!(same, loan != DONE); // paid if and only if it says so
    loan
}

#[test]
fn a_bad_price_is_refused_and_recorded() {
    let t = setup();
    assert_eq!(ask(&t), DONE);
    t.round(BAD);
    assert_eq!(ask(&t), refused(&t.w.ustry, Why::Abnormal));

    // The transaction went through, and its only event is the refusal.
    let list = t.requests(&[(BORROW, &t.w.usdc, 1)]);
    let user = &t.user.address;
    t.door.submit(user, user, user, &list);
    let event = Refused {
        from: user.clone(),
        asset: t.w.ustry.clone(),
        why: Why::Abnormal,
    };
    let e = &t.w.e;
    assert_eq!(
        e.events().all().events(),
        [event.to_xdr(e, &t.door.address)]
    );

    // Nobody can record a refusal in somebody else's name.
    e.set_auths(&[]);
    assert!(t.door.try_submit(user, user, user, &list).is_err());
    e.mock_all_auths();

    // A flash loan, and a first loan with new collateral at the bad price.
    let flash = t.flash(&t.user, &t.w.flash_receiver, 50, 0);
    assert_eq!(flash.0, Err(Some(MIN_COLLATERAL)));
    assert_eq!(flash.1, refused(&t.w.ustry, Why::Abnormal));
    let first = [
        (SUPPLY_COLLATERAL, &t.w.ustry, 1_000),
        (BORROW, &t.w.usdc, 50_000),
    ];
    let answer = t.through(&t.spare, &first);
    assert_eq!(answer, refused(&t.w.ustry, Why::Abnormal));
    assert_eq!(t.holds(&t.spare), (0, 0));

    t.round(ONE);
    assert_eq!(ask(&t), DONE);
}

/// A price that falls is as bad as one that jumps: it may belong to the debt.
#[test]
fn a_low_price_is_refused_too() {
    let t = setup();
    t.round(ONE / 100);
    assert_eq!(ask(&t), refused(&t.w.ustry, Why::Abnormal));
}

#[test]
fn a_request_that_ends_without_debt_is_never_refused() {
    let t = setup();
    let w = &t.w;
    t.round(BAD);
    let part = [(REPAY, &w.usdc, 10)]; // still in debt, but nothing leaves
    assert_eq!(t.through(&t.user, &part), DONE);
    let own = [(SUPPLY_COLLATERAL, &w.ustry, 10)];
    assert_eq!(t.through(&t.spare, &own), DONE);
    let back = [(WITHDRAW_COLLATERAL, &w.ustry, 10)];
    assert_eq!(t.through(&t.spare, &back), DONE);
    t.approve(&t.spare);
    let flash = t.flash(&t.spare, &w.flash_receiver, 50, 51);
    assert_eq!(flash, (Ok(()), DONE));
    let leave = [
        (REPAY, &w.usdc, 200),
        (WITHDRAW_COLLATERAL, &w.ustry, 2_000),
    ];
    assert_eq!(t.through(&t.user, &leave), DONE);
    assert_eq!(t.holds(&t.user), (0, 0));
}

/// Only the people who hold the asset or ask for it meet its price.
#[test]
fn every_asset_held_or_asked_for_counts_and_no_other() {
    let t = setup();
    let w = &t.w;
    let start = [(SUPPLY_COLLATERAL, &w.xlm, 1_000), (BORROW, &w.usdc, 10)];
    assert_eq!(t.through(&t.spare, &start), DONE);
    let supply = [(SUPPLY, &w.ustry, 500)];
    t.direct(&t.spare, &supply).unwrap(); // not collateral, so no price depends on it
    t.round(BAD);

    let bad = refused(&w.ustry, Why::Abnormal);
    let ask = |list: &Requests| t.through(&t.spare, list);
    assert_eq!(ask(&[(BORROW, &w.usdc, 1)]), DONE);
    assert_eq!(ask(&[(WITHDRAW_COLLATERAL, &w.xlm, 1)]), DONE);
    assert_eq!(ask(&[(BORROW, &w.ustry, 1)]), bad); // as the loan
    let bring = [(SUPPLY_COLLATERAL, &w.ustry, 1), (BORROW, &w.usdc, 1)];
    assert_eq!(ask(&bring), bad); // as new collateral
    let loan = pool::FlashLoan {
        amount: UNIT,
        asset: w.ustry.clone(),
        contract: w.flash_receiver.clone(),
    };
    let flash = || {
        let r = t
            .door
            .try_flash_loan(&t.spare.address, &loan, &t.requests(&[]));
        answer(r)
    };
    assert_eq!(flash(), bad); // as a flash loan that isn't paid back
    t.round(ONE);
    assert_eq!(flash(), DONE);
    assert_eq!(ask(&[(BORROW, &w.ustry, 1)]), DONE);
    t.round(BAD);
    assert_eq!(ask(&[(BORROW, &w.usdc, 1)]), bad); // as a debt from before
}

/// The second lock, for a pool that doesn't behave like Blend's: this deposit
/// names nothing that has a price to judge, and still ends in debt.
#[test]
fn a_debt_that_the_request_does_not_name_fails() {
    let t = setup();
    t.w.e.register_at(&t.pool.address, Odd, ());
    let deposit = [(SUPPLY, &t.w.xlm, 1)];
    let unjudged = Err(Some(Error::Unjudged as u32));
    assert_eq!(t.through(&t.user, &deposit), unjudged);
}

#[test]
fn missing_stale_or_too_little_history_is_refused() {
    let t = setup();
    let ustry = &t.w.ustry;
    let cannot = refused(ustry, Why::CannotJudge);
    let good = &t.w.feed.address;

    let young = deploy_feed(&t.w.e, 14);
    t.set_policy(ustry, &young.address, false);
    assert_eq!(ask(&t), cannot); // no price at all
    let name = FeedAsset::Stellar(ustry.clone());
    for n in 0..=reference::min_history() {
        assert_eq!(ask(&t), cannot, "{n} rounds"); // needs nine older ones, or MIN_HISTORY
        t.round(ONE);
        young.set_price(&name, &ONE, &(t.w.e.ledger().timestamp() - 20));
    }
    assert_eq!(ask(&t), DONE);

    t.set_policy(ustry, good, false);
    assert_eq!(ask(&t), DONE);
    t.w.e.ledger().with_mut(|l| l.timestamp += 581); // the newest round is 601 s old
                                                     // Every asset is stale now, and USDC comes before USTRY.
    assert_eq!(ask(&t), refused(&t.w.usdc, Why::CannotJudge));
}

/// The pool's own source has no price, though the judged feed does.
#[test]
fn a_silent_pool_oracle_is_refused() {
    let t = setup();
    let feed = deploy_feed(&t.w.e, 14);
    for _ in 0..20 {
        t.round(ONE);
        for asset in t.assets() {
            let now = t.w.e.ledger().timestamp() - 20;
            feed.set_price(&FeedAsset::Stellar(asset.clone()), &ONE, &now);
        }
    }
    for asset in t.assets() {
        t.set_policy(asset, &feed.address, false);
    }
    assert_eq!(ask(&t), DONE);
    t.w.e.register_at(&t.w.feed.address, Silent, ());
    assert_eq!(ask(&t), refused(&t.w.usdc, Why::CannotJudge));
}

#[test]
fn an_asset_without_a_rule_or_a_policy_is_refused() {
    let t = bare();
    let (usdc, ustry) = (&t.w.usdc, &t.w.ustry);
    t.door.install();
    assert_eq!(ask(&t), refused(usdc, Why::NoRule));
    for asset in [usdc, ustry] {
        t.set_policy(asset, &t.w.feed.address, false);
    }
    t.door.set_rule(usdc, &CAP, &100);
    assert_eq!(ask(&t), refused(ustry, Why::NoRule));
    t.door.set_rule(ustry, &CAP, &100);
    assert_eq!(ask(&t), DONE);
    t.engine.remove_policy(&t.pool.address, ustry);
    assert_eq!(ask(&t), refused(ustry, Why::NoRule));
}

/// Then nobody judged the price, whatever the owner has set.
#[test]
fn an_engine_that_fails_has_a_reason_of_its_own() {
    let t = setup();
    t.w.e.register_at(&t.engine.address, Silent, ()); // it has no `check`
    assert_eq!(ask(&t), refused(&t.w.usdc, Why::EngineFailed));
}

/// Without a second source a held price would pass once it fills the history,
/// so silence from the second source is a refusal.
#[test]
fn without_a_second_source_nothing_passes() {
    for require_ref in [false, true] {
        let t = setup();
        let (usdc, ustry) = (&t.w.usdc, &t.w.ustry);
        for asset in t.assets() {
            t.set_policy(asset, &t.w.feed.address, require_ref);
        }
        assert_eq!(ask(&t), DONE);
        // It stops publishing. After ten minutes its last price counts no more.
        t.w.round(ONE, ONE);
        t.w.round(ONE, ONE);
        assert_eq!(ask(&t), DONE);
        t.w.round(ONE, ONE);
        assert_eq!(ask(&t), refused(usdc, Why::NoSecondSource));
        t.round(ONE);
        assert_eq!(ask(&t), DONE);
        // It is gone.
        t.w.e.register_at(&t.second.address, Silent, ());
        assert_eq!(ask(&t), refused(usdc, Why::NoSecondSource));

        // The owner takes it out of the policy after the rule was set.
        let mut policy = t.engine.policy(&t.pool.address, ustry).unwrap();
        policy.refs = Vec::new(&t.w.e);
        policy.require_ref = false;
        t.engine.set_policy(&t.pool.address, ustry, &policy);
        let only_ustry = [(SUPPLY_COLLATERAL, ustry, 100), (BORROW, ustry, 10)];
        let answer = t.through(&t.spare, &only_ustry);
        assert_eq!(answer, refused(ustry, Why::NoSecondSource));
    }
}

/// The patient attacker. After about 50 minutes the bad price owns the median and
/// the feed's own history calls it normal. The second source doesn't.
#[test]
fn a_bad_price_held_for_hours_never_passes() {
    for require_ref in [false, true] {
        let t = setup();
        let ustry = &t.w.ustry;
        t.set_policy(ustry, &t.w.feed.address, require_ref);
        for n in 1..=30 {
            t.round(BAD);
            assert_eq!(ask(&t), refused(ustry, Why::Abnormal), "round {n}");
        }
        let check = t.engine.check(&t.pool.address, ustry);
        assert_eq!((check.dev_bps, check.current), (0, BAD)); // history is fooled

        // Then the true price comes back.
        let bad = t.w.feed.last_timestamp();
        t.round(ONE);
        while ask(&t) != DONE {
            t.round(ONE);
        }
        let waits = (t.w.feed.last_timestamp() - bad) / ROUND_SECS - 1;
        // With `require_ref` only the second source decides. BLNT's price contract
        // still has no price in the first round. Without it, the history has to be
        // good again as well, which takes 50 minutes.
        let at_once = has_price_contract() as u64;
        assert_eq!(waits, if require_ref { at_once } else { 10 });
    }
}

/// Without the second source the same attack gets paid. This is why it is required.
#[test]
fn the_engines_rule_alone_would_let_the_patient_attacker_through() {
    let t = setup();
    let (pool, ustry) = (&t.pool.address, &t.w.ustry);
    let mut policy = t.engine.policy(pool, ustry).unwrap();
    policy.refs = Vec::new(&t.w.e);
    t.engine.set_policy(pool, ustry, &policy);
    let good = t.w.feed.last_timestamp();
    t.round(BAD);
    while t.engine.check(pool, ustry).reason != 0 {
        t.round(BAD);
    }
    let first_ok = (t.w.feed.last_timestamp() - good) / ROUND_SECS;
    assert_eq!(first_ok, 11); // 50 minutes after the first bad round
    assert_eq!(ask(&t), refused(ustry, Why::NoSecondSource));
}

/// BLNT Fixed's price contract has no price in the first round after a jump, and an
/// older one while the feed leaves the asset out. Neither gets a loan judged on it.
#[test]
#[ignore = "needs that contract: FIREBREAK_POOL=blnt-v3"]
fn a_price_contract_that_waits_or_lags_opens_nothing() {
    // The second source says the same, or stays at the price before.
    for (price, second) in [
        (BAD, BAD),
        (BAD, ONE),
        (ONE / 20, ONE / 20),
        (ONE / 20, ONE),
    ] {
        let t = setup();
        let publish = |ustry: i128, seen: i128| {
            t.w.one_round(ustry, ONE);
            let now = t.w.e.ledger().timestamp();
            for asset in t.assets() {
                let price = if *asset == t.w.ustry { seen } else { ONE };
                let name = FeedAsset::Stellar(asset.clone());
                t.second.set_price(&name, &price, &now);
            }
        };
        let ustry = &t.w.ustry;
        let oracle = t.pool.get_config().oracle;
        publish(price, second);
        assert!(blnt::withholds(&t.w.e, &oracle, t.assets()));
        assert_eq!(ask(&t), refused(ustry, Why::Abnormal));
        // The second round is one round more for the engine, not two.
        publish(price, second);
        assert!(!blnt::withholds(&t.w.e, &oracle, t.assets()));
        assert_eq!(ask(&t), refused(ustry, Why::Abnormal));
        // Back again: the price is the normal one, but the pool doesn't have it yet.
        publish(ONE, ONE);
        assert!(blnt::withholds(&t.w.e, &oracle, t.assets()));
        assert!(matches!(ask(&t), Ok(Outcome::Refused(asset, _)) if asset == *ustry));
    }

    // The feed goes on without USTRY, whose true price has halved.
    let t = setup();
    let oracle = t.pool.get_config().oracle;
    let step = |second: i128| {
        t.w.e.ledger().with_mut(|l| l.timestamp += ROUND_SECS);
        let now = t.w.e.ledger().timestamp();
        for asset in t.assets() {
            let name = FeedAsset::Stellar(asset.clone());
            let price = if *asset == t.w.ustry { second } else { ONE };
            t.second.set_price(&name, &price, &now);
            if *asset != t.w.ustry {
                t.w.feed.set_price(&name, &ONE, &(now - 20));
            }
        }
    };
    step(ONE / 2);
    assert!(!blnt::withholds(&t.w.e, &oracle, t.assets())); // the old price still counts at the pool
    assert!(matches!(ask(&t), Ok(Outcome::Refused(asset, _)) if asset == t.w.ustry));
    // Even if the second source is as late, the door takes a price for ten minutes only.
    step(ONE);
    assert!(!blnt::withholds(&t.w.e, &oracle, t.assets()));
    assert_eq!(ask(&t), refused(&t.w.ustry, Why::CannotJudge));
}

/// Blend's price adapters can lag a round behind the feed. Then the feed looks
/// normal again while the pool still uses the bad price.
#[test]
fn the_price_the_pool_uses_must_be_the_judged_one() {
    let t = setup();
    let e = &t.w.e;
    let ustry = &t.w.ustry;
    let name = FeedAsset::Stellar(ustry.clone());
    let feed = deploy_feed(e, 14);
    let publish = |judged: i128, used: i128| {
        t.round(used);
        feed.set_price(&name, &judged, &(e.ledger().timestamp() - 20));
    };
    for _ in 0..20 {
        publish(ONE, ONE);
    }
    t.set_policy(ustry, &feed.address, false);
    assert_eq!(ask(&t), DONE);
    publish(ONE, BAD);
    assert_eq!(t.engine.check(&t.pool.address, ustry).reason, 0);
    assert_eq!(ask(&t), refused(ustry, Why::PoolPriceDiffers));
    publish(ONE, ONE * 101 / 100);
    assert_eq!(ask(&t), DONE); // exactly the allowed gap
    publish(ONE, ONE * 102 / 100);
    assert_eq!(ask(&t), refused(ustry, Why::PoolPriceDiffers));
}

/// The judged feed may count in other decimals than the pool's price source.
#[test]
fn decimals_are_converted() {
    let t = setup();
    let ustry = &t.w.ustry;
    let name = FeedAsset::Stellar(ustry.clone());
    let feed = deploy_feed(&t.w.e, 7);
    for _ in 0..20 {
        t.round(ONE);
        let now = t.w.e.ledger().timestamp() - 20;
        feed.set_price(&name, &10_000_000, &now);
    }
    t.set_policy(ustry, &feed.address, false);
    // The rule still remembers the old feed's 14 decimals.
    assert_eq!(ask(&t), refused(ustry, Why::PoolPriceDiffers));
    t.door.set_rule(ustry, &CAP, &100);
    assert_eq!(t.door.rule(ustry).unwrap().feed_decimals, 7);
    assert_eq!(ask(&t), DONE);
    assert_eq!(ROUND_SECS, 300);
}
