//! Every test runs against the deployed Blend v2 pool WASM. Auth is mocked, so
//! calls to the policy lane stand for a hostile engine unless a test says otherwise.
//!
//! `FIREBREAK_WASM_DIR=<dir>` runs the same tests on the built guardian WASM.
extern crate std;

mod planted;

use super::*;
use crate::pool;
use firebreak_core::severity;
use firebreak_fixtures::{status_admin, *};
use proptest::prelude::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger, MockAuth, MockAuthInvoke},
    vec,
    xdr::{self, LedgerEntryData, ScVal},
    Bytes, BytesN, ContractExecutable, ContractExecutableRef, IntoVal, String, Val,
};

struct T {
    w: World,
    g: GuardianClient<'static>,
    dao: Address,
    engine: Address,
    /// Owned by the DAO and offered to the guardian.
    sa: status_admin::Client<'static>,
}

/// The guardian is the pool's admin.
fn setup() -> T {
    let t = deployed();
    t.w.pool.propose_admin(&t.g.address);
    t.g.accept_pool_admin(&t.w.pool.address);
    t.g.set_target(&t.w.pool.address, &true);
    t
}

/// The guardian owns the status-admin that is the pool's admin.
fn setup_behind() -> T {
    let t = deployed();
    t.w.move_behind(&t.sa);
    t.g.accept_status_admin(&t.sa.address);
    t.g.set_status_admin(&t.w.pool.address, &Some(t.sa.address.clone()));
    t.g.set_target(&t.w.pool.address, &true);
    t
}

fn deploy_guardian(e: &Env, dao: &Address, engine: Option<Address>) -> GuardianClient<'static> {
    let args = (dao.clone(), engine);
    let id = match wasm("firebreak_guardian") {
        Some(code) => e.register(code.as_slice(), args),
        None => e.register(Guardian, args),
    };
    GuardianClient::new(e, &id)
}

fn deployed() -> T {
    let w = World::new();
    let (dao, engine) = (Address::generate(&w.e), Address::generate(&w.e));
    let g = deploy_guardian(&w.e, &dao, Some(engine.clone()));
    let sa = deploy_status_admin(&w.e, &dao);
    sa.transfer_ownership(&g.address, &(w.e.ledger().sequence() + 100_000));
    T {
        w,
        g,
        dao,
        engine,
        sa,
    }
}

impl T {
    fn freeze(&self, level: u32) -> Result<(u32, u32), Error> {
        match self.g.try_policy_freeze(&self.w.pool.address, &level) {
            Ok(r) => r
                .map(|(from, to, _)| (from, to))
                .map_err(|_| unreachable!()),
            Err(err) => Err(err.unwrap()),
        }
    }

    fn restore(&self) -> u32 {
        self.g.policy_restore(&self.w.pool.address)
    }

    fn dao_sets(&self, status: u32) {
        self.g.set_status(&self.w.pool.address, &status);
    }
}

#[test]
fn level_2_stops_borrow_and_flash_loan_but_not_withdraw_or_repay() {
    let t = setup();
    let (w, usdc, user) = (&t.w, &t.w.usdc, &t.w.borrower);
    // Both borrows work before the freeze, so their failure below means something.
    w.submit(user, BORROW, usdc, 100).unwrap();
    w.flash_borrow(user, usdc, 100).unwrap();

    assert_eq!(t.freeze(2), Ok((1, 2)));
    assert!(w.submit(user, BORROW, usdc, 100).is_none());
    assert!(w.flash_borrow(user, usdc, 100).is_none());
    w.submit(user, REPAY, usdc, 50).unwrap();
    w.submit(user, WITHDRAW_COLLATERAL, &w.ustry, 10).unwrap();
    w.submit(&w.lender, WITHDRAW_COLLATERAL, usdc, 10).unwrap();
    w.submit(user, SUPPLY_COLLATERAL, &w.ustry, 10).unwrap();
    // Nobody can lift it from outside.
    assert_eq!(w.pool.update_status(), 2);
}

#[test]
fn level_4_still_lets_users_out() {
    let t = setup();
    let (w, usdc, user) = (&t.w, &t.w.usdc, &t.w.borrower);
    w.submit(user, BORROW, usdc, 100).unwrap();
    assert_eq!(t.freeze(4), Ok((1, 4)));
    assert!(w.submit(user, BORROW, usdc, 1).is_none());
    assert!(w.submit(user, SUPPLY_COLLATERAL, &w.ustry, 1).is_none());
    w.submit(user, REPAY, usdc, 50).unwrap();
    w.submit(user, WITHDRAW_COLLATERAL, &w.ustry, 10).unwrap();
}

/// Why the lane refuses level 3.
#[test]
fn anyone_can_undo_level_3() {
    let t = setup();
    t.dao_sets(3);
    t.w.e.set_auths(&[]);
    assert_eq!(t.w.pool.update_status(), 1);
}

#[test]
fn hostile_engine_cannot_set_any_other_status() {
    let t = setup();
    assert_eq!(t.freeze(3), Err(Error::UnstableLevel));
    for level in [0, 1, 5, 6, 7, u32::MAX] {
        assert_eq!(t.freeze(level), Err(Error::LevelNotAllowed));
    }
    // Restoring without a freeze of its own changes nothing.
    for status in [0, 2, 3, 4] {
        t.dao_sets(status);
        assert_eq!(t.restore(), status);
        assert_eq!(t.w.status(), status);
    }
    // A stricter status is never lowered.
    assert_eq!(t.freeze(2), Ok((4, 4)));
}

