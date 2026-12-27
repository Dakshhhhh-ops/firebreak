//! The rule that stops borrowing and the rule that allows it again.

use firebreak_core::{decide, recovered, DecideCfg, Reason, RecoveryCfg, RefPrice, Round};

/// Everything the rule is asked about. Every field can hold any value of its type.
struct Case {
    now: u64,
    rounds: [Round; 20],
    rounds_len: usize,
    refs: [RefPrice; 5],
    refs_len: usize,
    cfg: DecideCfg,
}

impl Case {
    fn any() -> Self {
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

    fn rounds(&self) -> &[Round] {
        &self.rounds[..self.rounds_len]
    }

    fn refs(&self) -> &[RefPrice] {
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
fn any_distance(price: i128, from: i128) -> Option<u32> {
    static mut ASKED: [(i128, i128, u32); 10] = [(0, 0, 0); 10];
    static mut N: usize = 0;
    if price <= 0 || from <= 0 {
        return None;
    }
    unsafe {
        for i in 0..10 {
            if i == N {
                ASKED[i] = (price, from, kani::any());
                N += 1;
            }
            if ASKED[i].0 == price && ASKED[i].1 == from {
                return Some(ASKED[i].2);
            }
        }
    }
    panic!("more questions than expected")
}

/// Stand-in for `math::median`: any positive price.
fn any_median(prices: &mut [i128]) -> Option<i128> {
    (!prices.is_empty()).then(|| kani::any_where(|m| *m > 0))
}

/// Not dated more than a minute ahead, and not too old. In 128 bits, so nothing can overflow.
fn in_time(now: u64, ts: u64, max_age: u64) -> bool {
    let (now, ts) = (now as u128, ts as u128);
    ts <= now + 60 && now <= ts + max_age as u128
}

#[kani::proof]
#[kani::stub(firebreak_core::math::median, any_median)]
#[kani::stub(firebreak_core::math::deviation_bps, any_distance)]
#[kani::unwind(21)]
fn stops_exactly_when_the_price_is_over_the_limit() {
    let c = Case::any();
    let v = decide(c.now, c.rounds(), c.refs(), &c.cfg);

    let newest = c.rounds().first();
    let usable = newest.is_some_and(|r| r.price > 0 && in_time(c.now, r.ts, c.cfg.max_age))
        && v.history > 0
        && v.history >= c.cfg.min_history;
    let far = |from, limit| any_distance(v.current, from).is_some_and(|d| d > limit);
    let far_from_history = far(v.median, c.cfg.max_dev_bps);
    let fresh = |r: &&RefPrice| r.price > 0 && in_time(c.now, r.ts, r.max_age);
    let mut seen = 0;
    let mut disagree = 0;
    for r in c.refs().iter().take(4).filter(fresh) {
        seen += 1;
        disagree += far(r.price, c.cfg.ref_max_dev_bps) as u32;
    }
    let stop = usable && (seen > 0 && disagree == seen || far_from_history && !c.cfg.require_ref);

    kani::cover!(v.tripped && !far_from_history);
    kani::cover!(v.tripped && seen == 0);
    kani::cover!(v.reason == Reason::Ok && seen == 4);
    assert!(v.tripped == stop);
    assert!((v.reason == Reason::Ok) == (usable && !stop));
}
