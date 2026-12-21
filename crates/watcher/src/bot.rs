//! The bot's loop: check, then `trigger` if it trips, else `recover`.
//!
//! It keeps nothing that matters. The contract decides again on every call, so a
//! restart, a second bot or a wrong guess here can't cause a wrong freeze.

use crate::rpc::{address, Rpc, Sent};
use anyhow::{Context, Result};
use ed25519_dalek::SigningKey;
use serde_json::{json, Value};
use std::{str::FromStr, thread::sleep, time::Duration};

/// What the loop needs from a chain, real or recorded.
pub trait Chain {
    /// The ledger the answer was read at, and the verdict or the contract's refusal.
    fn check(&mut self, t: &Target) -> Result<(u32, Result<Value, String>)>;
    /// Calls `trigger` or `recover`. The inner `Err` is a refusal: nothing was sent.
    fn call(&mut self, t: &Target, function: &str) -> Result<Result<Sent, String>>;
}

/// `POOL:ASSET`, both contract addresses.
#[derive(Clone, Debug)]
pub struct Target {
    pub pool: String,
    pub asset: String,
}

impl FromStr for Target {
    type Err = anyhow::Error;
    fn from_str(s: &str) -> Result<Self> {
        let (pool, asset) = s.split_once(':').context("expected POOL:ASSET")?;
        address(pool)?;
        address(asset)?;
        Ok(Target {
            pool: pool.into(),
            asset: asset.into(),
        })
    }
}

/// Something worth a log line.
#[derive(Debug)]
pub struct Event {
    /// `trigger`, `recover` or `check`.
    pub function: &'static str,
    pub ledger: u32,
    pub verdict: Value,
    pub result: Result<Sent, String>,
    /// The last ledger that did not trip and the first that did.
    pub evidence: Option<(u32, u32)>,
}

pub struct Watch {
    pub target: Target,
    last_ledger: u32,
    last_clean: Option<u32>,
    first_tripped: Option<u32>,
    last_refusal: String,
}

impl Watch {
    pub fn new(target: Target) -> Self {
        Watch {
            target,
            last_ledger: 0,
            last_clean: None,
            first_tripped: None,
            last_refusal: String::new(),
        }
    }

    pub fn step(&mut self, chain: &mut impl Chain) -> Result<Option<Event>> {
        let (ledger, checked) = chain.check(&self.target)?;
        if ledger <= self.last_ledger {
            return Ok(None); // Same ledger, or a node that is behind.
        }
        let (function, verdict, result) = match checked {
            Err(refusal) => ("check", Value::Null, Err(refusal)),
            Ok(v) => {
                let function = if v["tripped"] == true {
                    self.first_tripped.get_or_insert(ledger);
                    "trigger"
                } else {
                    self.last_clean = Some(ledger);
                    self.first_tripped = None;
                    "recover"
                };
                (function, v, chain.call(&self.target, function)?)
            }
        };
        // Only now: if the call failed on the way, the next poll must try this ledger again.
        self.last_ledger = ledger;

        if let Err(refusal) = &result {
            // `recover` is refused at every ledger without a finished incident, and `trigger`
            // at every ledger after the first. Say each thing once.
            let refusal = format!("{function} {}", error_code(refusal));
            if function == "recover" || refusal == self.last_refusal {
                return Ok(None);
            }
            self.last_refusal = refusal;
        } else {
            self.last_refusal.clear();
        }
        Ok(Some(Event {
            function,
            ledger,
            verdict,
            result,
            evidence: self.last_clean.zip(self.first_tripped),
        }))
    }
}

/// "Error(Contract, #7)" out of a host error, whose full text changes on every call.
fn error_code(e: &str) -> &str {
    let Some(start) = e.find("Error(") else {
        return e;
    };
    let end = e[start..].find(')').map_or(e.len(), |i| start + i + 1);
    &e[start..end]
}

pub struct Live {
    pub rpc: Rpc,
    pub policy: String,
    pub key: SigningKey,
}

impl Live {
    fn args(t: &Target) -> Result<Vec<stellar_xdr::ScVal>> {
        Ok(vec![address(&t.pool)?, address(&t.asset)?])
    }

    /// Runs until it is stopped. One JSON line on stdout for each event.
    pub fn run(&mut self, targets: Vec<Target>, interval: Duration) -> Result<()> {
        let mut watches: Vec<Watch> = targets.into_iter().map(Watch::new).collect();
        loop {
            for w in &mut watches {
                match w.step(self) {
                    Ok(Some(e)) => println!("{}", self.line(&w.target, &e)),
                    Ok(None) => {}
                    Err(e) => eprintln!("{} {}: {e:#}; retrying", w.target.pool, w.target.asset),
                }
            }
            sleep(interval);
        }
    }

