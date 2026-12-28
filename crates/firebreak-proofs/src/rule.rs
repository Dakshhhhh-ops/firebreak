//! The rule that stops borrowing and the rule that allows it again.
//!
//! The price math has its own proofs in math.rs. Here it is replaced by stand-ins that can give
//! any answer the real functions can give, so what holds here holds with the real ones.
//! Each proof works out what the documentation asks for first, and asks the rule afterwards.

// `decide` has a second name because Kani would read `firebreak_core::decide` as a module.
use firebreak_core::{
    decide as the_rule, recovered, DecideCfg, Reason, RecoveryCfg, RefPrice, Round, Verdict,
};

/// The most rounds and second sources the contract takes.
const ROUNDS: usize = 20;
const SOURCES: usize = 4;

fn any_rounds<const N: usize>() -> [Round; N] {
    let mut rounds = [Round { price: 0, ts: 0 }; N];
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
    (ts <= now + 60) & (now <= ts + max_age)
}

/// The distances a proof expects the rule to ask for: price, from where, and any answer at all.
static mut DISTANCES: ([(i128, i128, u32); SOURCES + ROUNDS], usize) =
    ([(0, 0, 0); SOURCES + ROUNDS], 0);

fn expect(price: i128, from: i128) {
    unsafe {
        DISTANCES.0[DISTANCES.1] = (price, from, kani::any());
        DISTANCES.1 += 1;
    }
}

/// Stand-in for `math::deviation_bps`. Only two real prices have a distance, and the same question
/// gets the same answer every time.
fn any_distance(price: i128, from: i128) -> Option<u32> {
    let (table, n) = unsafe { DISTANCES };
    let (mut known, mut answer) = (false, 0);
    for i in 0..n {
        let (p, f, distance) = table[i];
        if !known & (p == price) & (f == from) {
            (known, answer) = (true, distance);
        }
    }
    let real = (price > 0) & (from > 0);
    assert!(!real | known); // the rule asks for nothing else
    real.then_some(answer)
}

/// What `median` says about the history of the price. The rule asks for that first.
static mut MEDIAN: i128 = 0;
/// How many prices the rule handed over for it.
static mut HISTORY: Option<usize> = None;

/// Stand-in for `math::median`: any price above zero.
fn any_median(prices: &mut [i128]) -> Option<i128> {
    let n = prices.len();
    if unsafe { HISTORY }.is_none() {
        unsafe { HISTORY = Some(n) };
        return (n > 0).then_some(unsafe { MEDIAN });
    }
    let i = kani::any_where(|i: &usize| *i < SOURCES);
    assert!((1..=SOURCES).contains(&n) && (i >= n || prices[i] > 0));
    Some(kani::any_where(|m| *m > 0))
}

/// `decide` says "stop" exactly when the owners' limits are broken, and "normal" exactly when the
/// data can be used and they are not.
fn stops_exactly_when_a_limit_is_broken<const N: usize>() {
    let (now, rounds, all_sources, cfg) = (
        kani::any(),
        any_rounds::<N>(),
        any_sources(),
        any_settings(),
    );
    let sources = some(&all_sources);
    let newest = *rounds.first().unwrap_or(&Round { price: 0, ts: 0 });
    let (price, median): (i128, i128) = (newest.price, kani::any_where(|m| *m > 0));
    unsafe { MEDIAN = median };
    expect(price, median);
    for r in &all_sources {
        expect(price, r.price);
        expect(median, r.price);
    }

    let far = |from, limit| any_distance(price, from).is_some_and(|d| d > limit);
    let far_from_history = far(median, cfg.max_dev_bps);
    let (mut fresh, mut disagree) = (0, 0);
    for i in 0..SOURCES {
        let r = all_sources[i];
        if (i < sources.len()) & (r.price > 0) & in_time(now, r.ts, r.max_age as u128) {
            fresh += 1;
            disagree += far(r.price, cfg.ref_max_dev_bps) as u32;
        }
    }
    let every_source_disagrees = fresh > 0 && disagree == fresh;
    let broken = every_source_disagrees || (far_from_history && !cfg.require_ref);
    let good_round = price > 0 && in_time(now, newest.ts, cfg.max_age as u128);

    let v = the_rule(now, &rounds, sources, &cfg);

    let usable = good_round && v.history > 0 && v.history >= cfg.min_history;
    kani::cover!(v.tripped && !far_from_history && fresh == 4);
    kani::cover!(v.tripped && fresh == 0 && v.history as usize + 1 == N);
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
    assert!(prices.len() == n);
    if n > 0 {
        let i: usize = kani::any_where(|i| *i < n);
        assert!(prices[i] == expected[i] && prices[i] > 0);
    }
    kani::assume(false); // what the rule does with the answer is proven above
    None
}

