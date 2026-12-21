//! Pure integer math for the price check. No floats, no panics: every
//! operation that can overflow is checked and returns `None`.

/// Largest decimals we rescale to. 10^38 is the largest power of ten that fits in i128.
pub const MAX_DECIMALS: u32 = 38;

/// Median of positive prices. Sorts `xs` in place. Even counts take the
/// floor of the mean of the two middle values (computed without overflow).
pub fn median(xs: &mut [i128]) -> Option<i128> {
    if xs.is_empty() {
        return None;
    }
    xs.sort_unstable();
    let n = xs.len();
    if n % 2 == 1 {
        Some(xs[n / 2])
    } else {
        let (a, b) = (xs[n / 2 - 1], xs[n / 2]);
        // a <= b, so a + (b - a) / 2 cannot overflow for a >= 0.
        Some(a + (b - a) / 2)
    }
}

/// |current - reference| in basis points of `reference`, rounded down.
/// Saturates at u32::MAX. `None` if either price is not positive or the
/// intermediate product overflows i128.
pub fn deviation_bps(current: i128, reference: i128) -> Option<u32> {
    if current <= 0 || reference <= 0 {
        return None;
    }
    let diff = current.checked_sub(reference)?.checked_abs()?;
    let bps = diff.checked_mul(10_000)? / reference;
    Some(u32::try_from(bps).unwrap_or(u32::MAX))
}

/// Rescales `price` from `from` decimals to `to` decimals. Scaling down
/// rounds toward zero. `None` on overflow or decimals above `MAX_DECIMALS`.
pub fn rescale(price: i128, from: u32, to: u32) -> Option<i128> {
    if from > MAX_DECIMALS || to > MAX_DECIMALS {
        return None;
    }
    if to >= from {
        price.checked_mul(10i128.checked_pow(to - from)?)
    } else {
        Some(price / 10i128.checked_pow(from - to)?)
    }
}

/// Deviation between two prices quoted with different decimals: both are
/// brought to the larger decimals first, so no precision is lost.
pub fn deviation_bps_mixed(a: i128, a_dec: u32, b: i128, b_dec: u32) -> Option<u32> {
    let d = a_dec.max(b_dec);
    deviation_bps(rescale(a, a_dec, d)?, rescale(b, b_dec, d)?)
}
