//! Four people, three boxes, and any calls in any order: honest, false and missing prices,
//! real crashes, liquidations, bad debt, the pool's interest, presents, and thieves.
//! After every call the positions and coins of everybody are compared with those before.

use super::*;

const PEOPLE: usize = 4;
/// `user` with an old debt outside its box, `spare`, and a third person. The fourth has none.
const BOXES: usize = 3;
const NAMES: [&str; 13] = [
    "requests at a box",
    "requests without a box",
    "attempts at somebody else's box",
    "tokens collected",
    "worked at a box",
    "loans from a box",
    "collateral out of a box with a debt",
    "refused at a box for a price, as uncovered, or straight",
    "liquidations bought",
    "bad debt bought",
    "interest bought",
    "over the network's limits, at a box",
    "over the network's limits, without a box",
];
/// Instructions and bytes of memory for one transaction, read on 27 December 2026.
const LIMITS: (i64, i64) = (400_000_000, 41_943_040);

type List3 = List<(u32, usize, i128)>;

#[derive(Clone, Debug)]
enum Op {
    /// Who, at their box or not, through the door or not. `List3` picks request kinds, assets (0 to 2) and whole
    /// tokens.
    Ask(usize, bool, bool, List3),
    /// The same with a purchase at whatever auction there is: 6, 7 or 8, and a percentage.
    /// Bad debt goes on sale just before.
    Buy(usize, bool, bool, u32, i128),
    /// A thief, whose box, and which way.
    Steal(usize, usize, u32, List3),
    Collect(usize, usize),
    /// Somebody sends some of an asset to a box.
    Gift(usize, usize, usize, i128),
    /// Anybody starts a liquidation of one of the seven, and time passes.
    Liquidate(usize, u32, u32),
    /// USTRY really falls to this percentage, on both sources, and a liquidation starts.
    Crash(usize, i128, u32),
    /// The pool earns interest, and the fund sells it.
    Earn(u32),
    /// Rounds with USTRY at these percentages of its price, feed and second source.
    Rounds(u32, i128, i128),
    Wait(u64),
}

fn ops() -> impl Strategy<Value = Op> {
    let list = || {
        let kind = prop::sample::select(std::vec![0, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5]);
        prop::collection::vec((kind, 0..3usize, 1..150i128), 1..4)
    };
    let percent = || prop::sample::select(std::vec![1, 14, 95, 100, 100, 100, 103, 200, 10_000]);
    let share = prop::sample::select(std::vec![10, 50, 100, 100, 100, 100]);
    let ledgers = || prop::sample::select(std::vec![1, 100, 201, 301, 401]);
    let (who, boxes, any) = (|| 0..PEOPLE, || 0..BOXES, || prop::bool::weighted(0.7));
    prop_oneof![
        20 => (who(), any(), any(), list()).prop_map(|(p, b, d, l)| Op::Ask(p, b, d, l)),
        8 => (who(), any(), any(), 6..9u32, share).prop_map(|(p, b, d, k, n)| Op::Buy(p, b, d, k, n)),
        6 => (who(), boxes(), 0..5u32, list()).prop_map(|(p, b, how, l)| Op::Steal(p, b, how, l)),
        2 => (boxes(), 0..3usize).prop_map(|(b, a)| Op::Collect(b, a)),
        2 => (who(), boxes(), 0..3usize, 1..50i128).prop_map(|(p, b, a, n)| Op::Gift(p, b, a, n)),
        2 => (0..PEOPLE + BOXES, 1..=100u32, ledgers()).prop_map(|(h, n, l)| Op::Liquidate(h, n, l)),
        4 => (0..PEOPLE + BOXES, 3..80i128, ledgers()).prop_map(|(h, n, l)| Op::Crash(h, n, l)),
        1 => ledgers().prop_map(Op::Earn),
        10 => prop_oneof![
            3 => (1..12u32, percent(), percent()).prop_map(|(n, a, b)| Op::Rounds(n, a, b)),
            7 => (6..15u32).prop_map(|n| Op::Rounds(n, 100, 100)),
        ],
        1 => (1..2_000u64).prop_map(Op::Wait),
    ]
}

/// The four people's own positions and then the three boxes, and in the same order what
/// they hold of every asset outside the pool.
#[derive(Clone, Debug, PartialEq)]
struct All(List<pool::Positions>, List<[i128; 3]>);

/// Any debt that is larger now, and any collateral that is smaller.
fn change(was: &pool::Positions, now: &pool::Positions) -> (bool, bool) {
    let of = |m: &soroban_sdk::Map<u32, i128>, i| m.get(i).unwrap_or(0);
    let more = (0..3).any(|i| of(&now.liabilities, i) > of(&was.liabilities, i));
    let less = (0..3).any(|i| of(&now.collateral, i) < of(&was.collateral, i));
    (more, less)
}

