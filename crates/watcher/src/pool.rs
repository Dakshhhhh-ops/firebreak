//! `shadow-pool`: what the policies in one config file would have done to one real pool, on the
//! feed that pool reads. Read-only. `summary` counts what is in the log.
//!
//! The log is the only state. Each line is JSON with a `type`:
//! * `watch`: the pool, its feed and the policies. Written first and when they change.
//! * `round`: one update of the pool's feed, judged when its ledger closed. Per reserve: the price,
//!   the newest reference on-chain at that moment, the verdict, and `would`:
//!   `quiet`, `freeze`, `stay_frozen`, `reopen` or `could_not_judge`. `incident` is the would-be freeze
//!   that is open after this round. `backfilled` is true if the line was written more than one
//!   resolution after the ledger closed. `pool_price` is what the pool's own oracle answered right after
//!   a live round, next to the feed's price: `read`, `refused` or `not_read`. Lines from before 24 Dec
//!   2026 don't have it.
//! * `gap`: rounds of the feed that are missing, and why.
//! * `pool_status`: the pool's own status, when first read and whenever it changed.
//!
//! Alerts have their own log, see `alerts.rs`. With no target set nothing about them runs.

use crate::{
    alerts::{time, Alerter, Check, Note, Target},
    feed::{parse_update, utc, verdict_json, FeedRound, Thresholds},
    rpc::{number, stellar_asset, Rpc},
    shadow::{append, lock, open_lines, scan, unix_now},
};
use anyhow::{ensure, Context, Result};
use firebreak_core::{
    decide,
    math::{deviation_bps, rescale},
    recovered, severity, Reason, RecoveryCfg, RefPrice, Round, MAX_RECORDS,
};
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

    pub fn name(&self) -> &str {
        self.raw["name"].as_str().unwrap_or("the pool")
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

/// When something started to be bad, or to be fine again. Unix seconds; at most one is set.
#[derive(Default)]
struct Since {
    bad: Option<u64>,
    fine: Option<u64>,
}

impl Since {
    fn note(&mut self, bad: bool, at: u64) {
        let (now, before) = match bad {
            true => (&mut self.bad, &mut self.fine),
            false => (&mut self.fine, &mut self.bad),
        };
        now.get_or_insert(at);
        *before = None;
    }
}

/// When to alert.
#[derive(Clone, Copy)]
pub struct Rules {
    /// "Could not judge", and "no new round", from this many seconds on.
    pub blind_secs: u64,
    /// The pool's oracle and the raw feed differ by more than this.
    pub drift_bps: u32,
}

/// Three normal rounds in a row, so a problem that comes and goes is one alert and not ten.
const CALM_SECS: u64 = 2 * 300;

/// What one reserve needs from the past. Newest round first.
#[derive(Default)]
struct State {
    rounds: VecDeque<Round>,
    reference: Option<Seen>,
    incident: Option<Incident>,
    // For the alerts only, all of it taken from the recorded lines.
    /// The newest line, and the one that opened the would-be freeze, as `line_at` returns them.
    last: Option<Line>,
    trip: Option<Line>,
    /// The line that ended the last would-be freeze.
    ended: Option<Line>,
    /// The newest line for which the pool's oracle was read.
    read: Option<Line>,
    blind: Since,
    refused: Since,
    drift: Since,
}

/// One reserve's part of a `round` line, with the round's ledger and closing time.
#[derive(Clone)]
struct Line {
    v: Value,
    ledger: u32,
    at: u64,
}

/// What the pool's oracle answered, and the ledger it was asked at. None: no node answered.
type Answer = Option<(u32, Result<Value, String>)>;

impl State {
    /// Keeps what the alerts need from a recorded line.
    fn note(&mut self, line: &Line, drift_bps: u32) {
        self.blind
            .note(line.v["would"] == "could_not_judge", line.at);
        if line.v["would"] == "freeze" {
            self.trip = Some(line.clone());
        }
        if line.v["would"] == "reopen" || line.v["dao_assumed_to_have_closed_the_incident"] == true
        {
            self.ended = Some(line.clone());
        }
        let p = &line.v["pool_price"];
        if p["state"] == "read" || p["state"] == "refused" {
            let refused = p["state"] == "refused";
            self.refused.note(refused, line.at);
            if !refused {
                let far = p["diff_bps"].as_u64().is_none_or(|d| d > drift_bps as u64);
                self.drift.note(far || p["behind_secs"] != 0, line.at);
            }
            self.read = Some(line.clone());
        }
        self.last = Some(line.clone());
    }

    /// Sets the pool's own price next to the feed's price of the same round.
    fn pool_price(&self, at: &FeedRound, answer: Answer, decimals: (u32, u32)) -> Result<Value> {
        let not_read = |why: &str| Ok(json!({ "state": "not_read", "why": why }));
        let Some((ledger, answer)) = answer else {
            return not_read("rpc_failed");
        };
        if ledger < at.ledger {
            return not_read("node_behind");
        }
        let p = match answer {
            Ok(p) if !p.is_null() => p,
            // The pool asks the same question and gets the same answer: no price.
            Ok(_) => return Ok(json!({ "state": "refused", "answer": "none", "ledger": ledger })),
            Err(_) => {
                return Ok(json!({ "state": "refused", "answer": "error", "ledger": ledger }))
            }
        };
        let price: i128 = p["price"].as_str().context("bad lastprice")?.parse()?;
        let ts = number(&p["timestamp"]).context("bad lastprice")?;
        if ts > at.ts {
            return not_read("newer_round");
        }
        let raw = self.rounds.iter().find(|r| r.ts == ts);
        let raw = raw.and_then(|r| rescale(r.price, decimals.0, decimals.1));
        Ok(
            json!({ "state": "read", "price": price.to_string(), "ts": ts, "ledger": ledger,
            "diff_bps": raw.and_then(|raw| deviation_bps(price, raw)),
            "behind_secs": self.rounds.front().map(|r| r.ts.saturating_sub(ts)) }),
        )
    }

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
    /// The chain confirmed since this log was opened that the pool reads this feed.
    checked: bool,
    /// What the chain said instead. Then nothing is recorded, but the network is there.
    misfit: Option<String>,
    /// Of the pool's oracle.
    oracle_decimals: u32,
    rules: Rules,
    /// When the last recorded round's ledger closed.
    last_closed: Option<u64>,
    /// (status, ledger) as last recorded.
    status: Option<(u32, u32)>,
    /// What the last calls added and no alert has looked at yet.
    news: News,
}

#[derive(Default)]
struct News {
    /// When the last round before the new ones closed. None if there were no new ones.
    after: Option<u64>,
    missing: u64,
    backfilled: u32,
    stops: u32,
    /// The pool's status before, and now.
    status: Option<(u32, u32, u32)>,
}

impl Log {
    fn open(path: &Path, c: &Config, rules: Rules) -> Result<Self> {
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
            checked: false,
            misfit: None,
            oracle_decimals: 0,
            rules,
            last_closed: None,
            status: None,
            news: News::default(),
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
                    let ledger = v["ledger"].as_u64().with_context(at)? as u32;
                    let closed = v["closed_at"].as_u64().with_context(at)?;
                    log.last = Some((ts, ledger));
                    log.last_closed = Some(closed);
                    for (name, s) in &mut log.states {
                        let r = &mut v["reserves"][name.as_str()];
                        let price = r["price"].as_str().map(str::parse).transpose();
                        s.push(price.with_context(at)?, ts);
                        let line = Line {
                            v: r.clone(),
                            ledger,
                            at: closed,
                        };
                        s.note(&line, rules.drift_bps);
                        s.incident =
                            serde_json::from_value(r["incident"].take()).with_context(at)?;
                        let seen = &r["reference"];
                        s.reference = seen["ts"].as_u64().map(|ts| Seen {
                            price: seen["price"].as_str().map(str::to_string),
                            ts,
                        });
                    }
                }
                Some("pool_status") => {
                    let n = |k: &str| v[k].as_u64().map(|n| n as u32).with_context(at);
                    log.status = Some((n("status")?, n("ledger")?));
                }
                _ => {}
            }
        }
        Ok(log)
    }

    /// Writes every new round among `events`, which may hold both feeds in any order within a ledger.
    /// `expired`: the RPC no longer had the ledgers right after the last recorded round.
    /// `oracle` asks the pool's oracle for a price now, so only the newest round can have it.
    fn ingest(
        &mut self,
        c: &Config,
        events: &[Value],
        mut expired: bool,
        clock: &dyn Fn() -> u64,
        oracle: &dyn Fn(&Reserve) -> Answer,
    ) -> Result<u32> {
        let watch = self.watch.as_ref().context("the pool was never checked")?;
        let resolution = number(&watch["resolution"]).context("bad resolution")?;
        let decimals = number(&watch["decimals"]).context("bad decimals")? as u32;
        let decimals = (decimals, self.oracle_decimals);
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
        let (newest, before) = (own.last().map(|r| r.ts), self.last_closed);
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
            let late = |now: u64| now > round.closed_at + resolution;
            let read = Some(round.ts) == newest && !late(clock());
            let mut answers: Vec<Option<Answer>> = vec![None; c.reserves.len()];
            if read {
                for (a, r) in answers.iter_mut().zip(&c.reserves) {
                    let answer = oracle(r);
                    let failed = answer.is_none();
                    *a = Some(answer);
                    if failed {
                        break; // one round of waiting for a dead network is enough
                    }
                }
            }
            let recorded_at = clock();
            self.news.after = self.news.after.or(before);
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
                    self.news.missing += missing;
                }
            }
            expired = false;
            let mut reserves = Map::new();
            for (r, answer) in c.reserves.iter().zip(answers) {
                let price = round.prices.get(&r.feed_asset).map(|p| p.parse());
                let state = self.states.get_mut(&r.name).context("unknown reserve")?;
                let dao_after = c.assume_dao_closes_after_ledgers;
                let mut v = state.judge(r, price.transpose()?, &round, resolution, dao_after)?;
                v["pool_price"] = match read {
                    true => state.pool_price(&round, answer.flatten(), decimals)?,
                    false => json!({ "state": "not_read", "why": "not_the_newest_round" }),
                };
                self.news.stops += (v["would"] == "freeze") as u32;
                let line = Line {
                    v,
                    ledger: round.ledger,
                    at: round.closed_at,
                };
                state.note(&line, self.rules.drift_bps);
                reserves.insert(r.name.clone(), line.v);
            }
            let line = json!({ "type": "round", "ts": round.ts, "ledger": round.ledger,
                "closed_at": round.closed_at, "tx": round.tx, "recorded_at": recorded_at,
                "backfilled": late(recorded_at), "reserves": reserves });
            append(&mut self.file, &line)?;
            self.news.backfilled += late(recorded_at) as u32;
            self.last = Some((round.ts, round.ledger));
            self.last_closed = Some(round.closed_at);
            added += 1;
        }
        Ok(added)
    }

    /// Fails unless the pool really gets these prices from this feed.
    fn check(&mut self, c: &Config, chain: &Value) -> Result<()> {
        let checked = c.check(chain);
        self.misfit = checked.as_ref().err().map(|e| format!("{e:#}"));
        checked
    }

    fn set_watch(&mut self, watch: Value) -> Result<()> {
        if self.watch.as_ref() != Some(&watch) {
            append(&mut self.file, &watch)?;
            self.watch = Some(watch);
        }
        Ok(())
    }

    /// Records the pool's status if it is new. An answer from a node that is behind is ignored.
    fn set_status(&mut self, status: u32, ledger: u32, now: u64) -> Result<()> {
        let before = self.status;
        if before.is_some_and(|(s, at)| s == status || ledger < at) {
            return Ok(());
        }
        append(
            &mut self.file,
            &json!({ "type": "pool_status", "status": status, "before": before.map(|b| b.0),
                "ledger": ledger, "recorded_at": now }),
        )?;
        self.status = Some((status, ledger));
        self.news.status = before.map(|(before, _)| (before, status, ledger));
        Ok(())
    }

    /// Compares what the log holds with what was alerted before. `reachable`: the last call worked.
    fn alert(&mut self, a: &mut Alerter, c: &Config, now: u64, reachable: bool) -> Result<()> {
        let name = c.name();
        let news = std::mem::take(&mut self.news);
        if let (Some(closed), Some((_, ledger))) = (self.last_closed, self.last) {
            self.alert_watching(a, name, &news, (closed, ledger), now, reachable)?;
        }
        if let Some((before, status, ledger)) = news.status {
            let note = Note {
                sentence: format!(
                    "{name} changed its own status from {} to {}.",
                    status_name(before),
                    status_name(status)
                ),
                numbers: format!(
                    "Status {before} to {status}, seen at ledger {ledger}, {}.",
                    time(now)
                ),
                ledger,
                facts: json!({ "before": before, "status": status }),
                reserve: None,
            };
            a.once("pool_status", note, severity(status) == Some(0))?;
        }
        let decimals = number(&self.watch.as_ref().context("no watch line")?["decimals"]);
        let decimals = decimals.context("bad decimals")? as u32;
        for (reserve, s) in &self.states {
            let decimals = (decimals, self.oracle_decimals);
            for (kind, check) in s.checks(name, reserve, decimals, self.rules, news.after) {
                a.check(kind, check)?;
            }
        }
        Ok(())
    }

    /// Whether we were watching at all: no new round for long, rounds missing, or a time we slept.
    fn alert_watching(
        &self,
        a: &mut Alerter,
        name: &str,
        news: &News,
        (closed, ledger): (u64, u32),
        now: u64,
        reachable: bool,
    ) -> Result<()> {
        const KIND: &str = "not_watching";
        let mut note = Note {
            ledger,
            ..Note::default()
        };
        if now.saturating_sub(closed) >= self.rules.blind_secs {
            let why = match &self.misfit {
                Some(misfit) => misfit.as_str(),
                None if reachable => "the price feed has published nothing new",
                None => "we can't reach the network",
            };
            let reachable = reachable || self.misfit.is_some();
            note.sentence = format!("We are not watching {name} right now: {why}.");
            note.numbers = format!(
                "Last price round: ledger {ledger}, {}, {} minutes ago. We can't tell what happens to the prices until this ends.",
                time(closed),
                (now - closed) / 60
            );
            note.facts = json!({ "last_round_closed_at": closed, "network_reachable": reachable, "why": why });
            return a.check(KIND, Check::Bad { key: 0, note });
        }
        let after = news.after.unwrap_or(closed);
        let long = now.saturating_sub(after) >= self.rules.blind_secs;
        note.numbers = format!(
            "From {} to {}, up to ledger {ledger}: {} rounds are missing for good, {} were fetched and judged afterwards. Would-be stops in that time: {}.",
            time(after), time(closed), news.missing, news.backfilled, news.stops
        );
        note.facts = json!({ "from": after, "to": closed, "missing_rounds": news.missing,
            "backfilled_rounds": news.backfilled, "would_be_stops": news.stops });
        if a.is_open(KIND) {
            note.sentence = format!("We are watching {name} again.");
            a.check(KIND, Check::Fine(note))
        } else if news.after.is_some() && (news.missing > 0 || long) {
            note.sentence = format!("There is a gap in our watching of {name}.");
            a.once("watching_gap", note, !long)
        } else {
            Ok(())
        }
    }
}

