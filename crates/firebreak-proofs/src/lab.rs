//! Scratch: pieces of the hard proofs, to see which one takes long.

use crate::math::{changing_decimals_by, power_of_ten};
use firebreak_core::math::deviation_bps;

const MOST: i128 = u32::MAX as i128;

fn huge() -> (i128, i128, i128) {
    let (price, from): (i128, i128) = kani::any();
    kani::assume(price > 0 && from > 0);
    let gap = (price - from).abs();
    kani::assume(gap > i128::MAX / 10_000);
    let bps = deviation_bps(price, from).unwrap() as i128;
    (gap, from / 10_000, bps)
}

#[kani::proof]
#[kani::solver(cvc5)]
fn huge_most() {
    let (gap, unit, bps) = huge();
    assert!(bps < MOST || (MOST - 1) * (unit + 1) <= gap);
}

#[kani::proof]
#[kani::solver(cvc5)]
fn huge_product() {
    let (gap, unit, bps) = huge();
    kani::assume(bps < MOST);
    assert!(bps * unit <= gap);
    assert!(gap - bps * unit < unit);
}

#[kani::proof]
#[kani::solver(cvc5)]
fn huge_small() {
    let (_, unit, bps) = huge();
    assert!(bps == MOST || bps <= unit);
}

#[kani::proof]
#[kani::solver(bitwuzla)]
fn huge_small_in_bits() {
    let (_, unit, bps) = huge();
    assert!(bps == MOST || bps <= unit);
}

#[kani::proof]
#[kani::solver(cvc5)]
#[kani::stub(i128::checked_pow, power_of_ten)]
fn decimals_nineteen() {
    changing_decimals_by(19);
}

#[kani::proof]
#[kani::solver(bitwuzla)]
#[kani::stub(i128::checked_pow, power_of_ten)]
fn decimals_nineteen_in_bits() {
    changing_decimals_by(19);
}
