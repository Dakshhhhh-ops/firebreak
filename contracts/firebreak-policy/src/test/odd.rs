//! Random settings, and random answers of price sources: rounds in any order, twice, with prices
//! of zero, below zero or far too large, records that are no records, or nothing at all. What the
//! engine makes of them has to be what the rule's second program makes of the same numbers.
//! More of them with PROPTEST_CASES=<n>, others with PROPTEST_RNG_SEED=<n>.

use super::*;
use firebreak_core::{DecideCfg, RefPrice, Round};
use soroban_sdk::testutils::EnvTestConfig;
use std::vec::Vec as List;

#[allow(dead_code)] // the engine's own tests look at the end of incidents
#[path = "../../../firebreak-core/src/test/program.rs"]
mod program;

/// The newest round of an honest feed was published 20 seconds before this.
const NOW: u64 = 1_771_700_000;

/// A price source that hands out what it is told, whatever that is.
#[contract]
pub struct Odd;

#[contractimpl]
impl Odd {
    pub fn say(e: Env, prices: Val, last: Val, decimals: Val, resolution: Val) {
        let all = [prices, last, decimals, resolution];
        for (i, v) in (0u32..).zip(all) {
            e.storage().instance().set(&i, &v);
        }
    }
    pub fn prices(e: Env, _asset: Val, _records: u32) -> Val {
        e.storage().instance().get(&0u32).unwrap()
    }
    pub fn lastprice(e: Env, _asset: Val) -> Val {
        e.storage().instance().get(&1u32).unwrap()
    }
    pub fn decimals(e: Env) -> Val {
        e.storage().instance().get(&2u32).unwrap()
    }
    pub fn resolution(e: Env) -> Val {
        e.storage().instance().get(&3u32).unwrap()
    }
}

/// One record. `None` is something else in its place.
type Record = Option<(i128, u64)>;

fn record(e: &Env, r: &Record) -> Val {
    let Some((price, timestamp)) = r else {
        return 7u32.into_val(e);
    };
    let mut fields = Map::<Symbol, Val>::new(e);
    fields.set(symbol_short!("price"), price.into_val(e));
    fields.set(symbol_short!("timestamp"), timestamp.into_val(e));
    fields.to_val()
}

/// Most often near `one`, so that the limits matter.
fn price(one: i128) -> impl Strategy<Value = i128> {
    prop_oneof![
        12 => (9_600i128..10_400).prop_map(move |n| n * one / 10_000),
        3 => (1i128..30_000).prop_map(move |n| n * one / 10_000),
        1 => prop_oneof![Just(0i128), Just(-1), Just(1), Just(i128::MIN), Just(i128::MAX)],
        1 => any::<i128>(),
    ]
}

fn time() -> impl Strategy<Value = u64> {
    prop_oneof![
        3 => NOW - 700..NOW + 1,
        1 => NOW + 55..NOW + 65,
        1 => NOW - 605..NOW - 595,
        1 => any::<u64>(),
    ]
}

/// A feed's list. The steps back in time are mostly right, sometimes zero or forward.
fn list() -> impl Strategy<Value = Option<List<Record>>> {
    let step = prop_oneof![12 => Just(300i64), 1 => Just(0i64), 1 => -400i64..1_000];
    let round = (price(ONE), step, prop::bool::weighted(0.01));
    let rounds = prop::collection::vec(round, 0..24).prop_map(|all| {
        let mut at = NOW as i64 - 20;
        let next = |(price, step, junk): (i128, i64, bool)| {
            let r = (price, at as u64);
            at -= step;
            (!junk).then_some(r)
        };
        all.into_iter().map(next).collect::<List<Record>>()
    });
    prop_oneof![1 => Just(None), 30 => rounds.prop_map(Some)]
}

/// The last price of a second source, in its own decimals.
fn source() -> impl Strategy<Value = (Record, u32)> {
    let decimals = prop_oneof![6 => Just(14u32), 2 => Just(7u32), 1 => Just(18u32), 1 => 0u32..42];
    decimals.prop_flat_map(|d| {
        let one = 10i128.pow(d.min(30));
        let last = prop::option::weighted(0.95, (price(one), time()));
        (last, Just(d))
    })
}

prop_compose! {
    /// Settings that the engine takes, for the number of second sources that comes with them.
    fn settings()(
        sources in prop::collection::vec(source(), 0..=4),
        (records, history) in (1u32..=19, 0u32..19),
        (max_dev_bps, band) in (1u32..2_000, 0u32..2_000),
        (ref_dev, asks) in (0u32..2_000, any::<bool>()),
        max_age in prop_oneof![Just(600u64), 1u64..1_000],
    ) -> (List<(Record, u32)>, [u32; 5], bool, u64) {
        let band = 1 + band % max_dev_bps;
        // The largest that fits the band. A band of 1 or 2 leaves no room for a second source.
        let most = ((band + 1) * 10_000 / (10_001 + band)).saturating_sub(1);
        let numbers = [records, 1 + history % records, max_dev_bps, band, 1 + ref_dev % most.max(1)];
        let sources = if most == 0 { List::new() } else { sources };
        let asks = asks && !sources.is_empty();
        (sources, numbers, asks, max_age)
    }
}

