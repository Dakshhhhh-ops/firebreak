//! `shadow-pool`: what the policies in one config file would have done to one real pool, on the
//! feed that pool reads. Read-only. `summary` counts what is in the log.
//!
//! The log is the only state. Each line is JSON with a `type`:
//! * `watch`: the pool, its feed and the policies. Written first and when they change.
//! * `round`: one update of the pool's feed, judged when its ledger closed. Per reserve: the price,
//!   the newest reference on-chain at that moment, the verdict, and `would`:
//!   `quiet`, `freeze`, `stay_frozen`, `reopen` or `could_not_judge`. `incident` is the would-be freeze
//!   that is open after this round. `backfilled` is true if the line was written more than one
//!   resolution after the ledger closed.
//! * `gap`: rounds of the feed that are missing, and why.

use crate::{
    feed::{parse_update, utc, verdict_json, FeedRound, Thresholds},
    rpc::{number, Rpc},
    shadow::{append, lock, open_lines, scan, unix_now},
};
use anyhow::{ensure, Context, Result};
use firebreak_core::{decide, recovered, Reason, RecoveryCfg, RefPrice, Round, MAX_RECORDS};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, VecDeque},
    fs::{self, File},
    path::{Path, PathBuf},
    thread::sleep,
    time::Duration,
};

#[derive(Deserialize)]
pub struct Config {
    pool: String,
    oracle: String,
    feed: String,
    reference_feed: String,
    /// How long a would-be freeze that never recovers blocks the next one, as in eval/thresholds.json.
    assume_dao_closes_after_ledgers: u32,
    reserves: Vec<Reserve>,
    /// The file as written, for the log, and its hash with LF line ends.
    #[serde(skip)]
    raw: Value,
    #[serde(skip)]
    sha256: String,
}

#[derive(Deserialize)]
struct Reserve {
    name: String,
    token: String,
    /// The asset's key on the feed: a symbol, or a token contract.
    feed_asset: String,
    reference: Option<Reference>,
    policy: PolicyCfg,
}

#[derive(Deserialize)]
struct Reference {
    asset: String,
    max_age: u64,
}

#[derive(Deserialize)]
struct PolicyCfg {
    #[serde(flatten)]
    rule: Thresholds,
    normal_rounds: u32,
    band_bps: u32,
    min_hold_ledgers: u32,
}

impl Config {
    pub fn load(path: &Path) -> Result<Self> {
        let text = fs::read_to_string(path)
            .with_context(|| format!("reading {}", path.display()))?
            .replace("\r\n", "\n");
        let mut c: Config =
            serde_json::from_str(&text).with_context(|| format!("reading {}", path.display()))?;
        c.raw = serde_json::from_str(&text)?;
        c.sha256 = hex::encode(Sha256::digest(&text));
        ensure!(c.feed != c.reference_feed, "a feed can't check itself");
        for r in &c.reserves {
            let required = r.policy.rule.decide_cfg(1).require_ref;
            ensure!(
                !required || r.reference.is_some(),
                "{} requires a reference and names none",
                r.name
            );
        }
        Ok(c)
    }

    /// Fails unless the pool, as read from chain, really gets every reserve's price from `feed`.
    fn check(&self, chain: &Value) -> Result<()> {
        ensure!(
            chain["get_config"]["oracle"] == self.oracle.as_str(),
            "the pool reads another oracle: {}",
            chain["get_config"]["oracle"]
        );
        for r in &self.reserves {
            // The adapter's map is keyed by an enum, which our JSON keeps as text.
            let asset = &chain["asset_configs"][json!(["Stellar", r.token]).to_string()];
            let feed = asset["oracle_index"]
                .as_u64()
                .map(|i| &chain["oracles"][i as usize]["address"]);
            ensure!(
                feed == Some(&json!(self.feed)) && asset["asset"][1] == r.feed_asset.as_str(),
                "the pool does not read {} from this feed",
                r.name
            );
        }
        ensure!(
            chain["decimals"] == chain["reference_decimals"],
            "the two feeds have different decimals"
        );
        Ok(())
    }
}

