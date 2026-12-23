//! Example, not endorsed by the pool's owners. Made after seeing the holdout, so it is not blind.
//!
//! Several policies side by side for each reserve of the Fixed v2.1 Blend pool, on the feed that pool
//! reads. A policy is chosen on the earlier rounds and reported on the later ones.
//! Prints eval/fixed-v2.1-example.json. Changes nothing in the other runs.
//!
//!     cargo run --locked --release -p firebreak-backfill --bin fixed_example > eval/fixed-v2.1-example.json
use firebreak_backfill::{attacks, *};
use firebreak_core::{decide, math::deviation_bps, Reason, RefPrice, Round};
use flate2::read::GzDecoder;
use serde_json::{json, Map, Value};
use std::{collections::HashMap, io::Read};

const LABEL: [&str; 2] = [
    "Example, not endorsed by the pool's owners",
    "Made after seeing the holdout, so it is not blind",
];
const FEED: &str = "CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN";
const DEX: &str = "CALI2BYU2JE6WVRUFYTS6MSBNEHGJ35P4AVCZYF3B6QOE3QKOB2PLE6M";
const MAX_AGE: u64 = 2 * RESOLUTION;
/// `MaxAge` of the pool's price adapter.
const ADAPTER_MAX_AGE: u64 = 900;
/// Prices reached by the generated attacks, as a multiple of the real one (or its inverse).
const SIZES: [f64; 5] = [1.15, 1.25, 1.5, 2.0, 100.0];
/// Freezes on a wrong price, by hand check against Binance and the Stellar-DEX feed: none.
/// See eval/fixed-v2.1-example.md.
const BAD_PRINTS: [(&str, u32); 0] = [];

struct Reserve {
    name: &'static str,
    token: &'static str,
    /// Index on the Stellar-DEX feed. None for USDC: it is that feed's unit.
    dex: Option<usize>,
    /// Collateral and liability factor. They are equal for each of the three.
    factor: f64,
    /// `max_dev` of the pool's price adapter, in percent.
    adapter_max_dev: i128,
    /// Read at ledger 66152316: supplied, borrowed, held by the pool (whole tokens), maximum
    /// utilisation, supply cap (whole tokens) and the pool's own price in USD.
    state: State,
}

struct State {
    supplied: f64,
    borrowed: f64,
    held: f64,
    max_util: f64,
    supply_cap: f64,
    price: f64,
}

/// In the order of the pool's get_reserve_list, which is also the order of the columns below.
const RESERVES: [Reserve; 3] = [
    Reserve {
        name: "XLM",
        token: "CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA",
        dex: Some(7),
        factor: 0.75,
        adapter_max_dev: 60,
        state: State {
            supplied: 700_266_684.97,
            borrowed: 665_123.77,
            held: 699_601_561.48,
            max_util: 0.7,
            supply_cap: 1e10,
            price: 0.1144577,
        },
    },
    Reserve {
        name: "USDC",
        token: "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75",
        dex: None,
        factor: 0.95,
        adapter_max_dev: 20,
        state: State {
            supplied: 13_870_848.72,
            borrowed: 12_385_959.86,
            held: 1_485_042.78,
            max_util: 0.9,
            supply_cap: 1e9,
            price: 0.9998133,
        },
    },
    Reserve {
        name: "EURC",
        token: "CDTKPWPLOURQA2SGTKTUQOWRCBZEORB4BWBOMJ3D3ZTQQSGE5F6JBQLV",
        dex: Some(9),
        factor: 0.95,
        adapter_max_dev: 20,
        state: State {
            supplied: 47_461.68,
            borrowed: 39_406.43,
            held: 8_055.48,
            max_util: 0.9,
            supply_cap: 1e9,
            price: 1.0673685,
        },
    },
];