/// What a pool's status means for the people in it, by Blend's rules.
fn status_name(status: u32) -> String {
    let what = match severity(status) {
        Some(0) => "active (all actions allowed)",
        Some(1) => "on-ice (no new borrowing; supplying, withdrawing and repaying allowed)",
        Some(_) if status == 6 => "setup (not open)",
        Some(_) => "frozen (no new borrowing or supplying; withdrawing and repaying allowed)",
        None => return format!("unknown ({status})"),
    };
    what.into()
}

/// A raw price as dollars.
fn usd(raw: &Value, decimals: u32) -> String {
    match raw.as_str().and_then(|p| p.parse::<f64>().ok()) {
        Some(p) => format!("${:.5}", p / 10f64.powi(decimals as i32)),
        None => "none".into(),
    }
}

fn percent(bps: &Value) -> String {
    format!("{:.2}%", bps.as_u64().unwrap_or(0) as f64 / 100.0)
}

impl State {
    /// The present state of every alert about this reserve. What can't be told is left out.
    /// `after`: when the last round before the new ones closed, if there are new ones.
    fn checks(
        &self,
        pool: &str,
        name: &str,
        (decimals, oracle_decimals): (u32, u32),
        rules: Rules,
        after: Option<u64>,
    ) -> Vec<(&'static str, Check)> {
        let mut out = Vec::new();
        let Some(last) = &self.last else { return out };
        let note = |l: &Line, sentence: String, numbers: String| Note {
            sentence,
            numbers: format!("{numbers} Ledger {}, {}.", l.ledger, time(l.at)),
            reserve: Some(name.to_string()),
            ledger: l.ledger,
            facts: l.v.clone(),
        };
        let prices = |l: &Line| {
            let mut s = format!(
                "Price {}, median of the rounds before {}",
                usd(&l.v["verdict"]["current"], decimals),
                usd(&l.v["verdict"]["median"], decimals)
            );
            if !l.v["reference"].is_null() {
                s += &format!(
                    ", second price feed {}",
                    usd(&l.v["reference"]["price"], decimals)
                );
            }
            s + "."
        };

        let stopped = |trip: &Line| {
            let v = &trip.v["verdict"];
            let what = match v["reason"].as_str() {
                Some("RefDivergence") => format!(
                    "The {name} price that {pool} uses and a second price feed are {} apart, so one of them is wrong",
                    percent(&v["ref_dev_bps"])
                ),
                _ => format!(
                    "The {name} price that {pool} uses is suddenly {} away from its recent normal",
                    percent(&v["dev_bps"])
                ),
            };
            format!("{what}: our example policy would have stopped new borrowing.")
        };
        match (&self.incident, &self.trip) {
            (Some(i), Some(trip)) => {
                let mut numbers = prices(trip);
                if i.dao_only {
                    numbers +=
                        " On this evidence only the pool's owners could have ended the stop.";
                }
                let key = i.ledger as u64;
                let note = note(trip, stopped(trip), numbers);
                out.push(("would_be_stop", Check::Bad { key, note }));
            }
            (_, trip) => {
                // Not the newest line: rounds that came after the end say nothing about it.
                let end = self.ended.as_ref().unwrap_or(last);
                let sentence = match end.v["dao_assumed_to_have_closed_the_incident"] == true {
                    true => format!("the {name} price in {pool} never went back to its old level, and after 7 days we stop counting this as a stop."),
                    false => format!("the {name} price in {pool} is normal again, and our example policy would have allowed borrowing again."),
                };
                // Opened and ended among the new rounds, as between two runs on a schedule.
                let missed = trip.as_ref().filter(|t| after.is_some_and(|a| t.at > a));
                let missed = missed.map(|trip| {
                    let numbers = format!("{} Over since {}.", prices(trip), time(end.at));
                    let sentence = format!("{} It is already over: {sentence}", stopped(trip));
                    (
                        "would_be_stop",
                        Check::Missed(note(trip, sentence, numbers)),
                    )
                });
                out.push((
                    "would_be_stop",
                    Check::Fine(note(end, sentence, prices(end))),
                ));
                out.extend(missed);
            }
        }

        let calm = |since: Option<u64>, at: u64| since.is_some_and(|s| at - s >= CALM_SECS);
        if let Some(since) = self.blind.bad.filter(|s| last.at - s >= rules.blind_secs) {
            let why = last.v["why"]
                .as_str()
                .unwrap_or("unknown")
                .replace('_', " ");
            let sentence = format!(
                "We could not judge the {name} price in {pool} for {} minutes, so a wrong price would go unnoticed.",
                (last.at - since) / 60
            );
            let numbers = format!("Reason: {why}. Since {}.", time(since));
            let note = note(last, sentence, numbers);
            out.push(("could_not_judge", Check::Bad { key: 0, note }));
        } else if calm(self.blind.fine, last.at) {
            let sentence = format!("we can judge the {name} price in {pool} again.");
            out.push((
                "could_not_judge",
                Check::Fine(note(last, sentence, prices(last))),
            ));
        }

        let Some(read) = &self.read else { return out };
        let p = &read.v["pool_price"];
        let both = || {
            format!(
                "Pool's price {} from {}, feed's newest price {}, difference {}.",
                usd(&p["price"], oracle_decimals),
                number(&p["ts"]).map_or("unknown".into(), time),
                usd(&read.v["price"], decimals),
                match p["diff_bps"].is_null() {
                    true => "unknown".into(),
                    false => percent(&p["diff_bps"]),
                }
            )
        };
        if self.refused.bad.is_some() {
            let sentence = format!(
                "{pool} has no {name} price right now: its own oracle refuses to give one, so actions that need it fail."
            );
            let numbers = format!("Feed's newest price {}.", usd(&read.v["price"], decimals));
            let note = note(read, sentence, numbers);
            out.push(("oracle_refuses", Check::Bad { key: 0, note }));
        } else if calm(self.refused.fine, read.at) {
            let sentence = format!("{pool} has a {name} price again.");
            out.push(("oracle_refuses", Check::Fine(note(read, sentence, both()))));
        }
        // While the oracle refuses there is no price that could differ.
        if self.refused.bad.is_none() {
            if self.drift.bad.is_some() {
                let sentence = format!(
                    "The {name} price that {pool} uses is not the newest price of the feed behind it."
                );
                let note = note(read, sentence, both());
                out.push(("oracle_differs", Check::Bad { key: 0, note }));
            } else if calm(self.drift.fine, read.at) {
                let sentence = format!("{pool} uses the feed's newest {name} price again.");
                out.push(("oracle_differs", Check::Fine(note(read, sentence, both()))));
            }
        }
        out
    }
}

