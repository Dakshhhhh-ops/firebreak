//! The decision: is this feed abnormal, and is it normal again?

use crate::math::{deviation_bps, median};

/// Most prior rounds the median can use. Reflector returns at most 20 records.
pub const MAX_RECORDS: u32 = 19;
/// Most references read. Extra ones are ignored.
pub const MAX_REFS: u32 = 4;
/// A timestamp further ahead of the ledger than this is junk (for example a
/// feed that reports milliseconds), not a fresh price.
pub const MAX_SKEW_SECS: u64 = 60;

/// One feed record. `ts` is in seconds.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Round {
    pub price: i128,
    pub ts: u64,
}

/// The latest price of one independent reference.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct RefPrice {
    /// Already rescaled to the feed's decimals.
    pub price: i128,
    pub ts: u64,
    /// Seconds after which this reference is ignored.
    pub max_age: u64,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct DecideCfg {
    /// N: prior rounds the median uses, 1..=[`MAX_RECORDS`].
    pub records: u32,
    /// Prior rounds needed before anything can trip.
    pub min_history: u32,
    /// Trips when the newest price is further than this from the median.
    pub max_dev_bps: u32,
    /// Seconds after which the newest round is stale.
    pub max_age: u64,
    /// Seconds between rounds of the feed.
    pub resolution: u64,
    /// A reference disagrees when it is further than this from the price.
    pub ref_max_dev_bps: u32,
    /// Trip only if a fresh reference disagrees with the price.
    pub require_ref: bool,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct RecoveryCfg {
    /// K: newest rounds that must all be back in the band.
    pub normal_rounds: u32,
    /// Allowed distance from the baseline stored at the trip.
    pub band_bps: u32,
}

#[cfg_attr(feature = "contract", soroban_sdk::contracttype)]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Reason {
    Ok = 0,
    /// The newest price is too far from the median of the rounds before it.
    Deviation = 1,
    /// The price fits its own history, but every fresh reference disagrees.
    RefDivergence = 2,
    Stale = 3,
    ShortHistory = 4,
    NoPrice = 5,
    BadData = 6,
}

#[cfg_attr(feature = "contract", soroban_sdk::contracttype)]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Verdict {
    pub tripped: bool,
    pub reason: Reason,
    pub current: i128,
    pub median: i128,
    /// What recovery must return to. The median, unless every fresh reference
    /// disagrees with the median (a poisoned window): then the references' own median.
    pub baseline: i128,
    /// |current - median| in bps of the median.
    pub dev_bps: u32,
    /// Prior rounds the median used.
    pub history: u32,
    /// Fresh references used.
    pub refs_used: u32,
    /// Smallest distance to a fresh reference, in bps of it. 0 if there is none.
    pub ref_dev_bps: u32,
}

fn fresh(now: u64, ts: u64, max_age: u64) -> bool {
    ts <= now.saturating_add(MAX_SKEW_SECS) && ts.saturating_add(max_age) >= now
}

fn usable(now: u64, refs: &[RefPrice]) -> impl Iterator<Item = &RefPrice> {
    refs.iter()
        .take(MAX_REFS as usize)
        .filter(move |r| r.price > 0 && fresh(now, r.ts, r.max_age))
}

