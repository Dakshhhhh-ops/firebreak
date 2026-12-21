//! Second experiment, made AFTER the holdout results were known: the frozen numbers with an
//! independent price added. Prints eval/results-with-reference.json. Changes nothing in the first run.
//!
//!     cargo run --release -p firebreak-backfill --bin evaluate_reference > eval/results-with-reference.json
use firebreak_backfill::{attacks, calibration::POOL_ASSETS, *};
use firebreak_core::{decide, RefPrice};
use flate2::read::GzDecoder;
use serde_json::{json, Value};
use std::io::Read;

/// Rounds that were bad prints by the hand check in eval/README.md: USTRY, USDGLO, EURC, AQUA.
const BAD_PRINTS: [(usize, u32); 4] =
    [(13, 61340315), (11, 61341193), (9, 61342162), (1, 62636193)];
const DAY: u64 = 86_400;
/// The contract's limit for policies with references at band 750, see eval/README.md.
const REF_MAX_DEV_BPS: u32 = 690;
const MAX_AGE: u64 = 2 * RESOLUTION;

/// The two USTRY prices RedStone wrote to its Stellar adapter around the incident (24 h heartbeat then),
/// from transactions 6433659d5c22... (ledger 61330746) and ledger 61345677. 14 decimals.
const REDSTONE_USTRY: [(u64, i128); 2] = [
    (1_771_664_115, 105_786_100_000_000),
    (1_771_750_517, 105_795_300_000_000),
];

/// (ledger close, round) of one column of data/reference-cex.csv.gz.
fn cex(column: usize) -> Vec<(u64, RefPrice)> {
    let mut text = String::new();
    GzDecoder::new(std::fs::File::open(data("reference-cex.csv.gz")).unwrap())
        .read_to_string(&mut text)
        .unwrap();
    text.lines()
        .filter_map(|l| {
            let f: Vec<_> = l.split(',').collect();
            let ts: u64 = f[0].parse().unwrap();
            let price = f[column].parse().ok()?;
            Some((
                ts + f[1].parse::<u64>().unwrap(),
                RefPrice {
                    price,
                    ts,
                    max_age: MAX_AGE,
                },
            ))
        })
        .collect()
}

/// The newest reference round already on-chain at `now`.
fn latest(rounds: &[(u64, RefPrice)], now: u64) -> Option<RefPrice> {
    rounds[..rounds.partition_point(|r| r.0 <= now)]
        .last()
        .map(|r| r.1)
}

fn main() {
    let names = names();
    let mut rows = load(&data("calibration.csv.gz"));
    let hold = load(&data("holdout.csv.gz"));
    let split = hold[0].ts;
    let calibration = shifted_baselines(&names, &rows, 0);
    rows.drain(..rows.len() - 40);
    rows.extend(hold);
    let shifted =
        json!({ "calibration": calibration, "holdout": shifted_baselines(&names, &rows, split) });

    let at = |ref_max_dev_bps| experiment(&names, &rows, split, ref_max_dev_bps);
    let (new, old) = (at(REF_MAX_DEV_BPS), at(frozen_policy().cfg.ref_max_dev_bps));
    let mut out = json!({
        "label": "SECOND EXPERIMENT, designed after seeing the holdout results. Not blind. The numbers in thresholds.json are unchanged. A reference is added, require_ref is switched on in one setting, and ref_max_dev_bps is 690 instead of 750.",
        "ref_max_dev_bps": REF_MAX_DEV_BPS,
        "ref_max_dev_bps_note": "With references the contract requires ref_max_dev_bps to be a little smaller than the recovery band (refs_fit_band in firebreak-policy). At band 750 that rules out 750, and 690 is the recommended value. It was changed after a security review and not tuned on these results, but it was chosen after the results at 750 had been seen. Everything at the top level uses 690; the same run at 750 is under at_ref_max_dev_bps_750.",
        "reference": { "source": "Reflector external feed CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN, recorded rounds",
            "file": "crates/backfill/data/reference-cex.csv.gz", "max_age": MAX_AGE,
            "caveat": "Same operators as the Stellar-DEX feed, different price sources. Quoted in USD, while the DEX feed is quoted in USDC." },
        "needs_the_dao": "Outcome dao_only: the reference contradicted the median at the trip, so the contract's recover() always fails and only the DAO reopens. How long that takes is unknown, so open_secs is null. The walk opens no new incident on the asset for the 120,960 ledgers (about 7 days) that thresholds.json assumes before the DAO acts.",
        "no_reference_freezes_on_a_shifted_baseline": shifted,
        "at_ref_max_dev_bps_750": old,
    });
    out.as_object_mut()
        .unwrap()
        .extend(new.as_object().unwrap().clone());
    println!("{}", serde_json::to_string_pretty(&out).unwrap());
}