/// Trip distance and whether the Stellar-DEX feed is a required reference. The order is the order of
/// preference when the earlier rounds can't separate them: the frozen numbers come first.
const CONFIGS: [(&str, u32, bool); 6] = [
    ("frozen_750", 750, false),
    ("frozen_750_reference_required", 750, true),
    ("tighter_500", 500, false),
    ("tighter_500_reference_required", 500, true),
    ("looser_1000", 1000, false),
    ("looser_1000_reference_required", 1000, true),
];

/// Seven under the largest value the contract accepts at this band: 690 at 750, as elsewhere in eval/.
fn ref_limit(band: u32) -> u32 {
    (band + 1) * 10_000 / (10_001 + band) - 1 - 7
}

fn policy(distance: u32, reference: bool) -> Policy {
    let mut p = frozen_policy();
    p.cfg.max_dev_bps = distance;
    p.rec.band_bps = distance;
    p.cfg.require_ref = reference;
    p.cfg.ref_max_dev_bps = if reference {
        ref_limit(distance)
    } else {
        distance
    };
    p
}

/// The price multiple from which borrowing against this reserve, or borrowing it, and walking away
/// pays. The other side of the loan is a stablecoin at 0.95.
fn harmful(r: &Reserve) -> f64 {
    1.0 / (r.factor * 0.95)
}

fn cents(x: f64) -> f64 {
    (x * 100.0).round() / 100.0
}

/// Every way one wrong price can pay: too high on the collateral, or too low on what is borrowed.
/// `gain` is borrowed value minus collateral left behind, at the largest single error the pool's own
/// check lets through. It ignores fees, slippage and whether the attacker has the collateral.
fn exposure() -> Vec<Value> {
    let mut out = Vec::new();
    for bad in &RESERVES {
        for other in RESERVES.iter().filter(|o| o.name != bad.name) {
            let limit = bad.adapter_max_dev as f64 / 100.0;
            for (direction, collateral, borrow, largest) in [
                ("too high", bad, other, 1.0 + limit),
                ("too low", other, bad, 1.0 / (1.0 - limit)),
            ] {
                let pays_from = 1.0 / (collateral.factor * borrow.factor);
                let gain = (1.0 - pays_from / largest).max(0.0);
                let b = &borrow.state;
                let room = (b.supplied * b.max_util - b.borrowed).clamp(0.0, b.held);
                let of = |tokens: f64| {
                    json!({ "tokens": cents(tokens), "usd": cents(tokens * b.price),
                    "collateral_usd": (gain > 0.0).then(|| cents(tokens * b.price * (1.0 - gain))), "gain_usd": cents(tokens * b.price * gain) })
                };
                out.push(json!({ "wrong_price": bad.name, "direction": direction, "collateral": collateral.name, "borrowed": borrow.name,
                    "pays_from_multiple": (pays_from * 1e4).round() / 1e4, "largest_multiple_in_one_accepted_print": (largest * 1e4).round() / 1e4,
                    "one_print_can_pay": gain > 0.0, "gain_pct_of_borrowed": cents(gain * 100.0),
                    "up_to_max_utilisation": of(room), "everything_the_pool_holds": of(b.held) }));
            }
        }
    }
    out
}

/// The pool's own check: the newest price, if it is fresh and close enough to the round before it.
/// The older price is looked for at most 15 minutes further back, and without one there is no price.
/// Checked against the adapter's deployed WASM, see eval/fixed-v2.1-example.md.
fn adapter(now: u64, rounds: &[Round], max_dev: i128) -> Option<Round> {
    let [new, old, ..] = rounds else { return None };
    let fresh = new.ts + ADAPTER_MAX_AGE >= now;
    let near = new.ts - old.ts <= ADAPTER_MAX_AGE;
    let small = (new.price - old.price).abs() <= old.price * max_dev / 100;
    (fresh && near && small).then_some(*new)
}

/// The newest round of the Stellar-DEX feed already on-chain at `now`, if it is still fresh.
fn latest(dex: &[Tick], now: u64) -> Option<RefPrice> {
    let t = dex[..dex.partition_point(|t| t.close <= now)].last()?;
    (t.round.ts + MAX_AGE >= now).then_some(RefPrice {
        price: t.round.price,
        ts: t.round.ts,
        max_age: MAX_AGE,
    })
}

