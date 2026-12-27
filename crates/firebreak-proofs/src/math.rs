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
#[kani::solver(bitwuzla)]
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

const HUGE: u128 = i128::MAX as u128 / 10_000;

/// For larger gaps the second formula is never too low, and at most one basis point too high.
/// One basis point of `from` lies between `from / 10_000` rounded down and rounded up.
#[kani::proof]
#[kani::solver(bitwuzla)]
fn a_huge_distance_is_never_too_low() {
    let (price, from): (i128, i128) = kani::any();
    kani::assume(price > 0 && from > 0 && price.abs_diff(from) > HUGE);
    let (gap, bps) = (price.abs_diff(from), deviation_bps(price, from).unwrap());
    kani::cover!(bps == 751);
    let next = (bps as u128 + 1).checked_mul(from as u128 / 10_000);
    assert!(bps == u32::MAX || next.is_none_or(|next| gap < next));
}

#[kani::proof]
#[kani::solver(bitwuzla)]
fn a_huge_distance_is_at_most_one_too_high() {
    let (price, from): (i128, i128) = kani::any();
    kani::assume(price > 0 && from > 0 && price.abs_diff(from) > HUGE);
    let (gap, bps) = (price.abs_diff(from), deviation_bps(price, from).unwrap());
    kani::cover!(bps == 751);
    let one_less = (bps as u128).saturating_sub(1);
    let least = one_less.checked_mul((from as u128).div_ceil(10_000));
    assert!(least.is_some_and(|least| least <= gap));
}

#[kani::proof]
fn the_distance_needs_two_real_prices() {
    let (price, from): (i128, i128) = kani::any();
    let answer = deviation_bps(price, from);
    kani::cover!(answer.is_none());
    assert!(answer.is_some() == (price > 0 && from > 0));
}

/// 1, 10, 100 and so on, up to 10^38.
const POWERS: [i128; 39] = {
    let mut powers = [1; 39];
    let mut k = 1;
    while k < 39 {
        powers[k] = powers[k - 1] * 10;
        k += 1;
    }
    powers
};

/// Stand-in for the standard library's `checked_pow`, which takes many steps.
fn power_of_ten(ten: i128, k: u32) -> Option<i128> {
    assert!(ten == 10 && k <= 38);
    Some(POWERS[k as usize])
}

#[kani::proof]
#[kani::unwind(40)]
fn the_table_of_powers_is_right() {
    for k in 0..39 {
        assert!(10i128.checked_pow(k) == Some(POWERS[k as usize]));
    }
    kani::cover!();
}

/// Changing the number of decimals is exact, rounds toward zero, or gives no answer at all.
#[kani::proof]
#[kani::solver(bitwuzla)]
#[kani::stub(i128::checked_pow, power_of_ten)]
fn changing_decimals_is_exact_or_refused() {
    let (price, from, to): (i128, u32, u32) = kani::any();
    let answer = rescale(price, from, to);
    kani::cover!(price == -39 && from == 8 && to == 7 && answer == Some(-3));
    if from > 38 || to > 38 {
        assert!(answer.is_none());
    } else if to >= from {
        assert!(answer == price.checked_mul(POWERS[(to - from) as usize]));
    } else {
        let (answer, unit) = (answer.unwrap(), POWERS[(from - to) as usize]);
        assert!(answer.unsigned_abs() == price.unsigned_abs() / unit as u128);
        assert!(answer == 0 || (answer > 0) == (price > 0));
    }
}
