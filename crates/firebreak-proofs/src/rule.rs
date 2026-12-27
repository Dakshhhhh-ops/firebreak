//! The rule that stops borrowing and the rule that allows it again.
//!
//! The price math has its own proofs in math.rs. Here it is replaced by stand-ins that can give
//! any answer the real functions can give, so what holds here holds with the real ones.

use firebreak_core::{decide, recovered, DecideCfg, Reason, RecoveryCfg, RefPrice, Round, Verdict};

// Kani reads `firebreak_core::decide` as the module of that name.
use firebreak_core::decide as the_rule;

const ROUNDS: usize = 20;
const SOURCES: usize = 5;

fn any_rounds() -> [Round; ROUNDS] {
    let mut rounds = [Round { price: 0, ts: 0 }; ROUNDS];
    for r in &mut rounds {
        (r.price, r.ts) = kani::any();
    }
    rounds
}

fn any_sources() -> [RefPrice; SOURCES] {
    let mut sources = [RefPrice {
        price: 0,
        ts: 0,
        max_age: 0,
    }; SOURCES];
    for r in &mut sources {
        (r.price, r.ts, r.max_age) = kani::any();
    }
    sources
}

fn any_settings() -> DecideCfg {
    DecideCfg {
        records: kani::any(),
        min_history: kani::any(),
        max_dev_bps: kani::any(),
        max_age: kani::any(),
        resolution: kani::any(),
        ref_max_dev_bps: kani::any(),
        require_ref: kani::any(),
    }
}

/// The first few entries, any number of them.
fn some<T>(all: &[T]) -> &[T] {
    &all[..kani::any_where(|n| *n <= all.len())]
}

/// The distances a proof expects the rule to ask for: price, from where, and any answer at all.
static mut DISTANCES: [(i128, i128, u32); 24] = [(0, 0, 0); 24];

fn expect(i: usize, price: i128, from: i128) {
    unsafe { DISTANCES[i] = (price, from, kani::any()) };
}

/// Stand-in for `math::deviation_bps`. Only two real prices have a distance, and the same question
/// gets the same answer every time.
fn any_distance(price: i128, from: i128) -> Option<u32> {
    if price <= 0 || from <= 0 {
        return None;
    }
    for i in 0..24 {
        let (p, f, distance) = unsafe { DISTANCES[i] };
        if (p, f) == (price, from) {
            return Some(distance);
        }
    }
    panic!("the rule asked for a distance that nobody expected")
}

/// What `median` says about the history of the price. The rule asks for that first.
static mut MEDIAN: i128 = 0;
/// What the rule handed over for it: the prices that judge the newest one, and how many.
static mut HISTORY: Option<([i128; 19], usize)> = None;

/// Stand-in for `math::median`: any price above zero.
fn any_median(prices: &mut [i128]) -> Option<i128> {
    let mut copy = [0; 19];
    for (i, price) in prices.iter().enumerate() {
        assert!(*price > 0); // the proofs of the real one cover up to 19 of these
        copy[i] = *price;
    }
    let answer = match unsafe { HISTORY } {
        None => unsafe { MEDIAN },
        Some(_) => kani::any_where(|m| *m > 0),
    };
    unsafe { HISTORY.get_or_insert((copy, prices.len())) };
    (!prices.is_empty()).then_some(answer)
}

/// Not dated more than a minute ahead, and not too old. In 128 bits, so nothing can overflow.
fn in_time(now: u64, ts: u64, max_age: u128) -> bool {
    let (now, ts) = (now as u128, ts as u128);
    ts <= now + 60 && now <= ts + max_age
}

/// `decide` says "stop" exactly when the owners' limits are broken, and "normal" exactly when the
/// data can be used and they are not.
#[kani::proof]
#[kani::stub(firebreak_core::math::median, any_median)]
#[kani::stub(firebreak_core::math::deviation_bps, any_distance)]
#[kani::stub(kani::mem::cbmc::same_allocation, crate::inside_the_list)]
#[kani::unwind(25)]
fn stops_exactly_when_a_limit_is_broken() {
    let (now, all_rounds, all_sources, cfg) =
        (kani::any(), any_rounds(), any_sources(), any_settings());
    let (rounds, sources) = (some(&all_rounds), some(&all_sources));
    let (price, median): (i128, i128) = (all_rounds[0].price, kani::any_where(|m| *m > 0));
    unsafe { MEDIAN = median };
    expect(0, price, median);
    for (i, r) in all_sources.iter().take(4).enumerate() {
        expect(1 + i, price, r.price);
        expect(5 + i, median, r.price);
    }
    let v = decide(now, rounds, sources, &cfg);

    let far = |from, limit| any_distance(price, from).is_some_and(|d| d > limit);
    let usable = !rounds.is_empty()
        && price > 0
        && in_time(now, rounds[0].ts, cfg.max_age as u128)
        && v.history > 0
        && v.history >= cfg.min_history;
    let far_from_history = far(median, cfg.max_dev_bps);
    let (mut fresh, mut disagree) = (0, 0);
    for r in sources.iter().take(4) {
        if r.price > 0 && in_time(now, r.ts, r.max_age as u128) {
            fresh += 1;
            disagree += far(r.price, cfg.ref_max_dev_bps) as u32;
        }
    }
    let every_source_disagrees = fresh > 0 && disagree == fresh;
    let stop = usable && (every_source_disagrees || (far_from_history && !cfg.require_ref));

    kani::cover!(v.tripped && !far_from_history && fresh == 4);
    kani::cover!(v.tripped && fresh == 0 && v.history == 19);
    kani::cover!(v.reason == Reason::Ok && far_from_history);
    assert!(v.tripped == stop);
    assert!((v.reason == Reason::Ok) == (usable && !stop));
    assert!(!usable || (v.current == price && v.refs_used == fresh));
}

