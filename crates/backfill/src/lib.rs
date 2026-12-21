//! Recorded rounds of Reflector's Stellar-DEX feed, and a walk over them that opens and closes
//! incidents with `firebreak_core::decide` and `recovered`. There is no second copy of the rule here.
use firebreak_core::{
    decide, math::deviation_bps, recovered, DecideCfg, RecoveryCfg, RefPrice, Round, Verdict,
};
use flate2::read::GzDecoder;
use std::{fs::File, io::Read, path::Path};

pub const ASSETS: usize = 52;
/// Reflector's round length in seconds.
pub const RESOLUTION: u64 = 300;
pub struct Row {
    pub ledger: u32,
    /// When the ledger that stored the round closed. This is `now` for the decision.
    pub close: u64,
    pub ts: u64,
    pub prices: [Option<i128>; ASSETS],
}

/// Reads a file written by `fetch/pack.py`.
pub fn load(path: &Path) -> Vec<Row> {
    let mut text = String::new();
    GzDecoder::new(File::open(path).unwrap_or_else(|e| panic!("{}: {e}", path.display())))
        .read_to_string(&mut text)
        .unwrap();
    let mut last = [None; ASSETS];
    text.lines()
        .map(|line| {
            let mut f = line.split(',');
            let mut num = || f.next().unwrap().parse::<u64>().unwrap();
            let (ledger, lag, ts) = (num() as u32, num(), num());
            let mut prices = [None; ASSETS];
            for (i, cell) in f.enumerate() {
                prices[i] = match cell {
                    "" => None,
                    "=" => last[i],
                    p => Some(p.parse().unwrap()),
                };
                last[i] = prices[i].or(last[i]);
            }
            Row {
                ledger,
                close: ts + lag,
                ts,
                prices,
            }
        })
        .collect()
}

/// One round of one asset, as the contract would see it.
#[derive(Clone, Copy)]
pub struct Tick {
    pub ledger: u32,
    pub close: u64,
    pub round: Round,
}

pub fn series(rows: &[Row], asset: usize) -> Vec<Tick> {
    rows.iter()
        .filter_map(|r| {
            let price = r.prices[asset]?;
            Some(Tick {
                ledger: r.ledger,
                close: r.close,
                round: Round { price, ts: r.ts },
            })
        })
        .collect()
}

#[derive(Clone)]
pub struct Policy {
    pub cfg: DecideCfg,
    pub rec: RecoveryCfg,
    pub min_hold_ledgers: u32,
    /// An incident that has not recovered after this many ledgers is counted as closed by the DAO.
    pub dao_after_ledgers: u32,
}

#[derive(Clone, Debug)]
pub struct Freeze {
    pub ledger: u32,
    pub ts: u64,
    pub verdict: Verdict,
    /// Seconds the incident stayed open, up to the last recorded round. 0 for "dao_only": unknown.
    pub open_secs: u64,
    /// "recovered", "dao", "open" (the data ended first) or "dao_only" (see [`dao_only`]).
    pub outcome: &'static str,
}

/// Whether only the DAO may close an incident opened on this evidence. The contract works this
/// out inside `trigger` (firebreak-policy/src/lib.rs), so this has to follow it by hand.
pub fn dao_only(v: &Verdict, refs: &[RefPrice], cfg: &DecideCfg) -> bool {
    let agrees = |price| deviation_bps(price, v.baseline).is_some_and(|d| d <= cfg.ref_max_dev_bps);
    v.baseline != v.median && (v.refs_used < 2 || !refs.iter().all(|r| agrees(r.price)))
}

/// Judges every round as soon as its ledger closes and returns the incidents.
pub fn walk(ticks: &[Tick], p: &Policy) -> Vec<Freeze> {
    walk_with(ticks, p, &|_| None)
}

