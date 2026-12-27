//! The bot's loop: check, then `trigger`. If the check did not trip and `trigger` is
//! refused, `recover`.
//!
//! `trigger` is tried at a normal price too: while an Active incident is open, it freezes
//! a pool that someone other than the DAO got out of the freeze, whatever the price is.
//!
//! It keeps nothing that matters. The contract decides again on every call, so a
//! restart, a second bot or a wrong guess here can't cause a wrong freeze.

use crate::rpc::{
    address,
    volley::{Shot, Volley},
    Rpc, Sent,
};
use anyhow::{Context, Result};
use serde_json::{json, Value};
use std::{
    collections::{HashSet, VecDeque},
    io::Write,
    path::PathBuf,
    str::FromStr,
    sync::{
        mpsc::{sync_channel, RecvTimeoutError, SyncSender},
        LazyLock,
    },
    thread::sleep,
    time::{Duration, Instant},
};

/// firebreak-policy errors that mean "nothing to do": NotTripped, AlreadyOpen, AlreadyFrozen.
const TRIGGER_IDLE: [&str; 3] = [
    "Error(Contract, #3)",
    "Error(Contract, #4)",
    "Error(Contract, #11)",
];
/// NoOpenIncident, and those that time or the next prices settle: HoldNotElapsed,
/// NotRecovered, OtherAssetTripping.
const RECOVER_IDLE: [&str; 4] = [
    "Error(Contract, #5)",
    "Error(Contract, #6)",
    "Error(Contract, #7)",
    "Error(Contract, #14)",
];
/// The price can't be judged. From `trigger` only since the contracts of 24 Dec 2026, NotTripped before.
const EVIDENCE_UNUSABLE: &str = "Error(Contract, #12)";
const DAO_ONLY: &str = "Error(Contract, #13)";
/// `DaoOnly` is final for an incident, so the next look is only for a newer one. About 8 minutes.
const DAO_ONLY_PAUSE: u32 = 100;

/// What the loop needs from a chain, real or recorded.
pub trait Chain {
    /// The ledger the answer was read at, and the verdict or the contract's refusal.
    fn check(&mut self, t: &Target) -> Result<(u32, Result<Value, String>)>;
    /// Calls `trigger` or `recover`. The inner `Err` is a refusal: nothing was sent.
    fn call(&mut self, t: &Target, function: &str) -> Result<Result<Sent, String>>;
}

/// `POOL:ASSET`, both contract addresses.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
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

// Last 128 poll latencies per target. Errors and failed submissions remain visible
// even if another RPC succeeds on the same poll.
#[derive(Default)]
struct Metrics {
    polls: u64,
    failures: u64,
    consecutive: u64,
    trigger: u64,
    recover: u64,
    latest_ledger: u32,
    advanced_at: Option<Instant>,
    samples: VecDeque<u64>,
    last_report: Option<Instant>,
}

impl Metrics {
    fn poll(&mut self, elapsed: Duration, failed: bool, ledger: u32, action: Option<&str>) {
        self.polls += 1;
        self.failures += u64::from(failed);
        self.consecutive = if failed { self.consecutive + 1 } else { 0 };
        if ledger > self.latest_ledger {
            self.latest_ledger = ledger;
            self.advanced_at = Some(Instant::now());
        }
        self.trigger += u64::from(action == Some("trigger"));
        self.recover += u64::from(action == Some("recover"));
        if self.samples.len() == 128 {
            self.samples.pop_front();
        }
        self.samples.push_back(elapsed.as_micros() as u64);
    }

    fn snapshot(&self, t: &Target) -> Value {
        let mut sorted: Vec<_> = self.samples.iter().copied().collect();
        sorted.sort_unstable();
        let pct = |p: usize| {
            sorted
                .get((sorted.len() * p).div_ceil(100).saturating_sub(1))
                .copied()
        };
        let stalled = self.advanced_at.map(|a| a.elapsed().as_secs());
        json!({"event":"watcher_health","pool":t.pool,"asset":t.asset,"at":crate::shadow::unix_now(),
            "polls":self.polls,"failed_polls":self.failures,"consecutive_failures":self.consecutive,
            "triggers":self.trigger,"recoveries":self.recover,"ledger":self.latest_ledger,
            "seconds_without_progress":stalled,"degraded":self.consecutive>0 || stalled.is_none_or(|s|s>=30),
            "samples":sorted.len(),"poll_p50_us":pct(50),"poll_p95_us":pct(95)})
    }
}