/// The history that judges a price holds only earlier rounds: each with a real price, each older
/// than the one used before it, none too old, and no more than the owners asked for.
#[kani::proof]
#[kani::stub(firebreak_core::math::median, any_median)]
#[kani::stub(firebreak_core::math::deviation_bps, loose_distance)]
#[kani::stub(kani::mem::cbmc::same_allocation, crate::inside_the_list)]
#[kani::unwind(21)]
fn a_price_is_judged_by_earlier_rounds_only() {
    let (all_rounds, all_sources, cfg) = (any_rounds(), any_sources(), any_settings());
    let (rounds, sources) = (some(&all_rounds), some(&all_sources));
    unsafe { MEDIAN = kani::any_where(|m| *m > 0) };
    let v = decide(kani::any(), rounds, sources, &cfg);
    let Some((used, n)) = (unsafe { HISTORY }) else {
        return;
    };

    let most = cfg.records.min(19) as usize;
    let oldest = (most as u128 + 1) * cfg.resolution as u128;
    let newest = rounds[0].ts;
    let mut last = newest;
    let (mut expected, mut k) = ([0; 19], 0);
    for r in &rounds[1..] {
        if k < most && r.price > 0 && r.ts < last && (newest - r.ts) as u128 <= oldest {
            expected[k] = r.price;
            last = r.ts;
            k += 1;
        }
    }
    kani::cover!(n == 19);
    kani::cover!(n == 3 && rounds.len() == ROUNDS);
    assert!(n == k && v.history as usize == k);
    let i: usize = kani::any_where(|i| *i < 19);
    assert!(i >= k || used[i] == expected[i]);
}

/// Stand-in for `math::deviation_bps` where its answers don't matter: anything at all.
fn loose_distance(_: i128, _: i128) -> Option<u32> {
    kani::any()
}

/// What the stand-in for `decide` said.
static mut VERDICT: Option<Verdict> = None;

/// Stand-in for `decide`: any verdict at all, about the newest price. As shown above, only a price
/// above zero is ever called normal.
fn any_verdict(_: u64, rounds: &[Round], _: &[RefPrice], _: &DecideCfg) -> Verdict {
    let v = Verdict {
        tripped: kani::any(),
        reason: match kani::any_where(|n| *n < 7u8) {
            0 => Reason::Ok,
            1 => Reason::Deviation,
            2 => Reason::RefDivergence,
            3 => Reason::Stale,
            4 => Reason::ShortHistory,
            5 => Reason::NoPrice,
            _ => Reason::BadData,
        },
        current: rounds.first().map_or(0, |r| r.price),
        median: kani::any(),
        baseline: kani::any(),
        dev_bps: kani::any(),
        history: kani::any(),
        refs_used: kani::any(),
        ref_dev_bps: kani::any(),
    };
    kani::assume(v.reason != Reason::Ok || v.current > 0);
    unsafe { VERDICT = Some(v) };
    v
}

/// A stop ends only if everything the rule asks for is true, and then it does end.
#[kani::proof]
#[kani::stub(the_rule, any_verdict)]
#[kani::stub(firebreak_core::math::deviation_bps, any_distance)]
#[kani::stub(kani::mem::cbmc::same_allocation, crate::inside_the_list)]
#[kani::unwind(25)]
fn a_stop_ends_only_when_the_price_is_back() {
    let (now, all_rounds, all_sources, cfg) =
        (kani::any(), any_rounds(), any_sources(), any_settings());
    let (rounds, sources) = (some(&all_rounds), some(&all_sources));
    let baseline: i128 = kani::any();
    for (i, r) in all_sources.iter().take(4).enumerate() {
        expect(i, all_rounds[0].price, r.price);
    }
    for (i, r) in all_rounds.iter().enumerate() {
        expect(4 + i, r.price, baseline);
    }
    let rec = RecoveryCfg {
        normal_rounds: kani::any(),
        band_bps: kani::any(),
    };
    let answer = recovered(now, rounds, sources, baseline, &rec, &cfg);
    let v = unsafe { VERDICT }.unwrap();

    let near = |a, b, limit| any_distance(a, b).is_some_and(|d| d <= limit);
    let mut back = v.reason == Reason::Ok
        && (1..=rounds.len() as u32).contains(&rec.normal_rounds)
        && (v.refs_used > 0 || !cfg.require_ref);
    let mut fresh = 0;
    for r in sources.iter().take(4) {
        if r.price > 0 && in_time(now, r.ts, r.max_age as u128) {
            fresh += 1;
            back &= near(v.current, r.price, cfg.ref_max_dev_bps);
        }
    }
    let mut last = u64::MAX;
    for (i, r) in (0..).zip(rounds) {
        if i < rec.normal_rounds {
            let max_age = cfg.max_age as u128 + i as u128 * cfg.resolution as u128;
            back &= r.ts < last && in_time(now, r.ts, max_age);
            back &= near(r.price, baseline, rec.band_bps);
            last = r.ts;
        }
    }
    kani::cover!(answer && rec.normal_rounds as usize == ROUNDS && fresh == 4);
    assert!(answer == back);
}