/// The same with one reference: `reference(now)` is what a contract would read at that moment.
///
/// A `dao_only` incident blocks new ones for `dao_after_ledgers`, like any that never recovers.
/// When the DAO would really act is unknown, so no length is given for it.
pub fn walk_with(
    ticks: &[Tick],
    p: &Policy,
    reference: &dyn Fn(u64) -> Option<RefPrice>,
) -> Vec<Freeze> {
    let mut out: Vec<Freeze> = Vec::new();
    let mut open: Option<Freeze> = None;
    let mut window = Vec::with_capacity(20);
    for (i, t) in ticks.iter().enumerate() {
        window.clear();
        let from = i.saturating_sub((p.cfg.records as usize).max(p.rec.normal_rounds as usize));
        window.extend(ticks[from..=i].iter().rev().map(|t| t.round));
        let refs = reference(t.close);
        if let Some(f) = &mut open {
            let held = t.ledger.saturating_sub(f.ledger);
            let needs_dao = f.outcome == "dao_only";
            if !needs_dao {
                f.open_secs = t.close.saturating_sub(f.ts);
            }
            if !needs_dao
                && held >= p.min_hold_ledgers
                && recovered(
                    t.close,
                    &window,
                    refs.as_slice(),
                    f.verdict.baseline,
                    &p.rec,
                    &p.cfg,
                )
            {
                f.outcome = "recovered";
            } else if held >= p.dao_after_ledgers {
                if !needs_dao {
                    f.outcome = "dao";
                }
            } else {
                continue;
            }
            out.extend(open.take());
        }
        let v = decide(t.close, &window, refs.as_slice(), &p.cfg);
        if v.tripped {
            open = Some(Freeze {
                ledger: t.ledger,
                ts: t.close,
                verdict: v,
                open_secs: 0,
                outcome: if dao_only(&v, refs.as_slice(), &p.cfg) {
                    "dao_only"
                } else {
                    "open"
                },
            });
        }
    }
    out.extend(open);
    out
}

/// Whether the price that trips at round `i` is an older level coming back after the price sat
/// elsewhere, long enough for the median to follow it. Returns how many rounds it sat there.
/// The baseline is then the level in between, and the returned price can't recover to it.
pub fn old_level_returned(ticks: &[Tick], i: usize, v: &Verdict) -> Option<usize> {
    let nearer_current =
        |t: &Tick| t.round.price.abs_diff(v.current) < t.round.price.abs_diff(v.median);
    let held = ticks[..i]
        .iter()
        .rev()
        .take_while(|t| !nearer_current(t))
        .count();
    (held > 0 && held < i).then_some(held)
}

pub fn data(file: &str) -> std::path::PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("data")
        .join(file)
}

/// CODE of each feed asset, with the start of the issuer where two assets share a code, or the
/// contract address where the token has no `name()`.
pub fn names() -> Vec<String> {
    let v: Vec<serde_json::Value> =
        serde_json::from_reader(File::open(data("assets.json")).unwrap()).unwrap();
    let code = |n: &str| n.split(':').next().unwrap().to_string();
    let codes: Vec<_> = v.iter().map(|a| a["name"].as_str().map(code)).collect();
    v.iter()
        .zip(&codes)
        .map(|(a, c)| match a["name"].as_str() {
            Some("native") => "XLM".into(),
            Some(n) if codes.iter().filter(|x| *x == c).count() > 1 => {
                n[..n.find(':').unwrap() + 5].into()
            }
            Some(n) => code(n),
            None => a["contract"].as_str().unwrap().into(),
        })
        .collect()
}

/// The policy committed in eval/thresholds.json.
pub fn frozen_policy() -> Policy {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../eval/thresholds.json");
    let v: serde_json::Value = serde_json::from_reader(File::open(path).unwrap()).unwrap();
    let n = |k: &str| v["policy"][k].as_u64().unwrap();
    Policy {
        cfg: DecideCfg {
            records: n("records") as u32,
            min_history: n("min_history") as u32,
            max_dev_bps: n("max_dev_bps") as u32,
            max_age: n("max_age"),
            resolution: n("resolution"),
            ref_max_dev_bps: n("ref_max_dev_bps") as u32,
            require_ref: v["policy"]["require_ref"].as_bool().unwrap(),
        },
        rec: RecoveryCfg {
            normal_rounds: n("normal_rounds") as u32,
            band_bps: n("band_bps") as u32,
        },
        min_hold_ledgers: n("min_hold_ledgers") as u32,
        dao_after_ledgers: v["calibration"]["unresolved_after_ledgers"]
            .as_u64()
            .unwrap() as u32,
    }
}

