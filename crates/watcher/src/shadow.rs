//! `shadow`: records every round of a live feed, and what the rule says about it.
//!
//! The log is the only state. Each line is JSON with a `type`:
//! * `feed`: the feed's assets, decimals and resolution. Written first and when they change.
//! * `round`: one feed update. `backfilled` is true if it was written more than one
//!   resolution after its ledger closed. `verdict` is there only if the thresholds file was.
//! * `gap`: rounds that are missing, and why.

use crate::{
    feed::{judge, parse_update, verdict_json, FeedRound, Thresholds},
    rpc::{number, Rpc},
};
use anyhow::{bail, ensure, Context, Result};
use firebreak_core::{Reason, MAX_RECORDS};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, BTreeSet, HashSet, VecDeque},
    env::temp_dir,
    fs::{self, File, OpenOptions, TryLockError},
    io::Write,
    path::{Path, PathBuf},
    thread::sleep,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

/// Ledgers to stay clear of the RPC's oldest one, which moves while we page.
const RETENTION_MARGIN: u32 = 50;

/// Opens a JSONL log for appending and returns its lines.
pub fn open_lines(path: &Path) -> Result<(File, Vec<Value>)> {
    let mut text = match path.exists() {
        true => fs::read_to_string(path)?,
        false => String::new(),
    };
    let mut file = OpenOptions::new().create(true).append(true).open(path)?;
    // A line without its newline was cut off by a crash. Its round is fetched again.
    let whole = text.rfind('\n').map_or(0, |i| i + 1);
    if whole < text.len() {
        eprintln!("dropping a half-written last line");
        text.truncate(whole);
        drop(file);
        OpenOptions::new()
            .write(true)
            .open(path)?
            .set_len(whole as u64)?;
        file = OpenOptions::new().append(true).open(path)?;
    }
    let parse = |(i, line): (usize, &str)| {
        serde_json::from_str(line).with_context(|| format!("{} line {}", path.display(), i + 1))
    };
    let lines = text.lines().enumerate().map(parse).collect::<Result<_>>()?;
    Ok((file, lines))
}

pub fn append(file: &mut File, line: &Value) -> Result<()> {
    // One write, so a crash can only ever cut the last line.
    file.write_all(format!("{line}\n").as_bytes())?;
    Ok(file.sync_data()?)
}

/// A page of events, the ledger it reaches, and whether history had expired. See [`scan`].
pub type OnPage<'a> = dyn FnMut(&[Value], u64, bool) -> Result<()> + 'a;

/// Pages through the events of `contracts` that come after the ledger `last` and hands over each
/// page, with the ledger it reaches and whether the RPC no longer had the ledgers right after `last`.
pub fn scan(rpc: &Rpc, contracts: &[&str], last: Option<u32>, on_page: &mut OnPage) -> Result<()> {
    let health = rpc.call("getHealth", json!({}))?;
    let bound = |k: &str| {
        number(&health[k])
            .map(|n| n as u32)
            .context("bad getHealth")
    };
    let oldest = bound("oldestLedger")? + RETENTION_MARGIN;
    let next = last.map(|l| l + 1);
    let start = next.unwrap_or(oldest).max(oldest);
    let expired = next.is_some_and(|n| n < oldest);
    if start > bound("latestLedger")? {
        return Ok(());
    }

    let mut page = json!({"startLedger": start, "pagination": {"limit": 1000}});
    page["filters"] = json!([{"type": "contract", "contractIds": contracts}]);
    let mut scanned = 0;
    loop {
        let r = rpc.call("getEvents", page.clone())?;
        let cursor = r["cursor"].as_str().context("no cursor")?;
        // The top 32 bits of a cursor are its ledger.
        let ledger = cursor
            .split('-')
            .next()
            .context("bad cursor")?
            .parse::<u64>()?
            >> 32;
        let events = r["events"].as_array().context("no events")?;
        on_page(events, ledger, expired)?;
        if ledger + 1 >= number(&r["latestLedger"]).context("no latestLedger")? {
            return Ok(());
        }
        ensure!(
            cursor != page["pagination"]["cursor"],
            "the RPC is stuck at {cursor}"
        );
        ensure!(ledger >= scanned, "the RPC went backwards at {cursor}");
        scanned = ledger;
        page["pagination"]["cursor"] = json!(cursor);
        page.as_object_mut()
            .context("not an object")?
            .remove("startLedger");
    }
}

