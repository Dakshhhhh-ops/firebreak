//! Measurements only. This file goes away.

use crate::rule::*;
use firebreak_core::{decide, math::median, DecideCfg, RefPrice, Round};

fn loose_distance(price: i128, from: i128) -> Option<u32> {
    (price > 0 && from > 0).then(kani::any)
}

fn loose_median(prices: &mut [i128]) -> Option<i128> {
    (!prices.is_empty()).then(|| kani::any_where(|m| *m > 0))
}

fn cfg() -> DecideCfg {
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

fn rounds() -> [Round; 20] {
    let mut rounds = [Round { price: 0, ts: 0 }; 20];
    for r in &mut rounds {
        r.price = kani::any();
        r.ts = kani::any();
    }
    rounds
}

fn refs() -> [RefPrice; 5] {
    let mut refs = [RefPrice {
        price: 0,
        ts: 0,
        max_age: 0,
    }; 5];
    for r in &mut refs {
        r.price = kani::any();
        r.ts = kani::any();
        r.max_age = kani::any();
    }
    refs
}

/// The old way to build the inputs, nothing else.
#[kani::proof]
#[kani::unwind(25)]
fn l1_case() {
    let c = Case::any();
    assert!(c.rounds().len() <= 20);
}

/// The old inputs, loose stand-ins.
#[kani::proof]
#[kani::stub(firebreak_core::math::median, loose_median)]
#[kani::stub(firebreak_core::math::deviation_bps, loose_distance)]
#[kani::unwind(25)]
fn l2_case_decide() {
    let c = Case::any();
    let v = decide(c.now, c.rounds(), c.refs(), &c.cfg);
    assert!(v.history <= 19);
}

/// Inputs built one by one, any length.
#[kani::proof]
#[kani::stub(firebreak_core::math::median, loose_median)]
#[kani::stub(firebreak_core::math::deviation_bps, loose_distance)]
#[kani::unwind(21)]
fn l3_plain_decide() {
    let (rounds, refs, cfg) = (rounds(), refs(), cfg());
    let n: usize = kani::any_where(|n| *n <= 20);
    let m: usize = kani::any_where(|m| *m <= 5);
    let v = decide(kani::any(), &rounds[..n], &refs[..m], &cfg);
    assert!(v.history <= 19);
}

/// Inputs built one by one, full length.
#[kani::proof]
#[kani::stub(firebreak_core::math::median, loose_median)]
#[kani::stub(firebreak_core::math::deviation_bps, loose_distance)]
#[kani::unwind(21)]
fn l4_full_decide() {
    let (rounds, refs, cfg) = (rounds(), refs(), cfg());
    let v = decide(kani::any(), &rounds, &refs, &cfg);
    assert!(v.history <= 19);
}

/// The same with the memory of earlier answers.
#[kani::proof]
#[kani::stub(firebreak_core::math::median, loose_median)]
#[kani::stub(firebreak_core::math::deviation_bps, any_distance)]
#[kani::unwind(25)]
fn l5_full_decide_memo() {
    let (rounds, refs, cfg) = (rounds(), refs(), cfg());
    let v = decide(kani::any(), &rounds, &refs, &cfg);
    assert!(v.history <= 19);
}

fn majority<const N: usize>() {
    let mut prices: [i128; N] = kani::any();
    let (low, high): (i128, i128) = kani::any();
    let mut inside = 0;
    for price in &prices {
        kani::assume(*price > 0);
        inside += (low <= *price && *price <= high) as usize;
    }
    kani::assume(2 * inside > N);
    kani::cover!(2 * inside == N + 1 || 2 * inside == N + 2);
    let m = median(&mut prices).unwrap();
    assert!(low <= m && m <= high);
}

#[kani::proof]
fn l6_majority_5() {
    majority::<5>();
}

#[kani::proof]
fn l7_majority_9() {
    majority::<9>();
}

#[kani::proof]
fn l8_majority_19() {
    majority::<19>();
}