/// The external feed's rounds up to `end`: XLM, USDC, EURC. From 19 Feb 2026 EURC is in another file.
fn own_feed(end: u64) -> Vec<Row> {
    let mut rows = load(&data("fixed-external-early.csv.gz"));
    let joined = rows[rows.len() - 1].ts;
    let mut text = String::new();
    GzDecoder::new(std::fs::File::open(data("reference-cex.csv.gz")).unwrap())
        .read_to_string(&mut text)
        .unwrap();
    let eurc: HashMap<u64, i128> = text
        .lines()
        .map(|l| {
            let f: Vec<_> = l.split(',').collect();
            (f[0].parse().unwrap(), f[3].parse().unwrap())
        })
        .collect();
    let later = load(&data("etherfuse-reflector-external.csv.gz"));
    rows.extend(
        later
            .into_iter()
            .filter(|r| r.ts > joined && r.ts <= end)
            .map(|mut r| {
                r.prices[2] = Some(eurc[&r.ts]);
                r
            }),
    );
    rows
}

fn usd(price: i128) -> f64 {
    price as f64 / 1e14
}

fn hours(secs: u64) -> f64 {
    (secs as f64 / 36.0).round() / 100.0
}

/// What one policy does on the recorded rounds from `span[0]` to `span[1]`.
fn replay(s: &[Tick], p: &Policy, dex: &[Tick], bad: &[u32], span: [u64; 2]) -> Value {
    let inside = |ts: u64| (span[0]..=span[1]).contains(&ts);
    let reference = |now| latest(dex, now).filter(|_| p.cfg.require_ref);
    let f: Vec<_> = walk_with(s, p, &reference)
        .into_iter()
        .filter(|f| inside(f.ts))
        .collect();
    let caught = f.iter().filter(|f| bad.contains(&f.ledger)).count();
    let needs_dao = |f: &&Freeze| matches!(f.outcome, "dao_only" | "dao");
    let list: Vec<_> = f
        .iter()
        .map(|f| {
            json!({ "ledger": f.ledger, "ts": f.ts, "reason": format!("{:?}", f.verdict.reason),
                "price": usd(f.verdict.current), "median": usd(f.verdict.median), "dev_bps": f.verdict.dev_bps,
                "stellar_dex": latest(dex, f.ts).map(|r| usd(r.price)),
                "verdict": if bad.contains(&f.ledger) { "bad print" } else { "false alarm" },
                "outcome": f.outcome, "open_secs": (f.outcome != "dao_only").then_some(f.open_secs) })
        })
        .collect();

    let (mut blind, mut dao_rounds) = (0, 0);
    for (i, t) in s.iter().enumerate().filter(|(_, t)| inside(t.close)) {
        let from = i.saturating_sub(p.cfg.records as usize);
        let window: Vec<_> = s[from..=i].iter().rev().map(|t| t.round).collect();
        let refs = reference(t.close);
        let v = decide(t.close, &window, refs.as_slice(), &p.cfg);
        dao_rounds += (v.tripped && dao_only(&v, refs.as_slice(), &p.cfg)) as usize;
        // Until the next round lands the policy judges this one, as long as it is fresh.
        let next = s.get(i + 1).map_or(t.close, |n| n.close);
        let judges = !matches!(v.reason, Reason::Stale | Reason::ShortHistory)
            && !(p.cfg.require_ref && refs.is_none());
        let until = if judges {
            (t.round.ts + p.cfg.max_age).clamp(t.close, next)
        } else {
            t.close
        };
        blind += next - until;
    }
    json!({
        "freezes": f.len(), "bad_prints_caught": caught, "false_alarms": f.len() - caught,
        "needs_the_dao": f.iter().filter(needs_dao).count(),
        "frozen_hours": hours(f.iter().map(|f| f.open_secs).sum()), "blind_hours": hours(blind),
        "rounds_where_a_trigger_needs_the_dao": dao_rounds, "list": list,
    })
}

