//! Rules shared by the contracts, the bot, the backtest and the replay.
//!
//! * [`decide`] and [`recovered`]: when a price feed is abnormal, and when it is
//!   normal again. No `Env`, no floats, no panics.
//! * [`severity`] and [`lane_allows`]: which pool statuses the policy lane may set.
//!
//! Blend v2 pool statuses (blend-contracts-v2 `pool/src/pool/status.rs`):
//! 0 admin active, 1 active, 2 admin on-ice, 3 on-ice, 4 admin frozen,
//! 5 frozen, 6 setup. The numbers do not sort by severity.
#![no_std]

mod decide;
pub mod math;

pub use decide::*;

/// Admin on-ice: borrowing blocked; supply, withdraw and repay open.
pub const LEVEL_ON_ICE: u32 = 2;
/// On-ice. Never set as a freeze: anyone can undo it with `update_status()`.
pub const LEVEL_UNSTABLE: u32 = 3;
/// Admin frozen: supply is blocked too. Only the admin can lift it.
pub const LEVEL_FROZEN: u32 = 4;

/// Severity class of a Blend v2 status: 0 active, 1 on-ice, 2 frozen or setup.
/// `None` for a status Blend v2 does not define.
pub fn severity(status: u32) -> Option<u8> {
    match status {
        0 | 1 => Some(0),
        2 | 3 => Some(1),
        4..=6 => Some(2),
        _ => None,
    }
}

/// Whether the policy lane may move a pool from `current` to `target`.
///
/// The target is 2 or 4 only, and severity never drops. 3 -> 2 and 5 -> 4 keep
/// the severity but make the status sticky. A pool in setup (6) is left alone:
/// it can't be borrowed from, and lifting such a freeze would open a pool the
/// DAO never opened.
pub fn lane_allows(current: u32, target: u32) -> bool {
    match target {
        LEVEL_ON_ICE => matches!(current, 0 | 1 | 3),
        LEVEL_FROZEN => matches!(current, 0..=3 | 5),
        _ => false,
    }
}

#[cfg(test)]
mod test;
