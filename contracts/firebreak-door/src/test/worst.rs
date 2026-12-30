//! The worst-price rule, on Blend's own pool code: docs/WORST-PRICE.md. Most tests run the
//! earlier lock, which doesn't have the rule, next to the current one.
//!
//! The second source decides alone after a jump (`require_ref`), as in our own pool on
//! testnet. So one false round on both sources is enough to pass the lock's other checks.

use super::{
    attacks::{account, publish},
    ceiling::{cap, insurance},
    compare::{Quotes, QuotesClient},
    search::left_at_the_worst,
    *,
};
use firebreak_fixtures::{blnt, has_price_contract, reserve_config, ROUND_SECS};
use soroban_sdk::{symbol_short, token::StellarAssetClient};

/// The lock on testnet.
const DEPLOYED: &[u8] = include_bytes!("../../../../deployments/wasm/firebreak_door.wasm");
const BAD: i128 = ONE * 100;
/// The rounds in the window: the newest and 19 before it.
const WINDOW: u32 = 20;

#[derive(Clone, Copy, Debug, PartialEq)]
enum Lock {
    /// Without the rule.
    Deployed,
    New,
}
use Lock::*;

fn not_covered() -> Answer {
    Err(Some(WorstPrice::NotCovered as u32))
}

/// The usual pool behind one of the two locks, with a million of each asset to lend.
fn locked(lock: Lock) -> T {
    let mut t = setup();
    for asset in t.assets() {
        t.set_policy(asset, &t.w.feed.address, true);
        t.w.submit(&t.w.lender, SUPPLY, asset, 1_000_000).unwrap();
    }
    if lock == Deployed {
        t.door.give_back(&t.w.admin);
        let args = (&t.owner, &t.pool.address, &t.engine.address);
        t.door = DoorClient::new(&t.w.e, &t.w.e.register(DEPLOYED, args));
        cap(&t, CAP / UNIT);
        t.pool.propose_admin(&t.door.address);
        t.door.install();
    }
    t
}

/// Goes on until `n` rounds after `start`. BLNT Fixed's price contract shows a jump only
/// after a second round, so there the first round after one is already two.
fn until(t: &T, start: u64, n: u32, price: i128, second: i128) {
    while t.w.e.ledger().timestamp() < start + n as u64 * ROUND_SECS {
        t.rounds(1, price, second);
    }
}

fn ask(t: &T, who: &Account, list: &Requests) -> Answer {
    let (who, list) = (&who.address, t.requests(list));
    answer(t.door.try_submit(who, who, who, &list))
}

/// All that `who` gets as further debt, in whole tokens.
fn most(t: &T, who: &Account, asset: &Address) -> i128 {
    let mut sum = 0;
    for step in [10_000, 3_000, 1_000, 300, 100, 30, 10, 3, 1] {
        while ask(t, who, &[(BORROW, asset, step)]) == DONE {
            sum += step;
        }
    }
    sum
}

/// What a newcomer with 1,000 of `own` gets of `other`.
fn newcomer(t: &T, seed: u8, own: &Address, other: &Address) -> i128 {
    let who = account(t, seed);
    let bring = [(SUPPLY_COLLATERAL, own, 1_000)];
    assert_eq!(ask(t, &who, &bring), DONE);
    most(t, &who, other)
}

/// Exactly at the edge, the last token may fail for a trace of interest.
fn near(got: i128, want: i128) -> bool {
    got == want || got == want - 1
}

/// Everything that a refused call could have changed.
fn all(t: &T, who: &Account) -> (Look, i128, [i128; 3], [i128; 6]) {
    let p = t.pool.get_positions(&who.address);
    let of = |m: &Map<u32, i128>, i| m.get(i).unwrap_or(0);
    let look = [0, 1, 2].map(|i| {
        (
            of(&p.liabilities, i),
            of(&p.collateral, i),
            of(&p.supply, i),
        )
    });
    let [a, b, c] = t.assets();
    let has = |who: &Address, asset| t.w.balance(who, asset);
    let (me, pool) = (&who.address, &t.pool.address);
    let money = [
        has(me, a),
        has(me, b),
        has(me, c),
        has(pool, a),
        has(pool, b),
        has(pool, c),
    ];
    (look, t.min(), t.assets().map(|a| t.door.used(a)), money)
}
type Look = [(i128, i128, i128); 3];

// ---- 1. what the earlier lock pays

/// Our own loss on testnet, 9,857 dollars for collateral worth 162, and the other ways to
/// use the same lie: collateral that leaves, a flash loan, and a debt from an auction.
#[test]
fn one_false_round_on_both_sources_buys_nothing_any_more() {
    for lock in [Deployed, New] {
        let t = locked(lock);
        let (e, usdc, ustry, xlm) = (&t.w.e, &t.w.usdc, &t.w.ustry, &t.w.xlm);
        let friend = account(&t, 3);
        t.direct(&friend, &[(SUPPLY_COLLATERAL, ustry, 30)])
            .unwrap();
        // Spare owes 500 USDC against real XLM, and 10 USTRY that will look like 1,000 dollars.
        let honest = [
            (SUPPLY_COLLATERAL, xlm, 1_000),
            (BORROW, usdc, 500),
            (BORROW, ustry, 10),
        ];
        assert_eq!(ask(&t, &t.spare, &honest), DONE);
        t.rounds(24, ONE, ONE);
        t.rounds(1, BAD, BAD);

        let thief = account(&t, 4);
        let loan = [(SUPPLY_COLLATERAL, ustry, 162), (BORROW, usdc, 9_857)];
        let out = [(WITHDRAW_COLLATERAL, ustry, 980)];
        let debt = vec![e, usdc.clone(), ustry.clone()];
        t.pool
            .new_auction(&0, &t.spare.address, &debt, &vec![e, xlm.clone()], &100);
        e.ledger().with_mut(|l| l.sequence_number += 1);
        let fill = [(FILL_LIQUIDATION, &t.spare.address, 100)];
        let flash = pool::FlashLoan {
            amount: 9_857 * UNIT,
            asset: usdc.clone(),
            contract: t.w.flash_receiver.clone(),
        };
        let bring = t.requests(&loan[..1]);
        TokenClient::new(e, ustry).approve(&thief.address, &t.pool.address, &CAP, &100_000);

        type Try<'a> = (&'a Account, &'a dyn Fn() -> Answer);
        let ways: [Try; 4] = [
            (&thief, &|| {
                answer(t.door.try_flash_loan(&thief.address, &flash, &bring))
            }),
            (&thief, &|| ask(&t, &thief, &loan)),
            (&t.user, &|| ask(&t, &t.user, &out)),
            (&friend, &|| ask(&t, &friend, &fill)),
        ];
        for (n, (who, way)) in ways.into_iter().enumerate() {
            let before = all(&t, who);
            let said = way();
            if lock == Deployed {
                assert_eq!(said, DONE, "way {n}");
                assert!(all(&t, who) != before);
            } else {
                assert_eq!(said, not_covered(), "way {n}");
                assert_eq!(all(&t, who), before, "way {n}");
            }
            assert_eq!(t.min(), CLOSED);
        }
        // Straight at the pool the door is shut as before.
        assert_eq!(t.direct(&thief, &loan), Err(Some(MIN_COLLATERAL)));
    }
}