/// Everything a hostile engine can call, checked against the pool's state.
#[test]
fn hostile_engine_cannot_touch_funds_factors_or_admin() {
    let t = setup();
    let w = &t.w;
    let state = || {
        let r = w.pool.get_reserve(&w.ustry);
        let c = w.pool.get_config();
        (
            w.pool.get_admin(),
            (r.config.c_factor, r.config.l_factor, r.config.enabled),
            (c.oracle, c.bstop_rate, c.max_positions, c.min_collateral),
            w.balance(&w.pool.address, &w.ustry),
            w.balance(&w.pool.address, &w.usdc),
            w.balance(&t.g.address, &w.usdc),
        )
    };
    let before = state();
    for level in 0..8 {
        let _ = t.freeze(level);
        t.restore();
        let _ = t.freeze(level);
        t.g.policy_release(&w.pool.address);
    }
    assert_eq!(state(), before);
}

#[test]
fn the_dao_is_never_blocked() {
    let t = setup();
    let pool = &t.w.pool.address;
    t.freeze(4).unwrap();
    t.dao_sets(0);
    assert_eq!(t.w.status(), 0);
    // It can shut the lane in two ways.
    t.g.set_target(pool, &false);
    assert_eq!(t.freeze(2), Err(Error::UnknownTarget));
    t.g.set_target(pool, &true);
    t.g.set_policy_engine(&None);
    assert_eq!(t.freeze(2), Err(Error::PolicyLaneDisabled));
}

#[test]
fn exit_hatch_works_while_frozen() {
    let t = setup();
    let pool = &t.w.pool.address;
    t.freeze(4).unwrap();
    let new_admin = Address::generate(&t.w.e);
    t.g.return_admin(pool, &new_admin);
    t.w.pool.accept_admin();
    assert_eq!(t.w.pool.get_admin(), new_admin);
    assert!(!t.g.is_ready(pool, &t.engine));
}

type Call = std::boxed::Box<dyn Fn(&T) -> bool>;

/// Each call returns whether it succeeded.
fn dao_calls() -> std::vec::Vec<(&'static str, Call)> {
    macro_rules! calls {
        ($($f:ident ( $t:ident $(, $arg:expr)* ));* $(;)?) => {
            std::vec![$((
                stringify!($f),
                std::boxed::Box::new(|$t: &T| $t.g.$f($(&$arg),*).is_ok()) as Call,
            )),*]
        };
    }
    calls![
        try_set_target(t, t.w.pool.address, true);
        try_set_policy_engine(t, Some(t.engine.clone()));
        try_update_pool(t, t.w.pool.address, 2_000_000, 6, 0);
        try_queue_set_reserve(t, t.w.pool.address, t.w.xlm, reserve(2));
        try_cancel_set_reserve(t, t.w.pool.address, t.w.xlm);
        try_set_status(t, t.w.pool.address, 0);
        try_set_emissions_config(t, t.w.pool.address, vec![
            &t.w.e,
            pool::ReserveEmissionMetadata { res_index: 0, res_type: 1, share: 10_000_000 },
        ]);
        try_propose_admin(t, t.w.pool.address, t.dao);
        try_return_admin(t, t.w.pool.address, t.g.address);
        try_accept_pool_admin(t, t.w.pool.address);
        try_accept_status_admin(t, t.sa.address);
        try_propose_admin(t, t.w.pool.address, t.sa.address);
        try_status_admin_accept_pool(t, t.sa.address, t.w.pool.address);
        try_set_status_admin(t, t.w.pool.address, Some(t.sa.address.clone()));
        try_set_status(t, t.w.pool.address, 4);
        try_return_status_admin(t, t.sa.address, t.dao, t.w.e.ledger().sequence() + 100);
    ]
}

fn reserve(index: u32) -> pool::ReserveConfig {
    let c = reserve_config(index);
    pool::ReserveConfig {
        c_factor: c.c_factor,
        decimals: c.decimals,
        enabled: c.enabled,
        index: c.index,
        l_factor: c.l_factor,
        max_util: c.max_util,
        r_base: c.r_base,
        r_one: c.r_one,
        r_two: c.r_two,
        r_three: c.r_three,
        reactivity: c.reactivity,
        supply_cap: c.supply_cap,
        util: c.util,
    }
}

#[test]
fn every_dao_wrapper_reaches_the_pool_and_needs_only_the_dao() {
    let t = setup();
    for (name, call) in dao_calls() {
        assert!(call(&t), "{name}");
        let signers: std::vec::Vec<_> = t.w.e.auths().into_iter().map(|(a, _)| a).collect();
        assert_eq!(signers, std::slice::from_ref(&t.dao), "{name}");
    }
    // The arguments arrived.
    let c = t.w.pool.get_config();
    assert_eq!((c.bstop_rate, c.max_positions, c.status), (2_000_000, 6, 4));
}

#[test]
fn every_dao_wrapper_rejects_everyone_else() {
    let t = setup();
    for (name, call) in dao_calls() {
        t.w.e.set_auths(&[]);
        assert!(!call(&t), "{name}");
    }
    assert_eq!(t.w.status(), 1);
    assert_eq!(t.w.pool.get_admin(), t.g.address);
    assert_eq!(t.sa.get_owner(), Some(t.dao.clone()));
    assert_eq!(t.g.status_admin(&t.w.pool.address), None);
}