/// The feed itself in a period: how far it moved, and what the pool's own check refused.
fn feed_facts(s: &[Tick], r: &Reserve, dex: &[Tick], span: [u64; 2]) -> Value {
    let p = policy(750, false);
    let (mut rounds, mut refused, mut far, mut seen) = (0, 0, 0, 0);
    let (mut from_median, mut from_dex, mut step) = ((0, 0), (0, 0), (0, 0));
    for (i, t) in s.iter().enumerate().skip(1) {
        if !(span[0]..=span[1]).contains(&t.close) {
            continue;
        }
        let from = i.saturating_sub(p.cfg.records as usize);
        let window: Vec<_> = s[from..=i].iter().rev().map(|t| t.round).collect();
        rounds += 1;
        refused += adapter(t.close, &window, r.adapter_max_dev).is_none() as usize;
        from_median = from_median.max((decide(t.close, &window, &[], &p.cfg).dev_bps, t.round.ts));
        let jump = deviation_bps(t.round.price, s[i - 1].round.price).unwrap();
        step = step.max((jump, t.round.ts));
        if let Some(d) = latest(dex, t.close).and_then(|x| deviation_bps(t.round.price, x.price)) {
            seen += 1;
            far += (d > 500) as usize;
            from_dex = from_dex.max((d, t.round.ts));
        }
    }
    let at = |x: (u32, u64)| json!({ "bps": x.0, "ts": x.1 });
    json!({ "rounds": rounds, "refused_by_the_pools_own_check": refused, "largest_step_between_rounds": at(step),
        "largest_distance_from_median": at(from_median),
        "largest_distance_from_stellar_dex": (seen > 0).then(|| at(from_dex)),
        "rounds_more_than_500_bps_from_stellar_dex": (seen > 0).then_some(far) })
}

/// One generated attack, judged by every policy.
struct Attack {
    shape: &'static str,
    size: f64,
    /// The pool's own check handed out a harmful price at some point.
    accepted: bool,
    /// Per policy: tripped no later than the first harmful round, tripped at least one round before the
    /// pool got a harmful price, needs the DAO, needs it if triggered on some later round.
    got: Vec<[bool; 4]>,
}

/// First attack round at which the pool's own check hands out a harmful price.
fn accepted_at(s: &[Tick], start: usize, shape: &attacks::Shape, r: &Reserve) -> Option<usize> {
    let off = |f: f64| f.max(1.0 / f) >= harmful(r);
    let mut fed = vec![s[start - 1].round, s[start - 2].round];
    let mut factor = 1.0;
    shape.iter().enumerate().position(|(i, f)| {
        let t = &s[start + i];
        if let Some(f) = f {
            let price = (t.round.price as f64 * f) as i128;
            fed.insert(
                0,
                Round {
                    price,
                    ts: t.round.ts,
                },
            );
            factor = *f;
        }
        off(factor) && adapter(t.close, &fed, r.adapter_max_dev).is_some()
    })
}

/// The shapes of attacks.rs at 40 starting points inside `span`. Left out: shapes that never reach a
/// harmful price on this reserve, and starts where a policy trips on the real prices.
fn attack(
    s: &[Tick],
    r: &Reserve,
    dex: &[Tick],
    policies: &[Policy],
    span: [u64; 2],
) -> Vec<Attack> {
    let first = s.partition_point(|t| t.close < span[0]);
    let last = s.partition_point(|t| t.close <= span[1]);
    let mut out = Vec::new();
    for size in SIZES {
        for (name, shape) in attacks::shapes(size) {
            let harm = shape
                .iter()
                .position(|f| f.is_some_and(|f| f.max(1.0 / f) >= harmful(r)));
            let Some(harm) = harm else { continue };
            for k in 0..40 {
                let start = first + 40 + k * (last - first - 40 - shape.len()) / 40;
                let runs: Option<Vec<_>> = policies
                    .iter()
                    .map(|p| {
                        let reference = |now| latest(dex, now).filter(|_| p.cfg.require_ref);
                        attacks::run(s, start, &shape, p, &reference)
                    })
                    .collect();
                let Some(runs) = runs else { continue };
                let accepted = accepted_at(s, start, &shape, r);
                let got = runs.iter().map(|o| {
                    let ahead = |t: usize| accepted.is_none_or(|a| t < a);
                    [
                        o.trip.is_some_and(|t| t <= harm),
                        o.trip.is_some_and(ahead),
                        o.dao_only,
                        o.dao_only_if_late,
                    ]
                });
                out.push(Attack {
                    shape: name,
                    size,
                    accepted: accepted.is_some(),
                    got: got.collect(),
                });
            }
        }
    }
    out
}