/// Log lines leave through a thread of their own, because a reader that is gone, stuck or out of
/// disk must not stop the bot. A line that doesn't fit in the queue is lost.
fn log_to(mut out: impl Write + Send + 'static) -> SyncSender<String> {
    let (tx, rx) = sync_channel::<String>(256);
    std::thread::spawn(move || {
        for line in rx {
            let _ = writeln!(out, "{line}");
        }
    });
    tx
}
static OUT: LazyLock<SyncSender<String>> = LazyLock::new(|| log_to(std::io::stdout()));
pub(crate) static ERR: LazyLock<SyncSender<String>> = LazyLock::new(|| log_to(std::io::stderr()));

fn unique_watches(targets: Vec<Target>) -> Vec<Watch> {
    let mut seen = HashSet::new();
    targets
        .into_iter()
        .filter(|t| seen.insert(t.clone()))
        .map(Watch::new)
        .collect()
}

pub struct Watch {
    pub target: Target,
    last_ledger: u32,
    last_clean: Option<u32>,
    first_tripped: Option<u32>,
    last_refusal: String,
    /// No `recover` before this ledger.
    recover_from: u32,
    /// The last ledger at which no trigger was due.
    last_idle: Option<u32>,
    /// Already said that the price can't be judged.
    blind: bool,
    metrics: Metrics,
    fast_refusal: Option<(u32, String)>,
}

impl Watch {
    pub fn new(target: Target) -> Self {
        Watch {
            target,
            last_ledger: 0,
            last_clean: None,
            first_tripped: None,
            last_refusal: String::new(),
            recover_from: 0,
            last_idle: None,
            blind: false,
            metrics: Metrics::default(),
            fast_refusal: None,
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
                let tripped = v["tripped"] == true;
                if tripped {
                    self.first_tripped.get_or_insert(ledger);
                } else {
                    self.last_clean = Some(ledger);
                    self.first_tripped = None;
                }
                // Reuse only a known contract refusal from this poll, target and ledger.
                // A newer check, transport error or fresh poll always gets another chance.
                let triggered = match self.fast_refusal.take() {
                    Some((at, code)) if at == ledger && TRIGGER_IDLE.contains(&code.as_str()) => {
                        Err(code)
                    }
                    _ => chain.call(&self.target, "trigger")?,
                };
                let code = triggered.as_ref().err().map(|e| error_code(e));
                let idle = code.is_some_and(|c| TRIGGER_IDLE.contains(&c));
                // Say it once, then go on to `recover`: a silent feed must not hold that up.
                let blind = code == Some(EVIDENCE_UNUSABLE);
                let known = std::mem::replace(&mut self.blind, blind) && blind;
                if tripped || !(idle || known) {
                    ("trigger", v, triggered)
                } else if ledger < self.recover_from {
                    self.last_ledger = ledger;
                    return Ok(None);
                } else {
                    ("recover", v, chain.call(&self.target, "recover")?)
                }
            }
        };
        // Only now: if the call failed on the way, the next poll must try this ledger again.
        self.last_ledger = ledger;

        if let Err(refusal) = &result {
            let code = error_code(refusal);
            if (function == "trigger" && TRIGGER_IDLE.contains(&code))
                || (function == "recover" && RECOVER_IDLE.contains(&code))
            {
                self.last_refusal.clear();
                return Ok(None);
            }
            if function == "recover" && code == DAO_ONLY {
                self.recover_from = ledger.saturating_add(DAO_ONLY_PAUSE);
            }
            // The rest needs a person, and comes back at every ledger. Say each thing once.
            let refusal = format!("{function} {code}");
            if refusal == self.last_refusal {
                return Ok(None);
            }
            self.last_refusal = refusal;
        } else {
            self.last_refusal.clear();
            self.recover_from = 0;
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
    pub volley: Volley,
    /// The volley behind the event that is about to be printed.
    pub shot: Option<Shot>,
}

impl Live {
    fn args(t: &Target) -> Result<Vec<stellar_xdr::ScVal>> {
        Ok(vec![address(&t.pool)?, address(&t.asset)?])
    }

