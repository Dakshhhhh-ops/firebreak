//! Example, not endorsed by Etherfuse. Made after seeing the holdout, so it is not blind.
//!
//! One policy per reserve of Etherfuse's Blend pool with the numbers of eval/thresholds.json, replayed
//! on the feeds that pool reads, and on Reflector's Stellar-DEX feed, which it does not read.
//! Prints eval/etherfuse-example.json. Changes nothing in the other runs.
//!
//!     cargo run --locked --release -p firebreak-backfill --bin etherfuse_example > eval/etherfuse-example.json
use firebreak_backfill::*;
use firebreak_core::{decide, math::deviation_bps, Reason, RefPrice};
use serde_json::{json, Value};

const LABEL: [&str; 2] = [
    "Example, not endorsed by Etherfuse",
    "Made after seeing the holdout, so it is not blind",
];
const EXTERNAL: &str = "CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN";
const ISSUER_FEED: &str = "CBWUSO5XZICR4FPKAQ4YDIYNZ2T26QMKUHWOSMPMWTXHFP3SJTAXGNCK";
const DEX: &str = "CALI2BYU2JE6WVRUFYTS6MSBNEHGJ35P4AVCZYF3B6QOE3QKOB2PLE6M";
/// The contract refuses more than 697 with references at band 750, see eval/README.md.
const REF_MAX_DEV_BPS: u32 = 690;
const MAX_AGE: u64 = 2 * RESOLUTION;
/// Freezes on the DEX feed whose price was wrong, checked by hand against the feed the pool reads:
/// USTRY on 22 Feb 2026 (also in eval/README.md), CETES three times and TESOURO once before that.
/// Every other freeze was a real move, also checked by hand. See eval/etherfuse-example.md.
const BAD_PRINTS: [(&str, u32); 5] = [
    ("USTRY", 61340315),
    ("CETES", 60011166),
    ("CETES", 60587953),
    ("CETES", 60966685),
    ("TESOURO", 61202144),
];