pub struct Log {
    file: File,
    feed: Option<Value>,
    /// The feed was described since this log was opened.
    described: bool,
    seen: HashSet<u64>,
    /// Newest last. Enough for the longest window the rule can use.
    window: VecDeque<FeedRound>,
}

impl Log {
    pub fn open(path: &Path) -> Result<Self> {
        let (file, lines) = open_lines(path)?;
        let mut log = Log {
            file,
            feed: None,
            described: false,
            seen: HashSet::new(),
            window: VecDeque::new(),
        };
        for (i, v) in lines.into_iter().enumerate() {
            let at = || format!("{} line {}", path.display(), i + 1);
            match v["type"].as_str() {
                Some("feed") => log.feed = Some(v),
                Some("round") => log.remember(serde_json::from_value(v).with_context(at)?),
                _ => {}
            }
        }
        Ok(log)
    }

    fn remember(&mut self, r: FeedRound) {
        self.seen.insert(r.ts);
        self.window.push_back(r);
        if self.window.len() > MAX_RECORDS as usize + 1 {
            self.window.pop_front();
        }
    }

    fn append(&mut self, line: &Value) -> Result<()> {
        append(&mut self.file, line)
    }

    fn set_feed(&mut self, feed: Value) -> Result<()> {
        if self.feed.as_ref() != Some(&feed) {
            self.append(&feed)?;
            self.feed = Some(feed);
        }
        Ok(())
    }

    fn resolution(&self) -> Result<u64> {
        let feed = self.feed.as_ref().context("the feed was never described")?;
        number(&feed["resolution"]).context("bad resolution")
    }

    /// Writes one round, and the gap before it if there is one. Rounds already
    /// logged are ignored. `expired` says the RPC no longer had the ledgers
    /// right after the last logged round.
    fn record(
        &mut self,
        round: FeedRound,
        expired: bool,
        recorded_at: u64,
        thresholds: Option<&Thresholds>,
    ) -> Result<bool> {
        if self.seen.contains(&round.ts) {
            return Ok(false);
        }
        let resolution = self.resolution()?;
        if let Some(last) = self.window.back() {
            let missing = (round.ts.saturating_sub(last.ts) / resolution).saturating_sub(1);
            if missing > 0 {
                let gap = json!({
                    "type": "gap",
                    "after_ts": last.ts,
                    "before_ts": round.ts,
                    "missing_rounds": missing,
                    "cause": if expired { "rpc_history_expired" } else { "feed_published_nothing" },
                    "recorded_at": recorded_at,
                });
                self.append(&gap)?;
            }
        }
        self.remember(round.clone());
        let mut line = json!({
            "type": "round",
            "recorded_at": recorded_at,
            "backfilled": recorded_at > round.closed_at + resolution,
        });
        let fields = line.as_object_mut().context("not an object")?;
        if let Value::Object(round) = serde_json::to_value(round)? {
            fields.extend(round);
        }
        if let Some(t) = thresholds {
            fields.insert("verdict".into(), self.verdict(t, resolution));
        }
        self.append(&line)?;
        Ok(true)
    }

    /// Every asset in the window is judged; only those that are not `Ok` are listed.
    fn verdict(&self, t: &Thresholds, resolution: u64) -> Value {
        let rounds: Vec<&FeedRound> = self.window.iter().rev().collect();
        let assets: BTreeSet<&String> = rounds.iter().flat_map(|r| r.prices.keys()).collect();
        let cfg = t.decide_cfg(resolution);
        let judged = assets.iter().map(|a| (*a, judge(&rounds, a, &cfg)));
        let judged: BTreeMap<_, _> = judged.collect();
        let not_ok = judged.iter().filter(|(_, v)| v.reason != Reason::Ok);
        json!({
            "thresholds_sha256": t.sha256,
            "judged": judged.len(),
            "tripped": judged.values().filter(|v| v.tripped).count(),
            "not_ok": not_ok.map(|(a, v)| (a.to_string(), verdict_json(v))).collect::<serde_json::Map<_, _>>(),
        })
    }
}

