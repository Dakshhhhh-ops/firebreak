//! Every test runs against the deployed Blend v2 pool WASM. Auth is mocked, so
//! calls to the policy lane stand for a hostile engine unless a test says otherwise.
extern crate std;

use super::*;
use crate::pool;
use firebreak_core::severity;
use firebreak_fixtures::*;
use proptest::prelude::*;
use soroban_sdk::{testutils::Address as _, vec};

struct T {
    w: World,
    g: GuardianClient<'static>,
    dao: Address,
    engine: Address,
}

fn setup() -> T {
    let w = World::new();
    let (dao, engine) = (Address::generate(&w.e), Address::generate(&w.e));
    let args = (dao.clone(), Some(engine.clone()));
    let g = GuardianClient::new(&w.e, &w.e.register(Guardian, args));
    w.pool.propose_admin(&g.address);
    g.accept_pool_admin(&w.pool.address);
    g.set_target(&w.pool.address, &true);
    T { w, g, dao, engine }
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
    assert_eq!((c.bstop_rate, c.max_positions, c.status), (2_000_000, 6, 0));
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
    let t = setup();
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
    for start in [0, 1, 3] {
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
    let engine_only = soroban_sdk::testutils::MockAuth {
        address: &t.engine,
        invoke: &soroban_sdk::testutils::MockAuthInvoke {
            contract: &t.g.address,
            fn_name: "policy_freeze",
            args: soroban_sdk::IntoVal::into_val(&(&t.w.pool.address, 2u32), &t.w.e),
            sub_invokes: &[],
        },
    };
    let r =
        t.g.mock_auths(&[engine_only])
            .try_policy_freeze(&t.w.pool.address, &2);
    assert_eq!(r, Err(Ok(Error::PoolRejected)));
    assert_eq!(t.w.status(), 1);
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
    fn hostile_sequences(start in prop::sample::select(std::vec![0u32, 2, 4]),
                         ops in prop::collection::vec(op(), 1..12)) {
        let t = setup();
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
