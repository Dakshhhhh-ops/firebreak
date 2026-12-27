//! The rule that stops borrowing and the rule that allows it again.

use firebreak_core::{decide, recovered, DecideCfg, Reason, RecoveryCfg, RefPrice, Round, Verdict};

// Kani reads `firebreak_core::decide` as the module of that name.
use firebreak_core::decide as the_rule;

/// Everything the rule is asked about. Every field can hold any value of its type.
pub struct Case {
    pub now: u64,
    rounds: [Round; 20],
    rounds_len: usize,
    refs: [RefPrice; 5],
    refs_len: usize,
    pub cfg: DecideCfg,
}

impl Case {
    pub fn any() -> Self {
        Self {
            now: kani::any(),
            rounds: kani::any::<[(i128, u64); 20]>().map(|(price, ts)| Round { price, ts }),
            rounds_len: kani::any_where(|n| *n <= 20),
            refs: kani::any::<[(i128, u64, u64); 5]>().map(|(price, ts, max_age)| RefPrice {
                price,
                ts,
                max_age,
            }),
            refs_len: kani::any_where(|n| *n <= 5),
            cfg: DecideCfg {
                records: kani::any(),
                min_history: kani::any(),
                max_dev_bps: kani::any(),
                max_age: kani::any(),
                resolution: kani::any(),
                ref_max_dev_bps: kani::any(),
                require_ref: kani::any(),
            },
        }
    }

    pub fn rounds(&self) -> &[Round] {
        &self.rounds[..self.rounds_len]
    }

    pub fn refs(&self) -> &[RefPrice] {
        &self.refs[..self.refs_len]
    }
}

#[kani::proof]
#[kani::unwind(21)]
fn deciding_never_crashes() {
    let c = Case::any();
    let v = decide(c.now, c.rounds(), c.refs(), &c.cfg);
    kani::cover!(v.tripped && v.history == 19 && v.refs_used == 4);
    kani::cover!(v.reason == Reason::Ok);
}

#[kani::proof]
#[kani::unwind(21)]
fn reopening_never_crashes() {
    let c = Case::any();
    let rec = RecoveryCfg {
        normal_rounds: kani::any(),
        band_bps: kani::any(),
    };
    let answer = recovered(c.now, c.rounds(), c.refs(), kani::any(), &rec, &c.cfg);
    kani::cover!(answer && rec.normal_rounds == 20);
}

/// Stand-in for `math::deviation_bps`: any answer at all, but the same question gets the same
/// answer again, and only two real prices get one.
pub fn any_distance(price: i128, from: i128) -> Option<u32> {
    static mut ASKED: [Option<(i128, i128, u32)>; 24] = [None; 24];
    if price <= 0 || from <= 0 {
        return None;
    }
    for i in 0..24 {
        let (p, f, answer) = unsafe { *ASKED[i].get_or_insert((price, from, kani::any())) };
        if (p, f) == (price, from) {
            return Some(answer);
        }
    }
    panic!("more questions than expected")
}

/// What the rule handed to `median` first: the prices that judge the newest one, and how many.
static mut HISTORY: Option<([i128; 19], usize)> = None;