#[test]
fn the_policy_lane_rejects_everyone_but_the_engine() {
    let t = setup();
    let pool = &t.w.pool.address;
    t.w.e.set_auths(&[]);
    assert!(t.g.try_policy_freeze(pool, &2).is_err());
    assert!(t.g.try_policy_restore(pool).is_err());
    assert!(t.g.try_policy_release(pool).is_err());
    assert_eq!(t.w.status(), 1);
}

#[test]
fn restore_returns_to_the_previous_state() {
    restores_exactly(setup());
    restores_exactly(setup_behind());
}

fn restores_exactly(t: T) {
    for (before, level, after) in [(0, 2, 0), (0, 4, 0), (2, 4, 2)] {
        t.dao_sets(before);
        assert_eq!(t.freeze(level), Ok((before, level)));
        assert_eq!(t.restore(), after);
        assert!(t.g.hold(&t.w.pool.address).is_none());
    }
    // From 3, Blend's own rules pick: a healthy backstop means active.
    t.dao_sets(3);
    t.freeze(2).unwrap();
    assert_eq!(t.restore(), 1);
    // 1 -> 2 -> 4 goes back to the first state, not to 2.
    t.freeze(2).unwrap();
    assert_eq!(t.freeze(4), Ok((2, 4)));
    assert_eq!(t.restore(), 1);
}

#[test]
fn restore_respects_an_unhealthy_backstop() {
    let t = setup();
    t.dao_sets(0);
    t.freeze(2).unwrap();
    t.w.backstop.set_queued(&55);
    assert_eq!(t.restore(), 3); // not back to 0
}

/// Once the DAO acts on a pool, the lane may not lift the result.
#[test]
fn the_dao_takes_a_freeze_over() {
    let t = setup();
    let pool = &t.w.pool.address;
    let takeovers: [&dyn Fn(); 4] = [
        &|| t.dao_sets(2), // the very status the lane had set
        &|| t.g.set_target(pool, &false),
        &|| t.g.policy_release(pool),
        &|| t.g.set_policy_engine(&Some(Address::generate(&t.w.e))),
    ];
    for take_over in takeovers {
        t.dao_sets(0);
        t.g.set_target(pool, &true);
        t.freeze(2).unwrap();
        take_over();
        assert_eq!(t.restore(), 2);
    }
}

#[test]
fn an_engine_that_returns_cannot_lift_its_old_freeze() {
    let t = setup();
    let pool = &t.w.pool.address;
    t.freeze(2).unwrap();
    t.g.set_policy_engine(&None);
    t.g.set_policy_engine(&Some(t.engine.clone()));
    assert_eq!((t.g.hold(pool), t.g.hold_id(pool)), (None, 0));
    assert_eq!(t.restore(), 2);
    // A later freeze is a new hold and can be lifted.
    t.dao_sets(0);
    assert_eq!(t.g.policy_freeze(pool, &2), (0, 2, 2));
    assert_eq!(t.restore(), 0);
}

#[test]
fn proposing_a_new_admin_hands_the_freeze_to_the_dao() {
    for propose in [
        |t: &T, to: &Address| t.g.propose_admin(&t.w.pool.address, to),
        |t: &T, to: &Address| t.g.return_admin(&t.w.pool.address, to),
    ] {
        let t = setup();
        let pool = &t.w.pool.address;
        assert_eq!(t.freeze(2), Ok((1, 2)));
        assert_ne!(t.g.hold_id(pool), 0);
        propose(&t, &t.dao);
        assert_eq!(t.g.hold_id(pool), 0);
        // The lane can no longer lift it; the pool stays on ice.
        assert_eq!(t.restore(), 2);
        assert_eq!(t.w.status(), 2);
    }
}

/// The lane can freeze until the new admin accepts. That hold must not outlive a
/// time when someone else was the admin.
#[test]
fn a_pool_that_comes_back_brings_no_old_hold() {
    let t = setup();
    let pool = &t.w.pool.address;
    t.g.return_admin(pool, &t.w.admin);
    t.freeze(2).unwrap();
    t.w.pool.accept_admin();
    t.w.pool.set_status(&2); // now it is the other admin's freeze
    t.w.pool.propose_admin(&t.g.address);
    assert_ne!(t.g.hold_id(pool), 0);
    t.g.accept_pool_admin(pool);
    assert_eq!(t.g.hold_id(pool), 0);
    assert_eq!((t.restore(), t.w.status()), (2, 2));
}

/// Same, when the pool moves behind a status-admin.
#[test]
fn moving_a_pool_behind_a_status_admin_ends_the_hold() {
    let t = setup();
    let (pool, sa) = (&t.w.pool.address, &t.sa.address);
    t.g.accept_status_admin(sa);
    t.g.propose_admin(pool, sa);
    t.freeze(2).unwrap();
    assert_ne!(t.g.hold_id(pool), 0);
    t.g.status_admin_accept_pool(sa, pool);
    assert_eq!(t.w.pool.get_admin(), *sa);
    assert_eq!(t.g.hold_id(pool), 0);
}

#[test]
fn hold_ids_are_never_reused() {
    let t = setup();
    let pool = &t.w.pool.address;
    assert_eq!(t.g.policy_freeze(pool, &2), (1, 2, 1));
    // Raising the same freeze keeps its hold.
    assert_eq!(t.g.policy_freeze(pool, &4), (2, 4, 1));
    t.restore();
    assert_eq!(t.g.policy_freeze(pool, &2), (1, 2, 2));
    // A freeze the DAO made itself is nobody's hold.
    t.dao_sets(2);
    assert_eq!(t.g.policy_freeze(pool, &2), (2, 2, 0));
}