// ---- 2. a lie that lasts

/// 100 USTRY are worth a loan of 67 dollars. Both sources say a hundred times that.
#[test]
fn it_pays_when_the_lie_fills_the_window_and_the_ceiling_still_holds() {
    for n in [1, 5, 19, 20, 40] {
        let ways = [
            (Deployed, CAP / UNIT),
            (Deployed, 500),
            (New, CAP / UNIT),
            (New, 500),
        ];
        let got = ways.map(|(lock, limit)| {
            let t = locked(lock);
            cap(&t, limit);
            let bring = [(SUPPLY_COLLATERAL, &t.w.ustry, 100)];
            assert_eq!(ask(&t, &t.spare, &bring), DONE);
            until(&t, t.w.e.ledger().timestamp(), n, BAD, BAD);
            most(&t, &t.spare, &t.w.usdc)
        });
        std::println!("both false for {n} rounds: the earlier lock lends {}, with a ceiling of 500 an hour {}. The new one {}, with that ceiling {}", got[0], got[1], got[2], got[3]);
        assert!(near(got[0], 6_750) && near(got[1], 500));
        if n < WINDOW {
            assert!(near(got[2], 67) && near(got[3], 67));
        } else {
            assert!(near(got[2], 6_750) && near(got[3], 500));
        }
    }
}

/// The February lie, a hundred times the price, stored again and again, as at YieldBlox on
/// 22 February 2026: its own check refused the price once and took it when it came again.
/// After each false round 100 USTRY, worth a loan of 67, ask for 68. Returns every answer up
/// to the first loan, and checks that a refusal changed nothing.
fn again_and_again(require_ref: bool, second: i128, rounds: u32) -> List<Answer> {
    let t = locked(New);
    for asset in t.assets() {
        t.set_policy(asset, &t.w.feed.address, require_ref);
    }
    let bring = [(SUPPLY_COLLATERAL, &t.w.ustry, 100)];
    assert_eq!(ask(&t, &t.spare, &bring), DONE);
    let start = t.w.e.ledger().timestamp();
    let mut said = List::new();
    for n in 1..=rounds {
        until(&t, start, n, BAD, second);
        let before = all(&t, &t.spare);
        said.push(ask(&t, &t.spare, &[(BORROW, &t.w.usdc, 68)]));
        if said[said.len() - 1] == DONE {
            break;
        }
        assert_eq!(all(&t, &t.spare), before, "round {n}");
    }
    said
}

/// docs/DOOR-ATTACKS.md, "The same false price, again and again". For each way of judging,
/// the answers to rounds 1, 2, 3 ... in runs: (answer, how many rounds in a row). The lowest
/// of the 20 prices stays a true one until the 20th false round, the README's 95 minutes.
/// The jump check on its own takes the lie from the 11th round on, as YieldBlox's did from
/// the second, and only the worst price holds after that.
#[test]
fn the_same_false_price_n_times_in_a_row() {
    let abnormal = |a: &Answer| matches!(a, Ok(Outcome::Refused(_, Why::Abnormal)));
    let (no, yes) = ("not covered", "paid");
    for (require_ref, second, want) in [
        // The second source decides alone after a jump, and it lies too.
        (true, BAD, &[(no, 19), (yes, 1)][..]),
        // The jump check alone, both sources lying.
        (false, BAD, &[("abnormal", 10), (no, 9), (yes, 1)]),
        // The second source honest: never, in three windows.
        (true, ONE, &[("abnormal", 3 * WINDOW)]),
        (false, ONE, &[("abnormal", 3 * WINDOW)]),
    ] {
        let said = again_and_again(require_ref, second, 3 * WINDOW);
        let mut runs: List<(&str, u32)> = List::new();
        for a in &said {
            let name = match a {
                _ if *a == DONE => yes,
                _ if *a == not_covered() => no,
                _ if abnormal(a) => "abnormal",
                _ => panic!("{a:?}"),
            };
            match runs.last_mut() {
                Some((last, n)) if *last == name => *n += 1,
                _ => runs.push((name, 1)),
            }
        }
        std::println!("require_ref {require_ref}, second source at {second}: {runs:?}");
        assert_eq!(runs, want);
    }
}

/// Fifty people ask in the same ledger while both sources lie, and `user` asks for an honest
/// loan before, between or after them. Each of the fifty wants 90 for what is good for 67.
/// The calls of a ledger run one after another, so here they do too. How many of them a real
/// ledger has room for, this doesn't show.
#[test]
fn a_rush_in_one_ledger_gets_nothing_and_an_honest_loan_goes_through() {
    for (lock, limit) in [
        (Deployed, 1_000_000),
        (Deployed, 500),
        (New, 1_000_000),
        (New, 500),
    ] {
        for place in [0, 25, 50] {
            let t = locked(lock);
            cap(&t, limit);
            let thieves: List<_> = (0..50).map(|n| account(&t, 100 + n)).collect();
            t.rounds(1, BAD, BAD);
            let ledger = t.w.e.ledger().sequence();
            let honest = || ask(&t, &t.user, &[(BORROW, &t.w.usdc, 100)]);
            let (mut said, mut paid) = (None, 0);
            for (n, thief) in thieves.iter().enumerate() {
                if n == place {
                    said = Some(honest());
                }
                let bring = (SUPPLY_COLLATERAL, &t.w.ustry, 100);
                let answer = ask(&t, thief, &[bring, (BORROW, &t.w.usdc, 90)]);
                let no = if lock == New {
                    not_covered()
                } else {
                    over_ceiling()
                };
                assert!(answer == DONE || answer == no, "{answer:?}");
                paid += (answer == DONE) as u32;
            }
            let said = said.unwrap_or_else(honest);
            assert_eq!(t.w.e.ledger().sequence(), ledger);
            std::println!("{lock:?}, ceiling {limit}, the honest one after {place}: {paid} of 50 paid, the honest one {said:?}");
            let want = match (lock, limit) {
                (New, _) => (0, DONE),
                (_, 1_000_000) => (50, DONE),
                _ if place == 0 => (4, DONE),
                _ => (5, over_ceiling()),
            };
            assert_eq!((paid, said), want);
        }
    }
}

/// The other side of the same lie: the debt looks a hundred times cheaper than it is.
#[test]
fn a_false_low_price_of_the_debt() {
    for (lock, n, want) in [
        (Deployed, 1, 67_500),
        (New, 1, 675),
        (New, 19, 675),
        (New, 20, 67_500),
    ] {
        let t = locked(lock);
        let start = t.w.e.ledger().timestamp();
        until(&t, start, n, ONE / 100, ONE / 100);
        let got = newcomer(&t, 3, &t.w.xlm, &t.w.ustry);
        assert!(near(got, want), "{lock:?}, {n} rounds: {got}");
    }
}

