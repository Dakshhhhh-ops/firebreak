//! Runs the committed thresholds on the holdout, the generated attacks and Blend's own rule.
//! Prints eval/results.json.
//!
//!     cargo run --release -p firebreak-backfill --bin evaluate > eval/results.json
// One asset index walks several parallel columns.
#![allow(clippy::needless_range_loop)]

use firebreak_backfill::{attacks, blend, calibration::POOL_ASSETS, *};
use firebreak_core::Reason;
use serde_json::{json, Value};

const DAY: u64 = 86_400;
const MONTH: f64 = 30.4375 * DAY as f64;

/// "reverted": the price came back to the level before the trip within a day, so the print was
/// temporary. "moved": it did not, so the freeze stood against a price that stayed.
fn label(f: &Freeze) -> &'static str {
    match f.outcome {
        "recovered" if f.open_secs <= DAY => "reverted",
        "open" => "open at the end of the data",
        _ => "moved",
    }
}

/// Blend's rule and ours, round by round, while the feed is running.
#[derive(Default)]
struct Rounds {
    judged: usize,
    /// `decide` could not judge: short history or a stale price.
    blind: usize,
    refused_deviation: usize,
    refused_no_price: usize,
    /// Prices Blend accepted although `decide` calls them abnormal.
    accepted_abnormal: Vec<u32>,
}

fn round_by_round(ticks: &[Tick], rows: &[Row], from: u64, p: &Policy) -> Rounds {
    let (mut out, mut i) = (Rounds::default(), 0);
    let last = ticks[ticks.len() - 1].round.ts;
    for row in rows.iter().filter(|r| r.ts <= last) {
        while i < ticks.len() && ticks[i].round.ts <= row.ts {
            i += 1;
        }
        // Skip the calibration rounds, and a newly listed asset until its window is full.
        if row.ts < from || i < 20 {
            continue;
        }
        let window: Vec<_> = ticks[i - 20..i].iter().rev().map(|t| t.round).collect();
        let v = firebreak_core::decide(row.close, &window, &[], &p.cfg);
        out.judged += 1;
        out.blind += matches!(v.reason, Reason::Stale | Reason::ShortHistory) as usize;
        match blend::accepted(row.close, &window) {
            Err(blend::Refusal::Deviation) => out.refused_deviation += 1,
            Err(blend::Refusal::NoPrice) => out.refused_no_price += 1,
            Ok(_) if v.tripped => out.accepted_abnormal.push(row.ledger),
            Ok(_) => {}
        }
    }
    out
}

