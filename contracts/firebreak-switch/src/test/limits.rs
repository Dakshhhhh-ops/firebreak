//! What a status can't stop, shown with the same care as what it can. The plain
//! door stops some of this, but its pool needs an admin with more rights.

use super::*;

const BAD: i128 = ONE * 100;

/// USDC that `who` owes and USTRY that is still their collateral, in whole tokens.
fn owes_and_holds(t: &T, who: &Account) -> (i128, i128) {
    let p = t.w.pool.get_positions(&who.address);
    let debt = t.w.pool.get_reserve(&t.w.usdc).data.d_rate;
    let held = t.w.pool.get_reserve(&t.w.ustry).data.b_rate;
    let of = |shares: Option<i128>, rate| shares.unwrap() * rate / RATE / UNIT;
    (
        of(p.liabilities.get(0), debt),
        of(p.collateral.get(1), held),
    )
}

/// Whoever is in debt can take collateral out at a false price, straight at the pool.
/// The lenders can then lose everything that person owes, also what the door let them
/// borrow before, at good prices. The same price would buy a new loan of a hundred
/// times as much on the same pool without the door.
#[test]
fn collateral_still_leaves_at_a_false_price() {
    let new_loan = |t: &T| t.direct(&t.user, &[(BORROW, &t.w.usdc, 60_000)]);
    let t = bare();
    t.round(BAD);
    assert_eq!(new_loan(&t), Ok(())); // against 1,000 USTRY worth 1,000 dollars

    for t in both() {
        let w = &t.w;
        assert_eq!(t.through(&t.user, &[(BORROW, &w.usdc, 500)]), DONE);
        t.round(BAD);
        assert_eq!(new_loan(&t), NO_LOANS);
        let out = |n| [(WITHDRAW_COLLATERAL, &w.ustry, n)];
        assert_eq!(t.direct(&t.user, &out(980)), Ok(()));
        #[cfg(not(feature = "candidate"))]
        assert_eq!(t.through(&t.user, &out(10)), DONE);
        #[cfg(feature = "candidate")]
        {
            // The candidate door rolls back the routed exit. A direct call still bypasses it.
            let before = t.holds(&t.user);
            assert_eq!(
                t.through(&t.user, &out(10)),
                Err(Some(firebreak_door::GuardError::UnsafeExit as u32))
            );
            assert_eq!(t.holds(&t.user), before);
            assert_eq!(t.direct(&t.user, &out(10)), Ok(()));
        }
        t.round(ONE);
        let (owed, left) = owes_and_holds(&t, &t.user);
        std::println!(
            "{owed} USDC owed against {left} USTRY: {} lost",
            owed - left
        );
        assert_eq!((owed, left), (600, 10));
    }
}

/// The ceiling counts every new debt here too, whoever borrows. So within an hour what
/// can be lost this way grows by at most the ceiling. It is no limit for the sum: later
/// the door lends as much again.
#[test]
fn the_ceiling_limits_debt_by_the_hour_not_in_total() {
    const CEILING: i128 = 100;
    for t in both() {
        let (w, usdc) = (&t.w, &t.w.usdc);
        t.door.set_rule(usdc, &(CEILING * UNIT), &100);
        let owed = || {
            let r = w.pool.get_reserve(usdc).data;
            r.d_supply * r.d_rate / RATE / UNIT
        };
        let hour = || w.e.ledger().timestamp() / 3600;
        let wait = |hours| {
            let until = hour() + hours;
            while hour() < until {
                t.round(ONE);
            }
        };
        let over = Err(Some(firebreak_door::Error::OverCeiling as u32));
        let bring = (SUPPLY_COLLATERAL, &w.ustry, 1_000);

        wait(1);
        let start = owed();
        assert_eq!(t.through(&t.user, &[(BORROW, usdc, 60)]), DONE);
        assert_eq!(t.through(&t.spare, &[bring, (BORROW, usdc, 41)]), over);
        assert_eq!(t.through(&t.spare, &[bring, (BORROW, usdc, 39)]), DONE);
        for who in [&t.user, &t.spare] {
            assert_eq!(t.through(who, &[(BORROW, usdc, 2)]), over);
            assert_eq!(t.direct(who, &[(BORROW, usdc, 2)]), NO_LOANS);
        }
        let earlier = owed();
        assert!(earlier > start && earlier <= start + CEILING);

        wait(2);
        assert_eq!(t.through(&t.user, &[(BORROW, usdc, 99)]), DONE);
        assert_eq!(t.through(&t.user, &[(BORROW, usdc, 2)]), over);
        t.round(BAD);
        let out = [(WITHDRAW_COLLATERAL, &w.ustry, 980)];
        let lost = [&t.user, &t.spare].map(|who| {
            assert_eq!(t.direct(who, &out), Ok(()));
            let (owes, holds) = owes_and_holds(&t, who);
            owes - holds
        });
        let lost = lost[0] + lost[1];
        std::println!("{start} USDC owed at first, {earlier} later, {lost} lost");
        assert!(lost <= owed() && lost <= earlier + CEILING);
        assert!(lost > start + CEILING); // two hours' worth, more than one ceiling
    }
}