/// A LIMIT. USTRY really falls. Both sources show it for a while, or not at all, and then say
/// the old price. If they never show it, all 20 prices are the old one and nothing helps.
#[test]
fn the_old_price_after_a_real_fall() {
    for (percent, honest) in [(70, 47), (50, 33)] {
        for shown in [0, 1, 19] {
            for n in [1, 19, 20] {
                let got = [Deployed, New].map(|lock| {
                    let t = locked(lock);
                    let bring = [(SUPPLY_COLLATERAL, &t.w.ustry, 100)];
                    assert_eq!(ask(&t, &t.spare, &bring), DONE);
                    let low = ONE * percent / 100;
                    until(&t, t.w.e.ledger().timestamp(), shown, low, low);
                    until(&t, t.w.e.ledger().timestamp(), n, ONE, ONE);
                    most(&t, &t.spare, &t.w.usdc)
                });
                std::println!("100 USTRY really fall to {percent} dollars, shown for {shown} rounds, then the old price for {n}: the earlier lock lends {}, the current one {}, {honest} would be right", got[0], got[1]);
                let forgotten = shown == 0 || n >= WINDOW;
                let new = if forgotten { 67 } else { honest };
                assert!(near(got[0], 67) && near(got[1], new));
            }
        }
    }
}

// ---- 3. a slow climb

/// The rule only makes it wait. As soon as the oldest price of the window is false enough,
/// 1,000 USTRY get more than they are worth, 19 rounds later than without the rule. Then
/// only the ceiling is left.
#[test]
fn a_climb_of_both_sources_waits_19_rounds_longer() {
    for (per_mille, limit) in [(6, CAP / UNIT), (50, CAP / UNIT), (50, 300)] {
        let first = [Deployed, New].map(|lock| {
            let t = locked(lock);
            cap(&t, limit);
            let bring = [(SUPPLY_COLLATERAL, &t.w.ustry, 1_000)];
            assert_eq!(ask(&t, &t.spare, &bring), DONE);
            let (mut price, mut sum) = (ONE, 0);
            (1..200)
                .find(|_| {
                    price += price * per_mille / 1_000;
                    t.rounds(1, price, price);
                    let more = most(&t, &t.spare, &t.w.usdc);
                    assert!(more <= limit);
                    sum += more;
                    sum > 1_000
                })
                .unwrap()
        });
        let [deployed, new] = first;
        std::println!("{per_mille} per mille a round, ceiling {limit}: more than it is worth after {deployed} rounds, with the rule after {new}");
        // With the low ceiling the hours decide as well.
        assert!(limit < 1_000 && new >= deployed || new == deployed + WINDOW - 1);
    }
}

/// docs/DOOR-ATTACKS.md, "The same false price, again and again": the slowest way up, a climb
/// that the jump check never refuses. Both sources lie together, each round as far above the
/// median of the rounds before it as the policy lets a price go, until every price of the
/// window is 100 times the true one. Then 100 USTRY, good for a loan of 67, get the 6,750 of
/// a lie that fills the window. The policy's numbers are read back from the engine.
#[test]
fn a_climb_to_100_times_that_the_jump_check_never_refuses() {
    let t = locked(New);
    let ustry = &t.w.ustry;
    for asset in t.assets() {
        t.set_policy(asset, &t.w.feed.address, false);
    }
    let policy = t.engine.policy(&t.pool.address, ustry).unwrap();
    let bring = [(SUPPLY_COLLATERAL, ustry, 100)];
    assert_eq!(ask(&t, &t.spare, &bring), DONE);
    t.rounds(WINDOW, ONE, ONE);
    let name = FeedAsset::Stellar(ustry.clone());
    let unit = 10i128.pow(14 - t.w.feed.decimals());
    let last = |n: u32| -> List<i128> {
        let rounds = t.w.feed.prices(&name, &n).unwrap();
        rounds.iter().map(|r| r.price * unit).collect()
    };
    let (start, mut rounds) = (t.w.e.ledger().timestamp(), 0);
    while last(policy.records + 1).iter().any(|p| *p < BAD) {
        let median = firebreak_core::math::median(&mut last(policy.records)).unwrap();
        let price = (median * (10_000 + policy.max_dev_bps as i128) / 10_000).min(BAD);
        t.rounds(1, price, price);
        assert_eq!(t.engine.check(&t.pool.address, ustry).reason, 0, "{price}");
        rounds += 1;
    }
    let minutes = (t.w.e.ledger().timestamp() - start) / 60;
    std::println!("a climb to 100 times that the jump check never refuses: {rounds} rounds, {minutes} minutes");
    assert!(near(most(&t, &t.spare, &t.w.usdc), 6_750));
    assert_eq!((rounds, minutes), (650, 3_250));
}

// ---- 4. what it costs honest people

/// USTRY moves for real, and both sources show it at once. What a newcomer with 1,000
/// tokens of collateral gets, so many rounds later: with USTRY as the collateral, and as
/// the debt.
#[test]
fn after_a_real_move_people_get_the_worse_of_both_prices_for_95_minutes() {
    // (the new price in percent, against USTRY before and after, of USTRY before and after)
    for (percent, against, of) in [
        (80, [540, 540], [675, 843]),
        (125, [675, 843], [540, 540]),
        (102, [675, 688], [661, 661]),
    ] {
        for lock in [Deployed, New] {
            let t = locked(lock);
            let price = ONE * percent / 100;
            let start = t.w.e.ledger().timestamp();
            let mut got = List::new();
            for n in 1..=WINDOW {
                until(&t, start, n, price, price);
                if ![1, 10, 19, 20].contains(&n) {
                    continue;
                }
                let seed = 2 * n as u8;
                let a = newcomer(&t, seed + 3, &t.w.ustry, &t.w.usdc);
                let b = newcomer(&t, seed + 4, &t.w.xlm, &t.w.ustry);
                let now = (lock == Deployed || n == WINDOW) as usize;
                assert!(near(a, against[now]) && near(b, of[now]), "{n}: {a}, {b}");
                got.push((n, a, b));
            }
            std::println!(
                "USTRY at {percent}%, {lock:?}: (rounds since, against USTRY, of USTRY) {got:?}"
            );
        }
    }
}

/// Only the judged feed is wrong, and only once. That round is refused as ever. After it
/// the current lock goes on counting with the false price for 19 rounds, if it is the worse one.
#[test]
fn one_false_round_of_the_judged_feed_alone_costs_95_minutes() {
    for (percent, against, of) in [
        (1, 6, 675),
        (50, 337, 675),
        (200, 675, 337),
        (10_000, 675, 6),
    ] {
        for lock in [Deployed, New] {
            let t = locked(lock);
            let (usdc, ustry, xlm) = (&t.w.usdc, &t.w.ustry, &t.w.xlm);
            t.rounds(1, ONE * percent / 100, ONE);
            let loan = [(BORROW, usdc, 1)];
            assert_eq!(ask(&t, &t.user, &loan), refused(ustry, Why::Abnormal));
            let start = t.w.e.ledger().timestamp();
            for n in 1..=WINDOW {
                until(&t, start, n, ONE, ONE);
                if ![1, 19, 20].contains(&n) {
                    continue;
                }
                let normal = lock == Deployed || n == WINDOW;
                let want = if normal { [675; 2] } else { [against, of] };
                let seed = 2 * n as u8;
                let got = [
                    newcomer(&t, seed + 3, ustry, usdc),
                    newcomer(&t, seed + 4, xlm, ustry),
                ];
                std::println!("one round at {percent}%, {lock:?}, {n} rounds later: {got:?}");
                assert!(near(got[0], want[0]) && near(got[1], want[1]));
            }
        }
    }
}