struct Reserve {
    name: &'static str,
    token: &'static str,
    /// Column in the file of the feed the pool reads.
    own: (&'static str, usize),
    /// Index on the DEX feed. None for USDC: it is that feed's unit.
    dex: Option<usize>,
}

const EXTERNAL_FILE: &str = "etherfuse-reflector-external.csv.gz";
const ISSUER_FILE: &str = "etherfuse-issuer-feed.csv.gz";
/// In the order of the pool's get_reserve_list.
const RESERVES: [Reserve; 5] = [
    Reserve {
        name: "XLM",
        token: "CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA",
        own: (EXTERNAL_FILE, 0),
        dex: Some(7),
    },
    Reserve {
        name: "USDC",
        token: "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75",
        own: (EXTERNAL_FILE, 1),
        dex: None,
    },
    Reserve {
        name: "CETES",
        token: "CAL6ER2TI6CTRAY6BFXWNWA7WTYXUXTQCHUBCIBU5O6KM3HJFG6Z6VXV",
        own: (ISSUER_FILE, 1),
        dex: Some(12),
    },
    Reserve {
        name: "USTRY",
        token: "CBLV4ATSIWU67CFSQU2NVRKINQIKUZ2ODSZBUJTJ43VJVRSBTZYOPNUR",
        own: (ISSUER_FILE, 0),
        dex: Some(13),
    },
    Reserve {
        name: "TESOURO",
        token: "CD6M4R2322BYCY2LNWM74PEBQAQ63SA3DUJLI3L4225U4ZVCLMSCBCIS",
        own: (ISSUER_FILE, 2),
        dex: Some(15),
    },
];

/// The frozen numbers. XLM alone gets a required reference, and with it the lower reference limit.
fn policy(r: &Reserve) -> Policy {
    let mut p = frozen_policy();
    if r.name == "XLM" {
        p.cfg.require_ref = true;
        p.cfg.ref_max_dev_bps = REF_MAX_DEV_BPS;
    }
    p
}

/// The policy with the contract's field names. The feed is the one behind the pool's adapter.
fn contract_policy(r: &Reserve) -> Value {
    let p = policy(r);
    let (feed, feed_asset) = match r.own.0 {
        EXTERNAL_FILE => (EXTERNAL, json!({ "Other": r.name })),
        _ => (ISSUER_FEED, json!({ "Stellar": r.token })),
    };
    let refs = if p.cfg.require_ref {
        json!([{ "source": { "Sep40": [DEX, { "Stellar": r.token }] }, "max_age": MAX_AGE }])
    } else {
        json!([])
    };
    json!({ "feed": feed, "feed_asset": feed_asset, "records": p.cfg.records, "min_history": p.cfg.min_history,
        "max_dev_bps": p.cfg.max_dev_bps, "max_age": p.cfg.max_age, "refs": refs, "ref_max_dev_bps": p.cfg.ref_max_dev_bps,
        "require_ref": p.cfg.require_ref, "level": 2, "min_hold_ledgers": p.min_hold_ledgers,
        "normal_rounds": p.rec.normal_rounds, "band_bps": p.rec.band_bps })
}

/// The newest round of another feed already on-chain at `now`, if it is still fresh.
fn latest(other: &[Tick], now: u64) -> Option<RefPrice> {
    let t = other[..other.partition_point(|t| t.close <= now)].last()?;
    (t.round.ts + MAX_AGE >= now).then_some(RefPrice {
        price: t.round.price,
        ts: t.round.ts,
        max_age: MAX_AGE,
    })
}

/// Runs of rounds where the other feed is more than `bps` away: (first index, last index).
fn disagreements(ticks: &[Tick], other: &[Tick], bps: u32) -> Vec<(usize, usize)> {
    let mut out: Vec<(usize, usize)> = Vec::new();
    for (i, t) in ticks.iter().enumerate() {
        let far = latest(other, t.close)
            .and_then(|r| deviation_bps(t.round.price, r.price))
            .is_some_and(|d| d > bps);
        match out.last_mut() {
            Some(run) if far && run.1 + 1 == i => run.1 = i,
            _ if far => out.push((i, i)),
            _ => {}
        }
    }
    out
}

fn usd(price: i128) -> f64 {
    price as f64 / 1e14
}

/// Freezes and the rounds where the other feed disagreed, over rounds from `from` to `to`.
fn judge(s: &[Tick], p: &Policy, other: &[Tick], bad: &[u32], span: [u64; 2]) -> Value {
    let inside = |ts: u64| (span[0]..=span[1]).contains(&ts);
    let reference = |now| latest(other, now).filter(|_| p.cfg.require_ref);
    let all = walk_with(s, p, &reference);
    let at = |f: &Freeze| s.partition_point(|t| t.ledger < f.ledger);
    let f: Vec<_> = all.iter().filter(|f| inside(s[at(f)].round.ts)).collect();
    let list: Vec<_> = f
        .iter()
        .map(|f| {
            json!({ "ledger": f.ledger, "ts": f.ts, "reason": format!("{:?}", f.verdict.reason),
                "price": usd(f.verdict.current), "median": usd(f.verdict.median), "dev_bps": f.verdict.dev_bps,
                "other_feed": latest(other, f.ts).map(|r| usd(r.price)),
                "verdict": if bad.contains(&f.ledger) { "bad print" } else { "false alarm" },
                "outcome": f.outcome, "open_secs": (f.outcome != "dao_only").then_some(f.open_secs) })
        })
        .collect();
    let caught = f.iter().filter(|f| bad.contains(&f.ledger)).count();
    let count = |o| f.iter().filter(|f| f.outcome == o).count();

    let (mut judged, mut blind, mut no_ref, mut largest) = (0, 0, 0, (0, 0));
    for (i, t) in s.iter().enumerate().filter(|(_, t)| inside(t.round.ts)) {
        let from = i.saturating_sub(p.cfg.records as usize);
        let window: Vec<_> = s[from..=i].iter().rev().map(|t| t.round).collect();
        let v = decide(t.close, &window, reference(t.close).as_slice(), &p.cfg);
        judged += 1;
        blind += matches!(v.reason, Reason::Stale | Reason::ShortHistory) as usize;
        no_ref += (p.cfg.require_ref && reference(t.close).is_none()) as usize;
        largest = largest.max((v.dev_bps, t.round.ts));
    }

    let runs: Vec<_> = disagreements(s, other, p.cfg.max_dev_bps)
        .into_iter()
        .filter(|r| inside(s[r.0].round.ts))
        .map(|(a, b)| {
            // From the trip to the close, an incident covers the rounds in between.
            let frozen = all.iter().any(|f| {
                let end = if f.outcome == "recovered" { f.ts + f.open_secs } else { u64::MAX };
                f.ts <= s[b].close && end >= s[a].close
            });
            let gap = s[a..=b].iter().filter_map(|t| {
                deviation_bps(t.round.price, latest(other, t.close)?.price)
            });
            let gap = gap.max();
            json!({ "first_ts": s[a].round.ts, "last_ts": s[b].round.ts, "rounds": b - a + 1, "largest_gap_bps": gap, "price": usd(s[a].round.price),
                "other_feed": latest(other, s[a].close).map(|r| usd(r.price)), "frozen_during_it": frozen })
        })
        .collect();
    let pct = |n: usize| (n as f64 * 1e4 / judged as f64).round() / 100.0;
    let secs: u64 = f.iter().map(|f| f.open_secs).sum();
    json!({
        "rounds": judged, "freezes": f.len(), "bad_prints_caught": caught, "false_alarms": f.len() - caught,
        "needs_the_dao": count("dao_only"), "not_recovered_after_7_days": count("dao"),
        "frozen_hours": (secs as f64 / 36.0).round() / 100.0, "blind_pct": pct(blind),
        "rounds_without_the_required_reference_pct": p.cfg.require_ref.then(|| pct(no_ref)),
        "largest_distance_from_median": { "bps": largest.0, "ts": largest.1 },
        "feeds_more_than_max_dev_bps_apart": { "runs": runs.len(), "runs_without_a_freeze": runs.iter().filter(|r| r["frozen_during_it"] == false).count(), "list": runs },
        "list": list,
    })
}

fn main() {
    let mut dex = load(&data("calibration.csv.gz"));
    let calibration_end = dex[dex.len() - 1].ts;
    dex.extend(load(&data("holdout.csv.gz")));
    let end = dex[dex.len() - 1].ts;
    let spans = [
        ("calibration", [0, calibration_end]),
        ("holdout", [calibration_end + 1, end]),
    ];

    let (mut own, mut what_if, mut policies) = (Vec::new(), Vec::new(), Vec::new());
    for r in &RESERVES {
        let p = policy(r);
        policies.push(json!({ "reserve": r.name, "asset": r.token, "policy": contract_policy(r) }));
        let s = series(&load(&data(r.own.0)), r.own.1);
        let d = r.dex.map(|i| series(&dex, i)).unwrap_or_default();
        let mut without = p.clone();
        without.cfg.require_ref = false;
        let replay = |s: &[Tick], other: &[Tick], bad: &[u32]| -> Value {
            let mut v = serde_json::Map::new();
            for (name, span) in spans {
                let rounds: Vec<_> = s
                    .iter()
                    .filter(|t| (span[0]..=span[1]).contains(&t.round.ts))
                    .collect();
                let [first, .., last] = rounds[..] else {
                    continue;
                };
                let mut x = json!({ "first_ts": first.round.ts, "last_ts": last.round.ts,
                    "longest_gap_minutes": rounds.windows(2).map(|w| w[1].round.ts - w[0].round.ts).max().unwrap() / 60,
                    "policy": judge(s, &p, other, bad, span) });
                if p.cfg.require_ref {
                    x["same_policy_without_the_reference"] = judge(s, &without, other, bad, span);
                }
                v.insert(name.into(), x);
            }
            v.into()
        };
        own.push(json!({ "reserve": r.name, "file": format!("crates/backfill/data/{}", r.own.0), "column": r.own.1, "results": replay(&s, &d, &[]) }));
        if r.dex.is_some() {
            let bad: Vec<_> = BAD_PRINTS
                .iter()
                .filter(|b| b.0 == r.name)
                .map(|b| b.1)
                .collect();
            what_if.push(json!({ "reserve": r.name, "results": replay(&d, &s, &bad) }));
        } else {
            what_if.push(json!({ "reserve": r.name, "results": null, "why": "USDC is the unit of this feed, so it has no price there" }));
        }
    }
    let out = json!({
        "label": LABEL,
        "command": "cargo run --locked --release -p firebreak-backfill --bin etherfuse_example > eval/etherfuse-example.json",
        "pool": {
            "contract": "CDMAVJPFXPADND3YRL4BSM3AKZWCTFMX27GLLXCML3PD62HEQS5FPVAI",
            "read_at_ledger": 66130272, "read_at_ts": 1797942758, "status": 4,
            "oracle_adapter": "CAVRP26CWW6IUEXBRA3Q2T2SHBUVBC2DF43M4E23LEZGW5ZEIB62HALS",
            "feeds": { "XLM, USDC": EXTERNAL, "CETES, USTRY, TESOURO": ISSUER_FEED },
            "decimals": "7 for all five tokens, 14 for all feeds",
        },
        "thresholds": "eval/thresholds.json, unchanged. XLM also has require_ref, and ref_max_dev_bps 690 instead of 750.",
        "definitions": {
            "bad print": "a freeze on a wrong price, by hand check. The ledgers are in BAD_PRINTS in the source",
            "false alarm": "every other freeze: the price had really moved, by hand check",
            "other_feed": "for the feeds the pool reads: Reflector's Stellar-DEX feed. For the Stellar-DEX feed: the one the pool reads. None for USDC",
            "feeds_more_than_max_dev_bps_apart": "runs of rounds where the other feed is more than 750 bps away. One of the two is wrong or late, not always this one. The gap is measured from the other feed",
            "frozen_hours": "leaves out freezes that need the DAO, because their length is unknown",
        },
        "policies": policies,
        "feeds_the_pool_reads": own,
        "what_if_the_pool_read_the_stellar_dex_feed": { "feed": DEX, "note": "It does not. Same numbers, with feed and reference swapped for XLM.", "reserves": what_if },
    });
    println!("{}", serde_json::to_string_pretty(&out).unwrap());
}

#[cfg(test)]
mod test {
    use super::*;
    use firebreak_core::Round;

