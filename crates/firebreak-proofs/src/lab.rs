//! Measurements only. This file goes away.

use firebreak_core::math::median;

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
fn l5_majority_5() {
    majority::<5>();
}

#[kani::proof]
fn l6_majority_6() {
    majority::<6>();
}

#[kani::proof]
fn l7_majority_7() {
    majority::<7>();
}

#[kani::proof]
fn l9_majority_9() {
    majority::<9>();
}

#[kani::proof]
fn l19_majority_19() {
    majority::<19>();
}