/// Fails if another recorder is already writing this log. The lock dies with the process.
pub fn lock(log: &Path) -> Result<File> {
    let name: String = std::path::absolute(log)?
        .to_string_lossy()
        .to_lowercase()
        .replace(|c: char| !c.is_alphanumeric(), "-");
    let file = File::create(temp_dir().join(format!("{name}.lock")))?;
    match file.try_lock() {
        Ok(()) => Ok(file),
        Err(TryLockError::WouldBlock) => bail!("another recorder is writing {}", log.display()),
        Err(TryLockError::Error(e)) => Err(e.into()),
    }
}

pub struct Shadow {
    pub rpc: Rpc,
    pub feed: String,
    pub out: PathBuf,
    pub thresholds: PathBuf,
}

impl Shadow {
    /// Catches up, then stops (`once`) or keeps polling. In the loop a failure is printed
    /// and retried: nothing is lost while the RPC still has the ledgers.
    pub fn run(&self, once: bool, interval: Duration) -> Result<()> {
        let _lock = lock(&self.out)?;
        let mut log = Log::open(&self.out)?;
        loop {
            let result = self.catch_up(&mut log);
            if once {
                return result;
            }
            if let Err(e) = result {
                eprintln!("{}: {e:#}; retrying", unix_now());
                // A failed write leaves memory ahead of the file, and the file is what counts.
                log = loop {
                    sleep(interval);
                    match Log::open(&self.out) {
                        Ok(log) => break log,
                        Err(e) => eprintln!("{}: {e:#}; retrying", unix_now()),
                    }
                };
            }
            sleep(interval);
        }
    }

    fn catch_up(&self, log: &mut Log) -> Result<()> {
        if !log.described {
            match self.describe() {
                Ok(feed) => {
                    log.set_feed(feed)?;
                    log.described = true;
                }
                // The description we have is good enough to go on with.
                Err(e) if log.feed.is_some() => eprintln!("could not re-read the feed: {e:#}"),
                Err(e) => return Err(e),
            }
        }
        let last = log.window.back().map(|r| r.ledger);
        scan(
            &self.rpc,
            &[&self.feed],
            last,
            &mut |events, ledger, expired| {
                let thresholds = Thresholds::load(&self.thresholds).unwrap_or_else(|e| {
                    eprintln!("recording prices only: {e:#}");
                    None
                });
                let mut added = 0;
                for event in events {
                    if let Some(round) = parse_update(event)? {
                        let new = log.record(round, expired, unix_now(), thresholds.as_ref())?;
                        added += new as u32;
                    }
                }
                if added > 0 {
                    println!("{added} rounds added, up to ledger {ledger}");
                }
                Ok(())
            },
        )
    }

    fn describe(&self) -> Result<Value> {
        let read = |f: &str| -> Result<Value> {
            let sim = self.rpc.simulate(&self.feed, f, vec![])?;
            sim.result.map_err(|e| anyhow::anyhow!("{f}(): {e}"))
        };
        Ok(json!({
            "type": "feed",
            "contract": self.feed,
            "base": read("base")?,
            "decimals": read("decimals")?,
            "resolution": read("resolution")?,
            "assets": read("assets")?,
        }))
    }
}

pub fn unix_now() -> u64 {
    let since = SystemTime::now().duration_since(UNIX_EPOCH);
    since.map_or(0, |d| d.as_secs())
}

#[cfg(test)]
mod tests {
    use super::*;

    const T0: u64 = 1_797_000_000;

    fn round(n: u64, price: &str) -> FeedRound {
        FeedRound {
            ts: T0 + n * 300,
            ledger: 66_000_000 + n as u32 * 52,
            closed_at: T0 + n * 300 + 24,
            tx: String::new(),
            prices: [("CASSET".to_string(), price.to_string())].into(),
        }
    }