// ---- 5. what stays as it was

/// `user` owes 600 USDC against 1,000 USTRY, and a real dip to 0.85 is over. The dip is
/// still in the window, so the loan is not covered at its worst price. Everything that
/// takes nothing from the pool goes on, and gives exactly the same.
#[test]
fn whoever_takes_nothing_never_meets_the_rule() {
    let run = |lock| {
        let t = locked(lock);
        let (usdc, ustry, xlm) = (&t.w.usdc, &t.w.ustry, &t.w.xlm);
        assert_eq!(ask(&t, &t.user, &[(BORROW, usdc, 500)]), DONE);
        t.approve(&t.user);
        t.approve(&t.spare);
        let dip = ONE * 85 / 100;
        t.rounds(1, dip, dip);
        t.rounds(1, ONE, ONE);
        let mut said = List::new();
        let mut go = |who, list: &Requests| {
            said.push(ask(&t, who, list));
        };
        go(&t.user, &[(SUPPLY, xlm, 5)]);
        go(&t.user, &[(SUPPLY_COLLATERAL, ustry, 5)]);
        go(&t.user, &[(REPAY, usdc, 5)]);
        go(&t.user, &[(WITHDRAW, xlm, 5)]);
        // In step: half of the debt, and a little less than half of the collateral.
        go(
            &t.user,
            &[(REPAY, usdc, 298), (WITHDRAW_COLLATERAL, ustry, 500)],
        );
        // There and back in one list.
        go(&t.user, &[(BORROW, usdc, 300), (REPAY, usdc, 301)]);
        go(&t.spare, &[(SUPPLY_COLLATERAL, ustry, 10)]);
        go(&t.spare, &[(WITHDRAW_COLLATERAL, ustry, 4)]);
        let flash = t.flash(&t.spare, &t.w.flash_receiver, 500, 501);
        assert_eq!(flash, (Ok(()), DONE));
        let states = [all(&t, &t.user), all(&t, &t.spare)];
        // Whoever pays everything back leaves with everything.
        let leave = [(REPAY, usdc, 700), (WITHDRAW_COLLATERAL, ustry, 2_000)];
        go(&t.user, &leave);
        assert_eq!(t.holds(&t.user), (0, 0));
        (said, states)
    };
    let new = run(New);
    assert!(new.0.iter().all(|said| *said == DONE), "{:?}", new.0);
    assert_eq!(new, run(Deployed));
}

/// Blend's pool has an error 8 of its own, for an amount below zero, and both locks pass it
/// on. So whoever explains error 8 has to look at the amounts too.
#[test]
fn error_8_is_also_the_pools_own_for_an_amount_below_zero() {
    let below_zero = Err(Some(8));
    assert_eq!(not_covered(), below_zero);
    for lock in [Deployed, New] {
        let t = locked(lock);
        let list = [(BORROW, &t.w.usdc, -1)];
        assert_eq!(t.direct(&t.user, &list), Err(Some(8)), "{lock:?}");
        assert_eq!(ask(&t, &t.user, &list), below_zero, "{lock:?}");
        // The same request above zero is an honest loan that the rule lets through.
        assert_eq!(
            ask(&t, &t.user, &[(BORROW, &t.w.usdc, 1)]),
            DONE,
            "{lock:?}"
        );
    }
}

/// The same borrower, one step further each time. This is the price of the rule: a loan of
/// one dollar and a withdrawal a little out of step fail until the dip is out of the
/// window. More collateral makes room at once.
#[test]
fn whoever_takes_a_little_has_to_be_covered_as_a_whole() {
    for lock in [Deployed, New] {
        let t = locked(lock);
        let (usdc, ustry) = (&t.w.usdc, &t.w.ustry);
        assert_eq!(ask(&t, &t.user, &[(BORROW, usdc, 500)]), DONE);
        let dip = ONE * 85 / 100;
        t.rounds(1, dip, dip);
        t.rounds(1, ONE, ONE);
        let little = [(BORROW, usdc, 1)];
        let out = [(REPAY, usdc, 60), (WITHDRAW_COLLATERAL, ustry, 101)];
        let more = [(SUPPLY_COLLATERAL, ustry, 100), (BORROW, usdc, 1)];
        if lock == New {
            for list in [&little[..], &out[..]] {
                let before = all(&t, &t.user);
                assert_eq!(ask(&t, &t.user, list), not_covered());
                assert_eq!(all(&t, &t.user), before);
            }
            assert_eq!(ask(&t, &t.user, &more), DONE);
        }
        for _ in 0..WINDOW - 1 {
            t.rounds(1, ONE, ONE);
        }
        for list in [&little[..], &out[..]] {
            assert_eq!(ask(&t, &t.user, list), DONE, "{lock:?}");
        }
    }
}

/// Who has and owes the same asset loses nothing when its price moves. The two sides of
/// one asset never count at different prices.
#[test]
fn the_same_asset_on_both_sides_has_one_price() {
    let t = locked(New);
    let ustry = &t.w.ustry;
    t.rounds(1, 3 * ONE, 3 * ONE);
    let loop_it = |n| [(SUPPLY_COLLATERAL, ustry, 1_000), (BORROW, ustry, n)];
    // 1,000 x 75% x 90% = 675, whatever the price is.
    assert_eq!(ask(&t, &t.spare, &loop_it(676)), Err(Some(INVALID_HF)));
    assert_eq!(ask(&t, &t.spare, &loop_it(674)), DONE);
    // One more kind of debt has to fit into the rest, at the lowest price.
    let two = [(BORROW, &t.w.usdc, 2)];
    assert_eq!(ask(&t, &t.spare, &two), not_covered());
    assert_eq!(ask(&t, &t.spare, &[(REPAY, ustry, 5)]), DONE);
    assert_eq!(ask(&t, &t.spare, &two), DONE);
}

// ---- 7. and 8. numbers

