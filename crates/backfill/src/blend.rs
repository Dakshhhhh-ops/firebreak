//! Blend's own price check, for comparison: the previous-round rule of blend-capital/oracle-aggregator.
//!
//! Modelled on the WASM YieldBlox runs (fixtures/yieldblox-2026-02/oracle_aggregator.wasm), not on the
//! published source, which as we read it looks back only `max_age` for the older price, while
//! the deployed code found it at every age we tried. crates/replay-lab checks this file against the WASM.
use firebreak_core::Round;

/// YieldBlox's settings for USTRY, CETES and EURC, read from the adapter's instance entry
/// (last changed at ledger 59817248, before the incident). XLM and AQUA have no check at all there.
pub const MAX_AGE: u64 = 900;
pub const MAX_DEV_PCT: i128 = 10;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Refusal {
    /// No price within the age limit, or no older one to compare with.
    NoPrice,
    Deviation,
}

/// The price the pool gets, from the asset's rounds, newest first. Any refusal means the pool gets
/// none, so every action that needs one fails.
pub fn accepted(now: u64, rounds: &[Round]) -> Result<Round, Refusal> {
    let [price, old, ..] = rounds else {
        return Err(Refusal::NoPrice);
    };
    if price.ts + MAX_AGE < now {
        return Err(Refusal::NoPrice);
    }
    if (price.price - old.price).abs() > old.price * MAX_DEV_PCT / 100 {
        return Err(Refusal::Deviation);
    }
    Ok(*price)
}