/// Stand-in for `math::median`: any positive price.
fn any_median(prices: &mut [i128]) -> Option<i128> {
    let mut history = ([0; 19], prices.len());
    for (copy, price) in history.0.iter_mut().zip(prices.iter()) {
        *copy = *price;
    }
    unsafe { HISTORY.get_or_insert(history) };
    (!prices.is_empty()).then(|| kani::any_where(|m| *m > 0))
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
#[kani::unwind(25)]
fn stops_exactly_when_a_limit_is_broken() {
    let c = Case::any();
    let v = decide(c.now, c.rounds(), c.refs(), &c.cfg);

    let far = |from, limit| any_distance(v.current, from).is_some_and(|d| d > limit);
    let newest = c.rounds().first();
    let usable = newest.is_some_and(|r| r.price > 0 && in_time(c.now, r.ts, c.cfg.max_age as u128))
        && v.history > 0
        && v.history >= c.cfg.min_history;
    let far_from_history = far(v.median, c.cfg.max_dev_bps);
    let (mut fresh, mut disagree) = (0, 0);
    for r in c.refs().iter().take(4) {
        if r.price > 0 && in_time(c.now, r.ts, r.max_age as u128) {
            fresh += 1;
            disagree += far(r.price, c.cfg.ref_max_dev_bps) as u32;
        }
    }
    let every_reference_disagrees = fresh > 0 && disagree == fresh;
    let stop = usable && (every_reference_disagrees || (far_from_history && !c.cfg.require_ref));

    kani::cover!(v.tripped && !far_from_history && fresh == 4);
    kani::cover!(v.tripped && fresh == 0);
    kani::cover!(v.reason == Reason::Ok && far_from_history);
    assert!(v.tripped == stop);
    assert!((v.reason == Reason::Ok) == (usable && !stop));
    assert!(!usable || Some(v.current) == newest.map(|r| r.price));
}

/// The history that judges a price holds only earlier rounds: each with a real price, each older
/// than the one used before it, none too old, and no more than the owners asked for.
#[kani::proof]
#[kani::stub(firebreak_core::math::median, any_median)]
#[kani::stub(firebreak_core::math::deviation_bps, any_distance)]
#[kani::unwind(25)]
fn a_price_is_judged_by_earlier_rounds_only() {
    let c = Case::any();
    let v = decide(c.now, c.rounds(), c.refs(), &c.cfg);
    let Some((used, n)) = (unsafe { HISTORY }) else {
        return;
    };

    let most = c.cfg.records.min(19) as usize;
    let oldest = (most as u128 + 1) * c.cfg.resolution as u128;
    let newest = c.rounds()[0].ts;
    let mut last = newest;
    let (mut expected, mut k) = ([0; 19], 0);
    for r in &c.rounds()[1..] {
        if k < most && r.price > 0 && r.ts < last && (newest - r.ts) as u128 <= oldest {
            expected[k] = r.price;
            last = r.ts;
            k += 1;
        }
    }
    kani::cover!(n == 19);
    kani::cover!(n == 3 && c.rounds_len == 20);
    assert!(n == k && v.history as usize == k);
    let i: usize = kani::any_where(|i| *i < 19);
    assert!(i >= k || used[i] == expected[i]);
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
#[kani::unwind(25)]
fn a_stop_ends_only_when_the_price_is_back() {
    let c = Case::any();
    let baseline: i128 = kani::any();
    let rec = RecoveryCfg {
        normal_rounds: kani::any(),
        band_bps: kani::any(),
    };
    let answer = recovered(c.now, c.rounds(), c.refs(), baseline, &rec, &c.cfg);
    let v = unsafe { VERDICT }.unwrap();

    let near = |a, b, limit| any_distance(a, b).is_some_and(|d| d <= limit);
    let mut back = v.reason == Reason::Ok
        && (1..=c.rounds_len as u32).contains(&rec.normal_rounds)
        && (v.refs_used > 0 || !c.cfg.require_ref);
    for r in c.refs().iter().take(4) {
        if r.price > 0 && in_time(c.now, r.ts, r.max_age as u128) {
            back &= near(v.current, r.price, c.cfg.ref_max_dev_bps);
        }
    }
    let mut last = u64::MAX;
    for (i, r) in (0..).zip(c.rounds()) {
        if i < rec.normal_rounds {
            let max_age = c.cfg.max_age as u128 + i as u128 * c.cfg.resolution as u128;
            back &= r.ts < last && in_time(c.now, r.ts, max_age);
            back &= near(r.price, baseline, rec.band_bps);
            last = r.ts;
        }
    }
    kani::cover!(answer && rec.normal_rounds == 20 && c.refs_len == 4);
    assert!(answer == back);
}