/// An engine with nothing around it: `check` reads the price sources and nobody else.
fn engine() -> (Env, PolicyEngineClient<'static>) {
    let e = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    e.mock_all_auths();
    e.cost_estimate().budget().reset_unlimited();
    e.ledger().with_mut(|l| l.timestamp = NOW);
    let p = deploy_engine(&e, &Address::generate(&e), &Address::generate(&e));
    (e, p)
}

proptest! {
    #[test]
    fn any_answer_of_a_feed_is_judged_like_the_second_program_says(
        feed in list(), resolution in prop_oneof![9 => Just(300u32), 1 => any::<u32>()],
        (sources, numbers, require_ref, max_age) in settings(),
    ) {
        let (e, p) = engine();
        let [records, min_history, max_dev_bps, band_bps, ref_max_dev_bps] = numbers;
        let odd = || OddClient::new(&e, &e.register(Odd, ()));
        let nothing: Val = ().into_val(&e);

        let judged = odd();
        let rounds = feed.as_ref().map(|all| {
            let mut v = Vec::<Val>::new(&e);
            all.iter().for_each(|r| v.push_back(record(&e, r)));
            v
        });
        judged.say(&rounds.into_val(&e), &nothing, &14u32.into_val(&e), &resolution.into_val(&e));
        let mut refs = Vec::new(&e);
        for (last, decimals) in &sources {
            let second = odd();
            second.say(&nothing, &record(&e, last), &decimals.into_val(&e), &nothing);
            let name = Asset::Other(symbol_short!("ANY"));
            refs.push_back(RefCfg { source: RefSource::Sep40(second.address, name), max_age });
        }
        let (pool, asset) = (Address::generate(&e), Address::generate(&e));
        p.set_policy(&pool, &asset, &Policy {
            feed: judged.address, feed_asset: Asset::Stellar(asset.clone()),
            records, min_history, max_dev_bps, max_age, refs, ref_max_dev_bps, require_ref,
            level: 2, min_hold_ledgers: 1, normal_rounds: 1, band_bps,
        });

        // What is left of the answers: the records before the first that is none, at most 20, and
        // the second prices that can be written with the feed's 14 decimals.
        let told = feed.unwrap_or_default();
        let read = told.iter().map_while(|r| *r).take(20);
        let read: List<_> = read.map(|(price, ts)| Round { price, ts }).collect();
        let refs: List<_> = sources.iter().filter_map(|(last, decimals)| {
            let (price, ts) = (*last)?;
            let price = match *decimals {
                39.. => return None,
                d @ ..=14 => price.checked_mul(10i128.pow(14 - d))?,
                d => price / 10i128.pow(d - 14),
            };
            Some(RefPrice { price, ts, max_age })
        }).collect();
        let cfg = DecideCfg {
            records, min_history, max_dev_bps, max_age,
            resolution: resolution as u64, ref_max_dev_bps, require_ref,
        };

        let got = p.check(&pool, &asset); // it always answers
        prop_assert!(!got.tripped || got.current > 0 && got.history >= min_history);
        let mut all = read.iter().map(|r| r.price).chain(refs.iter().map(|r| r.price));
        if all.all(|p| p <= i128::MAX / 10_000) {
            let v = program::says(NOW, &read, &refs, &cfg);
            let silent = v.reason == Reason::Ok && require_ref && v.refs_used == 0;
            prop_assert_eq!(got, Check {
                tripped: v.tripped, reason: if silent { 7 } else { v.reason as u32 },
                current: v.current, median: v.median, baseline: v.baseline, dev_bps: v.dev_bps,
                history: v.history, refs_used: v.refs_used, ref_dev_bps: v.ref_dev_bps,
            });
        }
    }

    /// The engine takes exactly the settings that docs/SPEC.md allows.
    #[test]
    fn settings_are_taken_or_refused_as_documented(
        [records, min_history, normal_rounds] in [edge(19), edge(19), edge(20)],
        (max_dev_bps, band_bps, ref_max_dev_bps) in (some(750), some(750), some(697)),
        (max_age, min_hold_ledgers, level) in (some(1), some(1), prop_oneof![4 => Just(2u32), 4 => Just(4u32), 1 => 0u32..8, 1 => any::<u32>()]),
        require_ref in prop::bool::weighted(0.3),
        picks in prop_oneof![
            6 => prop::collection::vec((0usize..8, 1u64..3), 0..=2),
            1 => prop::collection::vec((0usize..12, 0u64..9), 0..=6),
        ],
    ) {
        let (e, p) = engine();
        // Number 0 is the judged feed. The first eight are contracts of their own, the others
        // are two of those with another name for the asset, or two feeds of one Chainlink contract.
        let at: List<_> = (0..8).map(|_| Address::generate(&e)).collect();
        let sep40 = |i: usize, name| RefSource::Sep40(at[i].clone(), Asset::Other(name));
        let source = |i: usize| match i {
            0..=7 => sep40(i, symbol_short!("A")),
            8 | 9 => sep40(i - 7, symbol_short!("B")),
            _ => RefSource::Chainlink(at[1].clone(), BytesN::from_array(&e, &[i as u8; 32])),
        };
        let mut refs = Vec::new(&e);
        for (i, max_age) in &picks {
            refs.push_back(RefCfg { source: source(*i), max_age: *max_age });
        }
        let policy = Policy {
            feed: at[0].clone(), feed_asset: Asset::Other(symbol_short!("A")),
            records, min_history, max_dev_bps, max_age: max_age as u64, refs, ref_max_dev_bps,
            require_ref, level, min_hold_ledgers, normal_rounds, band_bps,
        };

        // A contract of the first kind counts once, whatever it is asked for.
        let party = |i: usize| if i == 8 || i == 9 { i - 7 } else { i };
        let parties: std::collections::BTreeSet<_> = picks.iter().map(|(i, _)| party(*i)).collect();
        let widest = (band_bps as u64 + 1) * 10_000 / (10_001 + band_bps as u64);
        let wrong = [
            records == 0 || records > 19,
            min_history == 0 || min_history > records,
            normal_rounds == 0 || normal_rounds > 20,
            max_dev_bps == 0 || ref_max_dev_bps == 0 || max_age == 0 || min_hold_ledgers == 0,
            band_bps == 0 || band_bps > max_dev_bps,
            level != 2 && level != 4,
            picks.len() > 4 || picks.iter().any(|(_, max_age)| *max_age == 0),
            parties.len() != picks.len() || parties.contains(&0),
            !picks.is_empty() && ref_max_dev_bps as u64 + 1 > widest,
            picks.is_empty() && require_ref,
        ];
        let good = !wrong.contains(&true);
        let want = if good { Ok(Ok(())) } else { Err(Ok(Error::InvalidPolicy)) };
        let (pool, asset) = (Address::generate(&e), Address::generate(&e));
        prop_assert_eq!(p.try_set_policy(&pool, &asset, &policy), want);
        prop_assert_eq!(p.policy(&pool, &asset), good.then_some(policy));
    }
}