    fn ticks(prices: &[i128]) -> Vec<Tick> {
        (1u32..)
            .zip(prices)
            .map(|(i, &price)| {
                let ts = 300 * i as u64;
                Tick {
                    ledger: i * 60,
                    close: ts + 25,
                    round: Round { price, ts },
                }
            })
            .collect()
    }

    #[test]
    fn freezes_are_counted_and_a_wrong_level_without_a_freeze_shows() {
        let mut p = vec![10_000; 60];
        p[30] = 100_000;
        let (s, calm) = (ticks(&p), ticks(&[10_000; 60]));
        let run = |s: &[Tick], bad: &[u32]| {
            let v = judge(s, &frozen_policy(), &calm, bad, [0, u64::MAX]);
            let apart = &v["feeds_more_than_max_dev_bps_apart"];
            [
                &v["bad_prints_caught"],
                &v["false_alarms"],
                &apart["runs"],
                &apart["runs_without_a_freeze"],
            ]
            .map(|n| n.as_u64().unwrap())
        };
        assert_eq!(run(&s, &[31 * 60]), [1, 0, 1, 0]);
        assert_eq!(run(&s, &[]), [0, 1, 1, 0]);
        // Wrong from the first round on: it never leaves its own median.
        assert_eq!(run(&ticks(&[20_000; 60]), &[]), [0, 0, 1, 1]);
    }

