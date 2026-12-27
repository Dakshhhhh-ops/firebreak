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

/// For larger gaps the second formula is never too low, and at most one basis point too high.
///
/// `unit` is one basis point of `from`, rounded down. The first two lines say `gap < (bps + 1) *
/// unit`, so the exact distance is below `bps + 1`. The first and the third together say `(bps - 1)
/// * (unit + 1) < gap`, so the exact distance isn't below `bps - 1`.
#[kani::proof]
#[kani::solver(cvc5)]
fn a_huge_distance_is_at_most_one_too_high() {
    let (price, from): (i128, i128) = kani::any();
    kani::assume(price > 0 && from > 0);
    let (gap, unit) = ((price - from).abs(), from / 10_000);
    kani::assume(gap > i128::MAX / 10_000);
    let bps = deviation_bps(price, from).unwrap() as i128;
    kani::cover!(price == HUGE.0 && from == HUGE.1 && bps == 751);
    if bps == MOST {
        assert!((MOST - 1) * (unit + 1) <= gap);
    } else {
        assert!(bps * unit <= gap);
        assert!(gap - bps * unit < unit);
        assert!(bps <= unit);
    }
}

/// The largest answer, for this distance and everything above it.
const MOST: i128 = u32::MAX as i128;

/// The two prices of the test in lib.rs.
const HUGE: (i128, i128) = (
    209_538_722_480_143_798_173_951_514_256_770_914,
    226_552_840_826_190_721_347_120_244_628_359_999,
);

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

/// By how many decimals a proof changes the price.
static mut SHIFT: u32 = 0;

/// Stand-in for the standard library's `checked_pow`, which takes many steps.
pub fn power_of_ten(ten: i128, k: u32) -> Option<i128> {
    let shift = unsafe { SHIFT };
    assert!(ten == 10 && k == shift);
    Some(POWERS[shift as usize])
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
#[kani::solver(cvc5)]
#[kani::stub(i128::checked_pow, power_of_ten)]
#[kani::unwind(40)]
fn changing_decimals_is_exact_or_refused() {
    let (price, from, to): (i128, u32, u32) = kani::any();
    assert!((from <= 38 && to <= 38) || rescale(price, from, to).is_none());
    for shift in 0..39 {
        changing_decimals_by(shift);
    }
}

pub fn changing_decimals_by(shift: u32) {
    let (price, few): (i128, u32) = (kani::any(), kani::any_where(|few| *few <= 38 - shift));
    let (many, unit) = (few + shift, POWERS[shift as usize]);
    unsafe { SHIFT = shift };
    assert!(rescale(price, few, many) == price.checked_mul(unit));
    let answer = rescale(price, many, few).unwrap();
    let rest = price - answer * unit;
    kani::cover!(price == -39 && shift == 1 && answer == -3);
    assert!(rest.abs() < unit && (rest == 0 || (rest > 0) == (price > 0)));
}
