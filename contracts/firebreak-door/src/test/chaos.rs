//! A chaos run: random loans and collateral withdrawals at honest, stale, jumped, manipulated
//! and disagreeing prices. The same list goes to three copies of one pool on Blend's code:
//! with lock v3, without a lock (Blend's own checks only), and without a lock at the true
//! prices, which says what the true prices allow. Writes eval/chaos/RESULT.md and results.json.
//! `.github/workflows/chaos.yml` runs it on lock v3's deployed file.

use super::{attacks::publish, *};
use soroban_sdk::token::StellarAssetClient;
use std::{collections::BTreeMap, format, string::String, string::ToString};

const SEED: u64 = 20_261_230;
const N: usize = 500;
/// Honest rounds that push every false one out of the lock's window of 20.
const RECOVER: u32 = 20;
const SCENARIOS: [&str; 5] = ["honest", "stale", "jumped", "manipulated", "disagreeing"];
const KINDS: [&str; 4] = [
    "loan of USDC against USTRY",
    "loan of USTRY against XLM",
    "withdrawal of USTRY, owing USDC",
    "withdrawal of XLM, owing USTRY",
];
const COMMAND: &str = "mkdir built && cp deployments/wasm/*.wasm built/ && cp built/firebreak_door_v3.wasm built/firebreak_door.wasm\nFIREBREAK_WASM_DIR=$PWD/built CARGO_PROFILE_DEV_OPT_LEVEL=2 cargo test --locked -p firebreak-door chaos -- --ignored --nocapture";

/// splitmix64, so that a seed gives the same run everywhere.
struct Rng(u64);

impl Rng {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    /// From `lo` to `hi`, both included.
    fn int(&mut self, lo: i128, hi: i128) -> i128 {
        lo + (self.next() % (hi - lo + 1) as u64) as i128
    }
}

struct Op {
    scenario: usize,
    kind: usize,
    /// Honest rounds first, so that no false one is left in the window.
    recover: bool,
    /// The true price of USTRY before the scenario, and when the request comes.
    before: i128,
    truth: i128,
    /// Rounds of the pool's feed and of the second source. None while they are stale.
    rounds: List<(i128, i128)>,
    stale_secs: u64,
    /// What the pool's own feed says when the request comes.
    shown: i128,
    /// Collateral and debt, in whole tokens, of a borrower who later withdraws.
    setup: (i128, i128),
    /// Collateral brought along with a loan, and what leaves: borrowed or withdrawn.
    bring: i128,
    out: i128,
}

impl Op {
    fn false_price(&self) -> bool {
        self.shown != self.truth
    }

    /// What leaves, in dollars at the true price.
    fn usd(&self) -> f64 {
        let price = match self.kind {
            0 | 3 => ONE, // USDC or XLM, at 1
            _ => self.truth,
        };
        self.out as f64 * price as f64 / ONE as f64
    }
}

fn ops(seed: u64, n: usize) -> List<Op> {
    let mut rng = Rng(seed);
    let mut p = ONE;
    let mut recover = true;
    let mut list = List::new();
    for _ in 0..n {
        let scenario = [0, 0, 1, 2, 3, 4][rng.int(0, 5) as usize];
        let kind = rng.int(0, 3) as usize;
        // USTRY is collateral in kinds 0 and 2: a higher false price helps them, a lower one the others.
        let up = kind.is_multiple_of(2);
        let lie = |x: i128, m: i128| if up { x * m / 1000 } else { x * 1000 / m };
        let before = p;
        let mut truth = p;
        let mut rounds = List::new();
        let mut stale_secs = 0;
        match scenario {
            0 => {
                for _ in 0..rng.int(1, 3) {
                    p = (p * (1000 + rng.int(-3, 3)) / 1000).clamp(ONE * 9 / 10, ONE * 11 / 10);
                    rounds.push((p, p));
                }
                truth = p;
            }
            // The feeds stop while the true price moves against the pool. It comes back afterwards.
            1 => {
                let f = if up {
                    rng.int(500, 800)
                } else {
                    rng.int(1250, 2000)
                };
                truth = p * f / 1000;
                stale_secs = rng.int(900, 3600) as u64;
            }
            2 => {
                let s = lie(p, rng.int(1500, 20_000));
                rounds.push((s, s));
            }
            // Both sources climb together, for less than the window.
            3 => {
                let (g, k) = (rng.int(20, 80), rng.int(3, 15));
                let mut s = p;
                for _ in 0..k {
                    s = lie(s, 1000 + g);
                    rounds.push((s, s));
                }
            }
            _ => {
                let s = lie(p, rng.int(1200, 20_000));
                rounds.push(if rng.int(0, 1) == 0 { (s, p) } else { (p, s) });
            }
        }
        let shown = rounds.last().map_or(before, |r| r.0);
        let (mut setup, mut bring, out) = ((0, 0), 0, rng.int(50, 800));
        let out = match kind {
            0 => {
                bring = rng.int(50, 500);
                bring * shown * out / (ONE * 1000)
            }
            1 => {
                bring = rng.int(50, 500);
                bring * ONE * out / (shown * 1000)
            }
            _ => {
                let d = rng.int(100, 400);
                let debt = if kind == 2 {
                    1000 * before * d / (ONE * 1000)
                } else {
                    1000 * ONE * d / (before * 1000)
                };
                setup = (1000, debt);
                1000 * rng.int(50, 1000) / 1000
            }
        };
        list.push(Op {
            scenario,
            kind,
            recover,
            before,
            truth,
            rounds,
            stale_secs,
            shown,
            setup,
            bring,
            out: out.max(1),
        });
        recover = scenario != 0;
    }
    list
}