fn main() {
    let p = frozen_policy();
    let names = names();
    let mut rows = load(&data("calibration.csv.gz"));
    let hold = load(&data("holdout.csv.gz"));
    let (split, end) = (hold[0].ts, hold[hold.len() - 1].ts);
    // The holdout starts with a full window: the last calibration rounds only warm it up.
    rows.drain(..rows.len() - 40);
    rows.extend(hold);

    let (mut freezes, mut assets) = (Vec::new(), Vec::new());
    for a in 0..ASSETS {
        let s = series(&rows, a);
        let Some(last) = s.last() else { continue };
        let pool = POOL_ASSETS.contains(&a);
        let live = s.iter().filter(|t| t.round.ts >= split).count();
        if live == 0 {
            continue;
        }
        let months = live as f64 * RESOLUTION as f64 / MONTH;
        let f: Vec<_> = walk(&s, &p).into_iter().filter(|f| f.ts >= split).collect();
        let reverted = f.iter().filter(|f| label(f) == "reverted").count();
        let frozen: u64 = f.iter().map(|f| f.open_secs).sum();
        let changed = s
            .windows(2)
            .filter(|w| w[0].round.price != w[1].round.price)
            .count();
        let hours = frozen as f64 / 3600.0;
        let b = round_by_round(&s, &rows, split, &p);
        let blind = 100.0 * b.blind as f64 / b.judged as f64;
        // Same budget the thresholds were chosen with: one freeze per quarter.
        let per_quarter = f.len() as f64 / months * 3.0;
        let fit = if months < 3.0 {
            "too little data"
        } else if blind > 5.0 {
            "not fit"
        } else if per_quarter <= 1.0 && reverted == f.len() {
            "fit"
        } else if per_quarter <= 3.0 {
            "needs a reference"
        } else {
            "not fit"
        };
        assets.push(json!({
            "asset": names[a], "index": a, "pool_asset": pool, "asset_months": round(months), "last_round_ts": last.round.ts,
            "freezes": f.len(), "reverted": reverted, "freezes_per_quarter": round(per_quarter),
            "frozen_hours": round(hours), "frozen_pct": round(100.0 * hours * 3600.0 / (live as f64 * RESOLUTION as f64)),
            "rounds_with_a_new_price_pct": round(100.0 * changed as f64 / s.len() as f64), "blind_pct": round(blind), "suitability": fit,
            "blend_rule": { "rounds_refused_for_deviation": b.refused_deviation, "rounds_refused_without_a_price": b.refused_no_price,
                "abnormal_prices_accepted": b.accepted_abnormal.len() },
        }));
        for f in f {
            freezes.push(json!({
                "asset": names[a], "pool_asset": pool, "ledger": f.ledger, "ts": f.ts,
                "price": f.verdict.current as f64 / 1e14, "median": f.verdict.median as f64 / 1e14,
                "dev_bps": f.verdict.dev_bps, "open_secs": f.open_secs, "outcome": f.outcome, "label": label(&f),
                "blend_rule_on_this_round": if b.accepted_abnormal.contains(&f.ledger) { "accepted" } else { "refused" },
                "known_incident": a == 13 && (61340000..61342000).contains(&f.ledger),
            }));
        }
    }
    let total = |pool: bool| -> Value {
        let g: Vec<_> = assets.iter().filter(|a| a["pool_asset"] == pool).collect();
        let of = |l: &str| {
            freezes
                .iter()
                .filter(|f| f["pool_asset"] == pool && f["label"] == l)
                .count()
        };
        let sum = |k: &str| {
            g.iter()
                .map(|a| a["blend_rule"][k].as_u64().unwrap())
                .sum::<u64>()
        };
        let months: f64 = g.iter().map(|a| a["asset_months"].as_f64().unwrap()).sum();
        let n = freezes.iter().filter(|f| f["pool_asset"] == pool).count();
        let known = freezes
            .iter()
            .filter(|f| f["pool_asset"] == pool && f["known_incident"] == true)
            .count();
        json!({ "assets": g.len(), "asset_months": round(months), "freezes": n, "freezes_without_known_incident": n - known,
            "freezes_per_asset_month_without_known_incident": round((n - known) as f64 / months),
            "reverted": of("reverted"), "moved": of("moved"), "open": of("open at the end of the data"),
            "blend_rounds_refused_for_deviation": sum("rounds_refused_for_deviation"),
            "blend_accepted_abnormal_prices": sum("abnormal_prices_accepted") })
    };

    // 40 evenly spaced starts on each pool asset's holdout series.
    let mut matrix = Vec::new();
    for m in [1.25, 2.0, 100.0] {
        for (name, shape) in attacks::shapes(m) {
            let (mut n, mut before, mut same, mut late, mut missed, mut blend_let, mut both_let) =
                (0, 0, 0, 0, 0, 0, 0);
            for a in POOL_ASSETS {
                let s: Vec<_> = series(&rows, a);
                for k in 0..40 {
                    let start = 100 + k * (s.len() - 1000) / 40;
                    let Some(o) = attacks::run(&s, start, &shape, &p, &|_| None) else {
                        continue;
                    };
                    n += 1;
                    match (o.trip, o.harmful) {
                        (None, _) => missed += 1,
                        (Some(t), Some(h)) if t < h => before += 1,
                        (Some(t), Some(h)) if t == h => same += 1,
                        _ => late += 1,
                    }
                    blend_let += o.accepted.is_some() as u32;
                    // The pool saw a harmful price before or in the round that tripped the rule.
                    both_let += o.accepted.is_some_and(|x| o.trip.is_none_or(|t| x <= t)) as u32;
                }
            }
            matrix.push(json!({ "shape": name, "multiple": m, "runs": n, "tripped_before_harmful": before,
                "tripped_in_first_harmful_round": same, "tripped_later": late, "missed": missed,
                "blend_rule_let_through": blend_let, "blend_rule_plus_firebreak_let_through": both_let }));
        }
    }
    let out = json!({
        "thresholds": "eval/thresholds.json, committed in f97b9de before this was run",
        "holdout": { "file": "crates/backfill/data/holdout.csv.gz", "rounds": rows.len() - 40, "first_ts": split, "last_ts": end },
        "pool_assets": total(true), "other_assets": total(false),
        "assets": assets, "freezes": freezes,
        "attacks": { "harmful_multiple": attacks::HARMFUL, "matrix": matrix },
    });
    println!("{}", serde_json::to_string_pretty(&out).unwrap());
}

fn round(x: f64) -> f64 {
    (x * 100.0).round() / 100.0
}
