//! Reflector rounds, the thresholds file, and the one place that calls the rule.

use crate::rpc::{decode, number};
use anyhow::{Context, Result};
use firebreak_core::{decide, DecideCfg, Round, Verdict};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, fs, io::ErrorKind, path::Path};

/// One update of the feed, with every price it carried.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct FeedRound {
    /// The feed's own time for the round, in seconds.
    pub ts: u64,
    pub ledger: u32,
    /// When that ledger closed. This is the `now` the rule is judged at.
    pub closed_at: u64,
    pub tx: String,
    /// Asset contract to raw price. Strings, because JSON numbers lose digits.
    pub prices: BTreeMap<String, String>,
}

/// Reads one `getEvents` record. `None` if it is not a price update.
pub fn parse_update(event: &Value) -> Result<Option<FeedRound>> {
    let topics = event["topic"].as_array().context("event has no topics")?;
    let topics = topics.iter().map(decode).collect::<Result<Vec<_>>>()?;
    if topics.len() < 3 || topics[0] != "REFLECTOR" || topics[1] != "update" {
        return Ok(None);
    }
    let mut prices = BTreeMap::new();
    let value = decode(&event["value"])?;
    for pair in value["update_data"].as_array().context("no update_data")? {
        let asset = pair[0].as_str().context("asset is not a contract")?;
        let price = pair[1].as_str().context("price is not an i128")?;
        prices.insert(asset.to_string(), price.to_string());
    }
    Ok(Some(FeedRound {
        ts: number(&topics[2]).context("bad round time")? / 1000,
        ledger: event["ledger"].as_u64().context("no ledger")? as u32,
        closed_at: event["ledgerClosedAt"]
            .as_str()
            .and_then(parse_utc)
            .context("bad ledgerClosedAt")?,
        tx: event["txHash"].as_str().context("no txHash")?.to_string(),
        prices,
    }))
}

/// "2026-02-22T00:10:21Z" to unix seconds.
fn parse_utc(s: &str) -> Option<u64> {
    let mut n = s
        .strip_suffix('Z')?
        .split(['-', 'T', ':'])
        .map(str::parse::<u64>);
    let mut next = || n.next()?.ok();
    let (y, m, d, h, min, sec) = (next()?, next()?, next()?, next()?, next()?, next()?);
    // Count March as the first month, so the leap day falls at the end of the year.
    let (y, m) = if m > 2 { (y, m - 3) } else { (y - 1, m + 9) };
    let days = 365 * y + y / 4 - y / 100 + y / 400 + (153 * m + 2) / 5 + d - 719_469;
    Some(days * 86_400 + h * 3_600 + min * 60 + sec)
}

/// Unix seconds to "2026-02-22T00:10:21Z".
pub fn utc(ts: u64) -> String {
    let (days, s) = (ts / 86_400, ts % 86_400);
    // Days since 1 March of year 0, in 400-year eras (Hinnant's civil_from_days).
    let z = days + 719_468;
    let (era, doe) = (z / 146_097, z % 146_097);
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let (d, m) = (doy - (153 * mp + 2) / 5 + 1, (mp + 2) % 12 + 1);
    let y = era * 400 + yoe + (m <= 2) as u64;
    let (h, min, sec) = (s / 3_600, s / 60 % 60, s % 60);
    format!("{y:04}-{m:02}-{d:02}T{h:02}:{min:02}:{sec:02}Z")
}

/// The `policy` object of `eval/thresholds.json`. Field names are those of `DecideCfg`; the rest is ignored.
#[derive(Clone, Deserialize)]
pub struct Thresholds {
    records: u32,
    min_history: u32,
    max_dev_bps: u32,
    max_age: u64,
    ref_max_dev_bps: u32,
    require_ref: bool,
    #[serde(skip)]
    pub sha256: String,
}

impl Thresholds {
    /// `None` if the file does not exist yet.
    pub fn load(path: &Path) -> Result<Option<Self>> {
        let text = match fs::read_to_string(path) {
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
            r => r?.replace("\r\n", "\n"),
        };
        #[derive(Deserialize)]
        struct File {
            policy: Thresholds,
        }
        let File { policy: mut t } =
            serde_json::from_str(&text).with_context(|| format!("reading {}", path.display()))?;
        t.sha256 = hex::encode(Sha256::digest(text));
        Ok(Some(t))
    }

    pub fn decide_cfg(&self, resolution: u64) -> DecideCfg {
        DecideCfg {
            records: self.records,
            min_history: self.min_history,
            max_dev_bps: self.max_dev_bps,
            max_age: self.max_age,
            resolution,
            ref_max_dev_bps: self.ref_max_dev_bps,
            require_ref: self.require_ref,
        }
    }
}

/// The asset's records, newest first, as the feed's `prices()` returns them.
pub fn asset_rounds(newest_first: &[&FeedRound], asset: &str) -> Vec<Round> {
    let price = |r: &&FeedRound| r.prices.get(asset)?.parse().ok();
    newest_first
        .iter()
        .filter_map(|r| price(r).map(|price| Round { price, ts: r.ts }))
        .collect()
}

/// The rule, at the moment the newest round's ledger closed, with no references.
pub fn judge(newest_first: &[&FeedRound], asset: &str, cfg: &DecideCfg) -> Verdict {
    let now = newest_first.first().map_or(0, |r| r.closed_at);
    decide(now, &asset_rounds(newest_first, asset), &[], cfg)
}

pub fn verdict_json(v: &Verdict) -> Value {
    json!({
        "tripped": v.tripped,
        "reason": format!("{:?}", v.reason),
        "current": v.current.to_string(),
        "median": v.median.to_string(),
        "baseline": v.baseline.to_string(),
        "dev_bps": v.dev_bps,
        "history": v.history,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn utc_times() {
        assert_eq!(parse_utc("1970-01-01T00:00:00Z"), Some(0));
        assert_eq!(parse_utc("2024-02-29T12:00:00Z"), Some(1_709_208_000));
        assert_eq!(parse_utc("2026-02-22T00:10:21Z"), Some(1_771_719_021));
        assert_eq!(parse_utc("2026-12-31T23:59:59Z"), Some(1_798_761_599));
        assert_eq!(parse_utc("2026-02-22"), None);
        for ts in (0..2_000_000_000).step_by(86_399 * 7) {
            assert_eq!(parse_utc(&utc(ts)), Some(ts));
        }
    }

    #[test]
    fn parses_a_real_mainnet_event() {
        let event: Value =
            serde_json::from_str(include_str!("../testdata/reflector-update-event.json")).unwrap();
        let r = parse_update(&event).unwrap().unwrap();
        assert_eq!(r.ts % 300, 0);
        assert!((1..300).contains(&(r.closed_at - r.ts)));
        assert_eq!(r.prices.len(), 25);
        let ustry = &r.prices["CBLV4ATSIWU67CFSQU2NVRKINQIKUZ2ODSZBUJTJ43VJVRSBTZYOPNUR"];
        assert!(ustry.starts_with("108") && ustry.len() == 15, "{ustry}");
    }

    #[test]
    fn a_broken_event_is_an_error_not_a_skip() {
        let mut event: Value =
            serde_json::from_str(include_str!("../testdata/reflector-update-event.json")).unwrap();
        event["value"] = json!("AAAA");
        assert!(parse_update(&event).is_err());
    }

    #[test]
    fn reads_the_frozen_thresholds() {
        let p = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../eval/thresholds.json");
        let cfg = Thresholds::load(&p).unwrap().unwrap().decide_cfg(300);
        assert_eq!((cfg.records, cfg.max_dev_bps), (19, 750));
    }
}
