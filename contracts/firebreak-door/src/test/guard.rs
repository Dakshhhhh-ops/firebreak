use super::*;

fn guard(t: &T, witness: &ThinMarketOracleClient) -> Guard {
    let now = t.w.e.ledger().timestamp();
    for a in t.assets() {
        witness.set_price(&FeedAsset::Stellar(a.clone()), &ONE, &now);
    }
    Guard {
        witness: witness.address.clone(),
        five_minutes: 80 * UNIT,
        per_borrower: 50 * UNIT,
        max_age: 600,
        gap_bps: 100,
    }
}

#[test]
fn pacing_preserves_capacity_and_rolls_back_excess() {
    let t = setup();
    let asset = &t.w.usdc;
    let witness = deploy_feed(&t.w.e, 14);
    let g = guard(&t, &witness);
    t.door.set_rule(asset, &(200 * UNIT), &100);
    t.door.set_guard(asset, &g);
    let room = |a: &Account| t.door.headroom(asset, &a.address);
    assert_eq!(room(&t.user), 50 * UNIT);
    assert_eq!(t.through(&t.user, &[(BORROW, asset, 45)]), DONE);
    let before = (
        t.holds(&t.user),
        room(&t.user),
        room(&t.spare),
        t.door.used(asset),
    );
    assert_eq!(t.through(&t.user, &[(BORROW, asset, 6)]), over_ceiling());
    t.door.set_guard(asset, &g);
    assert_eq!(
        (
            t.holds(&t.user),
            room(&t.user),
            room(&t.spare),
            t.door.used(asset)
        ),
        before
    );
    let start = |n| [(SUPPLY_COLLATERAL, &t.w.xlm, 1000), (BORROW, asset, n)];
    assert_eq!(t.through(&t.spare, &start(36)), over_ceiling());
    assert_eq!(t.through(&t.spare, &start(30)), DONE);
    assert!(room(&t.spare) <= 5 * UNIT);
    t.rounds(2, ONE, ONE);
    assert!(room(&t.spare) > 19 * UNIT);
    assert!(room(&t.user) <= 5 * UNIT);
    assert_eq!(t.min(), CLOSED);
}

#[test]
fn mandatory_witness_checks_correlated_prices_and_staleness() {
    let t = setup();
    let asset = &t.w.ustry;
    let witness = deploy_feed(&t.w.e, 14);
    let g = guard(&t, &witness);
    t.door.set_guard(asset, &g);
    let borrow = || t.through(&t.user, &[(BORROW, &t.w.usdc, 1)]);
    assert_eq!(borrow(), DONE);
    t.rounds(3, ONE, ONE);
    assert_eq!(
        borrow(),
        Ok(Outcome::Refused(asset.clone(), Why::CannotJudge))
    );
    t.rounds(21, ONE * 2, ONE * 2);
    witness.set_price(
        &FeedAsset::Stellar(asset.clone()),
        &ONE,
        &t.w.e.ledger().timestamp(),
    );
    assert!(!t.engine.check(&t.pool.address, asset).tripped);
    assert_eq!(borrow(), Ok(Outcome::Refused(asset.clone(), Why::Abnormal)));
    assert_eq!(t.through(&t.user, &[(REPAY, &t.w.usdc, 1)]), DONE);
}

#[test]
fn guard_requires_owner_and_separate_sources() {
    let t = setup();
    let asset = &t.w.usdc;
    let witness = deploy_feed(&t.w.e, 14);
    let g = guard(&t, &witness);
    for bad in [
        Guard {
            witness: t.w.feed.address.clone(),
            ..g.clone()
        },
        Guard {
            witness: t.second.address.clone(),
            ..g.clone()
        },
        Guard {
            per_borrower: CAP,
            ..g.clone()
        },
        Guard {
            five_minutes: 0,
            ..g.clone()
        },
    ] {
        assert!(t.door.try_set_guard(asset, &bad).is_err());
    }
    t.w.e.set_auths(&[]);
    assert!(t.door.try_set_guard(asset, &g).is_err());
    assert_eq!(t.door.guard(asset), None);
}

/// A constant adapter has no history. A separately configured raw feed can
/// supply it, but agreement with the pool, reference and witness is mandatory.
#[test]
fn independent_history_makes_a_flat_pool_quote_judgeable() {
    let t = setup();
    let e = &t.w.e;
    let usdc = &t.w.usdc;
    let raw = deploy_feed(e, 14);
    let witness = deploy_feed(e, 14);
    let g = guard(&t, &witness);
    t.set_policy(usdc, &raw.address, false);
    t.door.set_rule(usdc, &CAP, &100);
    t.door.set_guard(usdc, &g);
    let borrow = || t.through(&t.user, &[(BORROW, usdc, 1)]);
    assert_eq!(borrow(), refused(usdc, Why::CannotJudge));
    let name = FeedAsset::Stellar(usdc.clone());
    for _ in 0..20 {
        t.round(ONE);
        let now = e.ledger().timestamp();
        raw.set_price(&name, &ONE, &now);
        witness.set_price(&name, &ONE, &now);
    }
    assert_eq!(borrow(), DONE);
    // Even a consistent primary and witness cannot silently replace the pool's own quote.
    for _ in 0..21 {
        t.round(ONE);
        let now = e.ledger().timestamp();
        let price = ONE * 103 / 100;
        raw.set_price(&name, &price, &now);
        witness.set_price(&name, &price, &now);
    }
    assert_eq!(borrow(), refused(usdc, Why::PoolPriceDiffers));
}