#[derive(Clone, Copy, PartialEq)]
enum Run {
    Lock,
    Naive,
    Truth,
}

struct Seen {
    setup_ok: bool,
    paid: bool,
    said: String,
    instructions: i64,
    mem: i64,
    fee: i64,
}

/// Mainnet's limits for one transaction, as soroban-sdk 30.1.0's test host enforces them.
const MAX_INSTRUCTIONS: i64 = 400_000_000;
const MAX_MEMORY: i64 = 41_943_040;

/// The pool of the other tests, with plenty to lend. Without the lock it is back with its admin.
fn world(run: Run) -> T {
    let t = setup();
    for asset in t.assets() {
        t.set_policy(asset, &t.w.feed.address, true);
        StellarAssetClient::new(&t.w.e, asset).mint(&t.w.lender, &(20_000_000 * UNIT));
        t.w.submit(&t.w.lender, SUPPLY, asset, 20_000_000).unwrap();
    }
    if run != Run::Lock {
        t.door.give_back(&t.w.admin);
    }
    // Counted below instead: a call above them fails on the network, so it counts as failed here.
    t.w.e.cost_estimate().disable_resource_limits();
    t
}

/// One request, through the lock or straight to the pool, with what the call cost.
fn send(t: &T, run: Run, who: &Address, list: &Requests) -> Seen {
    let e = &t.w.e;
    let requests = t.requests(list);
    e.cost_estimate().budget().reset_unlimited();
    let (paid, said) = if run == Run::Lock {
        match answer(t.door.try_submit(who, who, who, &requests)) {
            Ok(Outcome::Done) => (true, "paid".to_string()),
            Ok(Outcome::Refused(_, why)) => (false, format!("refused, {why:?}")),
            Err(Some(n)) => (false, format!("failed with error {n}")),
            Err(None) => (false, "failed without a code".to_string()),
        }
    } else {
        match t.pool.try_submit(who, who, who, &requests) {
            Ok(_) => (true, "paid".to_string()),
            Err(r) => (false, format!("failed with error {:?}", number(r.ok()))),
        }
    };
    let r = e.cost_estimate().resources();
    let over = r.instructions > MAX_INSTRUCTIONS || r.mem_bytes > MAX_MEMORY;
    Seen {
        setup_ok: true,
        paid: paid && !over,
        said: if over {
            format!("{said}, over mainnet's limits")
        } else {
            said
        },
        instructions: r.instructions,
        mem: r.mem_bytes,
        fee: e.cost_estimate().fee().total,
    }
}

fn wait(t: &T, secs: u64) {
    t.w.e.ledger().with_mut(|l| {
        l.timestamp += secs;
        l.sequence_number += (secs / 5) as u32;
    });
}

