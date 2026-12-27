//! Scratch: ways to put one statement to the solver.

use firebreak_core::math::{deviation_bps, median};

const MOST: u128 = u32::MAX as u128;

fn step(fact: bool) {
    assert!(fact);
    kani::assume(fact);
}

fn huge_gap(price: i128, from: i128) -> bool {
    price > 0 && from > 0 && price.abs_diff(from) > i128::MAX as u128 / 10_000
}

fn huge() -> (u128, u128, u128, u128) {
    let example = (
        209_538_722_480_143_798_173_951_514_256_770_914,
        226_552_840_826_190_721_347_120_244_628_359_999,
    );
    assert!(huge_gap(example.0, example.1) && deviation_bps(example.0, example.1) == Some(751));
    let (price, from): (i128, i128) = kani::any();
    kani::assume(huge_gap(price, from));
    let bps = deviation_bps(price, from).unwrap() as u128;
    let gap = price.abs_diff(from);
    (gap, bps, from as u128 / 10_000, from as u128 % 10_000)
}

#[kani::proof]
#[kani::solver(cvc5)]
fn never_too_low() {
    let (gap, bps, tens, rest) = huge();
    step(bps == MOST || gap < (bps + 1) * tens.max(1));
    step(bps == MOST || tens > 0);
    let part = (bps + 1) * tens + ((bps + 1) * rest).div_ceil(10_000);
    assert!(bps == MOST || gap < part);
}

#[kani::proof]
#[kani::solver(cvc5)]
fn one_too_high() {
    let (gap, bps, tens, rest) = huge();
    kani::assume(bps > 0);
    let less = bps - 1;
    step(bps * tens <= gap);
    step(less * rest <= less * 10_000);
    let part = (less * rest).div_ceil(10_000);
    step(part <= less);
    step(if tens >= bps {
        less * tens + less <= bps * tens
    } else {
        less * tens + less <= MOST * MOST + MOST
    });
    assert!(less * tens + part <= gap);
}

#[kani::proof]
#[kani::solver(cvc5)]
fn without_steps() {
    let (gap, bps, tens, rest) = huge();
    let part = |bps: u128| bps * tens + (bps * rest).div_ceil(10_000);
    assert!(bps == MOST || gap < part(bps + 1));
    assert!(bps == 0 || part(bps - 1) <= gap);
}

fn in_order<T>(_: &mut [T]) {}

fn majority(prices: &mut [i128], low: i128, high: i128) {
    let n = prices.len();
    let mut inside = 0u8;
    for i in 0..n {
        inside += ((low <= prices[i]) & (prices[i] <= high)) as u8;
    }
    let middle = [prices[(n - 1) / 2], prices[n / 2]];
    let m = median(prices).unwrap();
    assert!(m as u128 == (middle[0] as u128 + middle[1] as u128) / 2);
    assert!(2 * inside <= n as u8 || (low <= m && m <= high));
    kani::cover!(n == 19 && inside == 10);
    kani::cover!(n == 18 && middle[0] < m && m < middle[1]);
}

fn prices() -> [i128; 19] {
    let prices: [i128; 19] = kani::any();
    for i in 0..19 {
        kani::assume((prices[i] > 0) & (i == 0 || prices[i - 1] <= prices[i]));
    }
    prices
}

/// Every length by itself.
#[kani::proof]
#[kani::stub(<[i128]>::sort_unstable, in_order)]
#[kani::unwind(20)]
fn median_cases() {
    let (mut prices, low, high, len): (_, i128, i128, usize) =
        (prices(), kani::any(), kani::any(), kani::any());
    for n in 1..20 {
        if n == len {
            majority(&mut prices[..n], low, high);
        }
    }
}

/// Any length, small counters.
#[kani::proof]
#[kani::stub(<[i128]>::sort_unstable, in_order)]
#[kani::unwind(20)]
fn median_small() {
    let (mut prices, low, high): (_, i128, i128) = (prices(), kani::any(), kani::any());
    majority(
        &mut prices[..kani::any_where(|n| (1..20).contains(n))],
        low,
        high,
    );
}
