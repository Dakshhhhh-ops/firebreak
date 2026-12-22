//! `replay-feed`: the bot's loop over a recorded feed. No network, no key.

use crate::{
    bot::{Chain, Target, Watch},
    feed::{judge, verdict_json, FeedRound},
    rpc::Sent,
};
use anyhow::{ensure, Context, Result};
use firebreak_core::DecideCfg;
use serde_json::Value;
use std::{fs, path::Path};

/// Blend's `submit` request type for a borrow.
const BORROW: u64 = 4;

pub struct Borrow {
    pub ledger: u32,
    pub closed_at: u64,
    pub symbol: String,
    pub amount: f64,
}

pub struct Recording {
    pub target: Target,
    pub rounds: Vec<FeedRound>,
    pub borrows: Vec<Borrow>,
}

impl Recording {
    /// Keeps the rounds of the asset called `symbol`, and every borrow.
    pub fn load(path: &Path, symbol: &str) -> Result<Self> {
        let text = fs::read_to_string(path).with_context(|| path.display().to_string())?;
        let (mut rounds, mut borrows) = (vec![], vec![]);
        let (mut pool, mut asset) = (String::new(), String::new());
        for line in text.lines() {
            let v: Value = serde_json::from_str(line)?;
            let int = |k: &str| v[k].as_u64().with_context(|| format!("no {k} in {line}"));
            let text = |k: &str| v[k].as_str().with_context(|| format!("no {k} in {line}"));
            if v["kind"] == "price" && v["symbol"] == symbol {
                asset = text("asset")?.into();
                rounds.push(FeedRound {
                    ts: int("ts")?,
                    ledger: int("ledger")? as u32,
                    closed_at: int("closed_at")?,
                    tx: text("src")?.into(),
                    prices: [(asset.clone(), text("raw")?.to_string())].into(),
                });
            } else if v["kind"] == "pool_request" && v["request_type"] == BORROW {
                pool = text("pool")?.into();
                borrows.push(Borrow {
                    ledger: int("ledger")? as u32,
                    closed_at: int("ts")?,
                    symbol: text("symbol")?.into(),
                    amount: v["amount"].as_f64().context("bad amount")?,
                });
            }
        }
        ensure!(
            !rounds.is_empty(),
            "no {symbol} prices in {}",
            path.display()
        );
        Ok(Recording {
            target: Target { pool, asset },
            rounds,
            borrows,
        })
    }
}

/// The recorded feed up to the newest round the loop has reached.
struct Tape<'a> {
    rounds: &'a [FeedRound],
    cfg: DecideCfg,
    open: bool,
}

impl Chain for Tape<'_> {
    fn check(&mut self, t: &Target) -> Result<(u32, Result<Value, String>)> {
        let newest_first: Vec<&FeedRound> = self.rounds.iter().rev().collect();
        let v = judge(&newest_first, &t.asset, &self.cfg);
        Ok((newest_first[0].ledger, Ok(verdict_json(&v))))
    }

    fn call(&mut self, t: &Target, function: &str) -> Result<Result<Sent, String>> {
        // Recovery needs several normal rounds, and the recording ends after the first.
        if function == "recover" || self.open {
            return Ok(Err("offline".into()));
        }
        if self.check(t)?.1.is_ok_and(|v| v["tripped"] != true) {
            return Ok(Err("Error(Contract, #3)".into())); // NotTripped
        }
        self.open = true;
        let newest = &self.rounds[self.rounds.len() - 1];
        Ok(Ok(Sent {
            tx: String::new(),
            status: "offline".into(),
            ledger: newest.ledger,
            closed_at: newest.closed_at,
        }))
    }
}

/// The round at which the bot calls `trigger`, with the verdict it saw.
pub fn first_trigger<'a>(
    r: &'a Recording,
    cfg: &DecideCfg,
) -> Result<Option<(&'a FeedRound, Value)>> {
    let mut tape = Tape {
        rounds: &[],
        cfg: *cfg,
        open: false,
    };
    let mut watch = Watch::new(r.target.clone());
    for (i, round) in r.rounds.iter().enumerate() {
        tape.rounds = &r.rounds[..=i];
        if let Some(e) = watch.step(&mut tape)? {
            if e.function == "trigger" && e.result.is_ok() {
                return Ok(Some((round, e.verdict)));
            }
        }
    }
    Ok(None)
}

pub fn print(r: &Recording, cfg: &DecideCfg) -> Result<()> {
    println!("Pool {}\nAsset {}", r.target.pool, r.target.asset);
    println!(
        "{} recorded rounds, {} recorded borrows\n",
        r.rounds.len(),
        r.borrows.len()
    );
    let Some((round, v)) = first_trigger(r, cfg)? else {
        println!("The rule never trips on this recording.");
        return Ok(());
    };
    println!(
        "{} UTC, ledger {}: the bot calls trigger",
        clock(round.closed_at),
        round.ledger
    );
    let digits = |k: &str| v[k].as_str().unwrap_or_default().to_string();
    println!(
        "  raw price {} against a {}-round median of {} ({} bps away)\n  {}\n",
        digits("current"),
        v["history"],
        digits("median"),
        v["dev_bps"],
        round.tx
    );
    for b in &r.borrows {
        println!(
            "{} UTC, ledger {}: borrow of {:.0} {}, {} s after that ledger closed",
            clock(b.closed_at),
            b.ledger,
            b.amount,
            b.symbol,
            b.closed_at as i64 - round.closed_at as i64,
        );
    }
    println!("\nA borrow is blocked only if the trigger lands before it. This run is offline,");
    println!("so it shows the time available, not a measured response time.");
    Ok(())
}

fn clock(unix: u64) -> String {
    let s = unix % 86_400;
    format!("{:02}:{:02}:{:02}", s / 3_600, s / 60 % 60, s % 60)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn yieldblox_trips_at_the_first_bad_round() {
        let path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../fixtures/recorded-ledgers/yieldblox-2026-02-22.jsonl"
        );
        let r = Recording::load(Path::new(path), "USTRY").unwrap();
        // The 12-round median of SPEC section 1. Any deviation limit up to 9900% gives this.
        let cfg = DecideCfg {
            records: 12,
            min_history: 6,
            max_dev_bps: 1_000,
            max_age: 900,
            resolution: 300,
            ref_max_dev_bps: 1_000,
            require_ref: false,
        };
        let (round, _) = first_trigger(&r, &cfg).unwrap().unwrap();
        assert_eq!(round.ledger, 61_340_315);
        let windows: Vec<u64> = r
            .borrows
            .iter()
            .map(|b| b.closed_at - round.closed_at)
            .collect();
        assert_eq!(windows, [328, 407, 545]);
    }
}
