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

/// Stand-in for the standard library's sort, for prices that are in order already.
fn in_order<T>(_: &mut [T]) {}

/// The median is the middle price, or the middle of the two middle ones, rounded down. So if more
/// than half of the prices lie in a range, it lies there too, however wrong the others are.
#[kani::proof]
#[kani::stub(<[i128]>::sort_unstable, in_order)]
#[kani::unwind(20)]
fn a_minority_cannot_move_the_median() {
    let mut prices: [i128; 19] = kani::any();
    let n: usize = kani::any_where(|n| (1..=19).contains(n));
    let (low, high): (i128, i128) = kani::any();
    let mut inside = 0;
    for i in 0..n {
        kani::assume(prices[i] > 0 && (i == 0 || prices[i - 1] <= prices[i]));
        inside += (low <= prices[i] && prices[i] <= high) as usize;
    }
    let middle = [prices[(n - 1) / 2], prices[n / 2]];
    let m = median(&mut prices[..n]).unwrap();
    kani::cover!(n == 19 && inside == 10);
    kani::cover!(n == 18 && middle[0] < m && m < middle[1]);
    assert!(m as u128 == (middle[0] as u128 + middle[1] as u128) / 2);
    assert!(2 * inside <= n || (low <= m && m <= high));
}

/// The distance is exact: the whole number of basis points, rounded down.
#[kani::proof]
#[kani::solver(cvc5)]
fn the_distance_is_exact() {
    let (price, from): (i128, i128) = kani::any();
    kani::assume(price > 0 && from > 0);
    let gap = (price - from).abs();
    kani::assume(gap <= i128::MAX / 10_000);
    let bps = deviation_bps(price, from).unwrap();
    kani::cover!(price == 107_509 && from == 100_000 && bps == 750);
    if bps == u32::MAX {
        assert!(gap * 10_000 / from >= u32::MAX as i128);
    } else {
        assert!(bps as i128 * from <= gap * 10_000);
        assert!(gap * 10_000 - (bps as i128 * from) < from);
    }
}

/// The exact product, as the number of whole 2^64s and the rest. `b` stays below 2^34.
fn times(a: u128, b: u128) -> (u128, u128) {
    let low = (a & u64::MAX as u128) * b;
    ((a >> 64) * b + (low >> 64), low & u64::MAX as u128)
}

/// For larger gaps the second formula is never too low, and at most one basis point too high.
#[kani::proof]
#[kani::solver(cvc5)]
fn a_huge_distance_is_at_most_one_too_high() {
    let (price, from): (i128, i128) = kani::any();
    kani::assume(price > 0 && from > 0);
    let gap = price.abs_diff(from);
    kani::assume(gap > i128::MAX as u128 / 10_000);
    let bps = deviation_bps(price, from).unwrap();
    kani::cover!(
        price == 209_538_722_480_143_798_173_951_514_256_770_914
            && from == 226_552_840_826_190_721_347_120_244_628_359_999
            && bps == 751
    );
    let (bps, from) = (bps as u128, from as u128);
    assert!(bps == u32::MAX as u128 || times(gap, 10_000) < times(from, bps + 1));
    assert!(bps == 0 || times(from, bps - 1) <= times(gap, 10_000));
}

#[kani::proof]
fn the_distance_needs_two_real_prices() {
    let (price, from): (i128, i128) = kani::any();
    let answer = deviation_bps(price, from);
    kani::cover!(answer.is_none());
    assert!(answer.is_some() == (price > 0 && from > 0));
}

fn power_of_ten(k: u32) -> i128 {
    let mut power = 1;
    for i in 0..38 {
        if i < k {
            power *= 10;
        }
    }
    power
}

/// Changing the number of decimals is exact, rounds toward zero, or gives no answer at all.
#[kani::proof]
#[kani::solver(cvc5)]
#[kani::unwind(39)]
fn changing_decimals_is_exact_or_refused() {
    let (price, from, to): (i128, u32, u32) = kani::any();
    let answer = rescale(price, from, to);
    kani::cover!(price == -39 && from == 8 && to == 7 && answer == Some(-3));
    if from > 38 || to > 38 {
        assert!(answer.is_none());
    } else if to >= from {
        assert!(answer == price.checked_mul(power_of_ten(to - from)));
    } else {
        let unit = power_of_ten(from - to);
        let rest = price - answer.unwrap() * unit;
        assert!(rest.abs() < unit);
        assert!(rest == 0 || (rest > 0) == (price > 0));
    }
}
