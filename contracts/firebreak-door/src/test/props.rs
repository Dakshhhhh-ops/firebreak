//! Properties of the door on random inputs. The ceiling's own code (`count`) runs 2,000 cases by
//! default; the two that drive a whole pool run proptest's default of 256. The property-tests job of
//! .github/workflows/ci.yml runs them with PROPTEST_CASES=100000 (the ceiling) and
//! PROPTEST_CASES=3000 (the pool), and says how long each took.

use super::*;
use firebreak_core::{decide, math::rescale, DecideCfg, Reason, RefPrice, Round};
use proptest::{prelude::*, test_runner::TestRunner};
use soroban_sdk::testutils::EnvTestConfig;
use std::cell::Cell;

fn cases(least: u32) -> ProptestConfig {
    ProptestConfig {
        cases: ProptestConfig::default().cases.max(least),
        // Each test keeps one contract for all its cases, so a smaller case would not mean the same.
        max_shrink_iters: 0,
        ..ProptestConfig::default()
    }
}

/// The real `count`, on its own storage: a payment is refused exactly when what was paid in
/// this clock hour and the one before, with it, is above the cap, and no 60 minutes,
/// wherever they start, see more than the cap. One door and asset for all cases, cleared before each.
#[test]
fn the_ceiling_refuses_exactly_what_would_pass_it() {
    let e = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    e.cost_estimate().budget().reset_unlimited();
    let none = || Address::generate(&e);
    let door = e.register(Door, (none(), none(), none()));
    let asset = none();
    e.ledger().set_timestamp(1_771_700_100);
    let cap = prop_oneof![Just(0i128), 1i128..400, Just(i128::MAX / 2)];
    let wait = prop_oneof![0u64..120, 3_500u64..3_700, 7_100u64..7_300, 0u64..20_000];
    let steps = prop::collection::vec((wait, 0i128..150), 1..60);
    let mut runner = TestRunner::new(cases(2_000));
    let result = runner.run(&(cap, steps), |(cap, steps)| {
        // Each case starts with nothing counted.
        e.as_contract(&door, || {
            e.storage().temporary().remove(&Key::Left(asset.clone()))
        });
        let rule = Rule {
            cap,
            max_gap_bps: 100,
            feed_decimals: 14,
        };
        e.as_contract(&door, || {
            e.storage().instance().set(&Key::Rule(asset.clone()), &rule)
        });
        let mut paid: List<(u64, i128)> = List::new();
        for (wait, tokens) in steps {
            e.ledger().with_mut(|l| l.timestamp += wait);
            let at = e.ledger().timestamp();
            let counted: i128 = paid
                .iter()
                .filter(|(t, _)| t / 3600 + 1 >= at / 3600)
                .map(|(_, n)| n)
                .sum();
            let r = e.as_contract(&door, || count(&e, asset.clone(), tokens));
            prop_assert_eq!(r.is_ok(), counted + tokens <= cap, "{} at {}", tokens, at);
            if r.is_ok() {
                paid.push((at, tokens));
            } else {
                prop_assert_eq!(r, Err(Error::OverCeiling));
            }
            for (start, _) in &paid {
                let within = paid
                    .iter()
                    .filter(|(t, _)| (*start..start + 3600).contains(t));
                prop_assert!(within.map(|(_, n)| n).sum::<i128>() <= cap);
            }
        }
        Ok(())
    });
    result.unwrap_or_else(|e| panic!("{e}"));
}

/// Rounds of USTRY at these percentages, on the feed and on the second source, then a wait.
fn weather() -> impl Strategy<Value = (List<(i128, i128)>, u64)> {
    let percent = prop_oneof![
        12 => Just(100i128),
        4 => 95i128..106,
        2 => 80i128..125,
        1 => Just(300),
        1 => Just(30),
    ];
    let rounds = prop::collection::vec((percent.clone(), percent), 0..4);
    (rounds, prop_oneof![9 => Just(0u64), 1 => 0u64..1_500])
}