/// A token with 2 decimals judged by a feed with 7, one with 18 by a feed with 18, and one
/// with 7 by the pool's own feed with 14.
#[test]
fn tokens_and_feeds_with_different_decimals() {
    for lock in [Deployed, New] {
        let t = locked(lock);
        let e = &t.w.e;
        let feeds = [7, 18].map(|decimals| deploy_feed(e, decimals));
        let tokens = [(3, 2), (4, 18)].map(|(index, decimals)| {
            let token = e
                .register_stellar_asset_contract_v2(t.w.admin.clone())
                .address();
            let mut config = reserve_config(index);
            config.decimals = decimals;
            config.supply_cap = i128::MAX;
            t.door.give_back(&t.w.admin);
            t.w.pool.queue_set_reserve(&token, &config);
            e.ledger().with_mut(|l| l.timestamp += 7 * 86_400);
            t.pool.set_reserve(&token);
            t.pool.propose_admin(&t.door.address);
            t.door.install();
            token
        });
        let [a, b] = &tokens;
        // A is worth 2 dollars and B half a dollar.
        let round = |of_a: i128| {
            t.rounds(1, ONE, ONE);
            let now = e.ledger().timestamp() - 20;
            for (i, (token, price)) in [(a, of_a), (b, ONE / 2)].into_iter().enumerate() {
                let name = FeedAsset::Stellar(token.clone());
                let own = [price / 10_000_000, price * 10_000][i];
                t.w.feed.set_price(&name, &price, &now);
                t.second.set_price(&name, &price, &now);
                feeds[i].set_price(&name, &own, &now);
            }
        };
        for _ in 0..WINDOW {
            round(2 * ONE);
        }
        if has_price_contract() {
            let oracle = t.pool.get_config().oracle;
            blnt::list(e, &oracle, &t.w.feed.address, &[(a, 20), (b, 20)]);
        }
        t.door.update_pool(&1_000_000, &6, &NORMAL);
        for (token, feed) in tokens.iter().zip(&feeds) {
            t.set_policy(token, &feed.address, true);
            t.door.set_rule(token, &10i128.pow(30), &100);
        }
        let (a1, b1) = (100, 10i128.pow(18)); // one token of each
        let mint = |token, who: &Address, n: &i128| StellarAssetClient::new(e, token).mint(who, n);
        let ask = |who: &Address, list: &[(u32, &Address, i128)]| {
            let mut all = Vec::new(e);
            for (request_type, address, amount) in list {
                all.push_back(pool::Request {
                    request_type: *request_type,
                    address: (*address).clone(),
                    amount: *amount,
                });
            }
            answer(t.door.try_submit(who, who, who, &all))
        };
        let lender = Address::generate(e);
        mint(b, &lender, &(1_000_000 * b1));
        mint(&t.w.usdc, &lender, &(1_000_000 * UNIT));
        assert_eq!(ask(&lender, &[(SUPPLY, b, 1_000_000 * b1)]), DONE);

        // 1,000 A and 100 USTRY are 2,100 dollars, good for 1,417.50. 100 USDC are part of
        // it, which leaves 2,635 B.
        let loan = |n: i128| {
            let who = Address::generate(e);
            mint(a, &who, &(1_000 * a1));
            mint(&t.w.ustry, &who, &(100 * UNIT));
            let list = [
                (SUPPLY_COLLATERAL, a, 1_000 * a1),
                (SUPPLY_COLLATERAL, &t.w.ustry, 100 * UNIT),
                (BORROW, &t.w.usdc, 100 * UNIT),
                (BORROW, b, n),
            ];
            ask(&who, &list)
        };
        assert_eq!(loan(2_634 * b1), DONE);
        assert_eq!(loan(2_636 * b1), Err(Some(INVALID_HF)));
        for _ in 0..1 + has_price_contract() as u32 {
            round(200 * ONE); // A a hundred times too high
        }
        assert_eq!(loan(2_634 * b1), DONE);
        let more = if lock == Deployed {
            DONE
        } else {
            not_covered()
        };
        assert_eq!(loan(2_636 * b1), more);
    }
}

/// The largest numbers that a price can be, for a round. As long as it is there or behind
/// it in the window, nobody gets more than at the true price, and nobody else is stopped.
#[test]
fn absurd_prices_never_count_for_the_borrower() {
    for price in [i128::MAX, i128::MAX / 2, 1 << 100, 1] {
        let t = locked(New);
        let (usdc, ustry, xlm) = (&t.w.usdc, &t.w.ustry, &t.w.xlm);
        t.rounds(1, price, price);
        let against = [(SUPPLY_COLLATERAL, ustry, 1_000), (BORROW, usdc, 676)];
        let of = [(SUPPLY_COLLATERAL, xlm, 1_000), (BORROW, ustry, 676)];
        for seed in [3, 4] {
            let who = account(&t, seed);
            let before = all(&t, &who);
            for list in [&against, &of] {
                assert_ne!(ask(&t, &who, list), DONE, "{price}");
                assert_eq!(all(&t, &who), before);
            }
            t.rounds(1, ONE, ONE);
        }
        let high = price > ONE;
        let got = [
            newcomer(&t, 5, ustry, usdc),
            newcomer(&t, 6, xlm, ustry),
            newcomer(&t, 7, xlm, usdc),
        ];
        let want = if high { [675, 0, 675] } else { [0, 675, 675] };
        assert!((0..3).all(|i| near(got[i], want[i]) || got[i] == want[i]));
        if high {
            // Still with the rule's own number, not a crash.
            let little = [of[0], (BORROW, ustry, 10)];
            assert_eq!(ask(&t, &t.spare, &little), not_covered());
        }
    }
}

// ---- the window

/// A feed that hands out all it has, however few prices it is asked for.
#[contract]
struct Past;

#[contractimpl]
impl Past {
    pub fn set(e: Env, rounds: Vec<PriceData>) {
        e.storage().instance().set(&symbol_short!("all"), &rounds);
    }

    pub fn decimals(_e: Env) -> u32 {
        14
    }

    pub fn resolution(_e: Env) -> u32 {
        ROUND_SECS as u32
    }

    pub fn prices(e: Env, _asset: Asset, _records: u32) -> Option<Vec<PriceData>> {
        e.storage().instance().get(&symbol_short!("all"))
    }
}

/// Behind the lock the judged feed of USTRY is one that says whatever this test wants.
/// Prices with their age in seconds.
fn hand_written(t: &T) -> impl Fn(&[(i128, u64)]) + '_ {
    let e = &t.w.e;
    let past = PastClient::new(e, &e.register(Past, ()));
    let say = move |list: &[(i128, u64)]| {
        let now = e.ledger().timestamp() - 20;
        let mut rounds = Vec::new(e);
        for (price, seconds) in list {
            rounds.push_back(PriceData {
                price: *price,
                timestamp: now - seconds,
            });
        }
        past.set(&rounds);
        t.set_policy(&t.w.ustry, &past.address, true);
    };
    say(&[(ONE, 0)]);
    t.door.set_rule(&t.w.ustry, &CAP, &100);
    say
}

/// A loan at the false price, tried without keeping it.
fn pays(t: &T) -> bool {
    let list = [
        (SUPPLY_COLLATERAL, &t.w.ustry, 100),
        (BORROW, &t.w.usdc, 5_000),
    ];
    let said = ask(t, &t.spare, &list);
    assert!(said != DONE || t.min() == CLOSED);
    let left = [
        (REPAY, &t.w.usdc, 6_000),
        (WITHDRAW_COLLATERAL, &t.w.ustry, 1_000),
    ];
    if said == DONE {
        assert_eq!(ask(t, &t.spare, &left), DONE);
    }
    said == DONE
}