    /// Runs until it is stopped. One JSON line on stdout for each event.
    pub fn run(&mut self, targets: Vec<Target>, interval: Duration, db: PathBuf) -> Result<()> {
        let mut watches = unique_watches(targets);
        let (wake, rx) = sync_channel::<()>(1);
        let (rpc, policy) = (self.rpc.observer(), self.policy.clone());
        // Reconciliation has separate connections and never delays a trigger.
        std::thread::Builder::new().name("incident-store".into()).spawn(move || {
            loop {
                let result=crate::journal::Journal::open(&db,&policy)
                    .and_then(|mut j| crate::journal::sync(&mut j,&rpc,&policy));
                let wait=match result {
                    Ok(false)=>1,
                    Ok(true)=>30,
                    Err(err)=>{
                        let _ = ERR.try_send(json!({"event":"journal_error","policy":policy,"error":format!("{err:#}")}).to_string());
                        15
                    }
                };
                if let Err(RecvTimeoutError::Disconnected)=rx.recv_timeout(Duration::from_secs(wait)) {break;}
            }
        })?;
        loop {
            for w in &mut watches {
                let start = Instant::now();
                w.fast_refusal = None;
                let mut failed = false;
                let mut action = None;
                let mut ledger = w.last_ledger;
                let line = match self.volley(w) {
                    Ok(l) => l,
                    Err(e) => {
                        failed = true;
                        let _ = ERR.try_send(format!(
                            "{} {}: {e:#}; retrying",
                            w.target.pool, w.target.asset
                        ));
                        None
                    }
                };
                let line = if line.is_some() {
                    line
                } else {
                    match w.step(self) {
                        Ok(Some(e)) => {
                            let mut l = self.line(&w.target, &e);
                            if let Some(shot) = self.shot.take() {
                                shot.describe(&mut l);
                            }
                            Some(l)
                        }
                        Ok(None) => None,
                        Err(e) => {
                            failed = true;
                            let _ = ERR.try_send(format!(
                                "{} {}: {e:#}; retrying",
                                w.target.pool, w.target.asset
                            ));
                            None
                        }
                    }
                };
                if let Some(ref l) = line {
                    let _ = OUT.try_send(l.to_string());
                    ledger = ledger.max(l["included_ledger"].as_u64().unwrap_or_default() as u32);
                    if l["status"] == "SUCCESS" {
                        action = l["event"].as_str();
                        w.recover_from = 0;
                        let _ = wake.try_send(());
                    } else if l.get("refused").is_none() || l["event"] == "check" {
                        failed = true;
                    }
                }
                w.metrics.poll(
                    start.elapsed(),
                    failed,
                    ledger.max(w.last_ledger).max(w.last_idle.unwrap_or(0)),
                    action,
                );
                if w.metrics
                    .last_report
                    .is_none_or(|t| t.elapsed() >= Duration::from_secs(30))
                {
                    let _ = OUT.try_send(w.metrics.snapshot(&w.target).to_string());
                    w.metrics.last_report = Some(Instant::now());
                }
            }
            sleep(interval);
        }
    }

    fn volley(&mut self, w: &mut Watch) -> Result<Option<Value>> {
        let args = Self::args(&w.target)?;
        let shot = match self.volley.fire(&self.rpc, &self.policy, "trigger", args)? {
            Ok(s) => s,
            Err((ledger, refusal)) => {
                let code = error_code(&refusal);
                if TRIGGER_IDLE.contains(&code) {
                    w.fast_refusal = Some((ledger, code.to_owned()));
                }
                w.last_idle = Some(ledger);
                return Ok(None);
            }
        };
        Ok(Some(self.shot_line(&w.target, w.last_idle, &shot)))
    }

