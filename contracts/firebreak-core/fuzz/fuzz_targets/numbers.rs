//! The price math with any numbers, against sums that can't overflow.
#![no_main]

use firebreak_core::math::{deviation_bps, median, rescale};
use libfuzzer_sys::fuzz_target;

/// a * b as (high, low) in base 2^64, for a and b that are not negative.
fn times(a: i128, b: u32) -> (u128, u128) {
    let (a, b) = (a as u128, b as u128);
    let low = (a & u64::MAX as u128) * b;
    let high = (a >> 64) * b + (low >> 64);
    (high, low & u64::MAX as u128)
}

fuzz_target!(|input: (i128, i128, u8, u8, Vec<i128>)| {
    let (a, b, from, to, mut list) = input;

    match deviation_bps(a, b) {
        None => assert!(a <= 0 || b <= 0),
        Some(bps) => {
            assert!(a > 0 && b > 0);
            let apart = times(if a > b { a - b } else { b - a }, 10_000);
            // Rounded down: bps * b <= apart < (bps + 1) * b. Above 2^127 / 10,000 it may be a
            // little more than that, and never less.
            if bps < u32::MAX {
                assert!(apart < times(b, bps + 1));
                let exact = (a - b)
                    .checked_abs()
                    .and_then(|d| d.checked_mul(10_000))
                    .is_some();
                assert!(!exact || times(b, bps) <= apart);
            }
        }
    }

    let (from, to) = (from as u32 % 42, to as u32 % 42);
    let scaled = rescale(a, from, to);
    if from > 38 || to > 38 {
        assert_eq!(scaled, None);
    } else if to < from {
        // Toward zero: the rest is smaller than one unit and has the sign of the price.
        let (unit, got) = (10i128.pow(from - to), scaled.unwrap());
        let rest = a - got * unit;
        assert!(rest.abs() < unit && (rest == 0 || (rest < 0) == (a < 0)));
    } else {
        let mut want = Some(a);
        for _ in from..to {
            want = want.and_then(|n| n.checked_mul(10));
        }
        assert_eq!(scaled, want);
    }

    // Prices above zero, as the rule passes them.
    list.retain(|p| *p > 0);
    list.truncate(20);
    let all = list.clone();
    match median(&mut list) {
        None => assert!(all.is_empty()),
        Some(m) => {
            assert!(all.iter().filter(|p| **p < m).count() * 2 <= all.len());
            assert!(all.iter().filter(|p| **p > m).count() * 2 <= all.len());
        }
    }
});