fn run(rest: u32, ops: List<Op>) -> Result<[u32; 13], TestCaseError> {
    let t = setup_at(rest);
    let (e, pool) = (&t.w.e, pool::Client::new(&t.w.e, &t.w.pool.address));
    // Who gets what is judged on every call. Those over the network's limits are counted, but
    // that says little: see `memory` about the test's ledger.
    e.cost_estimate().disable_resource_limits();
    let fund = &ways::fund(&t);
    if *fund == t.w.backstop.address {
        stand_in(&t, &t.w.xlm);
    }
    let third = Account::new(e, 3, &t.assets(), 1_000_000 * UNIT);
    let fourth = Account::new(e, 4, &t.assets(), 1_000_000 * UNIT);
    let people = [&t.user, &t.spare, &third, &fourth];
    let boxes: List<_> = people[..BOXES]
        .iter()
        .map(|who| open(&t, &who.address))
        .collect();
    // Loans in the boxes, and enough beside them to buy what is liquidated.
    let own = [(SUPPLY_COLLATERAL, &t.w.xlm, 2_000)];
    let start = [
        (SUPPLY_COLLATERAL, &t.w.ustry, 1_000),
        (BORROW, &t.w.usdc, 400),
    ];
    for (i, who) in people.iter().enumerate() {
        assert_eq!(t.through(who, &own), DONE);
        if i < BOXES {
            assert_eq!(ask(&t, &boxes[i], who, Through, &start), Ok(()));
        }
    }
    let holders: List<Address> = (people.iter().map(|who| who.address.clone()))
        .chain(boxes.iter().map(|b| b.address.clone()))
        .collect();
    let see = || {
        let positions = holders.iter().map(|who| pool.get_positions(who)).collect();
        let coins = holders
            .iter()
            .map(|who| t.assets().map(|asset| t.w.balance(who, asset)));
        All(positions, coins.collect())
    };
    // What leaves, and what is paid back, is something that the position has, if possible.
    let name = |list: &List3, p: &pool::Positions| -> List<_> {
        let one = |(kind, asset, n): &(u32, usize, i128)| {
            let held = match *kind {
                WITHDRAW => p.supply.keys(),
                WITHDRAW_COLLATERAL => p.collateral.keys(),
                REPAY => p.liabilities.keys(),
                _ => Vec::new(e),
            };
            let i = held.get(*asset as u32 % held.len().max(1));
            let asset = i.map_or(*asset, |i| i as usize);
            (*kind, t.assets()[asset].clone(), *n)
        };
        list.iter().map(one).collect()
    };
    // The test's own prices of USTRY, and when they came.
    let mut price = (100i128, 100i128, e.ledger().timestamp());
    let mut seen = [0; 13];
    let mut before = see();

    for op in ops {
        // Not the contract's word alone: both sources close together, and fresh.
        let fresh = e.ledger().timestamp() - price.2 <= 600;
        let ustry = t.engine.check(&t.switch.address, &t.w.ustry);
        let agree = (price.0 - price.1).abs() * 10 <= price.0.max(price.1);
        let normal = ustry.reason == 0 && ustry.refs_used == 1 && agree;
        // The box that its own user calls, whether through the door, and whose position is
        // liquidated.
        let (mut called, mut through, mut sold, mut kinds) = (None, false, None, List::new());
        let mut worked = false;
        match &op {
            Op::Ask(..) | Op::Buy(..) => {
                let (who, boxed, door, list) = match &op {
                    Op::Ask(who, boxed, door, list) => {
                        let boxed = *boxed && *who < BOXES;
                        let own = if boxed { PEOPLE + who } else { *who };
                        let mut list = name(list, &before.0[own]);
                        // Every second time they end the liquidation that stops them.
                        if list[0].2 % 2 == 0 && pool.try_get_auction(&0, &holders[own]).is_ok() {
                            let owed = before.0[own].liabilities.keys();
                            list = (owed.iter())
                                .map(|i| (REPAY, t.assets()[i as usize].clone(), 1_000))
                                .collect();
                            list.push((DELETE_AUCTION, holders[own].clone(), 0));
                        }
                        (*who, boxed, *door, list)
                    }
                    Op::Buy(who, boxed, door, kind, n) => {
                        let of = |i: &usize| pool.try_get_auction(&0, &holders[*i]).is_ok();
                        let one = (0..holders.len()).rfind(|i| *kind == 6 && of(i));
                        sold = one;
                        if *kind == 7 {
                            auction(&t, 1, fund, 100);
                            e.ledger().with_mut(|l| l.sequence_number += 101);
                        }
                        let whose = one.map_or(fund, |i| &holders[i]).clone();
                        let boxed = *boxed && *who < BOXES;
                        (*who, boxed, *door, std::vec![(*kind, whose, *n)])
                    }
                    _ => unreachable!(),
                };
                let list: List<_> = list.iter().map(|(k, a, n)| (*k, a, *n)).collect();
                kinds = list.iter().map(|(kind, _, _)| *kind).collect();
                through = door;
                seen[!boxed as usize] += 1;
                if boxed {
                    called = Some(who);
                    let way = if door { Through } else { Direct };
                    let r = call(&t, &boxes[who], people[who], way, &list);
                    worked = r.is_ok();
                    seen[4] += worked as u32;
                    seen[7] += [REFUSED, USE_THE_DOOR, NOT_COVERED].contains(&r) as u32;
                } else if door {
                    worked = t.through(people[who], &list) == DONE;
                } else {
                    worked = t.direct(people[who], &list).is_ok();
                }
                let used = e.cost_estimate().resources();
                let over = used.instructions > LIMITS.0 || used.mem_bytes > LIMITS.1;
                if over && seen[11] + seen[12] == 0 {
                    let touched = e.to_ledger_snapshot().ledger_entries.len();
                    let bytes = used.mem_bytes;
                    std::println!("over: {bytes} bytes, {touched} entries in the test's ledger");
                }
                seen[11 + !boxed as usize] += over as u32;
                if worked && (6..9).contains(&kinds[0]) {
                    seen[2 + kinds[0] as usize] += 1;
                }
            }
            Op::Steal(thief, whose, how, list) => {
                if thief == whose {
                    continue;
                }
                seen[2] += 1;
                let (thief, b) = (people[*thief], &boxes[*whose]);
                let list = name(list, &before.0[PEOPLE + whose]);
                let list: List<_> = list.iter().map(|(k, a, n)| (*k, a, *n)).collect();
                let me = &thief.address;
                let requests = t.requests(&list);
                let args: Vec<Val> = (&b.address, me, me, &requests).into_val(e);
                let (door, at) = (&t.door.address, &pool.address);
                let failed = match how {
                    0 => ask(&t, b, thief, Through, &list).is_err(),
                    1 => ask(&t, b, thief, Direct, &list).is_err(),
                    2 => (t.assets().iter()).all(|asset| collect(b, thief, asset, &[]).is_err()),
                    3 => {
                        t.sign(thief, &[door, at], "submit", &args, &list);
                        answer(t.door.try_submit(&b.address, me, me, &requests)) != DONE
                    }
                    _ => {
                        t.sign(thief, &[at], "submit", &args, &list);
                        pool.try_submit(&b.address, me, me, &requests).is_err()
                    }
                };
                e.mock_all_auths();
                prop_assert!(failed, "a thief: {:?}", op);
            }
            Op::Collect(whose, asset) => {
                let there = before.1[PEOPLE + whose].iter().position(|n| *n > 0);
                let asset = &there.unwrap_or(*asset);
                let r = collect(&boxes[*whose], people[*whose], t.assets()[*asset], &[]);
                prop_assert_eq!(r, Ok(()));
                seen[3] += (before.1[PEOPLE + whose][*asset] > 0) as u32;
                let mut want = before.clone();
                let n = std::mem::take(&mut want.1[PEOPLE + whose][*asset]);
                want.1[*whose][*asset] += n;
                prop_assert_eq!(&see(), &want); // all of it, to its user, and nothing else
                before = want;
                continue;
            }
            Op::Gift(who, whose, asset, n) => {
                let token = TokenClient::new(e, t.assets()[*asset]);
                token.transfer(&people[*who].address, &boxes[*whose].address, &(n * UNIT));
                before = see();
                continue;
            }
            Op::Liquidate(whose, percent, ledgers) => {
                auction(&t, 0, &holders[*whose], *percent);
                e.ledger().with_mut(|l| l.sequence_number += ledgers);
            }
            Op::Crash(whose, to, ledgers) => {
                t.rounds(20, ONE * to / 100, ONE * to / 100);
                price = (*to, *to, e.ledger().timestamp());
                auction(&t, 0, &holders[*whose], 100);
                e.ledger().with_mut(|l| l.sequence_number += ledgers);
            }
            Op::Earn(ledgers) => {
                earn(&t, 1_000);
                auction(&t, 2, fund, 100);
                e.ledger().with_mut(|l| l.sequence_number += ledgers);
            }
            Op::Rounds(n, a, b) => {
                t.rounds(*n, ONE * a / 100, ONE * b / 100);
                price = (*a, *b, e.ledger().timestamp());
            }
            Op::Wait(secs) => e.ledger().with_mut(|l| l.timestamp += secs),
        }

        let after = see();
        prop_assert_eq!(t.w.status(), rest);
        if !worked {
            prop_assert_eq!(&after, &before, "something moved: {:?}", op);
            continue;
        }
        for i in 0..PEOPLE {
            // Debt beside a box only from an auction, straight at the pool.
            let (more, _) = change(&before.0[i], &after.0[i]);
            let taken = !through && called.is_none() && (6..9).contains(&kinds[0]);
            prop_assert!(!more || taken, "a debt beside a box: {:?}", op);
        }
        for b in 0..BOXES {
            let i = PEOPLE + b;
            let (was, now) = (&before.0[i], &after.0[i]);
            let paid = kinds[0] == 7 || kinds[0] == 8;
            for (had, has) in before.1[i].iter().zip(after.1[i]) {
                prop_assert!(*had == has || called == Some(b) && paid && *had < has);
            }
            if was == now {
                continue;
            }
            let (more, less) = change(was, now);
            if called != Some(b) {
                // Only a liquidation, which never adds a debt.
                prop_assert!(sold == Some(i) && !more, "not its user: {:?}", op);
            } else if !now.liabilities.is_empty() && (more || less) {
                let touches = [was, now]
                    .iter()
                    .any(|p| p.collateral.contains_key(1) || p.liabilities.contains_key(1));
                let good = fresh && (normal || !touches);
                prop_assert!(through && good, "at a false price or straight: {:?}", op);
                seen[5] += more as u32;
                seen[6] += less as u32;
            }
        }
        before = after;
    }

    // Everybody takes everything out of their box. Without an auction no price is needed.
    let running = |b: &BoxClient| pool.try_get_auction(&0, &b.address).is_ok();
    if boxes.iter().any(running) {
        t.rounds(20, ONE, ONE);
    }
    for (b, who) in boxes.iter().zip(people) {
        let p = pool.get_positions(&b.address);
        let all = |kind, held: soroban_sdk::Map<u32, i128>| -> List<_> {
            let one = |i| (kind, t.assets()[i as usize], 200_000);
            held.keys().iter().map(one).collect()
        };
        let mut pay = all(REPAY, p.liabilities);
        if running(b) {
            pay.push((DELETE_AUCTION, &b.address, 0));
            prop_assert_eq!(ask(&t, b, who, Through, &pay), Ok(()));
            pay.clear();
        }
        let mut list = pay;
        list.extend(all(WITHDRAW_COLLATERAL, p.collateral));
        list.extend(all(WITHDRAW, p.supply));
        if !list.is_empty() {
            prop_assert_eq!(ask(&t, b, who, Direct, &list), Ok(()));
        }
        for asset in t.assets() {
            prop_assert_eq!(collect(b, who, asset, &[]), Ok(()));
        }
        let (p, held) = look(&t, &b.address, &who.address);
        prop_assert!(p.liabilities.is_empty() && p.collateral.is_empty() && p.supply.is_empty());
        prop_assert_eq!(&held[3..6], &[0; 3]);
    }
    Ok(seen)
}