/// The newest reference round on-chain. `price` is None if that round had none for the asset.
#[derive(Clone, Deserialize, Serialize)]
struct Seen {
    price: Option<String>,
    ts: u64,
}

/// A would-be freeze that has not ended.
#[derive(Clone, Deserialize, Serialize)]
struct Incident {
    ledger: u32,
    ts: u64,
    baseline: String,
    /// The reference contradicted the median at the trip, so evidence could never reopen the pool.
    dao_only: bool,
}

/// What one reserve needs from the past. Newest round first.
#[derive(Default)]
struct State {
    rounds: VecDeque<Round>,
    reference: Option<Seen>,
    incident: Option<Incident>,
}

impl State {
    fn push(&mut self, price: Option<i128>, ts: u64) {
        if let Some(price) = price {
            self.rounds.push_front(Round { price, ts });
            self.rounds.truncate(MAX_RECORDS as usize + 1);
        }
    }

    /// Judges the newest round and moves the would-be freeze on. Follows `walk_with` in
    /// crates/backfill, so a replay and this log agree.
    fn judge(
        &mut self,
        r: &Reserve,
        price: Option<i128>,
        at: &FeedRound,
        resolution: u64,
        dao_after: u32,
    ) -> Result<Value> {
        self.push(price, at.ts);
        let (now, cfg) = (at.closed_at, r.policy.rule.decide_cfg(resolution));
        let reference = match (&r.reference, &self.reference) {
            (Some(c), Some(Seen { price: Some(p), ts })) => Some(RefPrice {
                price: p.parse().context("bad reference price")?,
                ts: *ts,
                max_age: c.max_age,
            }),
            _ => None,
        };
        let refs = reference.as_slice();
        let v = decide(now, self.rounds.make_contiguous(), refs, &cfg);
        let blind = match v.reason {
            _ if price.is_none() => Some("no_price_in_this_round"),
            Reason::Stale => Some("stale_price"),
            Reason::ShortHistory => Some("short_history"),
            Reason::NoPrice | Reason::BadData => Some("bad_price"),
            _ if cfg.require_ref && self.reference.is_none() => Some("no_reference"),
            _ if cfg.require_ref && reference.is_none() => Some("no_price_in_the_reference_round"),
            _ if cfg.require_ref && v.refs_used == 0 => Some("stale_reference"),
            _ => None,
        };

        let mut would = "quiet";
        let mut assumed = false;
        if let Some(i) = &self.incident {
            let held = at.ledger.saturating_sub(i.ledger);
            let rec = RecoveryCfg {
                normal_rounds: r.policy.normal_rounds,
                band_bps: r.policy.band_bps,
            };
            let baseline = i.baseline.parse().context("bad baseline")?;
            let rounds = self.rounds.make_contiguous();
            would = "stay_frozen";
            if blind.is_none()
                && !i.dao_only
                && held >= r.policy.min_hold_ledgers
                && recovered(now, rounds, refs, baseline, &rec, &cfg)
            {
                would = "reopen";
                self.incident = None;
            } else if held >= dao_after {
                (would, assumed) = ("quiet", true);
                self.incident = None;
            }
        }
        if self.incident.is_none() && blind.is_none() && v.tripped {
            would = "freeze";
            self.incident = Some(Incident {
                ledger: at.ledger,
                ts: now,
                baseline: v.baseline.to_string(),
                // With at most one reference this is all the contract's `trigger` looks at.
                dao_only: v.baseline != v.median,
            });
        }
        if blind.is_some() {
            would = "could_not_judge";
        }

        let mut line = json!({
            "price": price.map(|p| p.to_string()),
            "reference": r.reference.as_ref().map(|c| json!({
                "price": self.reference.as_ref().and_then(|s| s.price.clone()),
                "ts": self.reference.as_ref().map(|s| s.ts),
                "max_age": c.max_age,
            })),
            "verdict": verdict_json(&v),
            "would": would,
            "incident": self.incident,
        });
        line["verdict"]["refs_used"] = json!(v.refs_used);
        line["verdict"]["ref_dev_bps"] = json!((v.refs_used > 0).then_some(v.ref_dev_bps));
        if let Some(why) = blind {
            line["why"] = json!(why);
        }
        if assumed {
            line["dao_assumed_to_have_closed_the_incident"] = json!(true);
        }
        Ok(line)
    }
}