/// A pool on ice or frozen refuses a loan without looking at the rest of the request.
/// So while a price is false nobody gets one that is repaid at once, also not to pay
/// for a liquidation. The plain door lets those through at any price.
#[test]
fn a_loan_repaid_at_once_needs_a_good_price_too() {
    for t in both() {
        let (usdc, ustry) = (&t.w.usdc, &t.w.ustry);
        t.approve(&t.spare);
        t.through(&t.spare, &[(SUPPLY_COLLATERAL, ustry, 100)])
            .unwrap();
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
}

/// Starts a liquidation of half of what `user` has and owes. Anybody can, straight at
/// the pool, as soon as the pool reads a price that is low enough.
fn liquidate(t: &T) {
    let w = &t.w;
    let (debt, collateral) = (vec![&w.e, w.usdc.clone()], vec![&w.e, w.ustry.clone()]);
    let user = &t.user.address;
    w.pool.new_auction(&0, user, &debt, &collateral, &50);
}

/// Anybody can start a liquidation at a false price, as on every Blend pool. From then
/// on Blend takes nothing from the borrower unless the same request ends it, and a
/// closed pool ends none. So both go through the door, also while it refuses loans.
#[test]
fn whoever_is_liquidated_can_pay_back_or_add_collateral_at_any_price() {
    for rest in [ON_ICE, FROZEN] {
        for (kind, asset, n) in [(REPAY, 0, 10), (REPAY, 0, 500), (SUPPLY_COLLATERAL, 1, 100)] {
            let t = setup_at(rest);
            let ustry = &t.w.ustry;
            let bring = (kind, t.assets()[asset], n);
            let cancel = (DELETE_AUCTION, &t.user.address, 0);
            t.round(ONE / 7);
            liquidate(&t);
            assert!(t.direct(&t.user, &[bring]).is_err());
            assert_eq!(t.direct(&t.user, &[bring, cancel]), NO_LOANS);
            // Alone neither is enough, as at every Blend pool: the liquidation goes on,
            // and the debt is too large at that price.
            assert_eq!(t.through(&t.user, &[bring]), Err(Some(1212)));
            assert_eq!(t.through(&t.user, &[cancel]), Err(Some(INVALID_HF)));
            // If something leaves the pool in the same request, the price counts.
            let out = (WITHDRAW_COLLATERAL, ustry, 1);
            let answer = t.through(&t.user, &[bring, cancel, out]);
            assert_eq!(answer, refused(ustry, Why::Abnormal));
            assert_eq!(t.through(&t.user, &[bring, cancel]), DONE);
            assert!(t.w.pool.try_get_auction(&0, &t.user.address).is_err());
            assert_eq!(t.w.status(), rest);
        }
    }
}

/// Once the pool's own price is normal again, ending it is enough. It doesn't matter
/// that the second source is wrong now, though nobody gets a loan at that.
#[test]
fn a_false_liquidation_is_cancelled_through_the_door() {
    for t in both() {
        t.round(ONE / 7);
        liquidate(&t);
        t.rounds(1, ONE, ONE / 2);
        let cancel = (DELETE_AUCTION, &t.user.address, 0);
        assert_eq!(t.direct(&t.user, &[cancel]), NO_LOANS);
        let loan = t.through(&t.user, &[cancel, (BORROW, &t.w.usdc, 1)]);
        assert_eq!(loan, refused(&t.w.ustry, Why::Abnormal));
        assert_eq!(t.through(&t.user, &[cancel]), DONE);
        assert!(t.w.pool.try_get_auction(&0, &t.user.address).is_err());
    }
}

/// While a pool reads a false high price, a borrower can end a liquidation that was
/// right: at any Blend pool, and through the door at this one. Anybody can start it
/// again.
#[test]
fn a_false_high_price_ends_a_right_liquidation() {
    for t in [bare(), setup_at(ON_ICE), setup_at(FROZEN)] {
        t.rounds(20, ONE / 7, ONE / 7); // USTRY falls for real, on both sources
        liquidate(&t);
        t.round(BAD);
        let cancel = [(DELETE_AUCTION, &t.user.address, 0)];
        if t.door.installed() {
            assert_eq!(t.through(&t.user, &cancel), DONE);
        } else {
            assert_eq!(t.direct(&t.user, &cancel), Ok(()));
        }
        t.round(ONE / 7);
        liquidate(&t);
    }
}

/// Of the requests that pass at any price, only a repayment can make the pool pay:
/// it sends back what somebody paid above the debt, and nothing more.
#[test]
fn paying_back_too_much_gains_nothing() {
    for t in both() {
        let (w, usdc) = (&t.w, &t.w.usdc);
        t.round(BAD);
        let debts = w.pool.get_positions(&t.user.address).liabilities;
        let rate = w.pool.get_reserve(usdc).data.d_rate;
        let owed = (debts.get(0).unwrap() * rate + RATE - 1) / RATE; // rounded up
        let held = || [&w.pool.address, &t.user.address].map(|who| w.balance(who, usdc));
        let [pool, user] = held();
        assert_eq!(t.through(&t.user, &[(REPAY, usdc, 500)]), DONE);
        assert_eq!(held(), [pool + owed, user - owed]);
        // Whoever owes nothing has nothing to pay back, on both ways.
        let again = [(REPAY, usdc, 500)];
        let answer = t.through(&t.user, &again).map(|_| ());
        assert!(answer.is_err());
        assert_eq!(answer, t.direct(&t.user, &again));
        assert_eq!(held(), [pool + owed, user - owed]);
    }
}

/// Liquidators need no door, also if they keep the debt. The plain door asks for the
/// prices then. No new money leaves the pool either way.
#[test]
fn liquidators_need_no_door() {
    for t in both() {
        let w = &t.w;
        t.rounds(20, ONE / 7, ONE / 7); // USTRY falls for real, on both sources
        liquidate(&t);
        let own = [(SUPPLY_COLLATERAL, &w.xlm, 5_000)];
        assert_eq!(t.through(&t.spare, &own), DONE);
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
}

/// What Blend's public `update_status` does to a pool on ice, and what `close` does
/// about it.
#[test]
fn update_status_at_a_pool_on_ice() {
    let t = setup();
    let e = &t.w.e;
    let loan = [(BORROW, &t.w.usdc, 1)];
    let close = || {
        e.set_auths(&[]); // nobody signs
        let r = code(t.switch.try_close());
        e.mock_all_auths();
        r
    };
    let on_ice = || {
        assert_eq!(t.w.status(), ON_ICE);
        assert_eq!(t.direct(&t.user, &loan), NO_LOANS);
    };
    let moved = || {
        t.w.backstop.set_queued(&80);
        assert_eq!(t.w.pool.update_status(), 5);
        assert_eq!(close(), Err(Some(1204)));
        t.w.backstop.set_queued(&0);
        assert_eq!(t.w.pool.update_status(), 1);
    };
    assert_eq!(t.w.pool.update_status(), ON_ICE);
    moved();
    assert_eq!(t.direct(&t.user, &loan), Ok(()));
    assert_eq!(close(), Ok(()));
    on_ice();
    moved();
    assert_eq!(t.through(&t.user, &loan), DONE);
    on_ice();
    // The door offers the pool what it refuses. The switch closes the pool first.
    moved();
    t.round(BAD);
    let before = t.holds(&t.user);
    let bad = refused(&t.w.ustry, Why::Abnormal);
    assert_eq!(t.through(&t.user, &loan), bad);
    assert_eq!(t.holds(&t.user), before);
    let receiver = &t.w.flash_receiver;
    assert_eq!(t.flash(&t.user, receiver, 1, 0), (Ok(()), bad));
    assert_eq!(t.w.balance(receiver, &t.w.usdc), UNIT); // from the straight one
}

/// `update_status` can't touch a frozen pool, whatever the insurance does. So nothing
/// but the switch lets a loan through.
#[test]
fn update_status_at_a_frozen_pool() {
    let t = setup_at(FROZEN);
    let loan = [(BORROW, &t.w.usdc, 1)];
    for queued in [0, 40, 55, 65, 80, 100, 80, 40, 0] {
        t.w.backstop.set_queued(&queued);
        let r = code(t.w.pool.try_update_status());
        assert_eq!((r, t.w.status()), (Err(Some(1204)), FROZEN));
        assert_eq!(t.direct(&t.user, &loan), NO_LOANS);
        let lends = if queued < 50 { DONE } else { STOPPED };
        assert_eq!(t.through(&t.user, &loan), lends);
        assert_eq!((code(t.switch.try_close()), t.w.status()), (Ok(()), FROZEN));
    }
}

/// On ice, everything that is not a loan works straight at the pool, at any price.
#[test]
fn on_ice_everything_but_loans_needs_no_door() {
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

/// Frozen, deposits need the door as well. It takes them at any price, from people
/// in debt too, so nobody has to watch a falling price with their hands tied. What
/// leaves the pool still needs no door.
#[test]
fn frozen_a_deposit_needs_the_door_at_any_price() {
    let t = setup_at(FROZEN);
    let (usdc, ustry, xlm) = (&t.w.usdc, &t.w.ustry, &t.w.xlm);
    for price in [ONE, BAD, ONE * 6 / 10] {
        t.round(price);
        for who in [&t.user, &t.spare] {
            for (kind, asset) in [
                (SUPPLY, xlm),
                (SUPPLY_COLLATERAL, xlm),
                (SUPPLY_COLLATERAL, ustry),
            ] {
                let deposit = [(kind, asset, 5)];
                assert_eq!(t.direct(who, &deposit), NO_LOANS);
                let before = t.holds(who).1;
                assert_eq!(t.through(who, &deposit), DONE);
                assert_eq!(t.holds(who).1 > before, kind == SUPPLY_COLLATERAL);
                assert_eq!(t.w.status(), FROZEN);
            }
            assert_eq!(t.direct(who, &[(WITHDRAW, xlm, 5)]), Ok(()));
        }
        // Repaying works on both ways.
        assert_eq!(t.direct(&t.user, &[(REPAY, usdc, 5)]), Ok(()));
        assert_eq!(t.through(&t.user, &[(REPAY, usdc, 5)]), DONE);
        // A loan hidden behind a deposit does not.
        let both = [(SUPPLY_COLLATERAL, ustry, 5), (BORROW, usdc, 1)];
        let lent = t.through(&t.user, &both) == DONE;
        assert_eq!(lent, price == ONE);
        assert_eq!(t.direct(&t.spare, &[(WITHDRAW_COLLATERAL, xlm, 4)]), Ok(()));
    }
    // Whoever owes nothing in the end can leave at any price, on both ways.
    let all = (WITHDRAW_COLLATERAL, ustry, 2_000);
    assert_eq!(t.through(&t.spare, &[all]), DONE);
    assert_eq!(t.direct(&t.user, &[(REPAY, usdc, 100), all]), Ok(()));
    assert_eq!((t.holds(&t.user).0, t.w.status()), (0, FROZEN));
}