pub mod attacks;
pub mod blend;

pub mod calibration {
    use super::*;

    /// Reserves of the YieldBlox pool on this feed: AQUA, XLM, EURC, USDGLO, CETES, USTRY.
    /// PYUSD joined the feed later and USDC is the feed's unit.
    pub const POOL_ASSETS: [usize; 6] = [1, 7, 9, 11, 12, 13];
    pub const RECORDS: [u32; 5] = [6, 9, 12, 15, 19];
    pub const MAX_DEV_BPS: [u32; 10] = [100, 150, 200, 300, 500, 750, 1000, 1500, 2000, 3000];

    pub fn policy(records: u32, max_dev_bps: u32) -> Policy {
        Policy {
            cfg: DecideCfg {
                records,
                min_history: records / 2,
                max_dev_bps,
                max_age: 2 * RESOLUTION,
                resolution: RESOLUTION,
                ref_max_dev_bps: max_dev_bps,
                require_ref: false,
            },
            rec: RecoveryCfg {
                normal_rounds: 6,
                band_bps: max_dev_bps,
            },
            min_hold_ledgers: 360,
            dao_after_ledgers: 120_960,
        }
    }

    /// Freezes allowed over the pool assets together: one per asset per quarter.
    pub fn budget(days: f64) -> usize {
        (POOL_ASSETS.len() as f64 * days / 91.25).floor() as usize
    }

    /// [records, max_dev_bps, freezes on pool assets, freezes on other assets]
    pub fn grid(rows: &[Row]) -> Vec<[usize; 4]> {
        let all: Vec<_> = (0..ASSETS).map(|a| series(rows, a)).collect();
        let mut out = Vec::new();
        for records in RECORDS {
            for x in MAX_DEV_BPS {
                let mut n = [0; 2];
                for (a, s) in all.iter().enumerate() {
                    n[!POOL_ASSETS.contains(&a) as usize] += walk(s, &policy(records, x)).len();
                }
                out.push([records as usize, x as usize, n[0], n[1]]);
            }
        }
        out
    }

    /// The rule written in thresholds.json: smallest deviation within budget, then longest window.
    pub fn choose(grid: &[[usize; 4]], budget: usize) -> (u32, u32) {
        let best = grid
            .iter()
            .filter(|g| g[2] <= budget)
            .min_by_key(|g| (g[1], usize::MAX - g[0]));
        let g = best.expect("no grid point is within the freeze budget");
        (g[0] as u32, g[1] as u32)
    }
}

#[cfg(test)]
mod test {
    use super::{calibration::*, *};

    fn ticks(prices: &[i128]) -> Vec<Tick> {
        (0u32..)
            .zip(prices)
            .map(|(i, &price)| {
                let ts = 300 * (i as u64 + 1);
                Tick {
                    ledger: i * 60,
                    close: ts + 25,
                    round: Round { price, ts },
                }
            })
            .collect()
    }

    #[test]
    fn a_spike_opens_one_incident_and_normal_prices_close_it() {
        let mut p = vec![10_000; 40];
        p[20] = 100_000;
        let f = walk(&ticks(&p), &policy(12, 500));
        assert_eq!(
            (f.len(), f[0].ledger, f[0].outcome),
            (1, 20 * 60, "recovered")
        );
        // Six normal rounds after the spike, which is also the minimum hold.
        assert_eq!(f[0].open_secs, 6 * 300);
    }

    #[test]
    fn committed_thresholds_are_what_the_rule_gives() {
        let (f, c) = (frozen_policy(), policy(19, 750));
        assert_eq!(
            (f.cfg, f.rec, f.min_hold_ledgers),
            (c.cfg, c.rec, c.min_hold_ledgers)
        );
        let rows = load(&data("calibration.csv.gz"));
        let days = (rows[rows.len() - 1].ts - rows[0].ts) as f64 / 86400.0;
        let freezes = |records, x| -> usize {
            POOL_ASSETS
                .iter()
                .map(|&a| walk(&series(&rows, a), &policy(records, x)).len())
                .sum()
        };
        // The full grid takes minutes in a debug build; these points around the choice settle it.
        assert!(freezes(19, 750) <= budget(days));
        assert!(RECORDS.iter().all(|&n| freezes(n, 500) > budget(days)));
    }

