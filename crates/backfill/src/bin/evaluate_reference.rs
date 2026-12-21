//! Second experiment, made AFTER the holdout results were known: the frozen numbers with an
//! independent price added. Prints eval/results-with-reference.json. Changes nothing in the first run.
//!
//!     cargo run --release -p firebreak-backfill --bin evaluate_reference > eval/results-with-reference.json
use firebreak_backfill::{attacks, calibration::POOL_ASSETS, *};
use firebreak_core::RefPrice;
use flate2::read::GzDecoder;
use serde_json::{json, Value};
use std::io::Read;

/// Rounds that were bad prints by the hand check in eval/README.md: USTRY, USDGLO, EURC, AQUA.
const BAD_PRINTS: [(usize, u32); 4] =
    [(13, 61340315), (11, 61341193), (9, 61342162), (1, 62636193)];
const DAY: u64 = 86_400;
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
    rows.drain(..rows.len() - 40);
    rows.extend(hold);

    let frozen = frozen_policy();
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
        let s = series(&rows, a);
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
                    "open_secs": f.open_secs, "outcome": f.outcome, "known_bad_print": BAD_PRINTS.contains(&(a, f.ledger)) }))
                .collect();
            json!({ "freezes": f.len(), "bad_prints_caught": bad, "other_freezes": f.len() - bad, "list": list })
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
    let with_redstone: Vec<_> =
        walk_with(&series(&rows, 13), &required, &|now| latest(&ustry, now))
            .iter()
            .filter(|f| window.contains(&f.ts))
            .map(|f| {
                json!({ "ledger": f.ledger, "ts": f.ts, "reason": format!("{:?}", f.verdict.reason),
            "ref_dev_bps": f.verdict.ref_dev_bps, "outcome": f.outcome, "open_secs": f.open_secs })
            })
            .collect();

    // Same shapes, sizes and starts as the first matrix. XLM and EURC only: recorded reference.
    let mut matrix = Vec::new();
    for m in [1.25, 2.0, 100.0] {
        for (name, shape) in attacks::shapes(m) {
            // [on time, late, missed] for each setting
            let (mut n, mut got) = (0, [[0; 3]; 3]);
            for a in [7, 9] {
                let s = series(&rows, a);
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
                    }
                }
            }
            let cell = |g: [u32; 3]| json!({ "on_time": g[0], "late": g[1], "missed": g[2] });
            matrix.push(
                json!({ "shape": name, "multiple": m, "runs": n, "no_reference": cell(got[0]),
                "reference_added": cell(got[1]), "require_ref": cell(got[2]) }),
            );
        }
    }
    let out = json!({
        "label": "SECOND EXPERIMENT, designed after seeing the holdout results. Not blind. The numbers in thresholds.json are unchanged; only a reference is added, and require_ref switched on in one setting.",
        "reference": { "source": "Reflector external feed CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN, recorded rounds",
            "file": "crates/backfill/data/reference-cex.csv.gz", "max_age": MAX_AGE,
            "caveat": "Same operators as the Stellar-DEX feed, different price sources. Quoted in USD, while the DEX feed is quoted in USDC." },
        "holdout": holdout,
        "ustry_incident_with_redstone": { "setting": "require_ref, RedStone max_age 25 h",
            "source": "RedStone multi-feed adapter CA526Y2NQWGWVVQ7RFFPGAZMU66PSYJ3UC2MTVAV4ZU7OM5BOPHDXUSG. It is not SEP-40, so the policy contract could not have read it on 22 Feb without a small adapter.",
            "from_ts": window.start, "to_ts": window.end, "freezes": with_redstone },
        "attacks": { "assets": ["XLM", "EURC"], "matrix": matrix },
    });
    println!("{}", serde_json::to_string_pretty(&out).unwrap());
}

fn round(x: f64) -> f64 {
    (x * 100.0).round() / 100.0
}