fn pct(n: usize, of: usize) -> f64 {
    (n as f64 * 1e4 / of as f64).round() / 100.0
}

/// Totals of one policy (column `c`) over many attacks.
fn attack_score(all: &[Attack], c: usize) -> Value {
    let n = |k: usize| all.iter().filter(|a| a.got[c][k]).count();
    let accepted: Vec<_> = all.iter().filter(|a| a.accepted).collect();
    let both = |k: usize| accepted.iter().filter(|a| a.got[c][k]).count();
    json!({ "in_time": n(0), "in_time_pct": pct(n(0), all.len()),
        "of_those_the_pool_accepts": { "in_time": both(0), "in_time_pct": pct(both(0), accepted.len()), "a_round_or_more_ahead": both(1) },
        "needs_the_dao": n(2), "needs_the_dao_if_triggered_late": n(3) })
}

/// What the choice looks at, all of it from the earlier period.
#[derive(Clone, Copy)]
struct Score {
    freezes: usize,
    needs_dao: usize,
    in_time: usize,
}

/// The rule: at most `budget` freezes and none that needs the DAO, then the most attacks caught in time.
/// Returns every policy that ties for first place, in order of preference. Empty: Shadow only.
fn choose(scores: &[Option<Score>], budget: usize) -> Vec<usize> {
    let allowed = |s: &Score| s.freezes <= budget && s.needs_dao == 0;
    let best = scores
        .iter()
        .flatten()
        .filter(|s| allowed(s))
        .map(|s| s.in_time)
        .max();
    (0..scores.len())
        .filter(|&i| scores[i].is_some_and(|s| allowed(&s) && Some(s.in_time) == best))
        .collect()
}

