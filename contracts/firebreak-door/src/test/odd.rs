//! Requests and prices that no sane person sends: any kind, any address, any amount, and price
//! lists in any order, with the same round twice, with prices of zero, below zero or far too
//! large, or with nothing at all. After every call the door has to be closed, a refusal must
//! have moved nothing, and whoever got something with a debt left got it at judged prices.
//!
//! More of them with PROPTEST_CASES=<n>, others with PROPTEST_RNG_SEED=<n>.

use super::{
    compare::{Quotes, QuotesClient},
    *,
};
use firebreak_core::{DecideCfg, RecoveryCfg, RefPrice, Round, Verdict};
use proptest::{prelude::*, test_runner::TestRunner};
use std::cell::RefCell;

#[allow(dead_code)] // the lock never asks whether an incident is over
#[path = "../../../firebreak-core/src/test/program.rs"]
mod program;

/// (price, seconds before now). Newest first, if the list is a sane one.
type Told = List<(i128, i64)>;

#[derive(Clone, Debug)]
enum Op {
    /// What the judged feed and the second source say about USTRY, and the pool's own price.
    Say(Option<Told>, Option<(i128, i64)>, i128),
    /// The caller, who pays, who gets it, a flash loan or none, and up to four requests.
    Ask([usize; 3], Option<(usize, i128)>, List<(u32, usize, i128)>),
}

fn price() -> impl Strategy<Value = i128> {
    prop_oneof![
        8 => (9_900i128..10_100).prop_map(|n| n * ONE / 10_000),
        3 => (1i128..40_000).prop_map(|n| n * ONE / 10_000),
        1 => prop_oneof![Just(0i128), Just(-1), Just(1), Just(i128::MIN), Just(i128::MAX), Just(1 << 100)],
        1 => any::<i128>(),
    ]
}

fn told() -> impl Strategy<Value = Option<Told>> {
    let sane = |all: Told| {
        let rounds = (0i64..).zip(all);
        rounds
            .map(|(i, (p, off))| (p, 20 + i * 300 + off))
            .collect()
    };
    let steady = (9_900i128..10_100).prop_map(|n| n * ONE / 10_000);
    let off = || prop_oneof![30 => Just(0i64), 1 => -700i64..700];
    prop_oneof![
        1 => Just(None),
        // A steady feed with one or two strange rounds.
        8 => (
            prop::collection::vec((steady, Just(0i64)), 10..22),
            prop::collection::vec((0usize..22, price(), off()), 0..3),
        ).prop_map(move |(mut all, odd)| {
            for (i, price, off) in odd {
                let n = all.len();
                all[i % n] = (price, off);
            }
            Some(sane(all))
        }),
        3 => prop::collection::vec((price(), off()), 0..22).prop_map(move |all| Some(sane(all))),
        1 => prop::collection::vec((any::<i128>(), any::<i64>()), 0..5).prop_map(Some),
    ]
}

fn ops() -> impl Strategy<Value = Op> {
    let amount = || {
        prop_oneof![
            10 => 1i128..2_000 * UNIT,
            2 => 1i128..200_000 * UNIT,
            1 => prop_oneof![Just(0i128), Just(1), Just(-1), Just(i128::MAX), Just(i128::MIN)],
            1 => any::<i128>(),
        ]
    };
    let kind = prop_oneof![
        3 => Just(SUPPLY_COLLATERAL), 4 => Just(BORROW), 2 => Just(WITHDRAW_COLLATERAL),
        1 => Just(REPAY), 2 => 0u32..12, 1 => any::<u32>(),
    ];
    let address = prop_oneof![20 => 0usize..3, 1 => 3usize..9];
    let list = prop::collection::vec((kind, address, amount()), 0..=4);
    let who = [0usize..3, 0..3, 0..3];
    let last = prop::option::weighted(
        0.95,
        (
            price(),
            prop_oneof![9 => 0i64..500, 1 => -90i64..700, 1 => any::<i64>()],
        ),
    );
    prop_oneof![
        1 => (told(), last, 9_900i128..10_300).prop_map(|(a, b, c)| Op::Say(a, b, c * ONE / 10_000)),
        6 => (who, prop::option::weighted(0.15, (0usize..4, amount())), list)
            .prop_map(|(who, flash, list)| Op::Ask(who, flash, list)),
    ]
}

/// Calls, answers with `Done`, those that took something and left a debt, refusals, errors with
/// a number, and calls that broke off without one.
type Seen = [u64; 6];