    fn shot_line(&self, t: &Target, last_idle: Option<u32>, shot: &Shot) -> Value {
        let mut line = json!({
            "event": "trigger",
            "pool": t.pool,
            "asset": t.asset,
            "checked_ledger": shot.ledger,
        });
        shot.describe(&mut line);
        if let Some(s) = shot.hit() {
            line["tx"] = json!(s.tx);
            line["status"] = json!(s.status);
            line["included_ledger"] = json!(s.ledger);
            line["included_at"] = json!(s.closed_at);
            // Counting from the ledger after the last quiet one can only overstate the time.
            if let Some(Ok(t)) = last_idle.map(|l| self.rpc.ledger_closed_at(l + 1)) {
                line["round_closed_at"] = json!(t);
                line["response_seconds"] = json!(s.closed_at.saturating_sub(t));
            }
        }
        line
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
        if function == "trigger" {
            // `step` can notice the price before the fast check does. It must not send less.
            let shot = match self
                .volley
                .fire(&self.rpc, &self.policy, function, Self::args(t)?)?
            {
                Ok(shot) => shot,
                Err((_, refusal)) => return Ok(Err(refusal)),
            };
            let hit = shot.hit().cloned().context("no trigger was included")?;
            self.shot = Some(shot);
            return Ok(Ok(hit));
        }
        self.volley
            .send_one(&self.rpc, &self.policy, function, Self::args(t)?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use anyhow::bail;

    /// Answers `check` from a script of (ledger, tripped) and records the calls.
    struct Fake {
        script: Vec<(u32, bool)>,
        tripped: bool,
        open: bool,
        offline: bool,
        /// Someone got the pool out of the freeze.
        escaped: bool,
        dao_only: bool,
        /// Its feed is silent.
        silent: bool,
        calls: Vec<String>,
        recovers_tried: u32,
    }

    fn fake(script: &[(u32, bool)]) -> Fake {
        Fake {
            script: script.to_vec(),
            tripped: false,
            open: false,
            offline: false,
            escaped: false,
            dao_only: false,
            silent: false,
            calls: vec![],
            recovers_tried: 0,
        }
    }

    impl Chain for Fake {
        fn check(&mut self, _: &Target) -> Result<(u32, Result<Value, String>)> {
            let (ledger, tripped) = self.script.remove(0);
            self.tripped = tripped;
            Ok((ledger, Ok(json!({"tripped": tripped}))))
        }
        fn call(&mut self, _: &Target, function: &str) -> Result<Result<Sent, String>> {
            if self.offline {
                self.offline = false;
                bail!("network down");
            }
            self.recovers_tried += (function == "recover") as u32;
            let refusal = match (function, self.open) {
                ("trigger", true) if !self.escaped => 4,
                ("trigger", _) if self.silent => 12,
                ("trigger", false) if !self.tripped => 3,
                ("recover", false) => 5,
                ("recover", true) if self.dao_only => 13,
                _ => 0,
            };
            if refusal != 0 {
                return Ok(Err(format!(
                    "HostError: Error(Contract, #{refusal}) at 123"
                )));
            }
            self.escaped = false;
            self.open = function == "trigger";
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
    fn ten_thousand_duplicate_observations_do_not_hide_the_next_trigger() {
        let t = watch().target;
        let mut watches = unique_watches(vec![t; 10_000]);
        assert_eq!(watches.len(), 1);
        let w = &mut watches[0];
        let mut chain = fake(&[(1, true)]);
        w.step(&mut chain).unwrap();
        for _ in 0..10_000 {
            chain.script.push((1, true));
            assert!(w.step(&mut chain).unwrap().is_none());
        }
        chain.script.extend([(2, false), (3, true)]);
        w.step(&mut chain).unwrap();
        w.step(&mut chain).unwrap();
        assert_eq!(chain.calls, ["trigger", "recover", "trigger"]);
    }

    #[test]
    fn same_ledger_refusal_is_reused_but_newer_evidence_is_checked() {
        let mut w = watch();
        let mut chain = fake(&[(1, true), (2, true)]);
        w.fast_refusal = Some((1, TRIGGER_IDLE[1].into()));
        assert!(w.step(&mut chain).unwrap().is_none());
        w.fast_refusal = Some((1, TRIGGER_IDLE[1].into()));
        w.step(&mut chain).unwrap();
        assert_eq!(chain.calls, ["trigger"]);
    }

    #[test]
    fn a_second_watcher_takes_over_and_the_first_rejoins() {
        let mut primary = watch();
        let mut backup = watch();
        let mut pool = fake(&[
            (1, false),
            (1, false),
            (2, true),
            (2, true),
            (3, true),
            (4, false),
            (4, false),
            (5, true),
        ]);
        primary.step(&mut pool).unwrap();
        backup.step(&mut pool).unwrap();
        pool.offline = true;
        assert!(primary.step(&mut pool).is_err());
        assert_eq!(backup.step(&mut pool).unwrap().unwrap().function, "trigger");
        assert!(primary.step(&mut pool).unwrap().is_none());
        backup.step(&mut pool).unwrap();
        primary.step(&mut pool).unwrap();
        primary.step(&mut pool).unwrap();
        assert_eq!(pool.calls, ["trigger", "recover", "trigger"]);
    }

    #[test]
    fn a_log_nobody_reads_does_not_stop_the_bot() {
        /// Gone: every write fails. Stuck: a write never returns.
        enum Reader {
            Gone,
            Stuck,
        }
        impl Write for Reader {
            fn write(&mut self, _: &[u8]) -> std::io::Result<usize> {
                match self {
                    Reader::Gone => Err(std::io::ErrorKind::BrokenPipe.into()),
                    Reader::Stuck => loop {
                        std::thread::park();
                    },
                }
            }
            fn flush(&mut self) -> std::io::Result<()> {
                Ok(())
            }
        }
        let (gone, stuck) = (log_to(Reader::Gone), log_to(Reader::Stuck));
        for _ in 0..1_000 {
            gone.send("a line".into()).unwrap();
            let _ = stuck.try_send("a line".into());
        }
    }

    #[test]
    fn health_tracks_bounded_latency_and_stalls() {
        let mut m = Metrics::default();
        for i in 1..=130 {
            m.poll(Duration::from_micros(i), i == 130, 1, None);
        }
        let t = watch().target;
        let r = m.snapshot(&t);
        assert_eq!(r["poll_p95_us"], 124);
        assert_eq!(r["samples"], 128);
        assert_eq!(r["degraded"], true);
        m.poll(Duration::ZERO, false, 2, Some("recover"));
        assert_eq!(m.snapshot(&t)["degraded"], false);
        m.advanced_at = Some(Instant::now() - Duration::from_secs(31));
        assert_eq!(m.snapshot(&t)["degraded"], true);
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
        let mut chain = fake(&[&ledgers[..], &[(7, false), (8, false)]].concat());
        let mut w = watch();
        let events: Vec<Event> = (0..8).filter_map(|_| w.step(&mut chain).unwrap()).collect();
        assert_eq!(chain.calls, ["trigger", "recover"]);
        // AlreadyOpen and NoOpenIncident are not worth a line.
        assert_eq!(events.len(), 2);
        assert_eq!(events[0].evidence, Some((2, 4)));
        assert_eq!(events[1].function, "recover");
    }

    #[test]
    fn freezes_an_escaped_pool_again_at_a_normal_price() {
        let mut chain = fake(&[(1, false)]);
        (chain.open, chain.escaped) = (true, true);
        let e = watch().step(&mut chain).unwrap().unwrap();
        assert_eq!((e.function, e.evidence), ("trigger", None));
        assert_eq!(chain.calls, ["trigger"]);
    }

    #[test]
    fn a_silent_feed_is_reported_once_and_recovery_goes_on() {
        let script: Vec<(u32, bool)> = (1..=5).map(|l| (l, false)).collect();
        let mut chain = fake(&script);
        chain.silent = true;
        let mut w = watch();
        let mut steps = |chain: &mut Fake, n: usize| -> Vec<Event> {
            (0..n).filter_map(|_| w.step(chain).unwrap()).collect()
        };
        let events = steps(&mut chain, 3);
        assert_eq!(events.len(), 1);
        let said = events[0].result.as_ref().unwrap_err();
        assert_eq!(error_code(said), EVIDENCE_UNUSABLE);
        assert_eq!(chain.recovers_tried, 2);
        // It is news again once the feed has been back in between.
        chain.silent = false;
        assert_eq!(steps(&mut chain, 1).len(), 0);
        chain.silent = true;
        assert_eq!(steps(&mut chain, 1).len(), 1);
    }

    #[test]
    fn says_dao_only_once_and_stops_asking() {
        let script: Vec<(u32, bool)> = (1..=DAO_ONLY_PAUSE + 1).map(|l| (l, false)).collect();
        let mut chain = fake(&script);
        (chain.open, chain.dao_only) = (true, true);
        let mut w = watch();
        let events: Vec<Event> = script
            .iter()
            .filter_map(|_| w.step(&mut chain).unwrap())
            .collect();
        assert_eq!(events.len(), 1);
        assert_eq!(error_code(events[0].result.as_ref().unwrap_err()), DAO_ONLY);
        assert_eq!(chain.recovers_tried, 2);
    }

    #[test]
    fn a_network_failure_is_retried_at_the_same_ledger() {
        let mut chain = fake(&[(3, true), (3, true)]);
        chain.offline = true;
        let mut w = watch();
        assert!(w.step(&mut chain).is_err());
        assert!(w.step(&mut chain).unwrap().is_some());
        assert_eq!(chain.calls, ["trigger"]);
    }
}
