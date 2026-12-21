//! Prints eval/replay-yieldblox.json.
//!
//!     cargo run --release -p firebreak-replay-lab > eval/replay-yieldblox.json
use firebreak_replay_lab::*;
use serde_json::{json, Value};

fn main() {
    let without = run(None);
    let borrows: Vec<(u64, f64)> = attack_borrows(&without)
        .iter()
        .map(|s| (s.ts, s.detail["usd"].as_f64().unwrap()))
        .collect();

    // Every 10 s from 0 to 600, plus the second before and at each borrow.
    let mut jobs = Vec::new();
    for (name, start) in [("first_bad_round", FIRST_BAD), ("accepted_round", ACCEPTED)] {
        let mut delays: Vec<u64> = (0..=600).step_by(10).collect();
        delays.extend(
            borrows
                .iter()
                .flat_map(|b| [b.0 - start - 1, b.0 - start])
                .filter(|d| *d <= 600),
        );
        delays.sort_unstable();
        delays.dedup();
        jobs.extend(delays.into_iter().map(|d| (name, start, d)));
    }
    let threads = std::thread::available_parallelism()
        .map_or(4, |n| n.get())
        .min(8);
    let runs: Vec<Value> = std::thread::scope(|s| {
        let handles: Vec<_> = jobs
            .chunks(jobs.len().div_ceil(threads))
            .map(|c| s.spawn(|| c.iter().map(|j| one(j, &borrows)).collect::<Vec<_>>()))
            .collect();
        handles
            .into_iter()
            .flat_map(|h| h.join().unwrap())
            .collect()
    });

    let windows = |start: u64| borrows.iter().map(|b| b.0 - start).collect::<Vec<_>>();
    let out = json!({
        "notes": NOTES.iter().map(|(k, v)| (k.to_string(), json!(v))).collect::<serde_json::Map<_, _>>(),
        "starts": {
            "first_bad_round": { "ts": FIRST_BAD, "ledger": 61340315, "seconds_to_each_borrow": windows(FIRST_BAD) },
            "accepted_round": { "ts": ACCEPTED, "ledger": 61340367, "seconds_to_each_borrow": windows(ACCEPTED) },
        },
        "borrowed_usd_without_firebreak": borrows.iter().map(|b| b.1).sum::<f64>(),
        "without_firebreak": steps(&without),
        "with_firebreak_at_0_s": steps(&run(Some(FIRST_BAD))),
        "response_times": runs,
    });
    println!("{}", serde_json::to_string_pretty(&out).unwrap());
}

/// The day of the attack only; the earlier steps just build the attacker's position.
fn steps(r: &Run) -> Vec<Value> {
    r.steps
        .iter()
        .filter(|s| s.ts >= FIRST_BAD - 1_800)
        .map(|s| json!({ "ts": s.ts, "ledger": s.ledger, "kind": s.kind, "ok": s.ok, "pool_status": s.status, "detail": s.detail }))
        .collect()
}

fn one((name, start, delay): &(&str, u64, u64), borrows: &[(u64, f64)]) -> Value {
    let r = run(Some(start + delay));
    let blocked: Vec<bool> = attack_borrows(&r).iter().map(|s| !s.ok).collect();
    let stopped: f64 = borrows
        .iter()
        .zip(&blocked)
        .filter(|(_, b)| **b)
        .map(|(x, _)| x.1)
        .fold(0.0, |a, b| a + b);
    json!({ "start": name, "delay_s": delay, "froze": r.frozen_at.is_some(), "borrows_blocked": blocked, "blocked_usd": stopped })
}
