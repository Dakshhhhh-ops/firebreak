//! Chooses the thresholds from data/calibration.csv.gz and prints eval/thresholds.json.
//! Opens no other data file.
//!
//!     cargo run --release -p firebreak-backfill --bin calibrate > eval/thresholds.json
// One asset index walks several parallel columns.
#![allow(clippy::needless_range_loop)]

use firebreak_backfill::{calibration::*, *};
use serde_json::json;

fn main() {
    let rows = load(&data("calibration.csv.gz"));
    let days = (rows[rows.len() - 1].ts - rows[0].ts) as f64 / 86400.0;
    let grid = grid(&rows);
    let (records, max_dev) = choose(&grid, budget(days));
    let policy = policy(records, max_dev);
    let names = names();

    let mut freezes = Vec::new();
    for a in 0..ASSETS {
        for f in walk(&series(&rows, a), &policy) {
            freezes.push(json!({
                "asset": names[a], "pool_asset": POOL_ASSETS.contains(&a), "ledger": f.ledger, "ts": f.ts,
                "price": f.verdict.current.to_string(), "median": f.verdict.median.to_string(),
                "dev_bps": f.verdict.dev_bps, "open_secs": f.open_secs, "outcome": f.outcome,
            }));
        }
    }
    let count = |pool: bool| freezes.iter().filter(|f| f["pool_asset"] == pool).count();
    let present: Vec<usize> = (0..ASSETS)
        .filter(|&a| rows.iter().any(|r| r.prices[a].is_some()))
        .collect();
    let out = json!({
        "policy": {
            "records": records, "min_history": policy.cfg.min_history, "max_dev_bps": max_dev,
            "max_age": policy.cfg.max_age, "resolution": RESOLUTION, "ref_max_dev_bps": policy.cfg.ref_max_dev_bps,
            "require_ref": false, "normal_rounds": policy.rec.normal_rounds, "band_bps": policy.rec.band_bps,
            "min_hold_ledgers": policy.min_hold_ledgers,
        },
        "rule": [
            "Data: only calibration.csv.gz, the rounds before 21 Feb 2026 00:00 UTC. The program that wrote this file opens nothing else.",
            "Every trip counts as a false freeze, even an obvious bad print, because no attack is known in this period.",
            "For each records value, take the smallest max_dev_bps on the grid that keeps the YieldBlox pool's reserves within one freeze per asset per quarter, summed over the assets.",
            "Among the records values that reach the smallest such max_dev_bps, take the largest: a longer window needs more poisoned rounds before its median moves.",
        ],
        "set_by_reasoning_not_by_data": {
            "min_history": "half the window",
            "max_age": "one missed round is allowed; 99.9% of calibration rounds were replaced within 330 s",
            "normal_rounds": "30 minutes of normal prices",
            "band_bps": "same as max_dev_bps",
            "min_hold_ledgers": "at least normal_rounds rounds at 5 s a ledger",
            "ref_max_dev_bps": "same as max_dev_bps; this evaluation has no reference feed",
        },
        "known_bias": "The median rule itself was designed after the February incident was public, and an informal look at the incident with 12 records came before this file. The freeze budget and the grid were settled while looking at calibration results. Nothing here was checked against a later round.",
        "calibration": {
            "file": "crates/backfill/data/calibration.csv.gz", "rounds": rows.len(),
            "first_ts": rows[0].ts, "last_ts": rows[rows.len() - 1].ts, "days": (days * 10.0).round() / 10.0,
            "assets_with_prices": present.len(), "pool_assets": POOL_ASSETS.map(|a| &names[a]),
            "freeze_budget_all_pool_assets": budget(days),
            "freezes_pool_assets": count(true), "freezes_other_assets": count(false),
            "unresolved_after_ledgers": policy.dao_after_ledgers,
        },
        "grid_columns": "[records, max_dev_bps, freezes on pool assets, freezes on other assets]",
        "grid": grid,
        "freezes": freezes,
    });
    println!("{}", serde_json::to_string_pretty(&out).unwrap());
}
