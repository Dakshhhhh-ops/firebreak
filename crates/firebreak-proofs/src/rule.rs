//! The rule that stops borrowing and the rule that allows it again.
//!
//! The price math has its own proofs in math.rs. Here it is replaced by stand-ins that can give
//! any answer the real functions can give, so what holds here holds with the real ones.
//! Each proof works out what the documentation asks for first, and asks the rule afterwards.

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

/// Not dated more than a minute ahead, and not too old. In 128 bits, so nothing can overflow.
fn in_time(now: u64, ts: u64, max_age: u128) -> bool {
    let (now, ts) = (now as u128, ts as u128);
    ts <= now + 60 && now <= ts + max_age
}

/// The distances a proof expects the rule to ask for: price, from where, and any answer at all.
static mut DISTANCES: [(i128, i128, u32); 24] = [(0, 0, 0); 24];

fn expect(i: usize, price: i128, from: i128) {
    unsafe { DISTANCES[i] = (price, from, kani::any()) };
}

/// Stand-in for `math::deviation_bps`. Only two real prices have a distance, and the same question
/// gets the same answer every time.
fn any_distance(price: i128, from: i128) -> Option<u32> {
    let mut answer = None;
    for i in 0..24 {
        let (p, f, distance) = unsafe { DISTANCES[i] };
        if (p, f) == (price, from) && answer.is_none() {
            answer = Some(distance);
        }
    }
    let real = price > 0 && from > 0;
    assert!(!real || answer.is_some()); // the rule asks for nothing else
    if real {
        answer
    } else {
        None
    }
}

/// What `median` says about the history of the price. The rule asks for that first.
static mut MEDIAN: i128 = 0;
/// How many prices the rule handed over for it.
static mut HISTORY: Option<usize> = None;

/// Stand-in for `math::median`: any price above zero.
fn any_median(prices: &mut [i128]) -> Option<i128> {
    let n = prices.len();
    let i: usize = kani::any_where(|i| *i < 19);
    assert!(n <= 19 && (i >= n || prices[i] > 0)); // what the proof of the real one covers
    let first = unsafe { HISTORY }.is_none();
    if first {
        unsafe { HISTORY = Some(n) };
    }
    if n == 0 {
        None
    } else if first {
        Some(unsafe { MEDIAN })
    } else {
        Some(kani::any_where(|m| *m > 0))
    }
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
    for i in 0..4 {
        expect(1 + i, price, all_sources[i].price);
        expect(5 + i, median, all_sources[i].price);
    }

    let far = |from, limit| any_distance(price, from).is_some_and(|d| d > limit);
    let far_from_history = far(median, cfg.max_dev_bps);
    let (mut fresh, mut disagree) = (0, 0);
    for i in 0..4 {
        let r = all_sources[i];
        if i < sources.len() && r.price > 0 && in_time(now, r.ts, r.max_age as u128) {
            fresh += 1;
            disagree += far(r.price, cfg.ref_max_dev_bps) as u32;
        }
    }
    let every_source_disagrees = fresh > 0 && disagree == fresh;
    let broken = every_source_disagrees || (far_from_history && !cfg.require_ref);
    let good_round =
        !rounds.is_empty() && price > 0 && in_time(now, all_rounds[0].ts, cfg.max_age as u128);

    let v = decide(now, rounds, sources, &cfg);

    let usable = good_round && v.history > 0 && v.history >= cfg.min_history;
    kani::cover!(v.tripped && !far_from_history && fresh == 4);
    kani::cover!(v.tripped && fresh == 0 && v.history == 19);
    kani::cover!(v.reason == Reason::Ok && far_from_history);
    assert!(v.tripped == (usable && broken));
    assert!((v.reason == Reason::Ok) == (usable && !broken));
    assert!(!usable || (v.current == price && v.refs_used == fresh));
    assert!(v.history as usize == unsafe { HISTORY }.unwrap_or(0));
}

/// The history that should judge the newest price, and how many prices that are.
static mut EXPECTED: ([i128; 19], usize) = ([0; 19], 0);

/// Stand-in for `math::median` that looks at what the rule hands over about the history.
fn is_expected(prices: &mut [i128]) -> Option<i128> {
    let (expected, n) = unsafe { EXPECTED };
    kani::cover!(n == 19);
    kani::cover!(n == 3 && expected[0] > expected[1]);
    let i: usize = kani::any_where(|i| *i < 19);
    assert!(prices.len() == n && (i >= n || prices[i] == expected[i]));
    kani::assume(false); // what the rule does with the answer is proven above
    None
}