#[test]
fn repeated_freezes_are_never_blocked() {
    let t = setup();
    for _ in 0..5 {
        assert_eq!(t.freeze(2), Ok((1, 2)));
        assert_eq!(t.restore(), 1);
    }
}

/// Blend refuses status 2 while 75% of the backstop is queued to leave. Its own
/// answer is 5, which the same depositors can lift by unqueueing.
#[test]
fn a_draining_backstop_cannot_block_a_freeze() {
    for (start, setup) in [0, 1, 3]
        .into_iter()
        .flat_map(|s| [(s, setup as fn() -> T), (s, setup_behind)])
    {
        let t = setup();
        if start != 1 {
            t.dao_sets(start);
        }
        t.w.backstop.set_queued(&80);
        assert_eq!(t.freeze(2), Ok((start, 4)));
        t.w.backstop.set_queued(&0);
        assert!(t.w.pool.try_update_status().is_err());
        assert!(t.w.submit(&t.w.borrower, BORROW, &t.w.usdc, 1).is_none());
        assert_eq!(t.restore(), if start == 0 { 0 } else { 1 });
    }
}

/// Backstop depositors can lift level 2 once. The next freeze sticks.
#[test]
fn a_freeze_the_backstop_lifted_comes_back_at_level_4() {
    let t = setup();
    let lift = || {
        t.w.backstop.set_queued(&75);
        assert_eq!(t.w.pool.update_status(), 5);
    };
    // Blend froze the pool by itself.
    lift();
    assert_eq!(t.freeze(2), Ok((5, 4)));
    t.w.backstop.set_queued(&0);
    assert_eq!(t.restore(), 1);

    t.freeze(2).unwrap();
    lift();
    assert_eq!(t.freeze(2), Ok((5, 4))); // caught halfway
    t.w.backstop.set_queued(&0);
    assert_eq!(t.restore(), 1);

    t.freeze(2).unwrap();
    lift();
    t.w.backstop.set_queued(&0);
    assert_eq!(t.w.pool.update_status(), 1);
    assert_eq!(t.freeze(2), Ok((1, 4)));
    assert_eq!(t.restore(), 1);
}

/// The lane lifts its own status only, not the one Blend set after it.
#[test]
fn restore_leaves_a_status_that_blend_set_alone() {
    let t = setup();
    t.freeze(2).unwrap();
    t.w.backstop.set_queued(&75);
    assert_eq!(t.w.pool.update_status(), 5);
    t.w.backstop.set_queued(&0);
    assert_eq!((t.restore(), t.w.status()), (5, 5));
    assert_eq!(t.g.hold_id(&t.w.pool.address), 0);
}

#[test]
fn a_pool_in_setup_is_left_alone() {
    let t = setup();
    let w = &t.w;
    let (feed, backstop) = (&w.feed.address, &w.backstop.address);
    let blank = deploy_pool(&w.e, &t.g.address, feed, backstop, &w.usdc);
    t.g.set_target(&blank, &true);
    assert_eq!(t.g.policy_freeze(&blank, &4), (6, 6, 0));
    assert_eq!(t.g.policy_restore(&blank), 6);
}

#[test]
fn a_freeze_fails_loudly_when_the_guardian_is_not_admin() {
    let t = setup();
    t.g.return_admin(&t.w.pool.address, &t.w.admin);
    t.w.pool.accept_admin();
    t.w.e.set_auths(&[]);
    // Engine auth is given; the pool admin's is not.
    let engine_only = MockAuth {
        address: &t.engine,
        invoke: &MockAuthInvoke {
            contract: &t.g.address,
            fn_name: "policy_freeze",
            args: (&t.w.pool.address, 2u32).into_val(&t.w.e),
            sub_invokes: &[],
        },
    };
    let r =
        t.g.mock_auths(&[engine_only])
            .try_policy_freeze(&t.w.pool.address, &2);
    assert_eq!(r, Err(Ok(Error::PoolRejected)));
    assert_eq!(t.w.status(), 1);
}

// ---- a pool behind a status-admin contract

fn signers(t: &T) -> std::vec::Vec<Address> {
    t.w.e.auths().into_iter().map(|(a, _)| a).collect()
}

/// The whole idea on the two mainnet WASMs: whoever owns the status-admin rules
/// the pool's status, and a guardian can be that owner and give it back.
#[test]
fn a_guardian_can_own_the_status_admin() {
    let t = deployed();
    let (w, pool, sa) = (&t.w, &t.w.pool.address, &t.sa.address);
    let until = w.e.ledger().sequence() + 100;
    w.move_behind(&t.sa);
    t.g.set_target(pool, &true);
    t.g.set_status_admin(pool, &Some(sa.clone()));
    assert!(!t.g.is_ready(pool, &t.engine)); // not the owner yet
    t.sa.transfer_ownership(&t.g.address, &until);
    assert_eq!(signers(&t), std::slice::from_ref(&t.dao));
    assert!(!t.g.is_ready(pool, &t.engine));
    t.g.accept_status_admin(sa);
    assert_eq!(signers(&t), std::slice::from_ref(&t.dao));
    assert_eq!(t.sa.get_owner(), Some(t.g.address.clone()));
    assert!(t.g.is_ready(pool, &t.engine));

    t.dao_sets(4);
    assert_eq!(signers(&t), std::slice::from_ref(&t.dao));
    assert_eq!(w.status(), 4);
    t.dao_sets(0);
    assert_eq!(t.freeze(2), Ok((0, 2)));
    assert_eq!(signers(&t), std::slice::from_ref(&t.engine));

    // The way out works in the middle of a freeze, with the lane shut.
    t.g.set_target(pool, &false);
    t.g.set_policy_engine(&None);
    t.g.set_status_admin(pool, &None);
    t.g.return_status_admin(sa, &w.admin, &until);
    t.sa.accept_ownership();
    assert_eq!(signers(&t), std::slice::from_ref(&w.admin));
    t.sa.set_status(pool, &0);
    assert_eq!(signers(&t), std::slice::from_ref(&w.admin));
    assert_eq!(w.status(), 0);
}

