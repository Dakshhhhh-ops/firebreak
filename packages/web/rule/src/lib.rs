//! `firebreak_core::decide` and `recovered` walked over a price history, for the browser.
//! Same steps as `walk` in crates/backfill; src/lib/rule.test.ts checks both give the same freezes.
#![no_std]

use core::slice::from_raw_parts;
use firebreak_core::{decide, recovered, DecideCfg, RecoveryCfg, Round};

#[repr(C)]
#[derive(Clone, Copy)]
pub struct Tick {
    price: i64,
    ts: u32,
    /// When the ledger that stored the round closed.
    close: u32,
    ledger: u32,
    _pad: u32,
}

#[repr(C)]
pub struct Freeze {
    median: i64,
    /// Index of the round that tripped, and of the round that closed the incident.
    from: u32,
    to: u32,
    dev_bps: u32,
    /// 0 still open when the data ends, 1 recovered, 2 left to the DAO.
    outcome: u32,
}

const MAX_WINDOW: usize = 20;

/// # Safety
/// `ticks` points to `n` ticks and `out` has room for `cap` freezes.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn walk(
    ticks: *const Tick, n: usize, out: *mut Freeze, cap: usize,
    records: u32, min_history: u32, max_dev_bps: u32, max_age: u32, resolution: u32,
    normal_rounds: u32, band_bps: u32, min_hold_ledgers: u32, dao_after_ledgers: u32,
) -> usize {
    let ticks = from_raw_parts(ticks, n);
    let cfg = DecideCfg {
        records, min_history, max_dev_bps,
        max_age: max_age as u64, resolution: resolution as u64,
        ref_max_dev_bps: max_dev_bps, require_ref: false,
    };
    let rec = RecoveryCfg { normal_rounds, band_bps };
    let keep = (records.max(normal_rounds) as usize + 1).min(MAX_WINDOW);
    let mut window = [Round { price: 0, ts: 0 }; MAX_WINDOW];
    let mut count = 0;
    let mut open: Option<(usize, i128, i64, u32)> = None;
    let mut push = |f: Freeze| {
        if count < cap {
            out.add(count).write(f);
            count += 1;
        }
    };
    for (i, t) in ticks.iter().enumerate() {
        let len = keep.min(i + 1);
        for (k, r) in window[..len].iter_mut().enumerate() {
            let t = &ticks[i - k];
            *r = Round { price: t.price as i128, ts: t.ts as u64 };
        }
        let now = t.close as u64;
        if let Some((from, baseline, median, dev_bps)) = open {
            let held = t.ledger.saturating_sub(ticks[from].ledger);
            let outcome = if held >= min_hold_ledgers && recovered(now, &window[..len], &[], baseline, &rec, &cfg) {
                1
            } else if held >= dao_after_ledgers {
                2
            } else {
                continue;
            };
            push(Freeze { median, from: from as u32, to: i as u32, dev_bps, outcome });
            open = None;
        }
        let v = decide(now, &window[..len], &[], &cfg);
        if v.tripped {
            open = Some((i, v.baseline, v.median as i64, v.dev_bps));
        }
    }
    if let Some((from, _, median, dev_bps)) = open {
        push(Freeze { median, from: from as u32, to: n as u32 - 1, dev_bps, outcome: 0 });
    }
    count
}

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}