fn play(run: Run, ops: &[Op]) -> List<Seen> {
    let t = world(run);
    let (e, usdc, ustry, xlm) = (&t.w.e, &t.w.usdc, &t.w.ustry, &t.w.xlm);
    let mut seen = List::new();
    for (i, op) in ops.iter().enumerate() {
        if op.recover {
            publish(&t, RECOVER, [ONE, op.before, ONE], [ONE, op.before, ONE]);
        }
        let who = Address::generate(e);
        for asset in t.assets() {
            StellarAssetClient::new(e, asset).mint(&who, &(10_000 * UNIT));
        }
        let (has, owes) = if op.kind.is_multiple_of(2) {
            (ustry, usdc)
        } else {
            (xlm, ustry)
        };
        // A borrower who withdraws got into debt at honest prices, before the scenario.
        let start = [
            (SUPPLY_COLLATERAL, has, op.setup.0),
            (BORROW, owes, op.setup.1),
        ];
        let setup_ok = op.kind < 2 || send(&t, run, &who, &start).paid;
        if op.stale_secs > 0 {
            wait(&t, op.stale_secs);
            if run == Run::Truth {
                publish(&t, 1, [ONE, op.truth, ONE], [ONE, op.truth, ONE]);
            }
        }
        for &(feed, second) in &op.rounds {
            let (feed, second) = if run == Run::Truth {
                (op.truth, op.truth)
            } else {
                (feed, second)
            };
            publish(&t, 1, [ONE, feed, ONE], [ONE, second, ONE]);
        }
        let list = match op.kind {
            0 => std::vec![(SUPPLY_COLLATERAL, ustry, op.bring), (BORROW, usdc, op.out)],
            1 => std::vec![(SUPPLY_COLLATERAL, xlm, op.bring), (BORROW, ustry, op.out)],
            _ => std::vec![(WITHDRAW_COLLATERAL, has, op.out)],
        };
        let s = if setup_ok {
            send(&t, run, &who, &list)
        } else {
            Seen {
                setup_ok,
                paid: false,
                said: "setup failed".to_string(),
                instructions: 0,
                mem: 0,
                fee: 0,
            }
        };
        if i % 25 == 0 {
            std::println!(
                "op {i}: {} instructions, {} bytes, {}",
                s.instructions,
                s.mem,
                s.said
            );
        }
        seen.push(s);
    }
    seen
}

/// Nearest rank.
fn pct(v: &[i64], q: f64) -> i64 {
    let mut v = v.to_vec();
    v.sort();
    v.get(((q * v.len() as f64).ceil() as usize).max(1) - 1)
        .copied()
        .unwrap_or(0)
}

fn commas(n: i64) -> String {
    let s = n.abs().to_string();
    let mut out = String::new();
    for (i, c) in s.chars().enumerate() {
        if i > 0 && (s.len() - i).is_multiple_of(3) {
            out.push(',');
        }
        out.push(c);
    }
    if n < 0 {
        out.insert(0, '-');
    }
    out
}

#[derive(Default)]
struct Tally {
    /// Paid, and the true prices refuse it: only a false price allowed it.
    only_false: (usize, f64),
    /// Paid while the pool's own price was false.
    at_false: (usize, f64),
    /// Honest scenario, the true prices allow it: (asked, refused).
    honest: (usize, usize),
    /// Any scenario, the true prices allow it: (asked, refused).
    allowed: (usize, usize),
    instructions: List<i64>,
    mem: List<i64>,
    fees: List<i64>,
    /// Calls above mainnet's limits.
    over: usize,
    by_scenario: [(f64, usize); 5],
}

fn tally(ops: &[Op], seen: &[Seen], truth: &[Seen], ok: &[bool]) -> Tally {
    let mut t = Tally::default();
    for (i, op) in ops.iter().enumerate().filter(|(i, _)| ok[*i]) {
        let (s, allowed) = (&seen[i], truth[i].paid);
        t.instructions.push(s.instructions);
        t.mem.push(s.mem);
        t.fees.push(s.fee);
        t.over += (s.instructions > MAX_INSTRUCTIONS || s.mem > MAX_MEMORY) as usize;
        if s.paid && !allowed {
            t.only_false = (t.only_false.0 + 1, t.only_false.1 + op.usd());
            t.by_scenario[op.scenario].0 += op.usd();
        }
        if s.paid && op.false_price() {
            t.at_false = (t.at_false.0 + 1, t.at_false.1 + op.usd());
        }
        if allowed {
            t.allowed.0 += 1;
            t.allowed.1 += !s.paid as usize;
            t.by_scenario[op.scenario].1 += !s.paid as usize;
            if op.scenario == 0 {
                t.honest.0 += 1;
                t.honest.1 += !s.paid as usize;
            }
        }
    }
    t
}

fn usd(x: f64) -> String {
    format!("${}", commas(x.round() as i64))
}

