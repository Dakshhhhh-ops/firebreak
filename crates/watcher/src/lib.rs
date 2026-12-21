//! Firebreak watcher / keeper.
//!
//! observations (live ingest or recorded fixture) -> signals -> rules -> executor + alerts + SQLite.
pub mod alert;
pub mod executor;
pub mod ingest;
pub mod rules;
pub mod signals;
pub mod store;

use anyhow::{Context, Result};
use firebreak_rs::{Observation, Policy};
use rules::{Decision, Engine};
use serde::Serialize;
use serde_json::{json, Value};

pub struct Pipeline {
    pub engine: Engine,
    pub exec: executor::Executor,
    pub store: store::Store,
    pub sinks: alert::Sinks,
    pub mode: String,
    permissionless_sent: bool,
}

#[derive(Serialize, Debug, Default)]
pub struct Summary {
    pub source: String,
    pub mode: String,
    pub observations: usize,
    pub first_ledger: u32,
    pub last_ledger: u32,
    pub alerts: usize,
    pub first_permissionless_ledger: Option<u32>,
    pub first_keeper_vote_ledger: Option<u32>,
    pub actions: Vec<Value>,
}

fn status_of(v: &Value) -> String {
    v["status"].as_str().or(v["call"]["status"].as_str()).unwrap_or("unknown").to_string()
}

impl Pipeline {
    pub fn new(policy: Policy, exec: executor::Executor, store: store::Store, sinks: alert::Sinks, mode: &str) -> Self {
        Pipeline { engine: Engine::new(policy, signals::default_signals()), exec, store, sinks, mode: mode.into(), permissionless_sent: false }
    }

    /// Runs one observation through the engine and acts on every decision. Returns the actions taken.
    pub async fn handle(&mut self, obs: &Observation) -> Result<Vec<Value>> {
        let pool = self.engine.policy.pool.clone();
        let mut actions = Vec::new();
        for d in self.engine.step(obs) {
            let dj = serde_json::to_value(&d)?;
            match &d {
                Decision::Watch { hit } | Decision::Permissionless { hit } => {
                    let kind = if matches!(d, Decision::Watch { .. }) { "watch" } else { "permissionless" };
                    let line = format!("[{kind}] L{} {}: {}", hit.ledger, hit.class.letter(), hit.detail);
                    self.store.alert(store::AlertRow { pool: &pool, ledger: hit.ledger, ts: hit.ts, kind, classes: &hit.class.letter().to_string(), message: &hit.detail, mode: &self.mode, json: &dj.to_string() })?;
                    self.sinks.send(&line, &json!({"kind": kind, "pool": pool, "decision": dj})).await;
                    if let (Decision::Permissionless { hit }, false) = (&d, self.permissionless_sent) {
                        let asset = hit.asset.clone().context("B hit without asset")?;
                        let out = self.exec.permissionless(&pool, &asset).await;
                        let status = status_of(&out);
                        self.permissionless_sent = !matches!(status.as_str(), "error" | "not-tripped-on-chain");
                        let rec = json!({"lane": "permissionless", "ledger": hit.ledger, "ts": hit.ts, "level": 2, "asset": asset, "outcome": out});
                        self.store.trip(store::TripRow { pool: &pool, ledger: hit.ledger, ts: hit.ts, lane: "permissionless", level: 2, signals: hit.class.bit(), evidence_hash: &rules::evidence_hash(std::slice::from_ref(hit)), status: &status, tx_hash: out["call"]["tx_hash"].as_str(), mode: &self.mode, json: &rec.to_string() })?;
                        self.sinks.send(&format!("[TRIP permissionless] L{} {} -> {status}", hit.ledger, asset), &rec).await;
                        actions.push(rec);
                    }
                }
                Decision::KeeperVote { ledger, ts, level, signals, classes, evidence_hash, .. } => {
                    let cls: String = classes.iter().collect();
                    let confirm = self.permissionless_sent && *level == 2;
                    let msg = format!("two-class rule: {cls} within {} ledgers -> {} level {level}", self.engine.policy.lookback_ledgers, if confirm { "confirm_trip" } else { "emergency_freeze" });
                    self.store.alert(store::AlertRow { pool: &pool, ledger: *ledger, ts: *ts, kind: "trip", classes: &cls, message: &msg, mode: &self.mode, json: &dj.to_string() })?;
                    let out = self.exec.keeper_vote(&pool, *level, confirm).await;
                    let status = status_of(&out);
                    let rec = json!({"lane": "keeper", "ledger": ledger, "ts": ts, "level": level, "classes": cls, "signals": signals, "evidence_hash": evidence_hash, "outcome": out});
                    self.store.trip(store::TripRow { pool: &pool, ledger: *ledger, ts: *ts, lane: "keeper", level: *level, signals: *signals, evidence_hash, status: &status, tx_hash: out["tx_hash"].as_str(), mode: &self.mode, json: &rec.to_string() })?;
                    self.sinks.send(&format!("[TRIP keeper] L{ledger} {msg} -> {status}"), &rec).await;
                    actions.push(rec);
                }
            }
        }
        Ok(actions)
    }
}

/// Reads a recorded fixture (JSONL of observations), ordered by ledger.
pub fn load_fixture(path: &str) -> Result<Vec<Observation>> {
    let text = std::fs::read_to_string(path).with_context(|| format!("read {path}"))?;
    let mut obs = text
        .lines()
        .enumerate()
        .filter(|(_, l)| !l.trim().is_empty())
        .map(|(i, l)| serde_json::from_str::<Observation>(l).with_context(|| format!("{path}:{}", i + 1)))
        .collect::<Result<Vec<_>>>()?;
    obs.sort_by_key(|o| o.ledger()); // stable: keeps recorded order within a ledger
    Ok(obs)
}

/// Mock mode: replay a recorded window through the full pipeline.
pub async fn replay(p: &mut Pipeline, path: &str) -> Result<Summary> {
    let obs = load_fixture(path)?;
    p.store.clear_mode(&p.mode)?;
    let mut s = Summary { source: path.replace('\\', "/"), mode: p.mode.clone(), observations: obs.len(), ..Default::default() };
    s.first_ledger = obs.first().map(|o| o.ledger()).unwrap_or(0);
    s.last_ledger = obs.last().map(|o| o.ledger()).unwrap_or(0);
    for o in &obs {
        for a in p.handle(o).await? {
            let l = a["ledger"].as_u64().unwrap_or(0) as u32;
            match a["lane"].as_str() {
                Some("permissionless") => s.first_permissionless_ledger = s.first_permissionless_ledger.or(Some(l)),
                Some("keeper") => s.first_keeper_vote_ledger = s.first_keeper_vote_ledger.or(Some(l)),
                _ => {}
            }
            s.actions.push(a);
        }
    }
    s.alerts = p.store.count("alerts")? as usize;
    Ok(s)
}