/// The history that judges a price holds only earlier rounds: each with a real price, each older
/// than the one used before it, none too old, and no more than the owners asked for.
fn a_price_is_judged_by_earlier_rounds_only<const N: usize>() {
    let (now, rounds, all_sources, cfg) = (
        kani::any(),
        any_rounds::<N>(),
        any_sources(),
        any_settings(),
    );
    let newest = *rounds.first().unwrap_or(&Round { price: 0, ts: 0 });
    let most = cfg.records.min(19) as usize;
    let oldest = (newest.ts as u128).saturating_sub(cfg.resolution as u128 * (most as u128 + 1));
    let (mut expected, mut n, mut last) = ([0; 19], 0, newest.ts);
    for i in 1..N {
        let r = rounds[i];
        if (r.ts < last) & (r.ts as u128 >= oldest) & (r.price > 0) & (n < most) {
            expected[n] = r.price;
            last = r.ts;
            n += 1;
        }
    }
    unsafe { EXPECTED = (expected, n) };

    let v = the_rule(now, &rounds, some(&all_sources), &cfg);

    // It didn't ask about the history, so the newest round is no price to judge.
    let good_round = newest.price > 0 && in_time(now, newest.ts, cfg.max_age as u128);
    assert!(!good_round && !v.tripped && v.reason != Reason::Ok);
}

/// What the stand-in for `decide` says.
static mut VERDICT: Option<Verdict> = None;

fn any_verdict(_: u64, _: &[Round], _: &[RefPrice], _: &DecideCfg) -> Verdict {
    unsafe { VERDICT }.unwrap()
}

/// A stop ends only if everything the rule asks for is true, and then it does end. `K` is how many
/// good rounds in a row the owners ask for.
fn a_stop_ends_only_when_the_price_is_back<const K: usize>() {
    let (now, all_rounds, all_sources, cfg) = (
        kani::any(),
        any_rounds::<ROUNDS>(),
        any_sources(),
        any_settings(),
    );
    let (rounds, sources) = (some(&all_rounds), some(&all_sources));
    let (price, baseline): (i128, i128) = (all_rounds[0].price, kani::any());
    for r in &all_sources {
        expect(price, r.price);
    }
    for r in &all_rounds[..K] {
        expect(r.price, baseline);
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
        normal_rounds: K as u32,
        band_bps: kani::any(),
    };

    let near = |a, b, limit| any_distance(a, b).is_some_and(|d| d <= limit);
    let mut back = normal && 1 <= K && K <= rounds.len() && (sources_used > 0 || !cfg.require_ref);
    let mut fresh = 0;
    for i in 0..SOURCES {
        let r = all_sources[i];
        if (i < sources.len()) & (r.price > 0) & in_time(now, r.ts, r.max_age as u128) {
            fresh += 1;
            back &= near(price, r.price, cfg.ref_max_dev_bps);
        }
    }
    let mut last = u64::MAX;
    for i in 0..K {
        let r = all_rounds[i];
        let max_age = cfg.max_age as u128 + i as u128 * cfg.resolution as u128;
        back &= (r.ts < last) & in_time(now, r.ts, max_age);
        back &= near(r.price, baseline, rec.band_bps);
        last = r.ts;
    }

    let answer = recovered(now, rounds, sources, baseline, &rec, &cfg);
    kani::cover!(answer && fresh == 4);
    assert!(answer == back);
}

/// The checker is fast only if it knows how long a list is. So each statement is proven once for
/// every number of rounds.
macro_rules! for_every_number_of_rounds {
    ($($rounds:ident $n:literal)*) => {$(
        mod $rounds {
            #[kani::proof]
            #[kani::solver(bitwuzla)]
            #[kani::stub(firebreak_core::math::median, super::any_median)]
            #[kani::stub(firebreak_core::math::deviation_bps, super::any_distance)]
            #[kani::stub(kani::mem::cbmc::same_allocation, crate::inside_the_list)]
            #[kani::unwind(25)]
            fn stops_exactly_when_a_limit_is_broken() {
                super::stops_exactly_when_a_limit_is_broken::<$n>()
            }

            #[kani::proof]
            #[kani::solver(bitwuzla)]
            #[kani::stub(firebreak_core::math::median, super::is_expected)]
            #[kani::stub(kani::mem::cbmc::same_allocation, crate::inside_the_list)]
            #[kani::unwind(21)]
            fn a_price_is_judged_by_earlier_rounds_only() {
                super::a_price_is_judged_by_earlier_rounds_only::<$n>()
            }

            #[kani::proof]
            #[kani::solver(bitwuzla)]
            #[kani::stub(super::the_rule, super::any_verdict)]
            #[kani::stub(firebreak_core::math::deviation_bps, super::any_distance)]
            #[kani::stub(kani::mem::cbmc::same_allocation, crate::inside_the_list)]
            #[kani::unwind(25)]
            fn a_stop_ends_only_when_the_price_is_back() {
                super::a_stop_ends_only_when_the_price_is_back::<$n>()
            }
        }
    )*};
}

for_every_number_of_rounds! {
    rounds_0 0 rounds_1 1 rounds_2 2 rounds_3 3 rounds_4 4 rounds_5 5 rounds_6 6
    rounds_7 7 rounds_8 8 rounds_9 9 rounds_10 10 rounds_11 11 rounds_12 12 rounds_13 13
    rounds_14 14 rounds_15 15 rounds_16 16 rounds_17 17 rounds_18 18 rounds_19 19 rounds_20 20
}
