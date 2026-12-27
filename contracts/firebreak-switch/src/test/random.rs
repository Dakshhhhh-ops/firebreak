//! Calls by everybody in any order. While the pool is on ice or frozen only the door
//! lets anybody owe more, only at a normal price, and only if the owners allow loans.

use super::*;
use proptest::{prelude::*, test_runner::TestRunner};
use std::cell::RefCell;

/// Tokens an hour, low enough for random loans to meet it.
const LIMIT: i128 = 400 * UNIT;
/// The requests with which nothing leaves the pool.
const BRINGS: [u32; 4] = [SUPPLY, SUPPLY_COLLATERAL, REPAY, DELETE_AUCTION];

#[derive(Clone, Debug)]
enum Op {
    /// `list` picks request kinds, assets (0 to 2) and whole tokens.
    Ask {
        spare: bool,
        door: bool,
        list: List<(u32, usize, i128)>,
    },
    Flash {
        spare: bool,
        amount: i128,
        repay: i128,
    },
    /// Rounds with USTRY at these percentages of its price, feed and second source.
    Rounds(u32, i128, i128),
    Wait(u64),
    /// Anybody starts a liquidation of `user`.
    Liquidate(u32),
    /// So many percent of the insurance want to leave, and somebody calls `update_status`.
    Queue(u32),
    UpdateStatus,
    Close,
    Status(u32),
    /// The owners choose where the pool rests.
    Rest(u32),
    GiveBack,
    Install,
}

fn ops() -> impl Strategy<Value = Op> {
    let kind = prop::sample::select(std::vec![0, 1, 2, 3, 3, 4, 4, 4, 4, 5, 6, 9]);
    let list = prop::collection::vec((kind, 0..3usize, 1..500i128), 1..4);
    let percent = || prop::sample::select(std::vec![1, 14, 95, 100, 100, 100, 103, 200, 10_000]);
    let queue = prop::sample::select(std::vec![0, 0, 0, 40, 55, 80]);
    let status = prop::sample::select(std::vec![0, 0, 0, 0, 1, 2, 3, 3, 4]);
    let rest = prop::sample::select(std::vec![0, 1, 2, 2, 3, 4, 4]);
    let other = std::vec![
        Op::UpdateStatus,
        Op::Close,
        Op::GiveBack,
        Op::Install,
        Op::Install,
    ];
    prop_oneof![
        14 => (any::<bool>(), any::<bool>(), list)
            .prop_map(|(spare, door, list)| Op::Ask { spare, door, list }),
        2 => (any::<bool>(), 1..500i128, 0..500i128)
            .prop_map(|(spare, amount, repay)| Op::Flash { spare, amount, repay }),
        2 => (1..12u32, percent(), percent()).prop_map(|(n, a, b)| Op::Rounds(n, a, b)),
        3 => (1..12u32).prop_map(|n| Op::Rounds(n, 100, 100)),
        1 => (1..5_000u64).prop_map(Op::Wait),
        1 => (1..=100u32).prop_map(Op::Liquidate),
        4 => queue.prop_map(Op::Queue),
        2 => status.prop_map(Op::Status),
        1 => rest.prop_map(Op::Rest),
        9 => prop::sample::select(other),
    ]
}