/// A LIMIT. A feed that begins with the lie, for example a new one, or after a long silence.
/// If the policy asks for nine rounds before the newest, the tenth pays, 45 minutes after the
/// first. At 18 it is the 19th, after 90 minutes.
#[test]
fn a_feed_with_nothing_before_the_lie_pays_as_soon_as_the_policy_allows() {
    let t = locked(New);
    let say = hand_written(&t);
    let first = (1..=WINDOW as u64).find(|n| {
        t.rounds(1, BAD, BAD);
        say(&(0..*n).map(|i| (BAD, i * ROUND_SECS)).collect::<List<_>>());
        pays(&t)
    });
    let asked = reference::min_history() as u64;
    std::println!(
        "The policy asks for {asked} earlier prices, false round {} is the first that pays",
        first.unwrap()
    );
    assert_eq!(first, Some(asked + 1));
}

/// What a feed hands out for the last 20 prices if rounds are missing.
#[derive(Clone, Copy, Debug)]
enum Back {
    /// Only what there was in the last 20 periods.
    ByTime,
    /// The last 20 prices, however old.
    ByCount,
    /// Reflector's code: what there was in the last 20 periods, and then one older price that
    /// is at most 255 periods old. So 21 prices if none is missing.
    Reflector,
}

/// A LIMIT. Rounds are missing just before the lie. If the feed looks back by time only, a gap
/// makes the window shorter, down to the number of earlier prices that the policy asks for.
/// With the other two the last true price stays in sight for 20 false rounds, and one more at
/// Reflector, unless the gap there is longer than 255 periods, about 21 hours.
#[test]
fn a_gap_shortens_the_lie_if_the_feed_forgets_what_was_before() {
    for back in [Back::ByTime, Back::ByCount, Back::Reflector] {
        for min_history in [9, 18] {
            for missing in [0, 1, 4, 5, 7, 9, 10, 11, 15, 260] {
                let t = locked(New);
                let say = hand_written(&t);
                let lies = (1..=30u64).find(|lies| {
                    t.rounds(1, BAD, BAD);
                    let price = |i: u64| match i {
                        _ if i < *lies => Some((BAD, i * ROUND_SECS)),
                        _ if i < lies + missing => None,
                        _ => Some((ONE, i * ROUND_SECS)),
                    };
                    let mut list: List<_> = (0..20).filter_map(price).collect();
                    let short = 20 - list.len();
                    let (oldest, more) = match back {
                        Back::ByTime => (20, 0),
                        Back::ByCount => (1_000, short),
                        Back::Reflector => (255, 1),
                    };
                    list.extend((20..=oldest).filter_map(price).take(more));
                    say(&list);
                    let (pool, ustry) = (&t.pool.address, &t.w.ustry);
                    let mut policy = t.engine.policy(pool, ustry).unwrap();
                    policy.min_history = min_history;
                    t.engine.set_policy(pool, ustry, &policy);
                    pays(&t)
                });
                let lies = lies.unwrap();
                std::println!("{back:?}, {min_history} earlier prices asked for, {missing} rounds missing: {lies} false rounds are enough");
                let want = match back {
                    Back::ByCount => 20,
                    Back::Reflector if missing <= 230 => 21,
                    _ => 20u64.saturating_sub(missing).max(min_history as u64 + 1),
                };
                assert_eq!(lies, want);
            }
        }
    }
}

/// A LIMIT. A feed contract that writes its own past needs no time at all: here 20 rounds
/// one second apart. The rule is made for false prices, not for a feed whose code lies.
#[test]
fn a_feed_that_makes_up_its_past_pays_at_once() {
    let t = locked(New);
    let say = hand_written(&t);
    t.rounds(1, BAD, BAD);
    say(&(0..WINDOW as u64).map(|i| (BAD, i)).collect::<List<_>>());
    assert!(pays(&t));
}

/// As in the engine, zero and less are no prices. They neither help nor stop anybody.
#[test]
fn a_price_of_zero_or_less_is_no_price() {
    let t = locked(New);
    let say = hand_written(&t);
    for odd in [0, -1, i128::MIN] {
        t.rounds(1, ONE, ONE);
        let price = |i| if i == 7 { odd } else { ONE };
        let list = (0..WINDOW as u64).map(|i| (price(i), i * ROUND_SECS));
        say(&list.collect::<List<_>>());
        assert_eq!(ask(&t, &t.user, &[(BORROW, &t.w.usdc, 1)]), DONE);
        assert!(!pays(&t));
    }
}

/// A feed whose records say more than the standard asks for. Its newest price is `newest`, the
/// others are 1, and from place `junk` on there is something else than a record.
#[contract]
struct Odd;

#[contracttype]
struct Trades {
    price: i128,
    timestamp: u64,
    trades: u32,
}

#[contractimpl]
impl Odd {
    pub fn __constructor(e: Env, newest: i128, junk: u32) {
        let kept = e.storage().instance();
        kept.set(&symbol_short!("kept"), &(newest, junk));
    }

    pub fn decimals(_e: Env) -> u32 {
        14
    }

    pub fn resolution(_e: Env) -> u32 {
        ROUND_SECS as u32
    }

    pub fn prices(e: Env, _asset: Asset, records: u32) -> Option<Vec<Val>> {
        let kept = e.storage().instance().get(&symbol_short!("kept"));
        let (newest, junk): (i128, u32) = kept.unwrap();
        let mut all = Vec::new(&e);
        for i in 0..records {
            let round = Trades {
                price: if i == 0 { newest } else { ONE },
                timestamp: e.ledger().timestamp() - 20 - i as u64 * ROUND_SECS,
                trades: 1,
            };
            all.push_back(if i < junk {
                round.into_val(&e)
            } else {
                0u32.into_val(&e)
            });
        }
        Some(all)
    }
}

/// More fields are fine, and the prices in such records count. The engine is content with the
/// 18 earlier rounds before junk. The rule isn't: it doesn't go on with a shorter window.
#[test]
fn a_round_that_cannot_be_read_stops_loans() {
    for lock in [Deployed, New] {
        for (newest, junk) in [(ONE, 99u32), (BAD, 99), (ONE, 19), (BAD, 19), (ONE, 0)] {
            let t = locked(lock);
            let (ustry, feed) = (&t.w.ustry, t.w.e.register(Odd, (newest, junk)));
            t.set_policy(ustry, &feed, true);
            t.door.set_rule(ustry, &CAP, &100);
            t.rounds(1, newest, newest);
            let loan = |tokens| {
                let list = [(SUPPLY_COLLATERAL, ustry, 100), (BORROW, &t.w.usdc, tokens)];
                ask(&t, &t.spare, &list)
            };
            let unread = refused(ustry, Why::CannotJudge);
            // What a true price allows, and then what only the false one does.
            let want = match (lock, junk) {
                (_, 0) => [unread.clone(), unread],
                (New, 19) => [unread.clone(), unread],
                (Deployed, _) if newest == BAD => [DONE, DONE],
                (New, _) if newest == BAD => [DONE, not_covered()],
                _ => [DONE, Err(Some(INVALID_HF))],
            };
            let said = [loan(60), loan(5_000)];
            assert_eq!(said, want, "{lock:?}, newest {newest}, junk from {junk} on");
        }
    }
}

