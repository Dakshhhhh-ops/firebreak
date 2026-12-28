//! The rule written a second time, from its description and not from its code: with lists
//! instead of loops, in 128 bits so that no time can overflow, and with no care for size or
//! speed. For prices up to 2^127 / 10,000. The fuzz targets use this file as well.

extern crate std;

use super::{DecideCfg, Reason, RecoveryCfg, RefPrice, Round, Verdict};
use std::vec::Vec;

/// Distance in basis points, rounded down. The prices here are small enough to multiply.
fn apart(a: i128, b: i128) -> u32 {
    let bps = (a - b).abs() * 10_000 / b;
    if bps > u32::MAX as i128 {
        u32::MAX
    } else {
        bps as u32
    }
}

fn middle(prices: &[i128]) -> i128 {
    let mut sorted = prices.to_vec();
    sorted.sort();
    let n = sorted.len();
    match n % 2 {
        1 => sorted[n / 2],
        _ => (sorted[n / 2 - 1] + sorted[n / 2]) / 2,
    }
}

fn in_time(now: u64, ts: u64, max_age: i128) -> bool {
    let (now, ts) = (now as i128, ts as i128);
    ts - now <= 60 && now - ts <= max_age
}

fn fresh_refs(now: u64, refs: &[RefPrice]) -> Vec<i128> {
    let first_four = refs.iter().take(4);
    let good = first_four.filter(|r| r.price > 0 && in_time(now, r.ts, r.max_age as i128));
    good.map(|r| r.price).collect()
}

pub fn says(now: u64, rounds: &[Round], refs: &[RefPrice], cfg: &DecideCfg) -> Verdict {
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
    if rounds.is_empty() {
        return v;
    }
    let newest = rounds[0];
    v.current = newest.price;
    if newest.price <= 0 || newest.ts as i128 > now as i128 + 60 {
        v.reason = Reason::BadData;
        return v;
    }
    if !in_time(now, newest.ts, cfg.max_age as i128) {
        v.reason = Reason::Stale;
        return v;
    }
    let most = if cfg.records > 19 { 19 } else { cfg.records };
    let too_old = newest.ts as i128 - cfg.resolution as i128 * (most as i128 + 1);
    let mut taken: Vec<Round> = std::vec![newest];
    for r in &rounds[1..] {
        let older = r.ts < taken.last().unwrap().ts;
        if r.price > 0 && older && r.ts as i128 >= too_old && taken.len() <= most as usize {
            taken.push(*r);
        }
    }
    let history: Vec<i128> = taken[1..].iter().map(|r| r.price).collect();
    v.history = history.len() as u32;
    if history.is_empty() || v.history < cfg.min_history {
        v.reason = Reason::ShortHistory;
        return v;
    }
    v.median = middle(&history);
    v.dev_bps = apart(newest.price, v.median);

    let others = fresh_refs(now, refs);
    v.refs_used = others.len() as u32;
    let from_price = others.iter().map(|r| apart(newest.price, *r));
    v.ref_dev_bps = from_price.min().unwrap_or(0);
    let backs_the_median = |r: &i128| apart(v.median, *r) <= cfg.ref_max_dev_bps;
    v.baseline = if others.is_empty() || others.iter().any(backs_the_median) {
        v.median
    } else {
        middle(&others)
    };

    let jumped = v.dev_bps > cfg.max_dev_bps;
    let all_disagree = !others.is_empty() && v.ref_dev_bps > cfg.ref_max_dev_bps;
    v.tripped = if cfg.require_ref {
        all_disagree
    } else {
        all_disagree || jumped
    };
    v.reason = match (v.tripped, jumped) {
        (false, _) => Reason::Ok,
        (true, true) => Reason::Deviation,
        (true, false) => Reason::RefDivergence,
    };
    v
}

pub fn is_over(
    now: u64,
    rounds: &[Round],
    refs: &[RefPrice],
    baseline: i128,
    rec: &RecoveryCfg,
    cfg: &DecideCfg,
) -> bool {
    let k = rec.normal_rounds as usize;
    if says(now, rounds, refs, cfg).reason != Reason::Ok || k == 0 || k > rounds.len() {
        return false;
    }
    let others = fresh_refs(now, refs);
    if cfg.require_ref && others.is_empty() {
        return false;
    }
    let near = |a: i128, b: i128, limit| a > 0 && b > 0 && apart(a, b) <= limit;
    others
        .iter()
        .all(|r| near(rounds[0].price, *r, cfg.ref_max_dev_bps))
        && (0..k).all(|i| {
            let (r, waits) = (rounds[i], cfg.resolution as i128 * i as i128);
            (i == 0 || r.ts < rounds[i - 1].ts)
                && in_time(now, r.ts, cfg.max_age as i128 + waits)
                && near(r.price, baseline, rec.band_bps)
        })
}