struct Log {
    file: File,
    watch: Option<Value>,
    /// (round time, ledger) of the last recorded round.
    last: Option<(u64, u32)>,
    states: BTreeMap<String, State>,
}

impl Log {
    fn open(path: &Path, c: &Config) -> Result<Self> {
        let (file, lines) = open_lines(path)?;
        let mut log = Log {
            file,
            watch: None,
            last: None,
            states: c
                .reserves
                .iter()
                .map(|r| (r.name.clone(), State::default()))
                .collect(),
        };
        for (i, mut v) in lines.into_iter().enumerate() {
            let at = || format!("{} line {}", path.display(), i + 1);
            match v["type"].as_str() {
                Some("watch") => {
                    let same = [("pool", &c.pool), ("feed", &c.feed)]
                        .iter()
                        .all(|(k, want)| v["config"][*k] == want.as_str());
                    ensure!(same, "{}: this log is about another pool or feed", at());
                    log.watch = Some(v);
                }
                Some("round") => {
                    let ts = v["ts"].as_u64().with_context(at)?;
                    log.last = Some((ts, v["ledger"].as_u64().with_context(at)? as u32));
                    for (name, s) in &mut log.states {
                        let r = &mut v["reserves"][name.as_str()];
                        let price = r["price"].as_str().map(str::parse).transpose();
                        s.push(price.with_context(at)?, ts);
                        s.incident =
                            serde_json::from_value(r["incident"].take()).with_context(at)?;
                        let seen = &r["reference"];
                        s.reference = seen["ts"].as_u64().map(|ts| Seen {
                            price: seen["price"].as_str().map(str::to_string),
                            ts,
                        });
                    }
                }
                _ => {}
            }
        }
        Ok(log)
    }

    /// Writes every new round among `events`, which may hold both feeds in any order within a ledger.
    /// `expired`: the RPC no longer had the ledgers right after the last recorded round.
    fn ingest(
        &mut self,
        c: &Config,
        events: &[Value],
        mut expired: bool,
        clock: &dyn Fn() -> u64,
    ) -> Result<u32> {
        let watch = self.watch.as_ref().context("the pool was never checked")?;
        let resolution = number(&watch["resolution"]).context("bad resolution")?;
        let (mut own, mut reference) = (Vec::new(), Vec::new());
        for e in events {
            let from = e["contractId"].as_str().context("no contractId")?;
            let Some(round) = parse_update(e)? else {
                continue;
            };
            match from {
                _ if from == c.feed => own.push(round),
                _ if from == c.reference_feed => reference.push(round),
                _ => {}
            }
        }
        let mut reference = reference.into_iter().peekable();
        let mut added = 0;
        for round in own {
            // Both feeds often write in the same ledger. At its close, both prices are there.
            while let Some(x) = reference.next_if(|x| x.ledger <= round.ledger) {
                for r in &c.reserves {
                    let state = self.states.get_mut(&r.name).context("unknown reserve")?;
                    let Some(cfg) = &r.reference else { continue };
                    if state.reference.as_ref().is_none_or(|s| s.ts < x.ts) {
                        state.reference = Some(Seen {
                            price: x.prices.get(&cfg.asset).cloned(),
                            ts: x.ts,
                        });
                    }
                }
            }
            if self.last.is_some_and(|(ts, _)| round.ts <= ts) {
                continue;
            }
            let recorded_at = clock();
            if let Some((ts, _)) = self.last {
                let missing = ((round.ts - ts) / resolution).saturating_sub(1);
                if missing > 0 {
                    let cause = if expired {
                        "rpc_history_expired"
                    } else {
                        "feed_published_nothing"
                    };
                    let gap = json!({ "type": "gap", "after_ts": ts, "before_ts": round.ts,
                        "missing_rounds": missing, "cause": cause, "recorded_at": recorded_at });
                    append(&mut self.file, &gap)?;
                }
            }
            expired = false;
            let mut reserves = Map::new();
            for r in &c.reserves {
                let price = round.prices.get(&r.feed_asset).map(|p| p.parse());
                let state = self.states.get_mut(&r.name).context("unknown reserve")?;
                let dao_after = c.assume_dao_closes_after_ledgers;
                let line = state.judge(r, price.transpose()?, &round, resolution, dao_after)?;
                reserves.insert(r.name.clone(), line);
            }
            let line = json!({ "type": "round", "ts": round.ts, "ledger": round.ledger,
                "closed_at": round.closed_at, "tx": round.tx, "recorded_at": recorded_at,
                "backfilled": recorded_at > round.closed_at + resolution, "reserves": reserves });
            append(&mut self.file, &line)?;
            self.last = Some((round.ts, round.ledger));
            added += 1;
        }
        Ok(added)
    }