#[test]
fn an_ownership_offer_expires_and_can_be_repeated_or_withdrawn() {
    let t = setup_behind();
    let (g, sa, admin) = (&t.g, &t.sa.address, &t.w.admin);
    let until = t.w.e.ledger().sequence() + 100;
    g.return_status_admin(sa, admin, &until);
    g.return_status_admin(sa, admin, &0);
    assert!(t.sa.try_accept_ownership().is_err());
    g.return_status_admin(sa, admin, &until);
    t.w.e.ledger().set_sequence_number(until + 1);
    assert!(t.sa.try_accept_ownership().is_err());
    // An offer nobody took changes nothing.
    assert!(g.is_ready(&t.w.pool.address, &t.engine));
    g.return_status_admin(sa, admin, &(until + 100));
    t.sa.accept_ownership();
    assert!(!g.is_ready(&t.w.pool.address, &t.engine));
}

/// Two pools behind one status-admin, a third one that is not.
#[test]
fn handing_ownership_back_ends_the_hold_on_every_pool_behind_it() {
    let t = setup_behind();
    let w = &t.w;
    let (a, sa) = (&w.pool.address, &t.sa.address);
    let another = |admin: &Address| {
        let id = deploy_pool(&w.e, admin, &w.feed.address, &w.backstop.address, &w.usdc);
        t.g.set_target(&id, &true);
        id
    };
    let b = &another(&w.admin);
    pool::Client::new(&w.e, b).propose_admin(sa);
    t.g.status_admin_accept_pool(sa, b);
    t.g.set_status_admin(b, &Some(sa.clone()));
    let direct = &another(&t.g.address);
    let status = |p| pool::Client::new(&w.e, p).get_config().status;
    for p in [a, b, direct] {
        t.g.set_status(p, &0);
        t.g.policy_freeze(p, &2);
        assert_ne!(t.g.hold_id(p), 0);
    }

    let until = w.e.ledger().sequence() + 100;
    t.g.return_status_admin(sa, &t.dao, &until);
    for p in [a, b] {
        assert_eq!(t.g.hold_id(p), 0);
        assert_eq!((t.g.policy_restore(p), status(p)), (2, 2));
    }
    assert_eq!(t.g.policy_restore(direct), 0);

    // Until the offer is taken the lane can still freeze. That hold must not
    // outlive a time when someone else owned the status-admin.
    t.dao_sets(0);
    let (_, _, hold) = t.g.policy_freeze(a, &2);
    assert_eq!(t.g.hold_id(a), hold);
    t.sa.accept_ownership();
    t.sa.set_status(a, &2);
    t.sa.transfer_ownership(&t.g.address, &until);
    t.g.accept_status_admin(sa);
    assert_eq!(t.g.hold_id(a), 0);
    assert_eq!(t.restore(), 2);
}

#[test]
fn changing_the_route_ends_the_hold() {
    let t = setup_behind();
    let pool = &t.w.pool.address;
    for route in [Some(t.sa.address.clone()), None] {
        t.g.set_status_admin(pool, &Some(t.sa.address.clone()));
        t.dao_sets(0);
        t.freeze(2).unwrap();
        t.g.set_status_admin(pool, &route);
        assert_eq!(t.g.hold_id(pool), 0);
        assert_eq!(t.restore(), 2);
    }
}

/// Says yes to every status and does nothing. Its ownership can be taken, but
/// the guardian could never return it: `transfer_ownership` has no deadline.
#[contract]
struct FakeStatusAdmin;

#[contractimpl]
impl FakeStatusAdmin {
    pub fn __constructor(e: Env, owner: Address) {
        e.storage().instance().set(&0u32, &owner);
    }
    pub fn get_owner(e: Env) -> Option<Address> {
        e.storage().instance().get(&0u32)
    }
    pub fn transfer_ownership(e: Env, new_owner: Address) {
        e.storage().instance().set(&1u32, &new_owner);
    }
    pub fn accept_ownership(e: Env) {
        let new_owner: Address = e.storage().instance().get(&1u32).unwrap();
        new_owner.require_auth();
        e.storage().instance().set(&0u32, &new_owner);
    }
    pub fn set_status(_e: Env, _pool: Address, _pool_status: u32) {}
}

/// One signature for one call of the guardian, and nothing else.
fn only_signed_by(t: &T, address: &Address, fn_name: &'static str, args: Vec<Val>) {
    one_signature(&t.w.e, address, &t.g.address, fn_name, args);
}

fn one_signature(
    e: &Env,
    address: &Address,
    contract: &Address,
    fn_name: &'static str,
    args: Vec<Val>,
) {
    e.mock_auths(&[MockAuth {
        address,
        invoke: &MockAuthInvoke {
            contract,
            fn_name,
            args,
            sub_invokes: &[],
        },
    }]);
}