    #[test]
    fn disagreeing_rounds_are_grouped_and_a_stale_feed_is_ignored() {
        let mut p = vec![10_000; 20];
        p[5..8].fill(20_000);
        p[12] = 5_000;
        let calm = ticks(&[10_000; 20]);
        assert_eq!(disagreements(&ticks(&p), &calm, 750), [(5, 7), (12, 12)]);
        assert_eq!(disagreements(&ticks(&p), &calm[..5], 750), [(5, 5)]);
    }

    /// What the contract's `valid` asks of these policies, and the frozen numbers.
    #[test]
    fn the_policies_keep_the_frozen_numbers_and_only_xlm_needs_a_reference() {
        for r in &RESERVES {
            let (mut p, frozen, c) = (policy(r), frozen_policy(), contract_policy(r));
            let xlm = r.name == "XLM";
            assert_eq!(p.cfg.require_ref, xlm);
            assert_eq!(c["refs"].as_array().unwrap().len(), xlm as usize);
            if xlm {
                assert_ne!(c["refs"][0]["source"]["Sep40"][0], c["feed"]);
                let (limit, band) = (p.cfg.ref_max_dev_bps, p.rec.band_bps);
                assert!((limit + 1) * (10_001 + band) <= (band + 1) * 10_000);
                p.cfg.require_ref = false;
                p.cfg.ref_max_dev_bps = frozen.cfg.ref_max_dev_bps;
            }
            assert_eq!((p.cfg, p.rec), (frozen.cfg, frozen.rec));
            assert_eq!(p.min_hold_ledgers, frozen.min_hold_ledgers);
        }
    }
}