    fn line(&self, t: &Target, e: &Event) -> Value {
        let mut line = json!({
            "event": e.function,
            "pool": t.pool,
            "asset": t.asset,
            "checked_ledger": e.ledger,
            "verdict": e.verdict,
        });
        match &e.result {
            Err(refusal) => line["refused"] = json!(error_code(refusal)),
            Ok(s) => {
                line["tx"] = json!(s.tx);
                line["status"] = json!(s.status);
                line["included_ledger"] = json!(s.ledger);
                line["included_at"] = json!(s.closed_at);
            }
        }
        if let (Ok(s), "trigger", Some((clean, tripped))) = (&e.result, e.function, e.evidence) {
            // The bad round landed after `clean` and no later than `tripped`. Counting from
            // the ledger after `clean` can only overstate the response time.
            line["last_clean_ledger"] = json!(clean);
            line["first_tripped_ledger"] = json!(tripped);
            match self.rpc.ledger_closed_at(clean + 1) {
                Ok(t) => {
                    line["round_closed_at"] = json!(t);
                    line["response_seconds"] = json!(s.closed_at.saturating_sub(t));
                }
                Err(err) => line["response_unknown"] = json!(format!("{err:#}")),
            }
        }
        line
    }
}

impl Chain for Live {
    fn check(&mut self, t: &Target) -> Result<(u32, Result<Value, String>)> {
        let sim = self.rpc.simulate(&self.policy, "check", Self::args(t)?)?;
        Ok((sim.ledger, sim.result))
    }

    fn call(&mut self, t: &Target, function: &str) -> Result<Result<Sent, String>> {
        self.rpc
            .send(&self.key, &self.policy, function, Self::args(t)?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use anyhow::bail;

    /// Answers `check` from a script of (ledger, tripped) and records the calls.
    struct Fake {
        script: Vec<(u32, bool)>,
        open: bool,
        offline: bool,
        calls: Vec<String>,
    }

    impl Chain for Fake {
        fn check(&mut self, _: &Target) -> Result<(u32, Result<Value, String>)> {
            let (ledger, tripped) = self.script.remove(0);
            Ok((ledger, Ok(json!({"tripped": tripped}))))
        }
        fn call(&mut self, _: &Target, function: &str) -> Result<Result<Sent, String>> {
            if self.offline {
                self.offline = false;
                bail!("network down");
            }
            if self.open == (function == "trigger") {
                return Ok(Err("HostError: Error(Contract, #5) at 123".into()));
            }
            self.open = !self.open;
            self.calls.push(function.into());
            Ok(Ok(Sent {
                tx: "t".into(),
                status: "SUCCESS".into(),
                ledger: 0,
                closed_at: 0,
            }))
        }
    }

    fn watch() -> Watch {
        let c = "CCCCIQSDILITHMM7PBSLVDT5MISSY7R26MNZXCX4H7J5JQ5FPIYOGYFS";
        Watch::new(format!("{c}:{c}").parse().unwrap())
    }

    #[test]
    fn triggers_once_then_recovers_once() {
        let ledgers = [
            (1, false),
            (2, false),
            (2, false),
            (4, true),
            (5, true),
            (6, true),
        ];
        let mut chain = Fake {
            script: [&ledgers[..], &[(7, false), (8, false)]].concat(),
            open: false,
            offline: false,
            calls: vec![],
        };
        let mut w = watch();
        let events: Vec<Event> = (0..8).filter_map(|_| w.step(&mut chain).unwrap()).collect();
        assert_eq!(chain.calls, ["trigger", "recover"]);
        // The trigger, one refusal while the incident is open, the recovery.
        assert_eq!(events.len(), 3);
        assert_eq!(events[0].evidence, Some((2, 4)));
        assert!(events[1].result.is_err());
        assert_eq!(events[2].function, "recover");
    }

    #[test]
    fn a_network_failure_is_retried_at_the_same_ledger() {
        let mut chain = Fake {
            script: vec![(3, true), (3, true)],
            open: false,
            offline: true,
            calls: vec![],
        };
        let mut w = watch();
        assert!(w.step(&mut chain).is_err());
        assert!(w.step(&mut chain).unwrap().is_some());
        assert_eq!(chain.calls, ["trigger"]);
    }
}
