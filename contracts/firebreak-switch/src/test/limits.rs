//! What a status can't stop, shown with the same care as what it can. The plain
//! door stops some of this, but its pool needs an admin with more rights.

use super::*;

const BAD: i128 = ONE * 100;

/// Whoever owes already can take collateral out at a false price, straight at the
/// pool. The lenders then lose at most what that person owed. The same price would
/// buy a new loan of a hundred times as much on the same pool without the door.
#[test]
fn collateral_still_leaves_at_a_false_price() {
    let new_loan = |t: &T| t.direct(&t.user, &[(BORROW, &t.w.usdc, 60_000)]);
    let t = bare();
    t.round(BAD);
    assert_eq!(new_loan(&t), Ok(())); // against 1,000 USTRY worth 1,000 dollars

    let t = setup();
    let w = &t.w;
    assert_eq!(t.through(&t.user, &[(BORROW, &w.usdc, 500)]), DONE);
    t.round(BAD);
    assert_eq!(new_loan(&t), NO_LOANS);
    let out = |n| [(WITHDRAW_COLLATERAL, &w.ustry, n)];
    assert_eq!(t.direct(&t.user, &out(980)), Ok(()));
    // The door can't stop it either. It offers the pool what it doesn't approve.
    assert_eq!(t.through(&t.user, &out(10)), DONE);
    t.round(ONE);
    let p = w.pool.get_positions(&t.user.address);
    let of = |asset, shares: Option<i128>, debt: bool| {
        let r = w.pool.get_reserve(asset).data;
        let rate = if debt { r.d_rate } else { r.b_rate };
        shares.unwrap() * rate / 1_000_000_000_000 / UNIT
    };
    let owed = of(&w.usdc, p.liabilities.get(0), true);
    let left = of(&w.ustry, p.collateral.get(1), false);
    std::println!(
        "{owed} USDC owed against {left} USTRY: {} lost",
        owed - left
    );
    assert_eq!((owed, left), (600, 10));
}

/// On ice Blend refuses a loan without looking at the rest of the request. So while
/// a price is false nobody gets one that is repaid at once, also not to pay for a
/// liquidation. The plain door lets those through at any price.
#[test]
fn a_loan_repaid_at_once_needs_a_good_price_too() {
    let t = setup();
    let (usdc, ustry) = (&t.w.usdc, &t.w.ustry);
    t.approve(&t.spare);
    let own = [(SUPPLY_COLLATERAL, ustry, 100)];
    t.direct(&t.spare, &own).unwrap();
    let there_and_back = [(BORROW, usdc, 50), (REPAY, usdc, 51)];
    for (price, want) in [(ONE, DONE), (BAD, refused(ustry, Why::Abnormal))] {
        t.round(price);
        assert_eq!(t.direct(&t.spare, &there_and_back), NO_LOANS);
        assert_eq!(t.through(&t.spare, &there_and_back), want);
        let flash = t.flash(&t.spare, &t.w.flash_receiver, 50, 51);
        assert_eq!(flash, (NO_LOANS, want));
        assert_eq!(t.holds(&t.spare).0, 0);
    }
}

/// Anybody can start a liquidation at a false price, as on every Blend pool. The
/// borrower cancels it through the door, once the price is normal again.
#[test]
fn a_false_liquidation_is_cancelled_through_the_door() {
    let t = setup();
    let w = &t.w;
    t.round(ONE / 7);
    let (debt, collateral) = (vec![&w.e, w.usdc.clone()], vec![&w.e, w.ustry.clone()]);
    w.pool
        .new_auction(&0, &t.user.address, &debt, &collateral, &50);
    let cancel = [(DELETE_AUCTION, &t.user.address, 0)];
    let answer = t.through(&t.user, &cancel);
    assert_eq!(answer, refused(&w.ustry, Why::Abnormal));
    t.round(ONE);
    assert_eq!(t.direct(&t.user, &cancel), NO_LOANS);
    assert_eq!(t.through(&t.user, &cancel), DONE);
    assert!(w.pool.try_get_auction(&0, &t.user.address).is_err());
}