fn blow(t: &T, (rounds, wait): &(List<(i128, i128)>, u64)) {
    for (feed, second) in rounds {
        t.rounds(1, ONE * feed / 100, ONE * second / 100);
    }
    t.w.e.ledger().with_mut(|l| l.timestamp += wait);
}

/// The frozen rule itself, on the feed and the second source as they are now, read here
/// without the policy engine. What the door asks of it before a loan.
fn rule_passes(t: &T, asset: &Address) -> bool {
    let p = t.engine.policy(&t.pool.address, asset).unwrap();
    let cfg = DecideCfg {
        records: p.records,
        min_history: p.min_history,
        max_dev_bps: p.max_dev_bps,
        max_age: p.max_age,
        resolution: t.w.feed.resolution() as u64,
        ref_max_dev_bps: p.ref_max_dev_bps,
        require_ref: p.require_ref,
    };
    let name = FeedAsset::Stellar(asset.clone());
    let want = p.normal_rounds.max(p.records + 1).min(20);
    let rounds: List<Round> =
        t.w.feed
            .prices(&name, &want)
            .unwrap()
            .iter()
            .map(|r| Round {
                price: r.price,
                ts: r.timestamp,
            })
            .collect();
    let refs: List<RefPrice> = t
        .second
        .lastprice(&name)
        .into_iter()
        .filter_map(|r| {
            let price = rescale(r.price, t.second.decimals(), t.w.feed.decimals())?;
            Some(RefPrice {
                price,
                ts: r.timestamp,
                max_age: 600,
            })
        })
        .collect();
    let v = decide(t.w.e.ledger().timestamp(), &rounds, &refs, &cfg);
    !v.tripped && v.reason == Reason::Ok && v.refs_used > 0
}

fn submit(t: &T, who: &Account, list: &Requests) -> Answer {
    let user = &who.address;
    answer(t.door.try_submit(user, user, user, &t.requests(list)))
}

/// Gives `user` new USDC debt straight at the pool, with the door out of the way for a moment.
fn borrow_past_the_door(t: &T, tokens: i128) {
    t.door.give_back(&t.owner);
    let usdc = &t.w.usdc;
    // The pool itself checks the loan, at Blend's price, which may be one of ours.
    let _ = t.pool.try_submit(
        &t.user.address,
        &t.user.address,
        &t.user.address,
        &t.requests(&[(BORROW, usdc, tokens)]),
    );
    t.pool.propose_admin(&t.door.address);
    t.door.install();
}

/// Through the door, at random prices, true or false: a loan of USDC to `user` goes
/// through only when the frozen rule, read straight from the feeds, passes USTRY (its
/// collateral), and it is refused whenever the rule trips on USTRY.
#[test]
fn a_loan_passes_only_when_the_rule_passes() {
    let t = setup();
    // Thousands of calls in one Env: see `the_state_a_call_reads_stays_flat`.
    t.w.e.cost_estimate().disable_resource_limits();
    t.approve(&t.user);
    t.rounds(reference::min_history() as u32 + 1, ONE, ONE);
    let (paid, refused) = (Cell::new(0), Cell::new(0));
    let mut runner = TestRunner::new(cases(64));
    let result = runner.run(&(weather(), 1i128..20), |(w, tokens)| {
        blow(&t, &w);
        let normal = rule_passes(&t, &t.w.ustry);
        let tripped = t.engine.check(&t.pool.address, &t.w.ustry).tripped;
        let got = submit(&t, &t.user, &[(BORROW, &t.w.usdc, tokens)]);
        if got == DONE {
            paid.set(paid.get() + 1);
            prop_assert!(normal, "a loan passed on a price the rule refuses: {:?}", w);
            let back = [(REPAY, &t.w.usdc, tokens + 1)];
            prop_assert_eq!(submit(&t, &t.user, &back), DONE);
        } else {
            refused.set(refused.get() + 1);
        }
        if tripped {
            prop_assert!(
                matches!(got, Ok(Outcome::Refused(_, Why::Abnormal))),
                "{:?} {:?}",
                got,
                w
            );
        }
        Ok(())
    });
    result.unwrap_or_else(|e| panic!("{e}"));
    let (paid, refused) = (paid.get(), refused.get());
    std::println!("loans: {paid} passed, {refused} refused");
    assert!(paid > 0 && refused > 0); // or this test shows nothing
}