fn run(t: T, ops: List<Op>) -> Result<[u32; 5], TestCaseError> {
    let (e, pool) = (&t.w.e, &t.w.pool);
    for asset in t.assets() {
        t.door.set_rule(asset, &LIMIT, &100);
    }
    for who in [&t.user, &t.spare] {
        t.approve(who);
    }
    let own = [(SUPPLY_COLLATERAL, &t.w.xlm, 2_000)];
    t.through(&t.spare, &own).unwrap();
    let owns = || t.assets().map(|asset| t.w.balance(&pool.address, asset));
    let debts = || t.assets().map(|asset| pool.get_reserve(asset).data);
    let holds_ustry = |who: &Account| {
        let p = pool.get_positions(&who.address);
        p.collateral.contains_key(1) || p.liabilities.contains_key(1)
    };
    let mut lent: List<(u64, [i128; 3])> = List::new();
    // Paid, refused, failed, lifted, and paid at a bad price because nothing leaves.
    let mut seen = [0; 5];

    for op in ops {
        let (before, owned, status) = (debts(), owns(), t.w.status());
        let in_charge = t.door.installed();
        let closed = in_charge && status > 1;
        // The judge's own opinion of USTRY, kept apart from the contract's.
        let ustry = t.engine.check(&t.switch.address, &t.w.ustry);
        let ustry_is_normal = ustry.reason == 0 && ustry.refs_used == 1;
        // Who the door said yes to.
        let mut paid = None;
        let through = in_charge && matches!(op, Op::Ask { door: true, .. });
        match &op {
            Op::Ask { spare, door, list } => {
                let who = if *spare { &t.spare } else { &t.user };
                let touches = holds_ustry(who);
                let list: List<_> = list
                    .iter()
                    .map(|(kind, asset, n)| match *kind {
                        FILL_LIQUIDATION | DELETE_AUCTION => (*kind, &t.user.address, *n % 101),
                        _ => (*kind, t.assets()[*asset], *n),
                    })
                    .collect();
                let brings = list.iter().all(|(kind, _, _)| BRINGS.contains(kind));
                let (user, list) = (&who.address, t.requests(&list));
                if *door {
                    match answer(t.door.try_submit(user, user, user, &list)) {
                        DONE => {
                            seen[0] += 1;
                            paid = Some(touches || holds_ustry(who));
                            if brings {
                                let less = owns().iter().zip(owned).any(|(now, was)| *now < was);
                                prop_assert!(!less, "the pool paid for {:?}", op);
                                seen[4] += (paid == Some(true) && !ustry_is_normal) as u32;
                            }
                        }
                        Ok(_) => seen[1] += 1,
                        Err(_) => seen[2] += 1,
                    }
                } else {
                    let pool = pool::Client::new(e, &pool.address);
                    let _ = pool.try_submit(user, user, user, &list);
                }
            }
            Op::Flash {
                spare,
                amount,
                repay,
            } => {
                // Straight first, then through the door.
                let who = if *spare { &t.spare } else { &t.user };
                let (straight, door) = t.flash(who, &t.w.flash_receiver, *amount, *repay);
                prop_assert!(!closed || straight.is_err());
                if door == DONE {
                    paid = Some(holds_ustry(who));
                }
            }
            Op::Rounds(n, a, b) => t.rounds(*n, ONE * a / 100, ONE * b / 100),
            Op::Wait(secs) => e.ledger().with_mut(|l| l.timestamp += secs),
            Op::Liquidate(percent) => {
                let (usdc, ustry) = (vec![e, t.w.usdc.clone()], vec![e, t.w.ustry.clone()]);
                let _ = pool.try_new_auction(&0, &t.user.address, &usdc, &ustry, percent);
                e.ledger().with_mut(|l| l.sequence_number += 201);
            }
            Op::Queue(percent) => {
                t.w.backstop.set_queued(percent);
                let _ = pool.try_update_status();
            }
            Op::UpdateStatus => drop(pool.try_update_status()),
            Op::Close => {
                let r = code(t.switch.try_close());
                prop_assert!(r.is_err() || t.w.status() > 1);
            }
            Op::Status(s) => drop(t.door.try_set_status(s)),
            Op::Rest(s) => {
                let r = code(t.switch.try_set_closed_status(s));
                prop_assert!(r.is_err() || [ON_ICE, FROZEN].contains(s));
            }
            // Always possible, whatever happened before.
            Op::GiveBack if in_charge => {
                t.door.give_back(&t.owner);
                let back = (t.switch.get_admin(), t.status_admin.get_owner().unwrap());
                prop_assert_eq!(back, (t.owner.clone(), t.owner.clone()));
            }
            Op::GiveBack => {}
            Op::Install if in_charge => prop_assert!(t.door.try_install().is_err()),
            Op::Install => {
                t.switch.hand_over(&t.door.address, &t.soon());
                let _ = t.door.try_install(); // Blend may not allow it now
            }
        }

        let (after, now) = (debts(), t.w.status());
        if in_charge && matches!(op, Op::UpdateStatus | Op::Queue(_)) {
            // Only from Blend's own 3 or 5, never straight from the ice.
            prop_assert!(![2, 4].contains(&status) || now > 1);
            seen[3] += (status > 1 && now < 2) as u32;
        } else if t.door.installed() && (closed || !in_charge || paid.is_some()) {
            prop_assert!(now > 1, "left open by {:?}", op);
        }
        if t.door.installed() && t.switch.closed_status() == FROZEN {
            prop_assert_eq!(now, FROZEN, "after {:?}", op);
        }
        if !closed && !through {
            continue;
        }
        let new = [0, 1, 2].map(|i| (after[i].d_supply - before[i].d_supply).max(0));
        if new != [0; 3] {
            prop_assert!(paid.is_some(), "a loan without the door: {:?}", op);
            let bad = paid == Some(true) && !ustry_is_normal;
            prop_assert!(!bad, "a loan at a bad price: {:?}", op);
            let allowed = [0, LEVEL_UNSTABLE].contains(&t.switch.owners_status());
            prop_assert!(allowed, "a loan against the owners: {:?}", op);
        }
        let time = e.ledger().timestamp();
        lent.push((time, [0, 1, 2].map(|i| new[i] * after[i].d_rate / RATE)));
        for i in 0..3 {
            let hour = lent.iter().filter(|(at, _)| at + 3600 > time);
            prop_assert!(hour.map(|(_, n)| n[i]).sum::<i128>() <= LIMIT);
        }
    }
    Ok(seen)
}

#[test]
fn only_the_door_lends() {
    series(std::vec![ON_ICE, FROZEN], setup_at);
}

/// The same calls on the code of Precept's pools, where only a pool at rest on ice can
/// ever lend again.
#[test]
fn only_the_door_lends_at_precepts_pool() {
    series(std::vec![ON_ICE], precept::setup_at);
}

/// More calls with PROPTEST_CASES=<n>.
fn series(rests: List<u32>, setup_at: fn(u32) -> T) {
    let cases = std::env::var("PROPTEST_CASES").map_or(48, |n| n.parse().unwrap());
    let seen = RefCell::new([0; 5]);
    let mut runner = TestRunner::new(ProptestConfig {
        cases,
        ..ProptestConfig::default()
    });
    let rest = prop::sample::select(rests);
    let calls = prop::collection::vec(ops(), 1..40);
    let result = runner.run(&(rest, calls), |(rest, ops)| {
        let these = run(setup_at(rest), ops)?;
        let mut all = seen.borrow_mut();
        all.iter_mut().zip(these).for_each(|(n, more)| *n += more);
        Ok(())
    });
    result.unwrap_or_else(|e| panic!("{e}"));
    let [paid, refused, failed, lifted, brought] = seen.into_inner();
    std::println!("through the door: {paid} paid, {refused} refused, {failed} failed");
    std::println!("{brought} of the paid at a bad price, because nothing left the pool");
    std::println!("Blend's own rule lifted the ice {lifted} times");
    // Or this test shows nothing.
    assert!(paid > 0 && refused > 0 && failed > 0);
    assert!(cases < 600 || (brought > 0 && lifted > 0));
}