/// The history that judges a price holds only earlier rounds: each with a real price, each older
/// than the one used before it, none too old, and no more than the owners asked for.
#[kani::proof]
#[kani::stub(firebreak_core::math::median, is_expected)]
#[kani::stub(kani::mem::cbmc::same_allocation, crate::inside_the_list)]
#[kani::unwind(21)]
fn a_price_is_judged_by_earlier_rounds_only() {
    let (now, all_rounds, all_sources, cfg) =
        (kani::any(), any_rounds(), any_sources(), any_settings());
    let rounds = some(&all_rounds);
    let newest = all_rounds[0];
    let most = cfg.records.min(19) as usize;
    let too_old = (most as u128 + 1) * cfg.resolution as u128;
    let (mut expected, mut n, mut last) = ([0; 19], 0, newest.ts);
    for i in 1..ROUNDS {
        let r = all_rounds[i];
        let earlier = i < rounds.len() && r.ts < last && (newest.ts - r.ts) as u128 <= too_old;
        if earlier && r.price > 0 && n < most {
            expected[n] = r.price;
            last = r.ts;
            n += 1;
        }
    }
    unsafe { EXPECTED = (expected, n) };

    let v = decide(now, rounds, some(&all_sources), &cfg);

    // It didn't ask about the history, so the newest round is no price to judge.
    let good_round =
        !rounds.is_empty() && newest.price > 0 && in_time(now, newest.ts, cfg.max_age as u128);
    assert!(!good_round && !v.tripped && v.reason != Reason::Ok);
}

/// What the stand-in for `decide` says.
static mut VERDICT: Option<Verdict> = None;

fn any_verdict(_: u64, _: &[Round], _: &[RefPrice], _: &DecideCfg) -> Verdict {
    unsafe { VERDICT }.unwrap()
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
    let (price, baseline): (i128, i128) = (all_rounds[0].price, kani::any());
    for i in 0..4 {
        expect(i, price, all_sources[i].price);
    }
    for i in 0..ROUNDS {
        expect(4 + i, all_rounds[i].price, baseline);
    }
    // As proven above, "normal" always comes with the newest price, and that is above zero.
    let reason = match kani::any_where(|n| *n < 7u8) {
        0 => Reason::Ok,
        1 => Reason::Deviation,
        2 => Reason::RefDivergence,
        3 => Reason::Stale,
        4 => Reason::ShortHistory,
        5 => Reason::NoPrice,
        _ => Reason::BadData,
    };
    let normal = reason == Reason::Ok;
    kani::assume(!normal || price > 0);
    let sources_used: u32 = kani::any();
    let v = Verdict {
        tripped: kani::any(),
        reason,
        current: price,
        median: kani::any(),
        baseline: kani::any(),
        dev_bps: kani::any(),
        history: kani::any(),
        refs_used: sources_used,
        ref_dev_bps: kani::any(),
    };
    unsafe { VERDICT = Some(v) };
    let rec = RecoveryCfg {
        normal_rounds: kani::any(),
        band_bps: kani::any(),
    };

    let near = |a, b, limit| any_distance(a, b).is_some_and(|d| d <= limit);
    let k = rec.normal_rounds as usize;
    let mut back = normal && 1 <= k && k <= rounds.len() && (sources_used > 0 || !cfg.require_ref);
    let mut fresh = 0;
    for i in 0..4 {
        let r = all_sources[i];
        if i < sources.len() && r.price > 0 && in_time(now, r.ts, r.max_age as u128) {
            fresh += 1;
            back &= near(price, r.price, cfg.ref_max_dev_bps);
        }
    }
    let mut last = u64::MAX;
    for i in 0..ROUNDS {
        let r = all_rounds[i];
        if i < k {
            let max_age = cfg.max_age as u128 + i as u128 * cfg.resolution as u128;
            back &= r.ts < last && in_time(now, r.ts, max_age);
            back &= near(r.price, baseline, rec.band_bps);
            last = r.ts;
        }
    }

    let answer = recovered(now, rounds, sources, baseline, &rec, &cfg);
    kani::cover!(answer && k == ROUNDS && fresh == 4);
    assert!(answer == back);
}