fn main() {
    let mut dex_rows = load(&data("calibration.csv.gz"));
    let split = dex_rows[dex_rows.len() - 1].ts;
    dex_rows.extend(load(&data("holdout.csv.gz")));
    let rows = own_feed(dex_rows[dex_rows.len() - 1].ts);
    let end = rows[rows.len() - 1].close;
    // By the second the round was on-chain. The split is the one of eval/thresholds.json.
    let spans = [
        ("earlier", [rows[0].close, split]),
        ("later", [split + 1, end]),
    ];
    let days = (split - rows[0].close) as f64 / 86_400.0;
    let budget = (days / 91.25).floor() as usize;

    let mut reserves = Vec::new();
    for (column, r) in RESERVES.iter().enumerate() {
        let s = series(&rows, column);
        let dex = r.dex.map(|i| series(&dex_rows, i)).unwrap_or_default();
        let bad: Vec<_> = BAD_PRINTS
            .iter()
            .filter(|b| b.0 == r.name)
            .map(|b| b.1)
            .collect();
        let used: Vec<_> = CONFIGS.iter().filter(|c| !c.2 || r.dex.is_some()).collect();
        let policies: Vec<_> = used.iter().map(|c| policy(c.1, c.2)).collect();
        let mut periods = Map::new();
        let mut all = Vec::new();
        let mut scores = Vec::new();
        for (period, span) in spans {
            let runs = attack(&s, r, &dex, &policies, span);
            let mut by_policy = Map::new();
            for (c, (p, cfg)) in policies.iter().zip(&used).enumerate() {
                let v = replay(&s, p, &dex, &bad, span);
                if period == "earlier" {
                    scores.push(Some(Score {
                        freezes: v["freezes"].as_u64().unwrap() as usize,
                        needs_dao: v["needs_the_dao"].as_u64().unwrap() as usize,
                        in_time: runs.iter().filter(|a| a.got[c][0]).count(),
                    }));
                }
                by_policy.insert(
                    cfg.0.into(),
                    json!({ "recorded_rounds": v, "generated_attacks": attack_score(&runs, c) }),
                );
            }
            periods.insert(period.into(), json!({ "from_ts": span[0], "to_ts": span[1], "feed": feed_facts(&s, r, &dex, span),
                "attack_runs": runs.len(), "attack_runs_where_the_pool_accepts_a_harmful_price": runs.iter().filter(|a| a.accepted).count(),
                "policies": by_policy }));
            all.extend(runs);
        }
        let tied = choose(&scores, budget);
        let mut shapes: Vec<Value> = Vec::new();
        for group in SIZES.iter().flat_map(|m| {
            attacks::shapes(*m)
                .into_iter()
                .map(move |(name, _)| (*m, name))
        }) {
            let g: Vec<_> = all.iter().filter(|a| (a.size, a.shape) == group).collect();
            if g.is_empty() {
                continue;
            }
            let count = |c: usize| g.iter().filter(|a| a.got[c][0]).count();
            let in_time: Map<_, _> = used
                .iter()
                .enumerate()
                .map(|(c, cfg)| (cfg.0.to_string(), count(c).into()))
                .collect();
            shapes.push(json!({ "shape": group.1, "multiple": group.0, "runs": g.len(),
                "pool_accepts_a_harmful_price": g.iter().filter(|a| a.accepted).count(), "in_time": in_time }));
        }
        reserves.push(json!({
            "reserve": r.name, "asset": r.token, "feed_asset": { "Other": r.name },
            "adapter_max_dev_pct": r.adapter_max_dev as u32, "collateral_and_liability_factor": r.factor,
            "harmful_from_multiple": (harmful(r) * 1e4).round() / 1e4,
            "reference": r.dex.map(|_| DEX),
            "state": { "supplied": r.state.supplied, "borrowed": r.state.borrowed, "held": r.state.held, "max_utilisation": r.state.max_util,
                "supply_cap": r.state.supply_cap, "price_usd": r.state.price },
            "periods": periods,
            "chosen_on_the_earlier_period": { "policy": tied.first().map_or("none: Shadow only", |i| used[*i].0),
                "tied_for_first": tied.iter().map(|i| used[*i].0).collect::<Vec<_>>() },
            "attacks_by_shape_both_periods": shapes,
        }));
    }

    let policies: Map<_, _> = CONFIGS
        .iter()
        .map(|c| {
            let p = policy(c.1, c.2);
            let v = json!({ "records": p.cfg.records, "min_history": p.cfg.min_history, "max_dev_bps": p.cfg.max_dev_bps,
                "max_age": p.cfg.max_age, "ref_max_dev_bps": p.cfg.ref_max_dev_bps, "require_ref": p.cfg.require_ref,
                "level": 2, "min_hold_ledgers": p.min_hold_ledgers, "normal_rounds": p.rec.normal_rounds, "band_bps": p.rec.band_bps });
            (c.0.to_string(), v)
        })
        .collect();
    let out = json!({
        "label": LABEL,
        "command": "cargo run --locked --release -p firebreak-backfill --bin fixed_example > eval/fixed-v2.1-example.json",
        "pool": {
            "name": "Fixed v2.1", "contract": "CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO",
            "read_at_ledger": 66152160, "read_at_ts": 1798052220, "status": 0,
            "oracle_adapter": "CCVTVW2CVA7JLH4ROQGP3CU4T3EXVCK66AZGSM4MUQPXAI4QHCZPOATS",
            "adapter_wasm": "41df04894bf2d8291492326f7a6ab9c90a90cc9828e31990ce8aeeab42680bfd",
            "adapter_instance_last_changed_at_ledger": 56569360,
            "adapter_max_age": ADAPTER_MAX_AGE,
            "feed": FEED,
            "state_read_at_ledger": 66152316, "state_read_at_ts": 1798052995,
        },
        "definitions": {
            "earlier, later": "split at the end of the calibration period of eval/thresholds.json",
            "bad print": "a freeze on a wrong price, by hand check. The ledgers are in BAD_PRINTS in the source",
            "false alarm": "every other freeze, also one caused by a wrong reference",
            "needs_the_dao": "dao_only: evidence can never reopen the pool. dao: not recovered after about 7 days",
            "frozen_hours": "leaves out dao_only freezes, because their length is unknown",
            "blind_hours": "time in which the policy could not trip: no fresh round, too few rounds for a median, or no fresh required reference",
            "in_time": "tripped no later than the first harmful round. The trigger still has to land before the borrow",
            "a_round_or_more_ahead": "tripped at least one round before the pool's own check handed out a harmful price",
            "harmful_from_multiple": "1 / (factor x 0.95): from here borrowing and walking away pays, in either direction",
        },
        "choice_rule": { "budget_of_freezes_per_reserve": budget, "earlier_period_days": (days * 10.0).round() / 10.0,
            "text": "On the earlier period only: at most one freeze per quarter and none that needs the DAO, then the most generated attacks caught in time. A tie goes to the policy listed first." },
        "policies": policies,
        "what_one_wrong_price_could_do": exposure(),
        "reserves": reserves,
    });
    println!("{}", serde_json::to_string_pretty(&out).unwrap());
}

