//! The code of Precept's pools, another fork of Blend v2 (see vendor/README.md). Six pools
//! on mainnet that were opened run it. Its team switched `update_pool` off, so no plain door
//! fits. The switch does, if it rests on ice. Nobody at Precept has agreed to it or was asked.

use super::*;
use firebreak_fixtures::deploy_precept_pool;

const BAD: i128 = ONE * 100;
const BAD_REQUEST: Code = Err(Some(1200));
const STATUS_NOT_ALLOWED: Code = Err(Some(1204));

fn bare(rest: u32) -> T {
    let w = World::precept();
    let owner = Address::generate(&w.e);
    owned_by(w, owner, rest)
}

pub(super) fn setup_at(rest: u32) -> T {
    let t = bare(rest);
    t.hand_over();
    t
}

fn setup() -> T {
    setup_at(ON_ICE)
}

/// The plain door closes a pool with `update_pool`. Here that fails for everybody, so
/// `install` fails as a whole, and the pool is as it was.
#[test]
fn the_plain_door_cannot_be_installed() {
    let w = World::precept();
    let pool = pool::Client::new(&w.e, &w.pool.address);
    let door = deploy_door(&w.e, &w.admin, &pool.address, &w.admin); // install asks no engine
    let cfg = pool.get_config();
    pool.propose_admin(&door.address);
    assert_eq!(code(door.try_install()), BAD_REQUEST);
    assert_eq!(
        (pool.get_admin(), door.installed()),
        (w.admin.clone(), false)
    );
    assert_eq!(pool.get_config(), cfg);
    assert_eq!(w.submit(&w.borrower, BORROW, &w.usdc, 100), Some(()));
    let update = pool.try_update_pool(&cfg.bstop_rate, &cfg.max_positions, &CLOSED);
    assert_eq!(code(update), BAD_REQUEST);
}

#[test]
fn a_good_loan_needs_the_door() {
    let t = setup();
    let loan = (BORROW, &t.w.usdc, 50);
    let bring = (SUPPLY_COLLATERAL, &t.w.ustry, 100);
    for _ in 0..2 {
        assert_eq!(t.direct(&t.user, &[loan]), NO_LOANS);
        assert_eq!(t.direct(&t.spare, &[bring, loan]), NO_LOANS);
        let held = t.w.balance(&t.user.address, &t.w.usdc);
        assert_eq!(t.through(&t.user, &[loan]), DONE);
        let now = t.w.balance(&t.user.address, &t.w.usdc);
        assert_eq!((now, t.w.status()), (held + 50 * UNIT, ON_ICE));
        assert_eq!(t.through(&t.spare, &[bring, loan]), DONE);
    }
}

/// A hundred times the true price, as in February 2026.
#[test]
fn a_false_price_buys_no_loan() {
    let t = setup();
    t.round(BAD);
    let before = t.holds(&t.user);
    let loan = [(BORROW, &t.w.usdc, 5_000)];
    let bad = refused(&t.w.ustry, Why::Abnormal);
    assert_eq!(t.through(&t.user, &loan), bad);
    assert_eq!(t.direct(&t.user, &loan), NO_LOANS);
    assert_eq!((t.holds(&t.user), t.w.status()), (before, ON_ICE));
}

/// Straight at the pool and through the door, also while the door lends nothing.
#[test]
fn whoever_pays_back_can_leave_at_any_price() {
    let t = setup();
    let bring = (SUPPLY_COLLATERAL, &t.w.ustry, 100);
    let loan = (BORROW, &t.w.usdc, 50);
    assert_eq!(t.through(&t.spare, &[bring, loan]), DONE);
    t.round(BAD);
    let pay = (REPAY, &t.w.usdc, 200);
    let leave = (WITHDRAW_COLLATERAL, &t.w.ustry, 2_000);
    assert_eq!(t.direct(&t.user, &[pay]), Ok(()));
    assert_eq!(t.direct(&t.user, &[leave]), Ok(()));
    assert_eq!(t.through(&t.spare, &[pay, leave]), DONE);
    assert_eq!([&t.user, &t.spare].map(|who| t.holds(who)), [(0, 0); 2]);
}