/// Liquidators need no door, also if they keep the debt. The plain door asks for the
/// prices then. No new money leaves the pool either way.
#[test]
fn liquidators_need_no_door() {
    let t = setup();
    let w = &t.w;
    t.rounds(20, ONE / 7, ONE / 7); // USTRY falls for real, on both sources
    let (debt, collateral) = (vec![&w.e, w.usdc.clone()], vec![&w.e, w.ustry.clone()]);
    w.pool
        .new_auction(&0, &t.user.address, &debt, &collateral, &50);
    let own = [(SUPPLY_COLLATERAL, &w.xlm, 5_000)];
    t.direct(&t.spare, &own).unwrap();
    w.e.ledger().with_mut(|l| l.sequence_number += 201);
    let owed = || w.pool.get_reserve(&w.usdc).data.d_supply;
    let before = owed();
    let fill = |percent| (FILL_LIQUIDATION, &t.user.address, percent);
    assert_eq!(t.direct(&t.spare, &[fill(50)]), Ok(()));
    assert!(t.holds(&t.spare).0 > 0);
    assert_eq!(owed(), before);
    let rest = [
        fill(100),
        (REPAY, &w.usdc, 100),
        (WITHDRAW_COLLATERAL, &w.ustry, 2_000),
    ];
    assert_eq!(t.direct(&t.spare, &rest), Ok(()));
    assert_eq!(t.holds(&t.spare).0, 0);
}

/// Blend's public `update_status` lifts the ice when enough of the insurance has
/// wanted to leave and then stays. A loan in that moment meets no door. Anybody
/// ends it with one call, and so does the next request through the door.
#[test]
fn blends_own_rule_can_lift_the_ice_and_anybody_puts_it_back() {
    let t = setup();
    let e = &t.w.e;
    let loan = [(BORROW, &t.w.usdc, 1)];
    let close = || {
        e.set_auths(&[]); // nobody signs
        let r = code(t.switch.try_close());
        e.mock_all_auths();
        r
    };
    let lift = || {
        t.w.backstop.set_queued(&80);
        assert_eq!(t.w.pool.update_status(), 5);
        assert_eq!(close(), Err(Some(1204))); // not while Blend itself insists
        t.w.backstop.set_queued(&0);
        assert_eq!(t.w.pool.update_status(), 1);
        assert_eq!(t.direct(&t.user, &loan), Ok(()));
    };
    lift();
    assert_eq!((close(), t.w.status()), (Ok(()), ON_ICE));
    assert_eq!(t.direct(&t.user, &loan), NO_LOANS);
    lift();
    assert_eq!(t.through(&t.user, &loan), DONE);
    assert_eq!(t.direct(&t.user, &loan), NO_LOANS);
    // Better still before anybody can lift it.
    t.w.backstop.set_queued(&80);
    assert_eq!(t.w.pool.update_status(), 5);
    t.w.backstop.set_queued(&0);
    assert_eq!((close(), t.w.status()), (Ok(()), ON_ICE));
    let _ = t.w.pool.try_update_status();
    assert_eq!(t.w.status(), ON_ICE);
}

/// Everything that is not a loan works straight at the pool, at any price.
#[test]
fn deposits_repayments_and_withdrawals_need_no_door() {
    let t = setup();
    let (usdc, ustry, xlm) = (&t.w.usdc, &t.w.ustry, &t.w.xlm);
    t.round(BAD);
    let go = |who, kind, asset, n| assert_eq!(t.direct(who, &[(kind, asset, n)]), Ok(()));
    go(&t.user, SUPPLY_COLLATERAL, ustry, 5);
    go(&t.user, SUPPLY, xlm, 5);
    go(&t.user, WITHDRAW, xlm, 5);
    go(&t.user, REPAY, usdc, 40);
    go(&t.spare, SUPPLY_COLLATERAL, ustry, 10);
    go(&t.spare, WITHDRAW_COLLATERAL, ustry, 4);
    let leave = [(REPAY, usdc, 100), (WITHDRAW_COLLATERAL, ustry, 2_000)];
    assert_eq!(t.direct(&t.user, &leave), Ok(()));
    assert_eq!((t.holds(&t.user), t.w.status()), ((0, 0), ON_ICE));
}
