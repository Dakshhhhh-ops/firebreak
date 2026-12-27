//! Random calls by everybody in any order. After each one: the number reads
//! closed, nobody in debt borrowed or withdrew on a price that isn't normal, and
//! no hour saw more than the ceiling.

use super::*;
use proptest::{prelude::*, test_runner::TestRunner};
use std::cell::RefCell;

/// Tokens an hour, low enough for random loans to meet it.
const LIMIT: i128 = 400 * UNIT;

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
    /// `user` pays back and takes out these percentages of its USDC and USTRY.
    Unwind(i128, i128),
    /// Rounds with USTRY at these percentages of its price, feed and second source.
    Rounds(u32, i128, i128),
    Wait(u64),
    /// Anybody starts and fills a liquidation of `user`.
    Liquidate(u32),
    Normal(i128),
    Status(u32),
    GiveBack,
    Install,
}

fn ops() -> impl Strategy<Value = Op> {
    let kind = prop::sample::select(std::vec![0, 1, 2, 3, 3, 4, 4, 4, 5, 6, 9, 11]);
    let list = prop::collection::vec((kind, 0..3usize, 1..500i128), 1..4);
    let percent = || prop::sample::select(std::vec![1, 14, 95, 100, 100, 100, 103, 200, 10_000]);
    prop_oneof![
        12 => (any::<bool>(), any::<bool>(), list)
            .prop_map(|(spare, door, list)| Op::Ask { spare, door, list }),
        2 => (any::<bool>(), 1..500i128, 0..500i128)
            .prop_map(|(spare, amount, repay)| Op::Flash { spare, amount, repay }),
        2 => (1..100i128, 1..100i128).prop_map(|(a, b)| Op::Unwind(a, b)),
        3 => (1..12u32, percent(), percent()).prop_map(|(n, a, b)| Op::Rounds(n, a, b)),
        2 => Just(Op::Rounds(1, 100, 100)),
        1 => (1..5_000u64).prop_map(Op::Wait),
        1 => (1..=100u32).prop_map(Op::Liquidate),
        1 => (0..900i128).prop_map(|n| Op::Normal(n * ONE)),
        1 => (0..5u32).prop_map(Op::Status),
        3 => prop::sample::select(std::vec![Op::GiveBack, Op::Install, Op::Install]),
    ]
}

/// Debt and collateral shares of `who`, per asset.
fn shares(t: &T, who: &Account) -> [(i128, i128); 3] {
    let p = t.pool.get_positions(&who.address);
    [0, 1, 2].map(|i| {
        let of = |m: &Map<u32, i128>| m.get(i).unwrap_or(0);
        (of(&p.liabilities), of(&p.collateral))
    })
}

/// What left, per asset, in tokens rounded down: all of it, and the part that is
/// out of step with repaid debt. Both zero for somebody who ends without debt.
fn gone(t: &T, before: [(i128, i128); 3], after: [(i128, i128); 3]) -> [[i128; 2]; 3] {
    // The debt that shrank least, as (now, before).
    let mut owed = (0, 1);
    for (was, now) in [0, 1, 2].map(|i| (before[i].0, after[i].0)) {
        if now > 0 && now * owed.1 > owed.0 * was {
            owed = if now >= was { (1, 1) } else { (now, was) };
        }
    }
    [0, 1, 2].map(|i| {
        let r = t.pool.get_reserve(t.assets()[i]).data;
        let debt = (after[i].0 - before[i].0).max(0) * r.d_rate / RATE;
        [(1, 1), owed].map(|(now, was)| {
            let taken = (before[i].1 * now / was - after[i].1).max(0) * r.b_rate / RATE;
            if owed.0 > 0 {
                debt + taken
            } else {
                0
            }
        })
    })
}