/// Every setting on every pool asset, and the attacks, with one value of `ref_max_dev_bps`.
fn experiment(names: &[String], rows: &[Row], split: u64, ref_max_dev_bps: u32) -> Value {
    let mut frozen = frozen_policy();
    frozen.cfg.ref_max_dev_bps = ref_max_dev_bps;
    let mut required = frozen.clone();
    required.cfg.require_ref = true;
    let (xlm, eurc) = (cex(2), cex(3));
    let none: &dyn Fn(u64) -> Option<RefPrice> = &|_| None;
    let read_xlm = |now| latest(&xlm, now);
    let read_eurc = |now| latest(&eurc, now);
    let reference = |asset: usize| -> &dyn Fn(u64) -> Option<RefPrice> {
        match asset {
            7 => &read_xlm,
            9 => &read_eurc,
            _ => none,
        }
    };

    let mut holdout = Vec::new();
    for a in POOL_ASSETS {
        let s = series(rows, a);
        let r = reference(a);
        let judge = |p: &Policy, r: &dyn Fn(u64) -> Option<RefPrice>| -> Value {
            let f: Vec<_> = walk_with(&s, p, r)
                .into_iter()
                .filter(|f| f.ts >= split)
                .collect();
            let bad = f
                .iter()
                .filter(|f| BAD_PRINTS.contains(&(a, f.ledger)))
                .count();
            let list: Vec<_> = f
                .iter()
                .map(|f| json!({ "ledger": f.ledger, "ts": f.ts, "reason": format!("{:?}", f.verdict.reason),
                    "price": f.verdict.current as f64 / 1e14, "median": f.verdict.median as f64 / 1e14,
                    "dev_bps": f.verdict.dev_bps, "ref_dev_bps": f.verdict.ref_dev_bps, "refs_used": f.verdict.refs_used,
                    "open_secs": open_secs(f), "outcome": f.outcome, "known_bad_print": BAD_PRINTS.contains(&(a, f.ledger)) }))
                .collect();
            // Anyone may trigger on any round that trips, not only on the first one.
            let late: Vec<_> = (0..s.len())
                .filter(|&i| s[i].round.ts >= split)
                .filter_map(|i| {
                    let from = i.saturating_sub(p.cfg.records as usize);
                    let window: Vec<_> = s[from..=i].iter().rev().map(|t| t.round).collect();
                    let refs = r(s[i].close);
                    let v = decide(s[i].close, &window, refs.as_slice(), &p.cfg);
                    v.tripped
                        .then(|| (s[i].ledger, dao_only(&v, refs.as_slice(), &p.cfg)))
                })
                .collect();
            let dao_ledgers: Vec<_> = late.iter().filter(|x| x.1).map(|x| x.0).collect();
            json!({ "tripping_rounds": late.len(), "tripping_rounds_that_need_the_dao": dao_ledgers, "freezes": f.len(), "bad_prints_caught": bad, "other_freezes": f.len() - bad,
                "needs_the_dao": f.iter().filter(|f| f.outcome == "dao_only").count(), "list": list })
        };
        let live: Vec<_> = s.iter().filter(|t| t.round.ts >= split).collect();
        let fresh = live
            .iter()
            .filter(|t| r(t.close).is_some_and(|x| x.ts + MAX_AGE >= t.close))
            .count();
        holdout.push(json!({
            "asset": names[a],
            "reference": if fresh > 0 { "Reflector external feed" } else { "none in this data" },
            "rounds_with_a_fresh_reference_pct": round(100.0 * fresh as f64 / live.len() as f64),
            "bad_prints_in_holdout": BAD_PRINTS.iter().filter(|b| b.0 == a).count(),
            "no_reference": judge(&frozen, none),
            "reference_added": judge(&frozen, r),
            "require_ref": judge(&required, r),
        }));
    }

    // The incident with the USTRY price RedStone already had on-chain. Only these two days were fetched.
    let ustry: Vec<_> = REDSTONE_USTRY
        .map(|(ts, price)| {
            (
                ts,
                RefPrice {
                    price,
                    ts,
                    max_age: 90_000,
                },
            )
        })
        .into();
    let window = REDSTONE_USTRY[0].0..REDSTONE_USTRY[1].0 + DAY;
    let with_redstone: Vec<_> = walk_with(&series(rows, 13), &required, &|now| latest(&ustry, now))
        .iter()
        .filter(|f| window.contains(&f.ts))
        .map(|f| {
            json!({ "ledger": f.ledger, "ts": f.ts, "reason": format!("{:?}", f.verdict.reason),
            "ref_dev_bps": f.verdict.ref_dev_bps, "outcome": f.outcome, "open_secs": open_secs(f) })
        })
        .collect();

    // Same shapes, sizes and starts as the first matrix. XLM and EURC only: recorded reference.
    let mut matrix = Vec::new();
    for m in [1.25, 2.0, 100.0] {
        for (name, shape) in attacks::shapes(m) {
            // [on time, late, missed, needs the DAO, needs it if triggered late] for each setting
            let (mut n, mut got) = (0, [[0; 5]; 3]);
            for a in [7, 9] {
                let s = series(rows, a);
                for k in 0..40 {
                    let start = 100 + k * (s.len() - 1000) / 40;
                    let settings = [
                        (&frozen, none),
                        (&frozen, reference(a)),
                        (&required, reference(a)),
                    ];
                    let o = settings.map(|(p, r)| attacks::run(&s, start, &shape, p, r));
                    let [Some(x), Some(y), Some(z)] = o else {
                        continue;
                    };
                    n += 1;
                    for (g, o) in got.iter_mut().zip([x, y, z]) {
                        g[match (o.trip, o.harmful) {
                            (None, _) => 2,
                            (Some(t), Some(h)) if t <= h => 0,
                            _ => 1,
                        }] += 1;
                        g[3] += o.dao_only as u32;
                        g[4] += o.dao_only_if_late as u32;
                    }
                }
            }
            let cell = |g: [u32; 5]| json!({ "on_time": g[0], "late": g[1], "missed": g[2], "needs_the_dao": g[3], "needs_the_dao_if_triggered_late": g[4] });
            matrix.push(
                json!({ "shape": name, "multiple": m, "runs": n, "no_reference": cell(got[0]),
                "reference_added": cell(got[1]), "require_ref": cell(got[2]) }),
            );
        }
    }
    json!({
        "holdout": holdout,
        "ustry_incident_with_redstone": { "setting": "require_ref, RedStone max_age 25 h",
            "source": "RedStone multi-feed adapter CA526Y2NQWGWVVQ7RFFPGAZMU66PSYJ3UC2MTVAV4ZU7OM5BOPHDXUSG. It is not SEP-40, so the policy contract could not have read it on 22 Feb without a small adapter.",
            "from_ts": window.start, "to_ts": window.end, "freezes": with_redstone },
        "attacks": { "assets": ["XLM", "EURC"], "matrix": matrix },
    })
}