/// Judges the newest round against the median of the rounds before it and
/// against the references.
///
/// * The median uses rounds strictly older than the newest one, at most
///   `records` of them, none older than `records + 1` resolutions, so a gap in
///   the feed can't pull in day-old prices. Out-of-order rounds are skipped.
/// * References trip only if every fresh one disagrees, so a single broken
///   reference can't force a freeze.
/// * With `require_ref` a deviation alone never trips.
pub fn decide(
    now: u64,
    rounds_newest_first: &[Round],
    refs: &[RefPrice],
    cfg: &DecideCfg,
) -> Verdict {
    let mut v = Verdict {
        tripped: false,
        reason: Reason::NoPrice,
        current: 0,
        median: 0,
        baseline: 0,
        dev_bps: 0,
        history: 0,
        refs_used: 0,
        ref_dev_bps: 0,
    };
    let Some((cur, older)) = rounds_newest_first.split_first() else {
        return v;
    };
    v.current = cur.price;
    if cur.price <= 0 || cur.ts > now.saturating_add(MAX_SKEW_SECS) {
        v.reason = Reason::BadData;
        return v;
    }
    if !fresh(now, cur.ts, cfg.max_age) {
        v.reason = Reason::Stale;
        return v;
    }

    let records = cfg.records.min(MAX_RECORDS);
    let oldest = cur
        .ts
        .saturating_sub(cfg.resolution.saturating_mul(records as u64 + 1));
    let mut window = [0i128; MAX_RECORDS as usize];
    let mut n = 0;
    let mut last_ts = cur.ts;
    for r in older {
        if n == records as usize {
            break;
        }
        if r.price > 0 && r.ts < last_ts && r.ts >= oldest {
            window[n] = r.price;
            last_ts = r.ts;
            n += 1;
        }
    }
    v.history = n as u32;
    let median_price = match median(&mut window[..n]) {
        Some(m) if v.history >= cfg.min_history => m,
        _ => {
            v.reason = Reason::ShortHistory;
            return v;
        }
    };
    v.median = median_price;
    v.baseline = median_price;
    v.dev_bps = deviation_bps(cur.price, median_price).unwrap_or(0);

    let mut ref_prices = [0i128; MAX_REFS as usize];
    let mut median_agrees = false;
    for r in usable(now, refs) {
        let d = deviation_bps(cur.price, r.price).unwrap_or(u32::MAX);
        if v.refs_used == 0 || d < v.ref_dev_bps {
            v.ref_dev_bps = d;
        }
        median_agrees |= deviation_bps(median_price, r.price) <= Some(cfg.ref_max_dev_bps);
        ref_prices[v.refs_used as usize] = r.price;
        v.refs_used += 1;
    }
    if v.refs_used > 0 && !median_agrees {
        v.baseline = median(&mut ref_prices[..v.refs_used as usize]).unwrap_or(median_price);
    }

    let deviates = v.dev_bps > cfg.max_dev_bps;
    let diverges = v.refs_used > 0 && v.ref_dev_bps > cfg.ref_max_dev_bps;
    v.tripped = diverges || (deviates && !cfg.require_ref);
    v.reason = match (v.tripped, deviates) {
        (false, _) => Reason::Ok,
        (true, true) => Reason::Deviation,
        (true, false) => Reason::RefDivergence,
    };
    v
}

/// Whether an incident with this `baseline` may close. All of these must hold:
///
/// * [`decide`] says `Ok` now. Without this, a window that is still poisoned
///   would let the next caller open a new incident with a poisoned baseline.
/// * The newest `normal_rounds` rounds are in time order, fresh, and within
///   `band_bps` of `baseline`.
/// * Every fresh reference agrees with the newest price, and with
///   `require_ref` at least one is fresh.
pub fn recovered(
    now: u64,
    rounds_newest_first: &[Round],
    refs: &[RefPrice],
    baseline: i128,
    rec: &RecoveryCfg,
    cfg: &DecideCfg,
) -> bool {
    let v = decide(now, rounds_newest_first, refs, cfg);
    let k = rec.normal_rounds as usize;
    if v.reason != Reason::Ok || k == 0 || rounds_newest_first.len() < k {
        return false;
    }
    if cfg.require_ref && v.refs_used == 0 {
        return false;
    }
    let refs_agree =
        usable(now, refs).all(|r| deviation_bps(v.current, r.price) <= Some(cfg.ref_max_dev_bps));
    let mut prev_ts = u64::MAX;
    refs_agree
        && rounds_newest_first[..k].iter().enumerate().all(|(i, r)| {
            // Round i was due i resolutions ago, so it gets that much more age.
            let max_age = cfg
                .max_age
                .saturating_add(cfg.resolution.saturating_mul(i as u64));
            let ordered = r.ts < prev_ts;
            prev_ts = r.ts;
            ordered
                && fresh(now, r.ts, max_age)
                && matches!(deviation_bps(r.price, baseline), Some(d) if d <= rec.band_bps)
        })
}
