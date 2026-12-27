//! The price math and the table of allowed pool statuses.

use firebreak_core::{
    lane_allows,
    math::{deviation_bps, median, rescale},
    severity, LEVEL_FROZEN, LEVEL_ON_ICE,
};

#[kani::proof]
fn a_stop_is_never_loosened() {
    let (current, target): (u32, u32) = kani::any();
    let allowed = lane_allows(current, target);
    kani::cover!(allowed && current == 3);
    if allowed {
        assert!(target == LEVEL_ON_ICE || target == LEVEL_FROZEN);
        assert!(severity(target).unwrap() >= severity(current).unwrap());
    }
}

/// More than half of the prices lie in a range, whatever the others are: so does the median.
#[kani::proof]
#[kani::unwind(20)]
fn a_minority_cannot_move_the_median() {
    let mut prices: [i128; 19] = kani::any();
    let n: usize = kani::any_where(|n| (1..=19).contains(n));
    let (low, high): (i128, i128) = kani::any();
    let mut inside = 0;
    for price in &prices[..n] {
        kani::assume(*price > 0);
        inside += (low <= *price && *price <= high) as usize;
    }
    kani::assume(2 * inside > n);
    kani::cover!(n == 19 && inside == 10);
    let m = median(&mut prices[..n]).unwrap();
    assert!(low <= m && m <= high);
}

/// The distance is exact: the whole number of basis points, rounded down.
#[kani::proof]
fn the_distance_is_exact() {
    let (price, from): (i128, i128) = kani::any();
    kani::assume(price > 0 && from > 0);
    let gap = (price - from).abs();
    kani::assume(gap <= i128::MAX / 10_000);
    let bps = deviation_bps(price, from).unwrap();
    kani::assume(bps < u32::MAX);
    kani::cover!(bps == 750);
    let bps = bps as i128;
    assert!(bps * from <= gap * 10_000);
    assert!(gap * 10_000 - bps * from < from);
}

#[kani::proof]
fn the_distance_needs_two_real_prices() {
    let (price, from): (i128, i128) = kani::any();
    let answer = deviation_bps(price, from);
    kani::cover!(answer.is_none());
    assert!(answer.is_some() == (price > 0 && from > 0));
}

#[kani::proof]
#[kani::unwind(8)]
fn rescaling_never_overflows() {
    let (price, from, to): (i128, u32, u32) = kani::any();
    let answer = rescale(price, from, to);
    kani::cover!(answer.is_some() && from > to);
    if from > 38 || to > 38 {
        assert!(answer.is_none());
    }
}