fn run(ops: List<Op>) -> Result<[u32; 3], TestCaseError> {
    let t = setup();
    let e = &t.w.e;
    for asset in t.assets() {
        t.door.set_rule(asset, &LIMIT, &100);
    }
    for who in [&t.user, &t.spare] {
        t.approve(who);
    }
    let own = [(SUPPLY_COLLATERAL, &t.w.xlm, 2_000)];
    t.direct(&t.spare, &own).unwrap();
    let mut normal = NORMAL;
    let mut installed = true;
    let mut left: List<(u64, [i128; 3])> = List::new();
    let mut seen = [0; 3]; // paid, refused, failed

    for op in ops {
        let both = [&t.user, &t.spare];
        let before = both.map(|who| shares(&t, who));
        let mut by_door = false;
        let mut fills = false;
        // The judge's own opinion of USTRY, kept apart from the contract's.
        let ustry = t.engine.check(&t.pool.address, &t.w.ustry);
        let ustry_is_normal = ustry.reason == 0 && ustry.refs_used == 1;
        match &op {
            Op::Ask { spare, door, list } => {
                let who = both[*spare as usize];
                let list: List<_> = list
                    .iter()
                    .map(|(kind, asset, n)| match *kind {
                        FILL_LIQUIDATION => (*kind, &t.user.address, *n % 101),
                        _ => (*kind, t.assets()[*asset], *n),
                    })
                    .collect();
                fills = list.iter().any(|r| r.0 == FILL_LIQUIDATION);
                by_door = *door;
                let user = &who.address;
                let list = t.requests(&list);
                if *door {
                    match answer(t.door.try_submit(user, user, user, &list)) {
                        DONE => seen[0] += 1,
                        Ok(_) => seen[1] += 1,
                        Err(_) => seen[2] += 1,
                    }
                } else {
                    let _ = t.pool.try_submit(user, user, user, &list);
                }
            }
            Op::Flash {
                spare,
                amount,
                repay,
            } => {
                // Straight first, then through the door.
                let who = both[*spare as usize];
                let straight = t.flash(who, &t.w.flash_receiver, *amount, *repay).0;
                if installed && straight == Ok(()) {
                    prop_assert_eq!(t.holds(who).0, 0);
                }
                by_door = true;
            }
            Op::Unwind(repay, take) => {
                let [(debt, _), (_, held), _] = before[0].map(|(d, c)| (d / UNIT, c / UNIT));
                let list = [
                    (REPAY, &t.w.usdc, debt * repay / 100),
                    (WITHDRAW_COLLATERAL, &t.w.ustry, held * take / 100),
                ];
                let user = &t.user.address;
                match answer(t.door.try_submit(user, user, user, &t.requests(&list))) {
                    DONE => seen[0] += 1,
                    Ok(_) => seen[1] += 1,
                    Err(_) => seen[2] += 1,
                }
                by_door = true;
            }
            Op::Rounds(n, a, b) => t.rounds(*n, ONE * a / 100, ONE * b / 100),
            Op::Wait(secs) => e.ledger().with_mut(|l| l.timestamp += secs),
            Op::Liquidate(percent) => {
                let (usdc, ustry) = (vec![e, t.w.usdc.clone()], vec![e, t.w.ustry.clone()]);
                let user = &t.user.address;
                let _ = t.pool.try_new_auction(&0, user, &usdc, &ustry, percent);
                e.ledger().with_mut(|l| l.sequence_number += 201);
            }
            Op::Normal(n) => {
                t.door.update_pool(&1_000_000, &4, n);
                normal = *n;
            }
            Op::Status(s) => drop(t.door.try_set_status(s)),
            Op::GiveBack => {
                // Always possible, whatever happened before. The role comes straight back.
                t.door.give_back(&t.owner);
                prop_assert_eq!(t.pool.get_admin(), t.owner.clone());
                prop_assert_eq!(t.min(), normal);
                t.pool.propose_admin(&t.door.address);
                installed = false;
            }
            // It is in charge already, so the normal number would be lost.
            Op::Install => prop_assert!(t.door.try_install().is_err()),
        }

        prop_assert_eq!(t.door.installed(), installed);
        prop_assert_eq!(t.min(), if installed { CLOSED } else { normal });
        if !installed {
            t.door.install(); // so that every other call meets a closed door
            installed = true;
            continue;
        }
        let mut now = [0; 3];
        for (i, who) in both.into_iter().enumerate() {
            let after = shares(&t, who);
            // A liquidation takes the user's collateral at the pool, as ever.
            let liquidated = i == 0 && fills;
            let out = gone(&t, before[i], after);
            if liquidated {
                continue;
            }
            if out.iter().any(|[all, _]| *all > 0) {
                prop_assert!(by_door, "left without the door: {:?} {:?}", op, out);
                // USTRY is the only asset with a price that moves.
                let touches = before[i][1] != (0, 0) || after[1] != (0, 0);
                prop_assert!(!touches || ustry_is_normal, "bad price: {:?} {:?}", op, out);
            }
            now = [0, 1, 2].map(|k| now[k] + out[k][1]);
        }
        let time = e.ledger().timestamp();
        left.push((time, now));
        for k in 0..3 {
            let hour = left.iter().filter(|(at, _)| at + 3600 > time);
            prop_assert!(hour.map(|(_, n)| n[k]).sum::<i128>() <= LIMIT);
        }
    }
    Ok(seen)
}

/// More calls with PROPTEST_CASES=<n>.
#[test]
fn after_any_call_the_door_is_closed() {
    let cases = std::env::var("PROPTEST_CASES").map_or(48, |n| n.parse().unwrap());
    let seen = RefCell::new([0; 3]);
    let mut runner = TestRunner::new(ProptestConfig {
        cases,
        ..ProptestConfig::default()
    });
    let calls = prop::collection::vec(ops(), 1..40);
    let result = runner.run(&calls, |ops| {
        let these = run(ops)?;
        let mut all = seen.borrow_mut();
        all.iter_mut().zip(these).for_each(|(n, more)| *n += more);
        Ok(())
    });
    result.unwrap_or_else(|e| panic!("{e}"));
    let [paid, refused, failed] = seen.into_inner();
    std::println!("through the door: {paid} paid, {refused} refused, {failed} failed");
    assert!(paid > 0 && refused > 0 && failed > 0); // or this test shows nothing
}
