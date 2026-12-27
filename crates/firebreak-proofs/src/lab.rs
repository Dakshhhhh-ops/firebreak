//! Scratch: the same statements, for cvc5 in whole numbers and without examples.

use firebreak_core::math::deviation_bps;

#[kani::proof]
#[kani::solver(cvc5)]
fn one_too_high() {
    let (price, from): (i128, i128) = kani::any();
    kani::assume(price > 0 && from > 0 && price.abs_diff(from) > i128::MAX as u128 / 10_000);
    let (gap, bps) = (price.abs_diff(from), deviation_bps(price, from).unwrap());
    kani::assume(bps > 0);
    let (bps, down) = (bps as u128, from as u128 / 10_000);
    assert!(bps * down <= gap);
    kani::assume(bps * down <= gap);
    if down >= bps {
        assert!((bps - 1) * (down + 1) <= gap);
    } else {
        assert!((bps - 1) * (down + 1) <= u32::MAX as u128 * u32::MAX as u128);
    }
}