/// Starts an auction of all that `whose` owes, if the pool agrees.
fn auction(t: &T, kind: u32, whose: &Address, percent: u32) {
    let (e, pool) = (&t.w.e, &t.w.pool);
    let p = pool.get_positions(whose);
    let names = |held: soroban_sdk::Map<u32, i128>| {
        let mut v = Vec::new(e);
        for i in held.keys() {
            v.push_back(t.assets()[i as usize].clone());
        }
        v
    };
    let token = vec![e, t.w.xlm.clone()];
    let (bid, lot) = match kind {
        0 => (names(p.liabilities), names(p.collateral)),
        1 => (names(p.liabilities), token),
        _ => (token, vec![e, t.w.usdc.clone()]),
    };
    let _ = pool.try_new_auction(&kind, whose, &bid, &lot, &percent);
}

/// More with PROPTEST_CASES=<n>.
#[test]
fn a_crowd_gets_nothing_past_the_boxes() {
    let cases = std::env::var("PROPTEST_CASES").map_or(32, |n| n.parse().unwrap());
    let seen = RefCell::new([0; 13]);
    let mut runner = TestRunner::new(ProptestConfig {
        cases,
        ..ProptestConfig::default()
    });
    let rest = prop::sample::select(std::vec![ON_ICE, FROZEN]);
    let calls = prop::collection::vec(ops(), 20..80);
    let result = runner.run(&(rest, calls), |(rest, ops)| {
        let these = run(rest, ops)?;
        let mut all = seen.borrow_mut();
        all.iter_mut().zip(these).for_each(|(n, more)| *n += more);
        Ok(())
    });
    result.unwrap_or_else(|e| panic!("{e}"));
    let seen = seen.into_inner();
    std::println!(
        "a crowd: {} calls in {cases} runs",
        seen[..4].iter().sum::<u32>()
    );
    for (n, name) in seen.iter().zip(NAMES) {
        std::println!("{n} {name}");
    }
    // Or this shows nothing.
    assert!(seen[..8].iter().all(|n| *n > 0));
    assert!(cases < 300 || seen[..11].iter().all(|n| *n > 0));
}