/// Requests that bring money (supply, collateral, repay, delete an auction) are never
/// refused for a price, whatever the prices say; neither is taking money out by somebody
/// without debt. Only the pool's own checks can stop them.
#[test]
fn repaying_and_leaving_never_need_a_price() {
    let t = setup();
    // Thousands of calls in one Env: see `the_state_a_call_reads_stays_flat`.
    t.w.e.cost_estimate().disable_resource_limits();
    for who in [&t.user, &t.spare] {
        t.approve(who);
    }
    let mut runner = TestRunner::new(cases(64));
    let kind = prop::sample::select(std::vec![SUPPLY, SUPPLY_COLLATERAL, REPAY, DELETE_AUCTION]);
    let out = prop::sample::select(std::vec![WITHDRAW, WITHDRAW_COLLATERAL]);
    let brings = prop::collection::vec((kind, 0..3usize, 1..5i128), 1..4);
    let leaves = prop::collection::vec((out, 0..3usize, 1..300i128), 1..3);
    let (done, abnormal) = (Cell::new(0), Cell::new(0));
    let result = runner.run(&(weather(), brings, leaves), |(w, brings, leaves)| {
        blow(&t, &w);
        let assets = t.assets();
        abnormal.set(abnormal.get() + !rule_passes(&t, &t.w.ustry) as u32);
        if t.owes(&t.user) < 50 * UNIT {
            borrow_past_the_door(&t, 100);
        }
        let brings: List<_> = brings
            .iter()
            .map(|(k, a, n)| (*k, assets[*a], *n))
            .collect();
        let leaves: List<_> = leaves
            .iter()
            .map(|(k, a, n)| (*k, assets[*a], *n))
            .collect();
        let debt_before = t.holds(&t.user).0;
        for (who, list) in [(&t.user, &brings), (&t.spare, &brings), (&t.spare, &leaves)] {
            let got = submit(&t, who, list);
            done.set(done.get() + (got == DONE) as u32);
            // Blend's own codes are 1,000 and up; the door's are below 10.
            let pool_said_no = matches!(got, Err(Some(n)) if n >= 1_000) || got == Err(None);
            if list == &brings {
                prop_assert!(
                    got == DONE || pool_said_no,
                    "{:?} for {:?} at {:?}",
                    got,
                    list,
                    w
                );
            } else {
                // Without debt the door hands the call to the pool, and reports a refusal only if
                // the pool refused it too: the same call straight to the pool fails.
                prop_assert_eq!(t.holds(who).0, 0);
                if got != DONE {
                    let me = &who.address;
                    let straight = t.pool.try_submit(me, me, me, &t.requests(list));
                    prop_assert!(straight.is_err(), "{:?} for {:?} at {:?}", got, list, w);
                }
            }
            prop_assert_eq!(t.min(), CLOSED);
        }
        prop_assert!(t.holds(&t.user).0 <= debt_before);
        Ok(())
    });
    result.unwrap_or_else(|e| panic!("{e}"));
    let (done, abnormal) = (done.get(), abnormal.get());
    std::println!("{done} went through, {abnormal} of the cases at a price the rule refuses");
    assert!(done > 0 && abnormal > 0); // or this test shows nothing
}