#[cfg(test)]
mod test {
    use super::*;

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
    fn the_policies_fit_the_contract_and_the_first_is_the_frozen_one() {
        let (p, frozen) = (policy(750, false), frozen_policy());
        assert_eq!((p.cfg, p.rec), (frozen.cfg, frozen.rec));
        assert_eq!(ref_limit(750), 690);
        // refs_fit_band in firebreak-policy.
        let fits = |r: u32, band: u32| (r + 1) * (10_001 + band) <= (band + 1) * 10_000;
        for (_, distance, reference) in CONFIGS {
            let p = policy(distance, reference);
            assert!(p.rec.band_bps <= p.cfg.max_dev_bps);
            assert!(!reference || fits(p.cfg.ref_max_dev_bps + 7, distance));
            assert!(!fits(ref_limit(distance) + 8, distance));
        }
        assert_ne!(DEX, FEED);
    }

    #[test]
    fn the_pools_own_check_needs_a_close_and_recent_older_round() {
        let round = |price, ts| Round { price, ts };
        let ok = |rounds: &[Round], now| adapter(now, rounds, 20).is_some();
        assert!(ok(&[round(120, 1200), round(100, 900)], 1225));
        assert!(!ok(&[round(121, 1200), round(100, 900)], 1225));
        assert!(ok(&[round(80, 1200), round(100, 900)], 2100));
        assert!(!ok(&[round(80, 1200), round(100, 900)], 2101));
        assert!(ok(&[round(100, 1200), round(100, 300)], 1225));
        assert!(!ok(&[round(100, 1500), round(100, 300)], 1525));
        assert!(!ok(&[round(100, 1200)], 1225));
    }

    #[test]
    fn a_print_inside_the_adapter_limit_reaches_the_pool_at_once() {
        let s = ticks(&[1_000_000; 1000]);
        let eurc = &RESERVES[2];
        let at = |shape: &attacks::Shape| accepted_at(&s, 60, shape, eurc);
        assert_eq!(at(&vec![Some(1.15)]), Some(0));
        assert_eq!(at(&vec![Some(1.5), Some(1.5)]), Some(1));
        assert_eq!(at(&vec![Some(1.05); 3]), None);
        let runs = attack(&s, eurc, &[], &[policy(750, false)], [0, u64::MAX]);
        let spike: Vec<_> = runs
            .iter()
            .filter(|a| (a.shape, a.size) == ("single spike", 1.15))
            .collect();
        assert_eq!(spike.len(), 40);
        assert!(spike
            .iter()
            .all(|a| a.accepted && a.got[0] == [true, false, false, false]));
    }