/// Anybody can start one at a price that is low enough. Whoever is liquidated ends it
/// through the door with a repayment, also at that price, and without one when the
/// price is good again.
#[test]
fn a_liquidation_starts_and_can_be_cancelled() {
    for at_once in [true, false] {
        let t = setup();
        let (e, usdc, user) = (&t.w.e, &t.w.usdc, &t.user.address);
        t.round(ONE / 7);
        let (debt, collateral) = (vec![e, usdc.clone()], vec![e, t.w.ustry.clone()]);
        t.w.pool.new_auction(&0, user, &debt, &collateral, &50);
        let list = [(REPAY, usdc, 10), (DELETE_AUCTION, user, 0)];
        let list = if at_once { &list[..] } else { &list[1..] };
        if !at_once {
            t.round(ONE);
        }
        assert_eq!(t.direct(&t.user, list), NO_LOANS);
        assert!(t.w.pool.try_get_auction(&0, user).is_ok());
        assert_eq!(t.through(&t.user, list), DONE);
        assert!(t.w.pool.try_get_auction(&0, user).is_err());
        assert_eq!(t.w.status(), ON_ICE);
    }
}

#[test]
fn the_owners_take_the_pool_back() {
    let t = setup();
    t.round(BAD);
    t.door.give_back(&t.owner);
    assert_eq!(t.status_admin.get_owner(), Some(t.owner.clone()));
    assert_eq!((t.w.status(), t.door.installed()), (0, false));
    t.round(ONE);
    assert_eq!(t.direct(&t.user, &[(BORROW, &t.w.usdc, 1)]), Ok(()));
}

/// The limit: on this code nobody can lift status 4 again. A switch that rests there
/// would freeze the pool for good with its first closing.
#[test]
fn a_switch_that_rests_frozen_freezes_the_pool_for_good() {
    let t = setup_at(FROZEN);
    let loan = [(BORROW, &t.w.usdc, 1)];
    assert_eq!(t.through(&t.user, &loan), STOPPED);
    let choose = t.switch.try_set_closed_status(&ON_ICE);
    assert_eq!(code(choose), STATUS_NOT_ALLOWED);
    t.door.give_back(&t.owner);
    for status in [0, 2, 3] {
        let r = t.status_admin.try_set_status(&t.w.pool.address, &status);
        assert_eq!((code(r), t.w.status()), (STATUS_NOT_ALLOWED, FROZEN));
    }
    // People still get out.
    let leave = [
        (REPAY, &t.w.usdc, 200),
        (WITHDRAW_COLLATERAL, &t.w.ustry, 2_000),
    ];
    assert_eq!(t.direct(&t.user, &leave), Ok(()));
}

/// The limit once more: the switch keeps a pool shut that was never opened, and it does
/// that with status 4, wherever it rests. So such a pool never opens on this code.
#[test]
fn a_pool_that_was_never_opened_stays_frozen_for_good() {
    let t = bare(ON_ICE);
    let (e, w) = (&t.w.e, &t.w);
    let id = deploy_precept_pool(e, &t.owner, &w.feed.address, &w.backstop.address, &w.xlm);
    let pool = pool::Client::new(e, &id);
    let status_admin = deploy_status_admin(e, &t.owner);
    pool.propose_admin(&status_admin.address);
    status_admin.accept_admin(&id);
    let switch = deploy_switch(e, &t.owner, &id, ON_ICE);
    let door = deploy_door(e, &t.owner, &switch.address, &t.engine.address);
    switch.hand_over(&door.address, &t.soon());
    door.install();
    assert_eq!(pool.get_config().status, FROZEN);
    assert_eq!(code(door.try_set_status(&0)), STATUS_NOT_ALLOWED);
    door.give_back(&t.owner);
    assert_eq!(
        code(status_admin.try_set_status(&id, &0)),
        STATUS_NOT_ALLOWED
    );
}

/// The same loan straight at the open pool and through the door and the switch, on this
/// code and on the one that the other tests run on: three assets, each judged on its feed
/// and a second source. The figures mean something only on the built WASMs.
#[test]
fn what_the_way_through_the_door_costs() {
    type Setup = fn(u32) -> T;
    let codes: [(&str, Setup); 2] = [("Precept", bare), ("the other tests' pool", bare_at)];
    for (name, bare) in codes {
        for door in [false, true] {
            let t = bare(ON_ICE);
            if door {
                t.hand_over();
            }
            let list = [
                (SUPPLY_COLLATERAL, &t.w.xlm, 20),
                (BORROW, &t.w.usdc, 1),
                (BORROW, &t.w.xlm, 1),
                (WITHDRAW_COLLATERAL, &t.w.ustry, 1),
            ];
            t.w.e.cost_estimate().budget().reset_unlimited();
            if door {
                assert_eq!(t.through(&t.user, &list), DONE);
            } else {
                assert_eq!(t.direct(&t.user, &list), Ok(()));
            }
            let r = t.w.e.cost_estimate().resources();
            std::println!("cost at {name}, through the door: {door}: {r:?}");
        }
    }
}