/// Ledger state, leaving out the auth nonces that `mock_all_auths` adds for every
/// signed call: how many entries, and the largest in bytes.
fn state_size(e: &Env) -> (usize, usize) {
    use soroban_sdk::xdr::{LedgerEntryData, LedgerKey, Limits, WriteXdr};
    let snap = e.to_snapshot();
    let kept = snap
        .ledger
        .ledger_entries
        .iter()
        .filter(|(k, _)| match k.as_ref() {
            LedgerKey::ContractData(d) => {
                !matches!(d.key, soroban_sdk::xdr::ScVal::LedgerKeyNonce(_))
            }
            _ => true,
        });
    let sizes: std::vec::Vec<usize> = kept
        .filter(|(_, (v, _))| !matches!(v.data, LedgerEntryData::ContractCode(_)))
        .map(|(_, (v, _))| v.to_xdr(Limits::none()).unwrap().len())
        .collect();
    (sizes.len(), sizes.into_iter().max().unwrap_or(0))
}

/// The pool's property tests send thousands of calls through one Env, which keeps a
/// nonce entry for every signed call; the memory of each call then grows by about
/// 24 KB a case (3.6 MB at case 0, 38.3 MB at case 1,450), past the 41.9 MB a
/// transaction may use, while what a call reads stays at 27 entries. So those tests
/// lift the limit, and this one fails if the state a call can read ever grows.
#[test]
fn the_state_a_call_reads_stays_flat() {
    let t = setup();
    t.approve(&t.user);
    t.rounds(reference::min_history() as u32 + 1, ONE, ONE);
    let mut at = std::vec::Vec::new();
    for i in 0..=300u32 {
        t.rounds(1, ONE, ONE);
        assert_eq!(submit(&t, &t.user, &[(BORROW, &t.w.usdc, 1)]), DONE);
        let r = t.w.e.cost_estimate().resources();
        assert_eq!(submit(&t, &t.user, &[(REPAY, &t.w.usdc, 2)]), DONE);
        if i == 100 || i == 300 {
            at.push((
                state_size(&t.w.e),
                r.disk_read_entries + r.memory_read_entries,
            ));
        }
    }
    std::println!("case 100 and 300: (entries, largest bytes), entries read: {at:?}");
    assert_eq!(
        at[0], at[1],
        "the ledger state grew between case 100 and case 300"
    );
}

/// With the per-transaction limits on, in a fresh Env: the largest requests the pool
/// tests make (three requests over the three assets, after a full history of rounds)
/// each fit, and the most memory one used is printed against the 41,943,040 bytes.
#[test]
fn the_largest_generated_request_fits_one_transaction() {
    let t = setup();
    for who in [&t.user, &t.spare] {
        t.approve(who);
    }
    t.rounds(reference::min_history() as u32 + 70, ONE, ONE);
    let (usdc, ustry, xlm) = (&t.w.usdc, &t.w.ustry, &t.w.xlm);
    let mut most = 0i64;
    let calls: [(&Account, std::vec::Vec<(u32, &Address, i128)>); 3] = [
        (
            &t.user,
            std::vec![
                (SUPPLY_COLLATERAL, ustry, 4),
                (SUPPLY, xlm, 4),
                (BORROW, usdc, 1)
            ],
        ),
        (
            &t.user,
            std::vec![
                (REPAY, usdc, 2),
                (SUPPLY, usdc, 1),
                (SUPPLY_COLLATERAL, ustry, 1)
            ],
        ),
        (
            &t.spare,
            std::vec![(SUPPLY, xlm, 4), (WITHDRAW, xlm, 1), (WITHDRAW, xlm, 1)],
        ),
    ];
    for (who, list) in calls.iter() {
        assert_eq!(submit(&t, who, list), DONE, "{list:?}");
        most = most.max(t.w.e.cost_estimate().resources().mem_bytes);
    }
    std::println!("the most memory one of them used: {most} of 41943040 bytes");
    assert!(most < 41_943_040);
}