/// The insurance fund sells a bad debt while both sources lie about the buyer's collateral.
#[test]
fn a_bad_debt_is_not_taken_over_at_a_false_price() {
    for lock in [Deployed, New] {
        let t = locked(lock);
        let (e, usdc, ustry) = (&t.w.e, &t.w.usdc, &t.w.ustry);
        let (fund, token) = &insurance(&t);
        let assets = [usdc, ustry, &t.w.xlm, token];
        let buyer = Account::new(e, 3, &assets, 1_000 * UNIT);
        t.direct(&buyer, &[(SUPPLY_COLLATERAL, ustry, 100)])
            .unwrap();

        // USTRY really loses 95%. `user` is liquidated, and half of the debt is left over.
        let low = ONE / 20;
        t.rounds(1, low, low);
        let (debt, collateral) = (vec![e, usdc.clone()], vec![e, ustry.clone()]);
        let user = &t.user.address;
        t.pool.new_auction(&0, user, &debt, &collateral, &100);
        t.rounds(5, low, low);
        let whole = [
            (FILL_LIQUIDATION, user, 100),
            (REPAY, usdc, 60),
            (WITHDRAW_COLLATERAL, ustry, 2_000),
        ];
        t.direct(&t.spare, &whole).unwrap();
        let lot = vec![e, token.clone()];
        t.pool.new_auction(&1, fund, &debt, &lot, &100);

        t.rounds(1, 100 * low, 100 * low);
        let before = all(&t, &buyer);
        let said = ask(&t, &buyer, &[(FILL_BAD_DEBT, fund, 100)]);
        if lock == Deployed {
            assert_eq!(said, DONE);
        } else {
            assert_eq!(said, not_covered());
            assert_eq!(all(&t, &buyer), before);
        }
    }
}

/// The owner's policy says how far back it looks. With one earlier round the second false one
/// pays, so the 19 and the 9 of our policy belong to the rule.
#[test]
fn the_window_is_as_long_as_the_policy_says() {
    for (records, min_history) in [(11, 9), (1, 1)] {
        let t = locked(New);
        let (pool, ustry) = (&t.pool.address, &t.w.ustry);
        let mut policy = t.engine.policy(pool, ustry).unwrap();
        (policy.records, policy.min_history) = (records, min_history);
        t.engine.set_policy(pool, ustry, &policy);
        let now = || t.w.e.ledger().timestamp();
        let start = now();
        loop {
            t.rounds(1, BAD, BAD);
            if pays(&t) {
                break;
            }
        }
        assert_eq!((now() - start) / ROUND_SECS, records as u64 + 1);
    }
}

/// After three years a share of a deposit and a share of a debt are worth more than a token.
/// Another count of the same position, in search.rs, finds the limit at the same dollar.
#[test]
fn interest_counts_on_both_sides() {
    let t = locked(New);
    let (usdc, ustry, xlm) = (&t.w.usdc, &t.w.ustry, &t.w.xlm);
    let large = account(&t, 3);
    let lend = [(SUPPLY_COLLATERAL, xlm, 900_000), (BORROW, ustry, 600_000)];
    assert_eq!(ask(&t, &large, &lend), DONE);
    let own = [(SUPPLY_COLLATERAL, ustry, 1_000), (BORROW, usdc, 100)];
    assert_eq!(ask(&t, &t.spare, &own), DONE);
    t.w.e.ledger().with_mut(|l| l.timestamp += 3 * 365 * 86_400);
    t.rounds(WINDOW, ONE, ONE);
    t.rounds(1, ONE * 85 / 100, ONE * 85 / 100);
    t.rounds(1, ONE, ONE);
    let rates = [ustry, usdc].map(|asset| t.pool.get_reserve(asset).data);
    assert!(rates[0].b_rate > RATE * 105 / 100 && rates[1].d_rate > RATE * 102 / 100);
    assert!(most(&t, &t.spare, usdc) > 400);
    let left = left_at_the_worst(&t, &t.spare.address);
    assert!((0..2 * ONE * UNIT).contains(&left), "{left}"); // one more dollar doesn't fit
}

/// A pool that only knows what it was told about each asset.
#[contract]
struct Shelf;

#[contractimpl]
impl Shelf {
    pub fn put(e: Env, asset: Address, reserve: pool::Reserve) {
        e.storage().instance().set(&asset, &reserve);
    }

    pub fn get_reserve(e: Env, asset: Address) -> pool::Reserve {
        e.storage().instance().get(&asset).unwrap()
    }
}

/// 170 real requests from three pools with the 20 prices of their moment, and 12 made-up
/// ones around the last unit of the rounding. Another program found the answers
/// (eval/worst-price). The contract's own functions have to give the same ones.
#[test]
fn real_requests_get_the_answers_of_another_program() {
    let t = setup();
    let e = &t.w.e;
    let quotes = QuotesClient::new(e, &e.register(Quotes, ()));
    quotes.set(&true, &14, &Map::new(e));
    for asset in t.assets() {
        t.set_policy(asset, &quotes.address, true);
        t.door.set_rule(asset, &CAP, &100);
    }
    let shelf = pool::Client::new(e, &e.register(Shelf, ()));
    let put = ShelfClient::new(e, &shelf.address);
    let blank = t.pool.get_reserve(&t.w.usdc);
    let reserves = t.pool.get_reserve_list();

    let text = include_str!("../../../../eval/worst-price/cases.json");
    let cases: List<serde_json::Value> = serde_json::from_str(text).unwrap();
    let big = |v: &serde_json::Value| v.as_str().unwrap().parse::<i128>().unwrap();
    let small = |v: &serde_json::Value| v.as_u64().unwrap() as u32;
    let mut seen = [0; 3];
    for (n, case) in cases.iter().enumerate() {
        let assets = case["assets"].as_array().unwrap();
        let positions = |when: &str| {
            let side = |side: &str| {
                let mut shares = Map::new(e);
                for (i, a) in (0..).zip(assets) {
                    let amount = big(&a[when][side]);
                    if amount != 0 {
                        shares.set(i, amount);
                    }
                }
                shares
            };
            pool::Positions {
                collateral: side("collateral"),
                liabilities: side("debt"),
                supply: Map::new(e),
            }
        };
        let (before, after) = (positions("before"), positions("after"));
        let mut book = Map::new(e);
        for (asset, a) in reserves.iter().zip(assets) {
            let mut r = blank.clone();
            r.data.b_rate = big(&a["b_rate"]);
            r.data.d_rate = big(&a["d_rate"]);
            r.config.c_factor = small(&a["c_factor"]);
            r.config.l_factor = small(&a["l_factor"]);
            put.put(&asset, &r);
            let mut rounds = Vec::new(e);
            for (i, price) in (0..).zip(a["prices"].as_array().unwrap()) {
                rounds.push_back(PriceData {
                    price: big(price),
                    timestamp: e.ledger().timestamp() - i * ROUND_SECS,
                });
            }
            book.set(Asset::Stellar(asset), rounds);
        }
        quotes.set(&true, &14, &book);

        let (counts, covers) = e.as_contract(&t.door.address, || {
            let owed = still_owed(&before.liabilities, &after.liabilities);
            let all = (0..reserves.len()).map(|i| counted(&before, &after, owed, i));
            let (debt, taken) = all.fold((0, 0), |sum, one| (sum.0 + one.0, sum.1 + one.1));
            let mut ranges = Map::new(e);
            for (i, asset) in (0..).zip(reserves.iter()).take(assets.len()) {
                ranges.set(i, price_range(e, &t.pool.address, &asset).unwrap());
            }
            let counts = match (debt, taken) {
                (0, 0) => None,
                (0, _) => Some("withdrawal"),
                _ => Some("loan"),
            };
            (counts, covered(e, &shelf, &reserves, &after, &ranges))
        });
        assert_eq!(counts, case["counts"].as_str(), "case {n}");
        let (i, answer) = match (counts, covers) {
            (None, _) => (0, "not looked at"),
            (_, true) => (1, "passes"),
            (_, false) => (2, "refused"),
        };
        assert_eq!(Some(answer), case["answer"].as_str(), "case {n}");
        seen[i] += 1;
    }
    std::println!("{seen:?} requests not looked at, passed and refused, as in the table");
    assert_eq!(seen, [6, 164, 12]);
}

