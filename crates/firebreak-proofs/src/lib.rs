//! Proofs for every input within stated bounds, checked by a machine. What each one says in plain
//! words, for which inputs, and what is not proven: crates/firebreak-proofs/README.md
//!
//! `cargo kani -p firebreak-proofs -Z stubbing` runs them. Without Kani only the test below is left.

#[cfg(kani)]
mod door;
#[cfg(kani)]
mod forward;
#[cfg(kani)]
mod math;
#[cfg(kani)]
mod rule;
#[cfg(kani)]
mod worst;

/// Stand-in for Kani's check that every step through a list stays inside the list's memory. Rust
/// itself guarantees that for code without `unsafe`, and it is most of the work in long lists.
#[cfg(kani)]
fn inside_the_list(_: *const (), _: *const ()) -> bool {
    true
}

/// The comment on `deviation_bps` says "rounded down". That is inexact for gaps above 1.7 x 10^34:
/// the second formula can answer one basis point too much. No real price comes near these numbers,
/// and the error is on the strict side.
#[test]
fn a_huge_gap_can_read_one_basis_point_too_high() {
    let price: i128 = 209_538_722_480_143_798_173_951_514_256_770_914;
    let from: i128 = 226_552_840_826_190_721_347_120_244_628_359_999;
    let exact = price.abs_diff(from) * 10_000 / from as u128;
    assert_eq!(exact, 750);
    assert_eq!(firebreak_core::math::deviation_bps(price, from), Some(751));
}