/// Every write to the pool fails and leaves its status alone.
fn assert_shut(t: &T, freeze_error: Error) {
    let pool = &t.w.pool.address;
    let before = t.w.status();
    assert!(!t.g.is_ready(pool, &t.engine));
    for level in [2, 4] {
        let args = || (pool, level).into_val(&t.w.e);
        only_signed_by(t, &t.engine, "policy_freeze", args());
        let r = t.g.try_policy_freeze(pool, &level);
        assert_eq!(r, Err(Ok(freeze_error)));
        only_signed_by(t, &t.dao, "set_status", args());
        assert!(t.g.try_set_status(pool, &level).is_err());
    }
    t.w.e.mock_all_auths();
    assert_eq!((t.w.status(), t.g.hold_id(pool)), (before, 0));
}

#[test]
fn a_wrong_route_fails_closed() {
    let t = setup_behind();
    let (e, pool) = (&t.w.e, &t.w.pool.address);
    let other = deploy_status_admin(e, &t.g.address).address; // real, but not the admin
    for route in [None, Some(other)] {
        t.g.set_status_admin(pool, &route);
        assert_shut(&t, Error::PoolRejected);
    }
    // The code check keeps a liar out, so this one is written straight to storage.
    let fake = e.register(FakeStatusAdmin, (t.g.address.clone(),));
    e.as_contract(&t.g.address, || {
        let k = Key::StatusAdmin(pool.clone());
        e.storage().persistent().set(&k, &fake);
    });
    assert_shut(&t, Error::StatusReadbackMismatch);
    // The right route heals it.
    t.g.set_status_admin(pool, &Some(t.sa.address.clone()));
    assert_eq!(t.freeze(2), Ok((1, 2)));
}

#[test]
fn the_pinned_hash_is_the_vendored_file() {
    let e = Env::default();
    let file = soroban_sdk::Bytes::from_slice(&e, status_admin::WASM);
    assert_eq!(e.crypto().sha256(&file).to_array(), STATUS_ADMIN_HASH);
}

/// The guardian could take the ownership of another contract and never return it.
#[test]
fn only_the_vendored_status_admin_code_is_accepted() {
    let t = setup_behind();
    let (e, pool) = (&t.w.e, &t.w.pool.address);
    let refused = Err(Ok(Error::UnknownStatusAdmin.into()));
    let fake = e.register(FakeStatusAdmin, (t.dao.clone(),));
    let c = FakeStatusAdminClient::new(e, &fake);
    c.transfer_ownership(&t.g.address);
    assert_eq!(t.g.try_accept_status_admin(&fake), refused);
    assert_eq!(c.get_owner(), Some(t.dao.clone()));

    t.freeze(2).unwrap();
    let hold = t.g.hold_id(pool);
    let nothing = Address::generate(e);
    for wrong in [&fake, pool, &t.g.address, &t.w.usdc, &nothing] {
        let r = t.g.try_set_status_admin(pool, &Some(wrong.clone()));
        assert_eq!(r, refused);
    }
    // The working route and its hold are still there, and it can still be cleared.
    assert_eq!(t.g.status_admin(pool), Some(t.sa.address.clone()));
    assert_eq!((t.g.hold_id(pool), t.restore()), (hold, 1));
    t.g.set_status_admin(pool, &None);
    assert_eq!(t.g.status_admin(pool), None);
}

/// The rehearsal in docs/handoff/contracts.md: a throwaway status-admin goes to
/// the guardian and back, each step on the owner's signature alone.
#[test]
fn a_rehearsal_proves_the_dao_and_the_way_back() {
    let t = deployed();
    let (e, owner) = (&t.w.e, &t.dao);
    let until = e.ledger().sequence() + 100;
    let rehearse = |g: &GuardianClient| {
        let sa = deploy_status_admin(e, owner);
        let sign = |c: &Address, func, args| one_signature(e, owner, c, func, args);
        sign(
            &sa.address,
            "transfer_ownership",
            (&g.address, until).into_val(e),
        );
        sa.transfer_ownership(&g.address, &until);
        sign(
            &g.address,
            "accept_status_admin",
            (&sa.address,).into_val(e),
        );
        if g.try_accept_status_admin(&sa.address).is_err() {
            return false;
        }
        assert_eq!(sa.get_owner(), Some(g.address.clone()));
        sign(
            &g.address,
            "return_status_admin",
            (&sa.address, owner, until).into_val(e),
        );
        g.return_status_admin(&sa.address, owner, &until);
        sign(&sa.address, "accept_ownership", ().into_val(e));
        sa.accept_ownership();
        sa.get_owner() == Some(owner.clone())
    };
    assert!(rehearse(&t.g));
    // The real status-admin was never part of it.
    assert_eq!(t.sa.get_owner(), Some(t.dao.clone()));

    // A guardian with someone else as its DAO fails before anything is at stake.
    let wrong = deploy_guardian(e, &Address::generate(e), None);
    assert!(!rehearse(&wrong));
}