    #[test]
    fn exposure_follows_the_factors_and_the_adapter_limit() {
        let all = exposure();
        let row = |bad: &str, direction: &str, other: &str| {
            let hit = |v: &&Value| {
                let pair = [&v["collateral"], &v["borrowed"]];
                v["wrong_price"] == bad
                    && v["direction"] == direction
                    && pair.iter().any(|p| **p == other)
            };
            all.iter().find(hit).unwrap()
        };
        // 1 - 1.4035 / 1.6 of 1,485,042.78 USDC, leaving 1.3 million of XLM behind.
        let high = row("XLM", "too high", "USDC");
        assert_eq!(high["borrowed"], "USDC");
        assert_eq!(high["gain_pct_of_borrowed"], 12.28);
        assert_eq!(high["up_to_max_utilisation"]["tokens"], 97_803.99);
        // Down 60% is a factor of 2.5.
        let low = row("XLM", "too low", "USDC");
        assert_eq!(low["borrowed"], "XLM");
        assert_eq!(low["gain_pct_of_borrowed"], 43.86);
        // 20% on a stablecoin is not enough against XLM's lower factor.
        assert_eq!(row("USDC", "too high", "XLM")["one_print_can_pay"], false);
    }

    #[test]
    fn replay_counts_freezes_and_blind_time() {
        let mut p = vec![10_000; 60];
        p[30] = 100_000;
        let (s, calm) = (ticks(&p), ticks(&[10_000; 60]));
        let run = |reference, dex: &[Tick], bad: &[u32]| {
            let v = replay(&s, &policy(750, reference), dex, bad, [0, u64::MAX]);
            let n = |k: &str| v[k].as_f64().unwrap();
            (
                n("bad_prints_caught"),
                n("false_alarms"),
                n("needs_the_dao"),
                n("blind_hours"),
            )
        };
        // Nine rounds of 5 minutes before there is enough history.
        assert_eq!(run(false, &[], &[31 * 60]), (1.0, 0.0, 0.0, 0.75));
        assert_eq!(run(false, &[], &[]), (0.0, 1.0, 0.0, 0.75));
        assert_eq!(run(true, &calm, &[]), (0.0, 1.0, 0.0, 0.75));
        // Without the required reference it is blind from the first round to the last.
        assert_eq!(run(true, &[], &[]), (0.0, 0.0, 0.0, 4.92));
        // A wrong reference freezes a feed that is right, and only the DAO can reopen.
        let mut wrong = vec![10_000; 60];
        wrong[40] = 12_000;
        assert_eq!(run(true, &ticks(&wrong), &[]).2, 1.0);
    }

    #[test]
    fn the_choice_needs_budget_and_no_dao_then_counts_attacks() {
        let s = |freezes, needs_dao, in_time| {
            Some(Score {
                freezes,
                needs_dao,
                in_time,
            })
        };
        assert_eq!(choose(&[s(0, 0, 5), s(2, 0, 9), s(1, 1, 9)], 1), [0]);
        assert_eq!(choose(&[s(0, 0, 5), s(1, 0, 7), s(0, 0, 7)], 1), [1, 2]);
        assert!(choose(&[s(2, 0, 5), None], 1).is_empty());
    }

    #[test]
    fn the_joined_feed_is_in_order_and_complete() {
        let end = load(&data("holdout.csv.gz")).last().unwrap().ts;
        let rows = own_feed(end);
        assert!(rows.len() > 114_000);
        assert!(rows.windows(2).all(|w| w[0].ts < w[1].ts));
        assert!(rows
            .iter()
            .all(|r| r.prices[..3].iter().all(Option::is_some)));
    }
}