    fn open(name: &str) -> (PathBuf, Log) {
        let path = temp_dir().join(format!("firebreak-{}-{name}.jsonl", std::process::id()));
        let _ = fs::remove_file(&path);
        let mut log = Log::open(&path).unwrap();
        log.set_feed(json!({"type": "feed", "resolution": 300}))
            .unwrap();
        (path, log)
    }

    fn lines(path: &Path) -> Vec<Value> {
        let text = fs::read_to_string(path).unwrap();
        text.lines()
            .map(|l| serde_json::from_str(l).unwrap())
            .collect()
    }

    fn thresholds() -> Thresholds {
        let t = r#"{"records":12,"min_history":6,"max_dev_bps":1000,"max_age":900,
                    "ref_max_dev_bps":1000,"require_ref":false,"note":"ignored"}"#;
        serde_json::from_str(t).unwrap()
    }

    #[test]
    fn a_restart_continues_without_duplicates() {
        let (path, mut log) = open("restart");
        for n in 0..3 {
            assert!(log.record(round(n, "100"), false, T0, None).unwrap());
        }
        drop(log);
        let mut log = Log::open(&path).unwrap();
        log.set_feed(json!({"type": "feed", "resolution": 300}))
            .unwrap();
        assert!(!log.record(round(2, "100"), false, T0, None).unwrap());
        assert!(log.record(round(3, "100"), false, T0, None).unwrap());
        let kinds: Vec<_> = lines(&path).iter().map(|l| l["type"].clone()).collect();
        assert_eq!(kinds, ["feed", "round", "round", "round", "round"]);
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn a_half_written_line_is_dropped_and_fetched_again() {
        let (path, mut log) = open("crash");
        log.record(round(0, "100"), false, T0, None).unwrap();
        log.file
            .write_all(b"{\"type\":\"round\",\"ts\":17")
            .unwrap();
        drop(log);
        let mut log = Log::open(&path).unwrap();
        assert!(log.record(round(1, "100"), false, T0, None).unwrap());
        assert_eq!(lines(&path).len(), 3);
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn damage_in_the_middle_stops_the_recorder() {
        let (path, mut log) = open("damage");
        log.file.write_all(b"not json\n").unwrap();
        drop(log);
        assert!(Log::open(&path).is_err());
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn gaps_and_late_rounds_are_labelled() {
        let (path, mut log) = open("gap");
        let on_time = |n: u64| T0 + n * 300 + 40;
        log.record(round(0, "100"), false, on_time(0), None)
            .unwrap();
        log.record(round(2, "100"), false, on_time(2), None)
            .unwrap();
        log.record(round(9, "100"), true, on_time(50), None)
            .unwrap();
        let l = lines(&path);
        assert_eq!(l[1]["backfilled"], false);
        assert_eq!(
            (&l[2]["missing_rounds"], &l[2]["cause"]),
            (&json!(1), &json!("feed_published_nothing"))
        );
        assert_eq!(
            (&l[4]["missing_rounds"], &l[4]["cause"]),
            (&json!(6), &json!("rpc_history_expired"))
        );
        assert_eq!(l[5]["backfilled"], true);
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn verdicts_appear_only_with_thresholds_and_use_history_from_before_a_restart() {
        let (path, mut log) = open("verdict");
        for n in 0..12 {
            log.record(round(n, "100"), false, T0, None).unwrap();
        }
        drop(log);
        let mut log = Log::open(&path).unwrap();
        log.record(round(12, "10000"), false, T0, Some(&thresholds()))
            .unwrap();
        let l = lines(&path);
        assert!(l[1].get("verdict").is_none());
        let v = &l.last().unwrap()["verdict"];
        assert_eq!((&v["judged"], &v["tripped"]), (&json!(1), &json!(1)));
        assert_eq!(v["not_ok"]["CASSET"]["median"], "100");
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn two_recorders_cannot_share_a_log() {
        let path = temp_dir().join(format!("firebreak-{}-lock", std::process::id()));
        let held = lock(&path).unwrap();
        assert!(lock(&path).is_err());
        drop(held);
        lock(&path).unwrap();
    }
}