/// Review round 3, M1: the honest code with a hostile DAO took the status-admin
/// as soon as it was offered.
#[test]
fn a_guardian_with_another_dao_cannot_take_an_offered_status_admin() {
    let t = deployed();
    let (e, owner, sa) = (&t.w.e, &t.dao, &t.sa);
    let pool = &t.w.pool.address;
    t.w.move_behind(sa);
    let mallory = Address::generate(e);
    let evil = deploy_guardian(e, &mallory, None);
    let until = e.ledger().sequence() + 100;
    let offer = |until: u32| {
        let args = (&evil.address, until).into_val(e);
        one_signature(e, owner, &sa.address, "transfer_ownership", args);
        sa.transfer_ownership(&evil.address, &until);
    };
    offer(until);
    assert_eq!(sa.get_owner(), Some(owner.clone())); // still, while the offer is open
    let args = (&sa.address,).into_val(e);
    one_signature(e, &mallory, &evil.address, "accept_status_admin", args);
    let r = evil.try_accept_status_admin(&sa.address);
    assert_eq!(r, Err(Ok(Error::WrongOwner.into())));

    // The owner still rules the pool, withdraws the offer and picks the right one.
    let args = (pool, 4u32).into_val(e);
    one_signature(e, owner, &sa.address, "set_status", args);
    sa.set_status(pool, &4);
    offer(0);
    e.mock_all_auths();
    assert!(sa.try_accept_ownership().is_err());
    sa.transfer_ownership(&t.g.address, &until);
    t.g.accept_status_admin(&sa.address);
    assert_eq!(sa.get_owner(), Some(t.g.address.clone()));
}

/// Only the DAO's own offer counts, whoever owned the status-admin before.
#[test]
fn a_hand_over_can_be_repeated_but_only_from_the_dao() {
    let t = deployed();
    let (e, g, sa, dao) = (&t.w.e, &t.g, &t.sa, &t.dao);
    let until = &(e.ledger().sequence() + 100);
    let accept = |g: &GuardianClient| g.try_accept_status_admin(&sa.address).map(|_| ());
    let refused = Err(Ok(Error::WrongOwner.into()));

    // The DAO sells it to someone else while the guardian's offer is open.
    let other = &Address::generate(e);
    sa.transfer_ownership(other, until);
    sa.accept_ownership();
    assert_eq!(accept(g), refused);
    sa.transfer_ownership(&g.address, until);
    assert_eq!(accept(g), refused);
    // Back with the DAO, it works, and works again after the way back.
    sa.transfer_ownership(dao, until);
    sa.accept_ownership();
    for _ in 0..2 {
        sa.transfer_ownership(&g.address, until);
        assert_eq!(accept(g), Ok(()));
        g.return_status_admin(&sa.address, dao, until);
        sa.accept_ownership();
        assert_eq!(sa.get_owner(), Some(dao.clone()));
    }
    // From one guardian to the next, also with the same DAO, only through the DAO.
    sa.transfer_ownership(&g.address, until);
    assert_eq!(accept(g), Ok(()));
    let next = &deploy_guardian(e, dao, None);
    g.return_status_admin(&sa.address, &next.address, until);
    assert_eq!(accept(next), refused);
    g.return_status_admin(&sa.address, dao, until);
    sa.accept_ownership();
    sa.transfer_ownership(&next.address, until);
    assert_eq!(accept(next), Ok(()));
    // Nobody owns it.
    next.return_status_admin(&sa.address, dao, until);
    sa.accept_ownership();
    sa.renounce_ownership();
    assert_eq!(accept(g), refused);
}

/// The executable in a contract's ledger entry, as any RPC node returns it.
fn ledger_executable(e: &Env, contract: &Address) -> xdr::ContractExecutable {
    let entries = e.to_ledger_snapshot().ledger_entries;
    let found = entries.into_iter().find_map(|(_, (entry, _))| {
        let LedgerEntryData::ContractData(d) = entry.data else {
            return None;
        };
        match d.val {
            ScVal::ContractInstance(i) if d.contract == contract.into() => Some(i.executable),
            _ => None,
        }
    });
    found.unwrap()
}

/// CAP-85: a contract can run whatever code an entry of another contract names.
/// The host answers with the hash behind the reference, so the guardian can't
/// refuse such a status-admin. Only its ledger entry gives it away.
#[test]
fn limit_borrowed_code_looks_like_the_vendored_code_to_a_contract() {
    let t = deployed();
    let (e, g, dao) = (&t.w.e, &t.g, &t.dao);
    let (lender, tag) = (&t.w.flash_receiver, String::from_str(e, "admin"));
    let lend = |code: &[u8]| {
        let bytes = Bytes::from_slice(e, code);
        let hash = e.deployer().upload_contract_wasm(bytes);
        e.as_contract(lender, || e.executable_refs().set(&tag, &hash));
    };
    lend(status_admin::WASM);
    let code = ContractExecutable::ExternalRef(ContractExecutableRef {
        owner: lender.clone(),
        tag: tag.clone(),
    });
    let salt = BytesN::from_array(e, &[1; 32]);
    let deployer = e.deployer().with_address(dao.clone(), salt);
    let borrowed = deployer.deploy_contract(code, (dao,));
    let own = &t.sa.address;

    assert_eq!(borrowed.executable(), own.executable());
    let is_plain = |c| {
        let hash = xdr::Hash(STATUS_ADMIN_HASH);
        ledger_executable(e, c) == xdr::ContractExecutable::Wasm(hash)
    };
    assert_eq!((is_plain(own), is_plain(&borrowed)), (true, false));

    // Accepted, and then the lender swaps the code: the ownership is stuck.
    let until = e.ledger().sequence() + 100;
    status_admin::Client::new(e, &borrowed).transfer_ownership(&g.address, &until);
    g.accept_status_admin(&borrowed);
    lend(pool::WASM);
    assert_ne!(borrowed.executable(), own.executable());
    assert!(g.try_return_status_admin(&borrowed, dao, &until).is_err());
    // A route through it is refused from now on.
    let route = g.try_set_status_admin(&t.w.pool.address, &Some(borrowed));
    assert_eq!(route, Err(Ok(Error::UnknownStatusAdmin.into())));
}