fn json(t: &Tally) -> serde_json::Value {
    serde_json::json!({
        "only_false_price_usd": t.only_false.1.round() as i64,
        "only_false_price_requests": t.only_false.0,
        "paid_at_false_prices_usd": t.at_false.1.round() as i64,
        "paid_at_false_prices_requests": t.at_false.0,
        "honest_requests": t.honest.0,
        "honest_refused": t.honest.1,
        "allowed_by_true_prices": t.allowed.0,
        "allowed_by_true_prices_refused": t.allowed.1,
        "instructions_p50": pct(&t.instructions, 0.5),
        "instructions_p95": pct(&t.instructions, 0.95),
        "memory_bytes_p50": pct(&t.mem, 0.5),
        "memory_bytes_p95": pct(&t.mem, 0.95),
        "over_mainnet_limits": t.over,
        "fee_stroops_p50": pct(&t.fees, 0.5),
        "fee_stroops_p95": pct(&t.fees, 0.95),
    })
}

#[test]
#[ignore = "heavy: .github/workflows/chaos.yml runs it"]
fn chaos_run_with_and_without_the_lock() {
    let ops = ops(SEED, N);
    let [lock, naive, truth] = [Run::Lock, Run::Naive, Run::Truth].map(|run| play(run, &ops));
    // A withdrawal whose honest start failed in one copy compares nothing.
    let ok: List<bool> = (0..ops.len())
        .map(|i| lock[i].setup_ok && naive[i].setup_ok && truth[i].setup_ok)
        .collect();
    let skipped = ok.iter().filter(|o| !**o).count();
    let (w, wo) = (
        tally(&ops, &lock, &truth, &ok),
        tally(&ops, &naive, &truth, &ok),
    );
    let mut answers: BTreeMap<String, usize> = BTreeMap::new();
    for (i, s) in lock.iter().enumerate().filter(|(i, _)| ok[*i]) {
        *answers
            .entry(format!(
                "{}, {}",
                s.said,
                ["true price", "false price"][ops[i].false_price() as usize]
            ))
            .or_default() += 1;
    }
    let env = |k: &str| std::env::var(k).ok();
    let run = match (
        env("GITHUB_SERVER_URL"),
        env("GITHUB_REPOSITORY"),
        env("GITHUB_RUN_ID"),
    ) {
        (Some(a), Some(b), Some(c)) => format!("{a}/{b}/actions/runs/{c}"),
        _ => "a local run".to_string(),
    };
    let code = match env("FIREBREAK_WASM_DIR") {
        Some(_) => "the built files in `FIREBREAK_WASM_DIR`, as the command puts them there: lock v3's deployed `firebreak_door_v3.wasm`, the policy engine and the test feeds of `deployments/wasm`, and Blend's deployed pool WASM",
        None => "native code for the lock, the engine and the feeds, so the costs leave out their work; only Blend's pool runs as WASM",
    };

    let mut md = String::new();
    let mut line = |s: String| {
        md.push_str(&s);
        md.push('\n');
    };
    line("# Chaos run: random loans and withdrawals, with lock v3 and without a lock".into());
    line(String::new());
    line("Written by the test `chaos_run_with_and_without_the_lock` in `contracts/firebreak-door/src/test/chaos.rs`. No number on this page is typed by hand; `results.json` next to it has the same numbers.".into());
    line(String::new());
    line(format!("Run: {run}. Seed {SEED}, {N} requests ({skipped} left out because the honest start of a withdrawal failed in one copy). Code: {code}."));
    line(String::new());
    line("```sh".into());
    line(COMMAND.into());
    line("```".into());
    line(String::new());
    line("Three copies of the same pool on Blend's code, in the local test host, get the same requests in the same order: **with lock v3** in front, **without a lock** (Blend's own checks only), and without a lock at the **true prices**, which says what the true prices allow. Each request comes from a new account. Before a withdrawal, its account borrowed at honest prices. After every scenario that isn't honest, 20 honest rounds follow. The scenarios, of USTRY's price (USDC and XLM stay at $1):".into());
    line(String::new());
    line("- **honest**: both sources at the true price, which moves up to 0.3% a round;".into());
    line("- **stale**: no new round for 15 to 60 minutes while the true price moves 20% to 100% against the pool;".into());
    line(
        "- **jumped**: both sources jump 1.5 to 20 times (or to 1/1.5 to 1/20) in one round;"
            .into(),
    );
    line("- **manipulated**: both sources climb together by 2% to 8% a round for 3 to 15 rounds, less than the lock's window of 20;".into());
    line("- **disagreeing**: one source jumps 1.2 to 20 times and the other stays true; half of the time the pool's own feed lies, half of the time the second source.".into());
    line(String::new());
    line("Every lie goes the way that helps the request. A request is **at a false price** when the pool's own feed is not the true price. It is **honest** when the scenario is honest and the true prices allow it.".into());
    line(String::new());
    line("| | With lock v3 | Without a lock |".into());
    line("|---|---|---|".into());
    line(format!("| Lent or withdrawn that only a false price allowed (the copy at true prices refused it) | **{}** ({} requests) | **{}** ({} requests) |", usd(w.only_false.1), w.only_false.0, usd(wo.only_false.1), wo.only_false.0));
    line(format!("| Paid at a false price, also what the true prices allow | {} ({} requests) | {} ({} requests) |", usd(w.at_false.1), w.at_false.0, usd(wo.at_false.1), wo.at_false.0));
    line(format!(
        "| Honest requests refused | **{} of {}** | {} of {} |",
        w.honest.1, w.honest.0, wo.honest.1, wo.honest.0
    ));
    line(format!(
        "| Requests that the true prices allow, refused, in any scenario | {} of {} | {} of {} |",
        w.allowed.1, w.allowed.0, wo.allowed.1, wo.allowed.0
    ));
    line(format!(
        "| CPU instructions per request, p50 / p95 | {} / {} | {} / {} |",
        commas(pct(&w.instructions, 0.5)),
        commas(pct(&w.instructions, 0.95)),
        commas(pct(&wo.instructions, 0.5)),
        commas(pct(&wo.instructions, 0.95))
    ));
    line(format!(
        "| Memory bytes per request, p50 / p95 | {} / {} | {} / {} |",
        commas(pct(&w.mem, 0.5)),
        commas(pct(&w.mem, 0.95)),
        commas(pct(&wo.mem, 0.5)),
        commas(pct(&wo.mem, 0.95))
    ));
    line(format!("| Requests above mainnet's limits of one transaction ({} instructions, {} bytes of memory), counted as failed | {} | {} |", commas(MAX_INSTRUCTIONS), commas(MAX_MEMORY), w.over, wo.over));
    line(format!(
        "| Fee per request in stroops, p50 / p95 | {} / {} | {} / {} |",
        commas(pct(&w.fees, 0.5)),
        commas(pct(&w.fees, 0.95)),
        commas(pct(&wo.fees, 0.5)),
        commas(pct(&wo.fees, 0.95))
    ));
    line(String::new());
    line("Dollars are what left, at the true price. Costs are of the request's own call, paid or refused, from the test host's `cost_estimate` (soroban-sdk 30.1.0, with the mainnet fee rates it holds); they leave out the transaction's size.".into());
    line(String::new());
    line("## By scenario".into());
    line(String::new());
    line("| Scenario | Requests | Only a false price allowed, with lock v3 | The same without a lock | Allowed by the true prices, refused by lock v3 |".into());
    line("|---|---|---|---|---|".into());
    for (k, name) in SCENARIOS.iter().enumerate() {
        let n = (0..ops.len())
            .filter(|i| ok[*i] && ops[*i].scenario == k)
            .count();
        line(format!(
            "| {name} | {n} | {} | {} | {} |",
            usd(w.by_scenario[k].0),
            usd(wo.by_scenario[k].0),
            w.by_scenario[k].1
        ));
    }
    line(String::new());
    line("## What lock v3 answered".into());
    line(String::new());
    line("| Answer | Requests |".into());
    line("|---|---|".into());
    for (a, n) in &answers {
        line(format!("| {a} | {n} |"));
    }
    line(String::new());
    line(format!(
        "Kinds of request, about a quarter each: {}.",
        KINDS.join("; ")
    ));
    line(String::new());
    line("**Not in this run:** a lie that fills the lock's whole window (95 minutes), and two sources that lie together from the start. The lock gives way to those (README, Limits). The prices are ours, written into test feeds.".into());

    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../eval/chaos");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("RESULT.md"), &md).unwrap();
    let results = serde_json::json!({
        "seed": SEED,
        "requests": N,
        "skipped": skipped,
        "run": run,
        "with_lock": json(&w),
        "without_lock": json(&wo),
    });
    let text = serde_json::to_string_pretty(&results).unwrap() + "\n";
    std::fs::write(dir.join("results.json"), text).unwrap();
    std::println!("{md}");
    // Or the run shows nothing.
    assert!(wo.only_false.0 > 0 && w.honest.0 > w.honest.1);
}