pub struct PoolShadow {
    pub rpc: Rpc,
    pub config: PathBuf,
    pub out: PathBuf,
    pub targets: Vec<Target>,
    pub rules: Rules,
}

impl PoolShadow {
    /// Catches up, then stops (`once`) or keeps polling. After a failure the log is read again:
    /// the file is what counts, and nothing is lost while the RPC still has the ledgers.
    pub fn run(mut self, once: bool, interval: Duration) -> Result<()> {
        let c = Config::load(&self.config)?;
        let _lock = lock(&self.out)?;
        let targets = std::mem::take(&mut self.targets);
        let mut alerter = match targets.is_empty() {
            true => None,
            false => {
                let pool = json!({ "name": c.raw["name"], "contract": c.pool });
                let path = self.out.with_extension("alerts.jsonl");
                Some(Alerter::open(&path, pool, targets, Duration::from_secs(5))?)
            }
        };
        let mut open: Option<Log> = None;
        loop {
            let result = self.catch_up(&c, &mut open);
            // An alert that fails must not cost a round, and a round that fails must not cost an alert.
            if let (Some(a), Some(log)) = (&mut alerter, &mut open) {
                let alerted = log.alert(a, &c, unix_now(), result.is_ok());
                if let Err(e) = alerted.and_then(|()| a.settle()) {
                    eprintln!("{}: alerts: {e:#}", unix_now());
                }
            }
            if once {
                if let Some(a) = &mut alerter {
                    a.finish(Duration::from_secs(60))?;
                }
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
            *open = Some(Log::open(&self.out, c, self.rules)?);
        }
        let log = open.as_mut().context("no log")?;
        if !log.checked {
            // Nothing is recorded before the chain confirms which feed the pool reads.
            let chain = self.read_chain(c)?;
            log.check(c, &chain)?;
            let decimals = number(&chain["oracle_decimals"]).context("bad decimals")?;
            log.oracle_decimals = decimals as u32;
            log.set_watch(
                json!({ "type": "watch", "config": c.raw, "config_sha256": c.sha256,
                "decimals": chain["decimals"], "resolution": chain["resolution"] }),
            )?;
            log.checked = true;
        }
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
        let oracle = |r: &Reserve| {
            let asset = stellar_asset(&r.token).ok()?;
            let sim = self.rpc.simulate(&c.oracle, "lastprice", vec![asset]);
            sim.ok().map(|sim| (sim.ledger, sim.result))
        };
        let added = log.ingest(c, &events, expired, &unix_now, &oracle)?;
        if added > 0 {
            println!("{added} rounds added");
        }
        let sim = self.rpc.simulate(&c.pool, "get_config", vec![])?;
        let config = sim
            .result
            .map_err(|e| anyhow::anyhow!("get_config(): {e}"))?;
        let status = number(&config["status"]).context("bad get_config")?;
        log.set_status(status as u32, sim.ledger, unix_now())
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
            "oracle_decimals": read(&c.oracle, "decimals")?,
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
    let mut status = Value::Null;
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
            Some("pool_status") => status = v["status"].clone(),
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
                            "largest_distance_from_median_bps": 0, "largest_distance_from_reference_bps": null, "freezes": [],
                            "pool_oracle": { "read": 0, "refused": 0, "behind_the_feed": 0, "largest_difference_bps": null } })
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
                    let p = &x["pool_price"];
                    if let Some(state @ ("read" | "refused")) = p["state"].as_str() {
                        let o = &mut n["pool_oracle"];
                        o[state] = json!(o[state].as_u64().unwrap_or(0) + 1);
                        if p["behind_secs"].as_u64().is_some_and(|b| b > 0) {
                            let k = "behind_the_feed";
                            o[k] = json!(o[k].as_u64().unwrap_or(0) + 1);
                        }
                        let k = "largest_difference_bps";
                        o[k] = json!(p["diff_bps"].as_u64().max(o[k].as_u64()));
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
        "gaps": gaps.len(), "missing_rounds": missing, "gap_list": gaps, "pool_status": status,
        "reserves": reserves,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rpc::decode;

    const RULES: Rules = Rules {
        blind_secs: 1800,
        drift_bps: 10,
    };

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
        let mut log = Log::open(&path, &c, RULES).unwrap();
        log.set_watch(json!({"type": "watch", "config": c.raw, "decimals": 14, "resolution": 300}))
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
        assert_eq!(
            log.ingest(&c, &events, false, &|| now, &|_| None).unwrap(),
            13
        );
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
        log.ingest(&c, &recorded(), false, &|| 4_000_000_000, &|_| None)
            .unwrap();
        for cut in [1, 2, 9, 20, 25] {
            let (path, mut log, _) = open("cut");
            log.ingest(&c, &recorded()[..cut], false, &|| 4_000_000_000, &|_| None)
                .unwrap();
            drop(log);
            let mut log = Log::open(&path, &c, RULES).unwrap();
            // The next scan starts after the last recorded ledger, as in catch_up.
            let after = log.last.map_or(0, |l| l.1);
            let rest: Vec<_> = recorded();
            let rest = rest
                .into_iter()
                .filter(|e| e["ledger"].as_u64().unwrap() > after as u64);
            log.ingest(
                &c,
                &rest.collect::<Vec<_>>(),
                false,
                &|| 4_000_000_000,
                &|_| None,
            )
            .unwrap();
            assert_eq!(
                log.ingest(&c, &recorded(), false, &|| 4_000_000_000, &|_| None)
                    .unwrap(),
                0
            );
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
        log.ingest(&c, &first, false, &|| 0, &|_| None).unwrap();
        // From here on it is one catch-up. Only the first gap can come from expired history.
        log.ingest(&c, &events[4..], true, &|| 0, &|_| None)
            .unwrap();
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
        assert!(Log::open(&path, &c, RULES).is_err());
        fs::remove_file(path).unwrap();
    }

    const T0: u64 = 1_798_000_200;

    /// A feed update as `getEvents` returns it, with made-up prices. Round `n` closes 25 s late.
    fn event(contract: &str, n: u64, prices: &[(&str, i128)]) -> Value {
        use stellar_xdr::*;
        let symbol = |s: &str| ScVal::Symbol(ScSymbol(s.try_into().unwrap()));
        let vec = |items: Vec<ScVal>| ScVal::Vec(Some(ScVec(items.try_into().unwrap())));
        let price = |p: i128| {
            let (hi, lo) = ((p >> 64) as i64, p as u64);
            ScVal::I128(Int128Parts { hi, lo })
        };
        let pair = |(asset, p): &(&str, i128)| {
            let asset = match asset.len() {
                56 => crate::rpc::address(asset).unwrap(),
                _ => symbol(asset),
            };
            vec(vec![asset, price(*p)])
        };
        let entry = ScMapEntry {
            key: symbol("update_data"),
            val: vec(prices.iter().map(pair).collect()),
        };
        let value = ScVal::Map(Some(ScMap(vec![entry].try_into().unwrap())));
        let ts = T0 + 300 * n;
        let xdr = |v: ScVal| v.to_xdr_base64(Limits::none()).unwrap();
        json!({ "contractId": contract, "ledger": 66_000_000 + 60 * n, "txHash": "", "ledgerClosedAt": utc(ts + 25),
            "topic": [xdr(symbol("REFLECTOR")), xdr(symbol("update")), xdr(ScVal::U64(ts * 1000))], "value": xdr(value) })
    }

    /// A pool, its two feeds and its oracle, all made up, with alerts to a local endpoint.
    struct Scene {
        path: PathBuf,
        log: Log,
        c: Config,
        a: Alerter,
        fake: crate::alerts::tests::Fake,
        alerts: PathBuf,
        seen: usize,
    }

    impl Scene {
        fn new(name: &str) -> Scene {
            use crate::alerts::tests::{open as alerter, path, Fake};
            let (alerts, fake) = (path(name), Fake::new(&[]));
            let (path, mut log, c) = open(name);
            log.oracle_decimals = 7;
            let a = alerter(&alerts, vec![fake.target()]);
            let seen = 0;
            Scene {
                path,
                log,
                c,
                a,
                fake,
                alerts,
                seen,
            }
        }

        /// One poll that finds round `n`. The oracle's price is `oracle` times 10^7, with the time of
        /// the round. Returns the kinds and events of the alerts this caused.
        fn poll(
            &mut self,
            n: u64,
            xlm: f64,
            reference: Option<f64>,
            oracle: Option<f64>,
        ) -> Vec<String> {
            let raw = |x: f64| (x * 1e14) as i128;
            let mut events = Vec::new();
            if let Some(x) = reference {
                let asset = &self.c.reserves[0].reference.as_ref().unwrap().asset;
                events.push(event(&self.c.reference_feed, n, &[(asset, raw(x))]));
            }
            let prices = [("XLM", raw(xlm)), ("USDC", raw(1.0)), ("EURC", raw(1.1))];
            events.push(event(&self.c.feed, n, &prices));
            let now = T0 + 300 * n + 30;
            let answer = |r: &Reserve| -> Answer {
                let price = match r.name.as_str() {
                    "XLM" => oracle,
                    "USDC" => Some(1.0),
                    _ => Some(1.1),
                };
                let price = price.map(|p| json!({ "price": ((p * 1e7).round() as i128).to_string(), "timestamp": (T0 + 300 * n).to_string() }));
                Some((66_000_001 + 60 * n as u32, Ok(price.unwrap_or(Value::Null))))
            };
            self.log
                .ingest(&self.c, &events, false, &|| now, &answer)
                .unwrap();
            self.alert(now, true)
        }

        fn alert(&mut self, now: u64, reachable: bool) -> Vec<String> {
            self.log
                .alert(&mut self.a, &self.c, now, reachable)
                .unwrap();
            self.a.finish(Duration::from_secs(8)).unwrap();
            let all = self.fake.bodies();
            let new = all[self.seen..].iter().map(|m| {
                assert!(m["text"]
                    .as_str()
                    .unwrap()
                    .contains("moves no money and stops nothing"));
                format!(
                    "{} {}",
                    m["kind"].as_str().unwrap(),
                    m["event"].as_str().unwrap()
                )
            });
            let new = new.collect();
            self.seen = all.len();
            new
        }

        fn text(&self) -> String {
            self.fake.bodies().last().unwrap()["text"]
                .as_str()
                .unwrap()
                .into()
        }

        /// Rounds before `to`, all found at once on a first start. They cause no alert.
        fn past(&mut self, to: u64) {
            assert!(self.catch_up(0, to, &|_| (0.1, 0.1)).is_empty());
        }

        /// Quiet rounds from `from` up to, not including, `to`.
        fn calm(&mut self, from: u64, to: u64) {
            for n in from..to {
                assert_eq!(
                    self.poll(n, 0.1, Some(0.1), Some(0.1)),
                    Vec::<String>::new(),
                    "round {n}"
                );
            }
        }

        /// Finds the rounds `from` up to, not including, `to` at once. `at` gives the price of XLM and
        /// its reference. Returns the alerts this caused.
        fn catch_up(&mut self, from: u64, to: u64, at: &dyn Fn(u64) -> (f64, f64)) -> Vec<String> {
            let raw = |x: f64| (x * 1e14) as i128;
            let reference = self.c.reserves[0].reference.as_ref().unwrap().asset.clone();
            let round = |n| {
                let (xlm, second) = at(n);
                let own = [("XLM", raw(xlm)), ("USDC", raw(1.0)), ("EURC", raw(1.1))];
                [
                    event(&self.c.reference_feed, n, &[(&reference, raw(second))]),
                    event(&self.c.feed, n, &own),
                ]
            };
            let events: Vec<_> = (from..to).flat_map(round).collect();
            let now = T0 + 300 * to - 270;
            self.log
                .ingest(&self.c, &events, false, &|| now, &|_| None)
                .unwrap();
            self.alert(now, true)
        }

        /// The recorder and the alerts start again from their files.
        fn restart(&mut self) {
            let target = self.fake.target();
            self.a = crate::alerts::tests::open(&self.alerts, vec![target]);
            self.log = Log::open(&self.path, &self.c, RULES).unwrap();
            self.log.oracle_decimals = 7;
        }
    }

    impl Drop for Scene {
        fn drop(&mut self) {
            let _ = fs::remove_file(&self.path);
            let _ = fs::remove_file(&self.alerts);
        }
    }

    #[test]
    fn a_would_be_stop_alerts_once_and_says_when_it_is_over() {
        let mut s = Scene::new("stop");
        s.past(12);
        assert_eq!(
            s.poll(12, 0.2, Some(0.1), Some(0.2)),
            ["would_be_stop start"]
        );
        let text = s.text();
        for part in [
            "The XLM price that Fixed v2.1 uses is suddenly 100.00% away from its recent normal: our example policy would have stopped new borrowing.",
            "Price $0.20000, median of the rounds before $0.10000, second price feed $0.10000.",
            "Ledger 66000720,",
        ] {
            assert!(text.contains(part), "{text}");
        }
        s.calm(13, 15);
        s.restart();
        s.calm(15, 18);
        assert_eq!(s.poll(18, 0.1, Some(0.1), Some(0.1)), ["would_be_stop end"]);
        assert!(s
            .text()
            .starts_with("Over: the XLM price in Fixed v2.1 is normal again"));
        s.calm(19, 25);
    }

    #[test]
    fn no_reference_for_too_long_alerts_and_three_good_rounds_end_it() {
        let mut s = Scene::new("blind");
        s.past(12);
        // The reference is still fresh for one more round. Blind from 13 on, for 30 minutes at 19.
        for n in 12..19 {
            assert!(s.poll(n, 0.1, None, Some(0.1)).is_empty(), "round {n}");
        }
        assert_eq!(s.poll(19, 0.1, None, Some(0.1)), ["could_not_judge start"]);
        assert!(
            s.text().contains("Reason: stale reference."),
            "{}",
            s.text()
        );
        assert!(s.poll(20, 0.1, None, Some(0.1)).is_empty());
        s.calm(21, 23);
        assert_eq!(
            s.poll(23, 0.1, Some(0.1), Some(0.1)),
            ["could_not_judge end"]
        );
    }

    #[test]
    fn the_pools_oracle_refusing_or_differing_alerts() {
        let mut s = Scene::new("oracle");
        s.past(12);
        assert_eq!(s.poll(12, 0.1, Some(0.1), None), ["oracle_refuses start"]);
        s.restart();
        assert!(s.poll(13, 0.1, Some(0.1), None).is_empty());
        s.calm(14, 16);
        assert_eq!(
            s.poll(16, 0.1, Some(0.1), Some(0.1)),
            ["oracle_refuses end"]
        );
        // 0.1% is the limit, and it is not over it.
        assert!(s.poll(17, 0.1, Some(0.1), Some(0.1001)).is_empty());
        assert_eq!(
            s.poll(18, 0.1, Some(0.1), Some(0.102)),
            ["oracle_differs start"]
        );
        assert!(s.text().contains("Pool's price $0.10200"), "{}", s.text());
        assert!(s.text().contains("difference 2.00%"), "{}", s.text());
        let sum = summary(&s.path, 0).unwrap();
        let o = &sum["reserves"]["XLM"]["pool_oracle"];
        assert_eq!(
            (&o["read"], &o["refused"], &o["largest_difference_bps"]),
            (&json!(5), &json!(2), &json!(200))
        );
    }

    #[test]
    fn silence_a_gap_and_a_long_sleep_are_told_apart() {
        let mut s = Scene::new("silence");
        s.past(12);
        let at = |n: u64| T0 + 300 * n + 30;
        assert!(s.alert(at(16), true).is_empty());
        assert_eq!(s.alert(at(18), false), ["not_watching start"]);
        assert!(s.text().contains("we can't reach the network"));
        assert!(s.alert(at(19), true).is_empty());
        assert_eq!(s.poll(20, 0.1, Some(0.1), Some(0.1)), ["not_watching end"]);
        assert!(
            s.text().contains("8 rounds are missing for good"),
            "{}",
            s.text()
        );
        // One missing round is a quiet note.
        assert_eq!(s.poll(22, 0.1, Some(0.1), Some(0.1)), ["watching_gap info"]);
        assert_eq!(s.fake.bodies().last().unwrap()["quiet"], true);

        // The program was off for an hour and catches up. No round is missing, but nobody was warned.
        s.restart();
        let bad_at_26 = |n| (if n == 26 { 0.2 } else { 0.1 }, 0.1);
        let alerts = s.catch_up(23, 36, &bad_at_26);
        assert_eq!(alerts, ["watching_gap info", "would_be_stop info"]);
        let gap = &s.fake.bodies()[s.seen - 2];
        let text = gap["text"].as_str().unwrap();
        assert!(text.contains("0 rounds are missing for good, 12 were fetched and judged afterwards. Would-be stops in that time: 1."), "{text}");
        assert_eq!(gap["quiet"], false);
    }

    #[test]
    fn a_stop_that_came_and_went_between_two_runs_is_told_once() {
        let bad_at_15 = |n| (if n == 15 { 0.2 } else { 0.1 }, 0.1);
        // Not on a first start, which reads days that nobody asked about.
        assert!(Scene::new("first").catch_up(0, 30, &bad_at_15).is_empty());

        let mut s = Scene::new("between");
        s.past(12);
        s.restart();
        s.log.rules.blind_secs = 7200;
        assert_eq!(s.catch_up(12, 30, &bad_at_15), ["would_be_stop info"]);
        let text = s.text();
        for part in [
            "100.00% away from its recent normal: our example policy would have stopped new borrowing. It is already over: the XLM price in Fixed v2.1 is normal again",
            "Price $0.20000, median of the rounds before $0.10000",
            "Over since 2026-12-23 06:15:25 UTC. Ledger 66000900,",
        ] {
            assert!(text.contains(part), "{text}");
        }
        s.restart();
        s.log.rules.blind_secs = 7200;
        s.calm(30, 32);
    }

    #[test]
    fn a_stop_that_ran_out_is_not_called_normal_again() {
        let mut s = Scene::new("ran-out");
        s.past(12);
        s.log.rules.blind_secs = 36_000;
        s.c.assume_dao_closes_after_ledgers = 25 * 60;
        assert_eq!(
            s.poll(12, 0.2, Some(0.1), Some(0.2)),
            ["would_be_stop start"]
        );
        // It is closed at round 37, and one more round comes in the same batch.
        assert_eq!(s.catch_up(13, 39, &|_| (0.2, 0.2)), ["would_be_stop end"]);
        let last = s.log.states["XLM"].last.as_ref().unwrap();
        assert!(last.v["dao_assumed_to_have_closed_the_incident"].is_null());
        assert!(
            s.text()
                .contains("never went back to its old level, and after 7 days"),
            "{}",
            s.text()
        );
    }

    #[test]
    fn another_feed_is_not_called_a_dead_network() {
        let mut s = Scene::new("misfit");
        s.past(12);
        let mut other = chain();
        other["oracles"][0]["address"] = json!(s.c.reference_feed);
        assert!(s.log.check(&s.c, &other).is_err());
        assert_eq!(s.alert(T0 + 300 * 18, false), ["not_watching start"]);
        assert!(
            s.text()
                .contains("right now: the pool does not read XLM from this feed."),
            "{}",
            s.text()
        );
        let facts = &s.fake.bodies()[0]["facts"];
        assert_eq!(facts["network_reachable"], true);
    }

    #[test]
    fn a_change_of_the_pools_status_alerts_once() {
        let mut s = Scene::new("status");
        s.calm(0, 3);
        let at = T0 + 1000;
        s.log.set_status(1, 100, at).unwrap();
        assert!(s.alert(at, true).is_empty());
        s.log.set_status(2, 200, at).unwrap();
        // A node that is behind still says 1.
        s.log.set_status(1, 150, at).unwrap();
        assert_eq!(s.alert(at, true), ["pool_status info"]);
        assert!(s
            .text()
            .contains("from active (all actions allowed) to on-ice (no new borrowing"));
        s.restart();
        s.log.set_status(2, 300, at).unwrap();
        assert!(s.alert(at, true).is_empty());
        s.log.set_status(1, 400, at).unwrap();
        assert_eq!(s.alert(at, true), ["pool_status info"]);
        assert_eq!(s.fake.bodies().last().unwrap()["quiet"], true);
        assert_eq!(summary(&s.path, 0).unwrap()["pool_status"], 1);
    }

    #[test]
    fn the_pools_price_is_compared_with_the_round_it_came_from() {
        // `lastprice` of the pool's oracle on mainnet at ledger 66153698, and the feed's round behind it.
        let recorded = "AAAAEQAAAAEAAAACAAAADwAAAAVwcmljZQAAAAAAAAoAAAAAAAAAAAAAAAAAEXGCAAAADwAAAAl0aW1lc3RhbXAAAAAAAAAFAAAAAGssNlA=";
        let p = decode(&json!(recorded)).unwrap();
        let at = FeedRound {
            ts: 1_798_059_600,
            ledger: 66_153_642,
            closed_at: 1_798_059_626,
            tx: String::new(),
            prices: BTreeMap::new(),
        };
        let mut s = State::default();
        s.push(Some(11431704994656), at.ts);
        let read = |s: &State, answer: Answer| s.pool_price(&at, answer, (14, 7)).unwrap();
        let v = read(&s, Some((66_153_698, Ok(p.clone()))));
        assert_eq!(
            (&v["state"], &v["price"], &v["diff_bps"]),
            (&json!("read"), &json!("1143170"), &json!(0))
        );
        assert_eq!(v["behind_secs"], 0);
        assert_eq!(read(&s, None)["why"], "rpc_failed");
        assert_eq!(
            read(&s, Some((66_153_641, Ok(p.clone()))))["why"],
            "node_behind"
        );
        assert_eq!(
            read(&s, Some((66_153_698, Ok(Value::Null))))["state"],
            "refused"
        );
        assert_eq!(
            read(&s, Some((66_153_698, Err("trap".into()))))["answer"],
            "error"
        );
        let mut newer = p.clone();
        newer["timestamp"] = json!("1798059900");
        assert_eq!(
            read(&s, Some((66_153_698, Ok(newer))))["why"],
            "newer_round"
        );
        // The oracle still answers with the round before.
        s.push(Some(12_000_000_000_000), at.ts);
        s.rounds[1].ts -= 300;
        let mut older = p;
        older["timestamp"] = json!("1798059300");
        let v = read(&s, Some((66_153_698, Ok(older))));
        assert_eq!(
            (&v["behind_secs"], &v["diff_bps"]),
            (&json!(300), &json!(0))
        );
    }

    #[test]
    fn a_log_from_before_the_pool_price_is_still_read() {
        let (path, mut log, c) = open("older");
        log.ingest(&c, &recorded()[..24], false, &|| 0, &|_| None)
            .unwrap();
        drop(log);
        let mut lines: Vec<Value> = rounds(&path);
        for l in &mut lines {
            for r in ["XLM", "USDC", "EURC"] {
                l["reserves"][r]
                    .as_object_mut()
                    .unwrap()
                    .remove("pool_price")
                    .unwrap();
            }
        }
        let text: String = lines.iter().map(|l| format!("{l}\n")).collect();
        fs::write(&path, text).unwrap();
        let log = Log::open(&path, &c, RULES).unwrap();
        assert!(log.states["XLM"].read.is_none());
        assert_eq!(log.states["XLM"].rounds.len(), 12);
        assert_eq!(summary(&path, 0).unwrap()["rounds"], 12);
        fs::remove_file(path).unwrap();
    }
}