    fn set_watch(&mut self, watch: Value) -> Result<()> {
        if self.watch.as_ref() != Some(&watch) {
            append(&mut self.file, &watch)?;
            self.watch = Some(watch);
        }
        Ok(())
    }
}

pub struct PoolShadow {
    pub rpc: Rpc,
    pub config: PathBuf,
    pub out: PathBuf,
}

impl PoolShadow {
    /// Catches up, then stops (`once`) or keeps polling. After a failure the log is read again:
    /// the file is what counts, and nothing is lost while the RPC still has the ledgers.
    pub fn run(&self, once: bool, interval: Duration) -> Result<()> {
        let c = Config::load(&self.config)?;
        let _lock = lock(&self.out)?;
        let mut open: Option<Log> = None;
        loop {
            let result = self.catch_up(&c, &mut open);
            if once {
                return result;
            }
            if let Err(e) = result {
                eprintln!("{}: {e:#}; retrying", unix_now());
                open = None;
            }
            sleep(interval);
        }
    }

    fn catch_up(&self, c: &Config, open: &mut Option<Log>) -> Result<()> {
        if open.is_none() {
            let mut log = Log::open(&self.out, c)?;
            // Nothing is recorded before the chain confirms which feed the pool reads.
            let chain = self.read_chain(c)?;
            c.check(&chain)?;
            log.set_watch(
                json!({ "type": "watch", "config": c.raw, "config_sha256": c.sha256,
                "decimals": chain["decimals"], "resolution": chain["resolution"] }),
            )?;
            *open = Some(log);
        }
        let log = open.as_mut().context("no log")?;
        let (mut events, mut expired) = (Vec::new(), false);
        let last = log.last.map(|(_, ledger)| ledger);
        // Judged only when all pages are here: a page can end between two feeds in one ledger.
        scan(
            &self.rpc,
            &[&c.feed, &c.reference_feed],
            last,
            &mut |page, _, x| {
                events.extend_from_slice(page);
                expired = x;
                Ok(())
            },
        )?;
        let added = log.ingest(c, &events, expired, &unix_now)?;
        if added > 0 {
            println!("{added} rounds added");
        }
        Ok(())
    }