/// Two prices for one collateral are worst for a loan one way and for the debt the other
/// way. Both assets of a loan count at their own worst price, not at the same moment's.
#[test]
fn each_asset_counts_at_its_own_worst_moment() {
    let t = locked(New);
    let (usdc, ustry, xlm) = (&t.w.usdc, &t.w.ustry, &t.w.xlm);
    publish(&t, 1, [ONE, ONE / 2, ONE], [ONE, ONE / 2, ONE]);
    publish(&t, 1, [ONE, ONE, 2 * ONE], [ONE, ONE, 2 * ONE]);
    publish(&t, 1, [ONE; 3], [ONE; 3]);
    let got = newcomer(&t, 3, ustry, xlm);
    assert!(near(got, 168), "{got}"); // 1,000 x 0.50 x 67.5% / 2
    assert!(near(newcomer(&t, 4, ustry, usdc), 337));
}

/// Collateral that leaves while a debt stays meets the same price check and worst-price
/// rule as a loan. Without a debt it leaves freely, even at a false price.
#[test]
fn collateral_leaves_a_debt_only_at_honest_prices() {
    let t = locked(New);
    let (usdc, ustry) = (&t.w.usdc, &t.w.ustry);
    assert_eq!(ask(&t, &t.user, &[(BORROW, usdc, 500)]), DONE);
    t.rounds(24, ONE, ONE);
    // Honest prices: a small withdrawal that stays covered goes through.
    assert_eq!(ask(&t, &t.user, &[(WITHDRAW_COLLATERAL, ustry, 10)]), DONE);
    assert_eq!(ask(&t, &t.user, &[(REPAY, usdc, 10)]), DONE);
    t.rounds(1, BAD, BAD);
    // False price: refused, and nothing changed.
    let before = all(&t, &t.user);
    let out = [(WITHDRAW_COLLATERAL, ustry, 900)];
    assert_eq!(ask(&t, &t.user, &out), not_covered());
    assert_eq!(all(&t, &t.user), before);
    // No debt: free at the same false price.
    assert_eq!(ask(&t, &t.spare, &[(SUPPLY_COLLATERAL, ustry, 10)]), DONE);
    assert_eq!(ask(&t, &t.spare, &[(WITHDRAW_COLLATERAL, ustry, 10)]), DONE);
    assert_eq!(t.min(), CLOSED);
}

/// `require_all_refs` on: every reference must be fresh and agree with the price, so one
/// that agrees with a false price can't hide one that disagrees. Off: as before.
#[test]
fn require_all_refs_needs_every_reference_fresh_and_in_agreement() {
    let t = locked(New);
    let (e, usdc) = (&t.w.e, &t.w.usdc);
    let policy = t.engine.policy(&t.pool.address, usdc).unwrap();
    let agrees = policy.refs.get(0).unwrap();
    // Two more sources: one that will disagree or agree, one that never answers.
    let (other, mute) = (deploy_feed(e, 14), deploy_feed(e, 14));
    let at = |feed: &ThinMarketOracleClient| RefCfg {
        source: RefSource::Sep40(feed.address.clone(), Name::Stellar(usdc.clone())),
        max_age: 600,
    };
    let (other_ref, silent) = (at(&other), at(&mute));
    let with = |refs: soroban_sdk::Vec<RefCfg>| {
        let mut p = policy.clone();
        p.refs = refs;
        t.engine.set_policy(&t.pool.address, usdc, &p);
    };
    t.rounds(24, ONE, ONE);
    let say = |price: i128| {
        let now = e.ledger().timestamp();
        other.set_price(&FeedAsset::Stellar(usdc.clone()), &price, &now);
    };
    say(2 * ONE); // fresh, and twice the price
    let loan = [(BORROW, usdc, 10)];
    let refused = |why| Ok(Outcome::Refused(usdc.clone(), why));
    with(vec![e, agrees.clone(), other_ref.clone()]);
    assert!(!t.door.require_all_refs());
    // Off, today's behaviour: the agreeing reference is enough, and the loan is paid.
    assert_eq!(ask(&t, &t.user, &loan), DONE, "off: paid as today");
    t.door.set_require_all_refs(&true);
    // On: the disagreeing reference refuses it.
    assert_eq!(ask(&t, &t.user, &loan), refused(Why::Abnormal));
    // On, one reference stale: refused.
    with(vec![e, agrees.clone(), silent]);
    assert_eq!(ask(&t, &t.user, &loan), refused(Why::NoSecondSource));
    // On, a reference exactly its max_age old still counts; one second older is stale.
    let aged = |age: u64| {
        let feed = deploy_feed(e, 14);
        let then = e.ledger().timestamp() - age;
        feed.set_price(&FeedAsset::Stellar(usdc.clone()), &ONE, &then);
        at(&feed)
    };
    with(vec![e, agrees.clone(), aged(600)]);
    assert_eq!(ask(&t, &t.user, &loan), DONE);
    with(vec![e, agrees.clone(), aged(601)]);
    assert_eq!(ask(&t, &t.user, &loan), refused(Why::NoSecondSource));
    // On, all fresh and honest: paid.
    t.rounds(1, ONE, ONE);
    say(ONE);
    with(vec![e, agrees, other_ref]);
    assert_eq!(ask(&t, &t.user, &loan), DONE);
    assert_eq!(t.min(), CLOSED);
}
