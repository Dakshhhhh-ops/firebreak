//! Scratch: ways to put one statement to the solver.

use firebreak_core::math::deviation_bps;

const MOST: u128 = u32::MAX as u128;

fn step(fact: bool) {
    assert!(fact);
    kani::assume(fact);
}

fn huge() -> (u128, u128, u128, u128) {
    let (price, from): (i128, i128) = kani::any();
    kani::assume(price > 0 && from > 0);
    let gap = price.abs_diff(from);
    kani::assume(gap > i128::MAX as u128 / 10_000);
    let bps = deviation_bps(price, from).unwrap() as u128;
    (gap, bps, from as u128 / 10_000, from as u128 % 10_000)
}

fn example() -> bool {
    let (price, from) = (
        209_538_722_480_143_798_173_951_514_256_770_914,
        226_552_840_826_190_721_347_120_244_628_359_999,
    );
    deviation_bps(price, from) == Some(751)
}

#[kani::proof]
#[kani::solver(cvc5)]
fn never_too_low() {
    let (gap, bps, tens, rest) = huge();
    kani::cover!(example());
    step(bps == MOST || gap < (bps + 1) * tens.max(1));
    step(bps == MOST || tens > 0);
    let part = (bps + 1) * tens + ((bps + 1) * rest).div_ceil(10_000);
    assert!(bps == MOST || gap < part);
}

#[kani::proof]
#[kani::solver(cvc5)]
fn one_too_high() {
    let (gap, bps, tens, rest) = huge();
    kani::cover!(example());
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

/// The same without steps, but with a cheap example.
#[kani::proof]
#[kani::solver(cvc5)]
fn without_steps() {
    let (gap, bps, tens, rest) = huge();
    kani::cover!(example());
    let part = |bps: u128| bps * tens + (bps * rest).div_ceil(10_000);
    assert!(bps == MOST || gap < part(bps + 1));
    assert!(bps == 0 || part(bps - 1) <= gap);
}