    fn read_chain(&self, c: &Config) -> Result<Value> {
        let read = |contract: &str, f: &str| -> Result<Value> {
            let sim = self.rpc.simulate(contract, f, vec![])?;
            sim.result.map_err(|e| anyhow::anyhow!("{f}(): {e}"))
        };
        Ok(json!({
            "get_config": read(&c.pool, "get_config")?,
            "oracles": read(&c.oracle, "oracles")?,
            "asset_configs": read(&c.oracle, "asset_configs")?,
            "resolution": read(&c.feed, "resolution")?,
            "decimals": read(&c.feed, "decimals")?,
            "reference_decimals": read(&c.reference_feed, "decimals")?,
        }))
    }
}

/// Counts what is in a log. Every published number about it comes from here.
pub fn summary(path: &Path, now: u64) -> Result<Value> {
    let text = fs::read_to_string(path).with_context(|| format!("reading {}", path.display()))?;
    // A recorder may be in the middle of its last line.
    let whole = &text[..text.rfind('\n').map_or(0, |i| i + 1)];
    let (mut name, mut configs) = (Value::Null, Vec::new());
    let (mut rounds, mut backfilled) = (0, 0);
    let (mut first, mut last) = (None, None);
    let (mut gaps, mut missing) = (Vec::new(), 0);
    let mut reserves: BTreeMap<String, Value> = BTreeMap::new();
    for (i, line) in whole.lines().enumerate() {
        let v: Value = serde_json::from_str(line)
            .with_context(|| format!("{} line {}", path.display(), i + 1))?;
        match v["type"].as_str() {
            Some("watch") => {
                name = v["config"]["name"].clone();
                configs.push(v["config_sha256"].clone());
            }
            Some("gap") => {
                let time = |k: &str| v[k].as_u64().map(utc);
                missing += v["missing_rounds"].as_u64().context("bad gap")?;
                gaps.push(
                    json!({ "after": time("after_ts"), "before": time("before_ts"),
                    "missing_rounds": v["missing_rounds"], "cause": v["cause"] }),
                );
            }
            Some("round") => {
                let old = v["backfilled"].as_bool().context("bad round")?;
                rounds += 1;
                backfilled += old as u32;
                let closed = v["closed_at"].as_u64().context("bad round")?;
                first.get_or_insert(closed);
                last = Some(closed);
                for (r, x) in v["reserves"].as_object().context("bad round")? {
                    let n = reserves.entry(r.clone()).or_insert_with(|| {
                        json!({ "judged": 0, "could_not_judge": 0, "could_not_judge_why": {},
                            "would_be_freezes": 0, "would_be_freezes_seen_live": 0, "would_have_reopened": 0,
                            "largest_distance_from_median_bps": 0, "largest_distance_from_reference_bps": null, "freezes": [] })
                    });
                    let mut add = |k: &str| n[k] = json!(n[k].as_u64().unwrap_or(0) + 1);
                    let would = x["would"].as_str().context("bad round")?;
                    add(if would == "could_not_judge" {
                        would
                    } else {
                        "judged"
                    });
                    match would {
                        "reopen" => add("would_have_reopened"),
                        "freeze" => {
                            add("would_be_freezes");
                            if !old {
                                add("would_be_freezes_seen_live");
                            }
                            let f = json!({ "at": utc(closed), "ledger": v["ledger"], "backfilled": old, "price": x["price"],
                                "reference": x["reference"]["price"], "verdict": x["verdict"], "needs_the_dao": x["incident"]["dao_only"] });
                            n["freezes"].as_array_mut().context("bad list")?.push(f);
                        }
                        "could_not_judge" => {
                            let why = &mut n["could_not_judge_why"]
                                [x["why"].as_str().unwrap_or("unknown")];
                            *why = json!(why.as_u64().unwrap_or(0) + 1);
                        }
                        _ => {}
                    }
                    if would != "could_not_judge" {
                        for (to, from) in [
                            ("largest_distance_from_median_bps", "dev_bps"),
                            ("largest_distance_from_reference_bps", "ref_dev_bps"),
                        ] {
                            let d = x["verdict"][from].as_u64();
                            n[to] = json!(d.max(n[to].as_u64()));
                        }
                    }
                    n["frozen_after_the_last_round"] = json!(!x["incident"].is_null());
                }
            }
            _ => {}
        }
    }
    Ok(json!({
        "pool": name, "log": path.file_name().map(|f| f.to_string_lossy()), "config_sha256": configs,
        "first_round": first.map(utc), "last_round": last.map(utc),
        "minutes_since_the_last_round": last.map(|l| now.saturating_sub(l) / 60),
        "rounds": rounds, "live": rounds - backfilled, "backfilled": backfilled,
        "gaps": gaps.len(), "missing_rounds": missing, "gap_list": gaps, "reserves": reserves,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rpc::decode;

    fn config() -> Config {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR"));
        Config::load(&dir.join("policies/fixed-v2.1.json")).unwrap()
    }

    /// `getEvents` of both feeds on mainnet, 13 rounds each, ledgers 66151782 to 66152502.
    fn recorded() -> Vec<Value> {
        let text = include_str!("../testdata/fixed-v2.1-events.json");
        let v: Value = serde_json::from_str(text).unwrap();
        v["events"].as_array().unwrap().clone()
    }

    fn chain() -> Value {
        let text = include_str!("../testdata/fixed-v2.1-oracle.json");
        let mut v: Value = serde_json::from_str(text).unwrap();
        for (k, x) in v.as_object_mut().unwrap() {
            if k != "note" && k != "ledger" {
                *x = decode(x).unwrap();
            }
        }
        v
    }

    fn open(name: &str) -> (PathBuf, Log, Config) {
        let file = format!("firebreak-pool-{}-{name}.jsonl", std::process::id());
        let path = std::env::temp_dir().join(file);
        let _ = fs::remove_file(&path);
        let c = config();
        let mut log = Log::open(&path, &c).unwrap();
        log.set_watch(json!({"type": "watch", "config": c.raw, "resolution": 300}))
            .unwrap();
        (path, log, c)
    }

    fn rounds(path: &Path) -> Vec<Value> {
        let text = fs::read_to_string(path).unwrap();
        let all = text.lines().map(|l| serde_json::from_str(l).unwrap());
        all.filter(|l: &Value| l["type"] == "round").collect()
    }

    fn xlm(would: &str, n: usize, all: &[Value]) {
        assert_eq!(all[n]["reserves"]["XLM"]["would"], would, "round {n}");
    }

    #[test]
    fn the_config_is_what_the_pool_reads_and_the_frozen_policy() {
        let c = config();
        c.check(&chain()).unwrap();
        let mut other = chain();
        other["oracles"][0]["address"] = json!(c.reference_feed);
        assert!(c.check(&other).is_err());
        let mut other = chain();
        other["get_config"]["oracle"] = json!(c.pool);
        assert!(c.check(&other).is_err());

        let eval = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../eval/thresholds.json");
        let v: Value = serde_json::from_str(&fs::read_to_string(eval).unwrap()).unwrap();
        for r in c.raw["reserves"].as_array().unwrap() {
            let with_ref = r["name"] == "XLM";
            assert_eq!(!r["reference"].is_null(), with_ref);
            for (k, x) in r["policy"].as_object().unwrap() {
                let want = match k.as_str() {
                    "require_ref" => json!(with_ref),
                    "ref_max_dev_bps" if with_ref => json!(690),
                    _ => v["policy"][k].clone(),
                };
                assert_eq!(*x, want, "{} {k}", r["name"]);
            }
        }
        let dao = &v["calibration"]["unresolved_after_ledgers"];
        assert_eq!(c.raw["assume_dao_closes_after_ledgers"], *dao);
    }

    #[test]
    fn recorded_rounds_are_judged_with_the_reference_of_the_same_ledger() {
        let (path, mut log, c) = open("recorded");
        let events = recorded();
        let last = parse_update(events.last().unwrap()).unwrap().unwrap();
        let now = last.closed_at + 10;
        assert_eq!(log.ingest(&c, &events, false, &|| now).unwrap(), 13);
        let l = rounds(&path);
        // Nine earlier rounds are needed, and until then it says so.
        for (i, r) in l.iter().enumerate() {
            let x = &r["reserves"]["XLM"];
            assert_eq!(x["reference"]["ts"], r["ts"]);
            xlm(if i < 9 { "could_not_judge" } else { "quiet" }, i, &l);
            assert_eq!(x["why"] == "short_history", i < 9);
            assert_eq!(r["reserves"]["USDC"]["reference"], Value::Null);
        }
        let late: Vec<_> = l.iter().map(|r| r["backfilled"] == true).collect();
        assert_eq!(late.iter().filter(|b| !**b).count(), 1);
        assert!(!late[12]);
        let s = summary(&path, now + 600).unwrap();
        assert_eq!(
            (&s["rounds"], &s["live"], &s["backfilled"]),
            (&json!(13), &json!(1), &json!(12))
        );
        assert_eq!(s["reserves"]["EURC"]["judged"], 4);
        assert_eq!(
            s["reserves"]["EURC"]["could_not_judge_why"]["short_history"],
            9
        );
        assert_eq!(s["first_round"], "2026-12-23T18:25:25Z");
        assert_eq!(s["minutes_since_the_last_round"], 10);
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn a_restart_at_any_point_gives_the_same_log() {
        let (whole, mut log, c) = open("whole");
        log.ingest(&c, &recorded(), false, &|| 0).unwrap();
        for cut in [1, 2, 9, 20, 25] {
            let (path, mut log, _) = open("cut");
            log.ingest(&c, &recorded()[..cut], false, &|| 0).unwrap();
            drop(log);
            let mut log = Log::open(&path, &c).unwrap();
            // The next scan starts after the last recorded ledger, as in catch_up.
            let after = log.last.map_or(0, |l| l.1);
            let rest: Vec<_> = recorded();
            let rest = rest
                .into_iter()
                .filter(|e| e["ledger"].as_u64().unwrap() > after as u64);
            log.ingest(&c, &rest.collect::<Vec<_>>(), false, &|| 0)
                .unwrap();
            assert_eq!(log.ingest(&c, &recorded(), false, &|| 0).unwrap(), 0);
            let (a, b) = (rounds(&whole), rounds(&path));
            assert_eq!(a.len(), b.len());
            // A cut inside a ledger can't happen in catch_up, which judges whole ledgers only.
            if cut % 2 == 0 {
                assert_eq!(a, b, "cut at {cut}");
            }
            fs::remove_file(path).unwrap();
        }
        fs::remove_file(whole).unwrap();
    }

    /// Real event envelopes are XDR, so made-up prices go in below the parser.
    fn feed(
        log: &mut Log,
        c: &Config,
        n: u32,
        price: Option<i128>,
        reference: Option<i128>,
    ) -> Value {
        let ts = 1_798_000_200 + 300 * n as u64;
        let at = FeedRound {
            ts,
            ledger: 66_000_000 + 60 * n,
            closed_at: ts + 25,
            tx: String::new(),
            prices: BTreeMap::new(),
        };
        let r = &c.reserves[0];
        let state = log.states.get_mut("XLM").unwrap();
        if let Some(p) = reference {
            state.reference = Some(Seen {
                price: Some(p.to_string()),
                ts,
            });
        }
        state.judge(r, price, &at, 300, 120_960).unwrap()
    }

    #[test]
    fn a_bad_print_would_freeze_and_normal_prices_would_reopen() {
        let (path, mut log, c) = open("freeze");
        let mut would = Vec::new();
        for n in 0..30 {
            let price = if n == 15 { 200 } else { 100 };
            let v = feed(&mut log, &c, n, Some(price), Some(100));
            would.push(v["would"].as_str().unwrap().to_string());
            if n == 15 {
                assert_eq!(v["incident"]["baseline"], "100");
                assert_eq!(v["incident"]["dao_only"], false);
            }
        }
        assert_eq!(
            would[14..22],
            [
                "quiet",
                "freeze",
                "stay_frozen",
                "stay_frozen",
                "stay_frozen",
                "stay_frozen",
                "stay_frozen",
                "reopen"
            ]
        );
        assert!(would[22..].iter().all(|w| w == "quiet"));
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn a_wrong_reference_would_freeze_until_the_dao_acts() {
        let (path, mut log, c) = open("dao");
        for n in 0..12 {
            feed(&mut log, &c, n, Some(100), Some(100));
        }
        let v = feed(&mut log, &c, 12, Some(100), Some(120));
        assert_eq!(
            (&v["would"], &v["incident"]["dao_only"]),
            (&json!("freeze"), &json!(true))
        );
        for n in 13..40 {
            assert_eq!(
                feed(&mut log, &c, n, Some(100), Some(100))["would"],
                "stay_frozen"
            );
        }
        let v = feed(&mut log, &c, 12 + 120_960 / 60, Some(100), Some(100));
        assert_eq!(v["dao_assumed_to_have_closed_the_incident"], true);
        assert!(v["incident"].is_null());
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn a_missing_or_old_reference_is_never_quiet() {
        let (path, mut log, c) = open("blind");
        for n in 0..10 {
            feed(&mut log, &c, n, Some(100), None);
        }
        let v = feed(&mut log, &c, 10, Some(500), None);
        assert_eq!(
            (&v["would"], &v["why"]),
            (&json!("could_not_judge"), &json!("no_reference"))
        );
        feed(&mut log, &c, 11, Some(100), Some(100));
        // Two rounds later the reference is 625 seconds old, over its limit of 600.
        assert_eq!(feed(&mut log, &c, 12, Some(100), None)["would"], "quiet");
        let v = feed(&mut log, &c, 13, Some(500), None);
        assert_eq!(
            (&v["would"], &v["why"]),
            (&json!("could_not_judge"), &json!("stale_reference"))
        );
        log.states
            .get_mut("XLM")
            .unwrap()
            .reference
            .as_mut()
            .unwrap()
            .price = None;
        let v = feed(&mut log, &c, 14, Some(100), None);
        assert_eq!(v["why"], "no_price_in_the_reference_round");
        let v = feed(&mut log, &c, 15, None, Some(100));
        assert_eq!(
            (&v["would"], &v["why"]),
            (&json!("could_not_judge"), &json!("no_price_in_this_round"))
        );
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn gaps_are_written_with_their_cause() {
        let (path, mut log, c) = open("gaps");
        let mut events = recorded();
        // Rounds 3 to 5 are missing, and rounds 8 and 9. Round 1 goes with `events[4..]` below.
        events.drain(16..20);
        events.drain(6..12);
        let first = events[..2].to_vec();
        log.ingest(&c, &first, false, &|| 0).unwrap();
        // From here on it is one catch-up. Only the first gap can come from expired history.
        log.ingest(&c, &events[4..], true, &|| 0).unwrap();
        let s = summary(&path, 0).unwrap();
        let causes: Vec<_> = s["gap_list"]
            .as_array()
            .unwrap()
            .iter()
            .map(|g| g["cause"].clone())
            .collect();
        assert_eq!(
            causes,
            [
                "rpc_history_expired",
                "feed_published_nothing",
                "feed_published_nothing"
            ]
        );
        let missing = s["missing_rounds"].as_u64().unwrap() + s["rounds"].as_u64().unwrap();
        assert_eq!(missing, 13);
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn a_log_of_another_pool_is_refused() {
        let (path, log, mut c) = open("other");
        drop(log);
        c.pool = c.oracle.clone();
        assert!(Log::open(&path, &c).is_err());
        fs::remove_file(path).unwrap();
    }
}