/// From 1 to `most`, with its neighbours and sometimes anything.
fn edge(most: u32) -> impl Strategy<Value = u32> {
    prop_oneof![30 => 1..=most, 2 => Just(most), 1 => Just(0), 1 => Just(most + 1), 1 => any::<u32>()]
}

/// Often this number or one of its neighbours.
fn some(usual: u32) -> impl Strategy<Value = u32> {
    prop_oneof![20 => Just(usual), 2 => Just(usual + 1), 2 => Just(usual - 1), 3 => 1u32..10_000, 1 => any::<u32>()]
}

/// An incident closes only on a full answer: with the rounds, and with how far apart they are.
#[test]
fn half_an_answer_of_the_feed_closes_no_incident() {
    let t = setup();
    let (e, ustry) = (&t.w.e, &t.w.ustry);
    let now = e.ledger().timestamp();
    let feed = OddClient::new(e, &e.register(Odd, ()));
    let mut p = t.policy(ustry);
    p.feed = feed.address.clone();
    t.p.set_policy(&t.pool, ustry, &p);

    let rounds = |newest: i128| -> Val {
        let mut all = Vec::<Val>::new(e);
        for i in 0..20 {
            let price = if i == 0 { newest } else { ONE };
            all.push_back(record(e, &Some((price, now - 20 * i))));
        }
        all.into_val(e)
    };
    let (nothing, junk): (Val, Val) = (().into_val(e), 7u32.into_val(e));
    let (decimals, apart): (Val, Val) = (14u32.into_val(e), 20u32.into_val(e));
    let say = |prices: &Val, resolution: &Val| feed.say(prices, &nothing, &decimals, resolution);

    say(&rounds(BAD), &apart);
    t.trigger(ustry).unwrap();
    e.ledger()
        .with_mut(|l| l.sequence_number += p.min_hold_ledgers);
    say(&junk, &apart);
    assert_eq!(t.recover(ustry), Err(Error::EvidenceUnusable));
    say(&rounds(ONE), &nothing);
    assert_eq!(t.recover(ustry), Err(Error::EvidenceUnusable));
    say(&rounds(ONE), &apart);
    assert_eq!(t.recover(ustry).unwrap().outcome, Outcome::Recovered);
}