/// A route is always followed, also when the direct way would have worked.
#[test]
fn a_direct_admin_with_a_route_is_not_ready() {
    let t = setup();
    t.g.accept_status_admin(&t.sa.address);
    t.g.set_status_admin(&t.w.pool.address, &Some(t.sa.address.clone()));
    assert_shut(&t, Error::PoolRejected);
}

#[test]
fn a_status_admin_the_guardian_does_not_own_fails_closed() {
    let t = deployed();
    let pool = &t.w.pool.address;
    t.w.move_behind(&t.sa);
    t.g.set_target(pool, &true);
    t.g.set_status_admin(pool, &Some(t.sa.address.clone()));
    assert_shut(&t, Error::PoolRejected);
    // Nor when it owned one and gave it back.
    let t = setup_behind();
    let until = t.w.e.ledger().sequence() + 100;
    t.g.return_status_admin(&t.sa.address, &t.w.admin, &until);
    t.sa.accept_ownership();
    assert_shut(&t, Error::PoolRejected);
    // Nor when nobody owns it any more.
    t.sa.renounce_ownership();
    assert_shut(&t, Error::PoolRejected);
}

/// Owning a status-admin opens the lane only for the pools the DAO routed.
#[test]
fn other_pools_of_a_shared_status_admin_stay_shut() {
    let t = setup_behind();
    let w = &t.w;
    let b = deploy_pool(
        &w.e,
        &w.admin,
        &w.feed.address,
        &w.backstop.address,
        &w.usdc,
    );
    let b_pool = pool::Client::new(&w.e, &b);
    b_pool.propose_admin(&t.sa.address);
    t.g.status_admin_accept_pool(&t.sa.address, &b);
    assert_eq!(b_pool.get_admin(), t.sa.address);
    let freeze = || t.g.try_policy_freeze(&b, &4);
    assert_eq!(freeze(), Err(Ok(Error::UnknownTarget)));
    t.g.set_target(&b, &true);
    assert!(!t.g.is_ready(&b, &t.engine));
    // Routing it is the DAO's choice, and doesn't touch the first pool.
    t.g.set_status_admin(&b, &Some(t.sa.address.clone()));
    assert!(t.g.is_ready(&b, &t.engine));
    t.g.set_status(&b, &0);
    assert_eq!(freeze(), Ok(Ok((0, 4, 1))));
    assert_eq!(w.status(), 1);
}

#[test]
fn a_hostile_engine_cannot_touch_ownership_or_routes() {
    let t = setup_behind();
    let (g, pool, sa) = (&t.g, &t.w.pool.address, &t.sa.address);
    let until = t.w.e.ledger().sequence() + 100;
    let try_all = |who: &Address| {
        let e = &t.w.e;
        let none = None::<Address>;
        let sign = |func, args| only_signed_by(&t, who, func, args);
        sign("set_status_admin", (pool, none.clone()).into_val(e));
        let routed = g.try_set_status_admin(pool, &none).is_ok();
        sign("return_status_admin", (sa, who, until).into_val(e));
        let returned = g.try_return_status_admin(sa, who, &until).is_ok();
        sign("accept_status_admin", (sa,).into_val(e));
        let accepted = g.try_accept_status_admin(sa).is_ok();
        sign("status_admin_accept_pool", (sa, pool).into_val(e));
        let took_pool = g.try_status_admin_accept_pool(sa, pool).is_ok();
        [routed, returned, accepted, took_pool]
    };
    assert_eq!(try_all(&t.engine), [false; 4]);
    assert_eq!(try_all(&Address::generate(&t.w.e)), [false; 4]);
    assert!(g.is_ready(pool, &t.engine));
    // The same signatures do work for the DAO. Only the ownership has no offer
    // left to accept; Blend lets a proposed admin accept twice.
    assert_eq!(try_all(&t.dao), [true, true, false, true]);
}

#[derive(Clone, Debug)]
enum Op {
    Freeze(u32),
    Restore,
    Release,
    AnyoneUpdates,
    Queue(u32),
}

fn op() -> impl Strategy<Value = Op> {
    prop_oneof![
        (0u32..8).prop_map(Op::Freeze),
        Just(Op::Restore),
        Just(Op::Release),
        Just(Op::AnyoneUpdates),
        (0u32..100).prop_map(Op::Queue),
    ]
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(24))]

    /// On the real pool: whatever a hostile engine and strangers do, a freeze
    /// never lowers severity, and the pool never ends up looser than the DAO
    /// left it unless Blend's own rules did that.
    #[test]
    fn hostile_sequences(behind in any::<bool>(),
                         start in prop::sample::select(std::vec![0u32, 2, 4]),
                         ops in prop::collection::vec(op(), 1..12)) {
        let t = if behind { setup_behind() } else { setup() };
        t.dao_sets(start);
        let mut blend_took_over = false;
        for op in ops {
            let before = t.w.status();
            match op {
                Op::Freeze(level) => {
                    let _ = t.freeze(level);
                    prop_assert!(severity(t.w.status()) >= severity(before));
                }
                Op::Restore => { let _ = t.g.try_policy_restore(&t.w.pool.address); }
                Op::Release => t.g.policy_release(&t.w.pool.address),
                Op::AnyoneUpdates => { let _ = t.w.pool.try_update_status(); }
                Op::Queue(percent) => t.w.backstop.set_queued(&percent),
            }
            if start == 4 {
                prop_assert_eq!(t.w.status(), 4);
            }
            if start == 2 {
                blend_took_over |= t.w.status() == 5;
                prop_assert!(severity(t.w.status()) >= severity(2) || blend_took_over);
            }
        }
    }
}