fn run(ops: List<Op>) -> Result<Seen, TestCaseError> {
    let t = setup();
    let (e, ustry) = (&t.w.e, &t.w.ustry);
    let [judged, second] = [0; 2].map(|_| QuotesClient::new(e, &e.register(Quotes, ())));
    let people: List<Address> = [t.user.address.clone(), t.spare.address.clone()]
        .into_iter()
        .chain([super::attacks::account(&t, 3).address])
        .collect();
    let elsewhere = [
        &people[1],
        &t.pool.address,
        &t.door.address,
        &judged.address,
        &people[0],
        &t.engine.address,
    ];
    let at = |i: usize| {
        if i < 3 {
            t.assets()[i]
        } else {
            elsewhere[(i - 3) % 6]
        }
    };
    for asset in t.assets() {
        t.w.submit(&t.w.lender, SUPPLY, asset, 100_000).unwrap();
        for who in &people {
            let token = TokenClient::new(e, asset);
            token.approve(who, &t.pool.address, &(CAP * 100), &1_000_000);
        }
    }

    // Time stands still here, so what the sources say is as old as it says.
    let now = e.ledger().timestamp();
    let ts = |ago: i64| (now as i64).saturating_sub(ago).max(0) as u64;
    let say = |source: &QuotesClient, list: &[(i128, i64)]| {
        let mut rounds = Vec::new(e);
        for (price, ago) in list {
            rounds.push_back(PriceData {
                price: *price,
                timestamp: ts(*ago),
            });
        }
        let book = Map::from_array(e, [(Asset::Stellar(ustry.clone()), rounds)]);
        source.set(&true, &14, &book);
    };
    let mut told: Told = (0..20).map(|i| (ONE, 20 + i * 300)).collect();
    let (mut last, mut used) = (Some((ONE, 20)), ONE);
    say(&judged, &told);
    say(&second, last.as_slice());
    let mut policy = t.engine.policy(&t.pool.address, ustry).unwrap();
    policy.feed = judged.address.clone();
    let name = Name::Stellar(ustry.clone());
    policy.refs = vec![
        e,
        RefCfg {
            source: RefSource::Sep40(second.address.clone(), name),
            max_age: 600,
        },
    ];
    t.engine.set_policy(&t.pool.address, ustry, &policy);
    t.door.set_rule(ustry, &CAP, &100);

    // Shares of everybody, and what everybody has.
    let look = || {
        let shares = people.iter().map(|who| {
            let p = t.pool.get_positions(who);
            let of = |m: &Map<u32, i128>| [0, 1, 2].map(|i| m.get(i).unwrap_or(0));
            [of(&p.liabilities), of(&p.collateral), of(&p.supply)]
        });
        let shares: List<_> = shares.collect();
        let has = |who: &Address| t.assets().map(|asset| t.w.balance(who, asset));
        let money: List<_> = people.iter().chain([&t.pool.address]).map(has).collect();
        (shares, money, t.assets().map(|asset| t.door.used(asset)))
    };
    let cfg = DecideCfg {
        records: 19,
        min_history: 9,
        max_dev_bps: 750,
        max_age: 600,
        resolution: 300,
        ref_max_dev_bps: 690,
        require_ref: false,
    };

    let mut said_at = now;
    let mut seen = [0; 6];
    for op in ops {
        let ([from, payer, to], flash, list) = match &op {
            Op::Say(list, price, pools) => {
                told = list.clone().unwrap_or_default();
                (last, used) = (*price, *pools);
                say(&judged, &told);
                say(&second, last.as_slice());
                let feed = FeedAsset::Stellar(ustry.clone());
                said_at += 1; // this feed takes only newer rounds
                t.w.feed.set_price(&feed, &used, &said_at);
                continue;
            }
            Op::Ask(who, flash, list) => (who.map(|i| &people[i]), flash, list),
        };
        let mut requests = Vec::new(e);
        for (request_type, address, amount) in list {
            requests.push_back(pool::Request {
                request_type: *request_type,
                address: at(*address).clone(),
                amount: *amount,
            });
        }
        let before = look();
        let said = match flash {
            Some((asset, amount)) => {
                let loan = pool::FlashLoan {
                    amount: *amount,
                    asset: at(*asset).clone(),
                    contract: t.w.flash_receiver.clone(),
                };
                answer(t.door.try_flash_loan(from, &loan, &requests))
            }
            None => answer(t.door.try_submit(from, payer, to, &requests)),
        };
        seen[0] += 1;
        prop_assert_eq!(t.min(), CLOSED, "{:?}", op);
        let after = look();
        if said != DONE {
            prop_assert_eq!(&before, &after, "{:?} said {:?}", op, said);
            seen[match said {
                Ok(_) => 3,
                Err(Some(_)) => 4,
                Err(None) => 5,
            }] += 1;
            continue;
        }
        seen[1] += 1;
        let i = people.iter().position(|who| who == from).unwrap();
        for other in (0..3).filter(|n| *n != i) {
            let worse = (0..3).any(|a| {
                after.0[other][0][a] > before.0[other][0][a]
                    || after.0[other][1][a] < before.0[other][1][a]
            });
            prop_assert!(!worse, "somebody else's position: {:?}", op);
        }
        let ([owed, had, _], [owes, has, _]) = (before.0[i], after.0[i]);
        let took = (0..3).any(|a| owes[a] > owed[a] || has[a] < had[a]);
        if !took || owes == [0; 3] {
            continue;
        }
        seen[2] += 1;
        // The other two assets are always at their normal price.
        let touches = [owed, had, owes, has].iter().any(|all| all[1] > 0);
        if !touches {
            continue;
        }
        let rounds: List<_> = told
            .iter()
            .take(20)
            .map(|(price, ago)| Round {
                price: *price,
                ts: ts(*ago),
            })
            .collect();
        let refs: List<_> = last
            .iter()
            .map(|(price, ago)| RefPrice {
                price: *price,
                ts: ts(*ago),
                max_age: 600,
            })
            .collect();
        let sane = rounds
            .iter()
            .map(|r| r.price)
            .chain(refs.iter().map(|r| r.price))
            .all(|p| p <= i128::MAX / 10_000);
        if sane {
            let v = program::says(now, &rounds, &refs, &cfg);
            prop_assert!(
                v.reason == Reason::Ok && v.refs_used == 1,
                "{:?} at {:?}, {:?}",
                op,
                told,
                last
            );
        }
        let current = rounds[0].price;
        prop_assert!(
            (used - current).abs() * 10_000 / current <= 100,
            "the pool's price: {:?}",
            op
        );
        if cfg!(feature = "worst-price") {
            // Collateral at the lowest price in the list, debt at the highest, by Blend's factors.
            // Rounded for the borrower, so below zero is a debt that should have been refused.
            let worth: List<_> = (0..3)
                .map(|a| {
                    let r = t.pool.get_reserve(t.assets()[a]).data;
                    let net = has[a] * r.b_rate / RATE * 3 / 4 - owes[a] * r.d_rate / RATE * 10 / 9;
                    let normal = [Round {
                        price: ONE,
                        ts: now,
                    }];
                    let prices = if a == 1 { &rounds[..] } else { &normal[..] };
                    let real = prices.iter().map(|r| r.price).filter(|p| *p > 0);
                    real.map(|p| net.saturating_mul(p)).min().unwrap()
                })
                .collect();
            let sum = worth.iter().fold(0i128, |sum, n| sum.saturating_add(*n));
            prop_assert!(
                sum >= 0,
                "not covered at the worst price: {:?}, {:?}",
                op,
                told
            );
        }
    }
    Ok(seen)
}

#[test]
fn no_strange_request_or_price_gets_past_the_door() {
    if std::env::var_os("FIREBREAK_POOL").is_some() {
        return; // the pool's price is set by hand here, straight at Blend's own pool
    }
    let cases = std::env::var("PROPTEST_CASES").map_or(24, |n| n.parse().unwrap());
    let all = RefCell::new([0; 6]);
    let mut runner = TestRunner::new(ProptestConfig {
        cases,
        ..ProptestConfig::default()
    });
    let result = runner.run(&prop::collection::vec(ops(), 20..80), |ops| {
        let these = run(ops)?;
        let mut all = all.borrow_mut();
        all.iter_mut().zip(these).for_each(|(n, more)| *n += more);
        Ok(())
    });
    result.unwrap_or_else(|e| panic!("{e}"));
    let [calls, done, took, refused, failed, broke] = all.into_inner();
    std::println!(
        "strange calls: {calls}. Done {done}, {took} of them took something and left a debt. \
         Refused {refused}, failed with a number {failed}, broke off without one {broke}"
    );
    assert!(done > 0 && took > 0 && refused > 0 && failed > 0); // or this shows nothing
}