    #[test]
    fn a_required_reference_must_be_fresh_and_disagree() {
        let mut p = vec![10_000; 40];
        p[20] = 100_000;
        let mut required = policy(12, 500);
        required.cfg.require_ref = true;
        let freezes = |price, age| {
            walk_with(&ticks(&p), &required, &|now| {
                Some(RefPrice {
                    price,
                    ts: now.saturating_sub(age),
                    max_age: 600,
                })
            })
            .len()
        };
        assert_eq!(freezes(10_000, 0), 1);
        assert_eq!(freezes(10_000, 601), 0);
        assert_eq!(walk(&ticks(&p), &required).len(), 0);
    }

    #[test]
    fn a_baseline_from_the_references_needs_two_that_agree() {
        let cfg = policy(12, 500).cfg;
        let at = |price, ts| RefPrice {
            price,
            ts,
            max_age: 600,
        };
        let rounds: Vec<_> = (0..13)
            .map(|i| Round {
                price: 20_000,
                ts: 9_000 - 300 * i,
            })
            .collect();
        let needs_dao = |refs: &[RefPrice]| {
            let v = decide(9_000, &rounds, refs, &cfg);
            assert!(v.tripped);
            dao_only(&v, refs, &cfg)
        };
        assert!(needs_dao(&[at(10_000, 9_000)]));
        assert!(!needs_dao(&[at(10_000, 9_000), at(10_100, 9_000)]));
        assert!(needs_dao(&[at(10_000, 9_000), at(12_000, 9_000)]));
        // A stale reference that differs is not used, but it still counts against the baseline.
        assert!(needs_dao(&[
            at(10_000, 9_000),
            at(10_100, 9_000),
            at(12_000, 1_000)
        ]));

        // Same spike as above. The reference sides with the median, so evidence reopens the pool.
        let mut p = vec![10_000; 40];
        p[20] = 100_000;
        let one = |price| walk_with(&ticks(&p), &policy(12, 500), &|now| Some(at(price, now)));
        assert_eq!(one(10_000)[0].outcome, "recovered");
        // It contradicts the median: normal prices no longer close the incident.
        let f = one(20_000);
        assert_eq!((f.len(), f[0].outcome, f[0].open_secs), (1, "dao_only", 0));
    }

    #[test]
    fn an_old_level_that_returns_waits_for_the_dao() {
        // 7.2% down does not trip, but coming back is 7.8% up from the shifted median.
        let mut p = vec![10_000; 60];
        p[20..31].fill(9_280);
        let (t, p) = (ticks(&p), policy(19, 750));
        let f = walk(&t, &p);
        assert_eq!((f.len(), f[0].ledger, f[0].outcome), (1, 31 * 60, "open"));
        assert_eq!(old_level_returned(&t, 31, &f[0].verdict), Some(11));

        let mut spike = vec![10_000; 40];
        spike[20] = 100_000;
        let t = ticks(&spike);
        assert_eq!(old_level_returned(&t, 20, &walk(&t, &p)[0].verdict), None);
    }

    #[test]
    fn a_new_level_waits_for_the_dao() {
        let mut p = vec![10_000; 20];
        p.extend([20_000; 20]);
        let f = walk(&ticks(&p), &policy(12, 500));
        assert_eq!((f.len(), f[0].outcome), (1, "open"));
    }

    #[test]
    fn rule_takes_the_smallest_deviation_then_the_longest_window() {
        let grid = [
            [6, 100, 9, 0],
            [6, 200, 2, 0],
            [12, 200, 3, 0],
            [19, 200, 4, 0],
            [19, 300, 0, 0],
        ];
        assert_eq!(choose(&grid, 3), (12, 200));
    }
}