/// Freezes without a reference where an older price level comes back after the median has moved
/// to the level in between. The baseline is then that level.
fn shifted_baselines(names: &[String], rows: &[Row], from: u64) -> Value {
    let p = frozen_policy();
    let (mut pool, mut other, mut list) = ([0; 4], [0; 4], Vec::new());
    for (a, name) in names.iter().enumerate() {
        let in_pool = POOL_ASSETS.contains(&a);
        let n = if in_pool { &mut pool } else { &mut other };
        let s = series(rows, a);
        for f in walk(&s, &p).iter().filter(|f| f.ts >= from) {
            n[0] += 1;
            let i = s.iter().position(|t| t.ledger == f.ledger).unwrap();
            // Within the median's window, the older level is what the median has just left.
            let Some(held) =
                old_level_returned(&s, i, &f.verdict).filter(|h| *h <= p.cfg.records as usize)
            else {
                continue;
            };
            let down = f.verdict.median < f.verdict.current;
            n[1] += 1;
            n[2] += down as u32;
            n[3] += (down && f.outcome != "recovered") as u32;
            list.push(json!({ "asset": name, "pool_asset": in_pool, "ledger": f.ledger, "ts": f.ts, "rounds_held": held,
                "price": f.verdict.current as f64 / 1e14, "baseline": f.verdict.median as f64 / 1e14, "dev_bps": f.verdict.dev_bps, "outcome": f.outcome }));
        }
    }
    let cell = |n: [u32; 4]| json!({ "freezes": n[0], "older_level_returned": n[1], "after_a_step_down": n[2], "after_a_step_down_and_not_recovered": n[3] });
    json!({ "pool_assets": cell(pool), "other_assets": cell(other), "list": list })
}

fn open_secs(f: &Freeze) -> Option<u64> {
    (f.outcome != "dao_only").then_some(f.open_secs)
}

fn round(x: f64) -> f64 {
    (x * 100.0).round() / 100.0
}
