use crate::Observation;
use anyhow::Result;
use serde_json::Value;
use std::time::Duration;

/// Horizon client: SDEX trades for one pair, as observations.
#[derive(Clone)]
pub struct Horizon {
    pub url: String,
    http: reqwest::Client,
}

/// "native" or "CODE:ISSUER".
pub fn asset_params(prefix: &str, asset: &str) -> Vec<(String, String)> {
    match asset.split_once(':') {
        None => vec![(format!("{prefix}_asset_type"), "native".into())],
        Some((code, issuer)) => vec![
            (format!("{prefix}_asset_type"), if code.len() <= 4 { "credit_alphanum4" } else { "credit_alphanum12" }.into()),
            (format!("{prefix}_asset_code"), code.into()),
            (format!("{prefix}_asset_issuer"), issuer.into()),
        ],
    }
}

pub fn symbol(asset: &str) -> String {
    asset.split(':').next().map(|c| if c == "native" { "XLM" } else { c }).unwrap_or(asset).to_string()
}

/// Parses one Horizon trade record. Ledger comes from the paging token (TOID >> 32).
pub fn trade_obs(t: &Value, base: &str, counter: &str, base_url: &str) -> Option<Observation> {
    let token = t["paging_token"].as_str()?;
    let ledger = (token.split('-').next()?.parse::<u64>().ok()? >> 32) as u32;
    let n: f64 = t["price"]["n"].as_str().map(|s| s.parse().ok()).unwrap_or(t["price"]["n"].as_f64())?;
    let d: f64 = t["price"]["d"].as_str().map(|s| s.parse().ok()).unwrap_or(t["price"]["d"].as_f64())?;
    let ts = parse_iso(t["ledger_close_time"].as_str()?)?;
    Some(Observation::Trade {
        ledger,
        ts,
        base: symbol(base),
        counter: symbol(counter),
        base_amount: t["base_amount"].as_str()?.parse().ok()?,
        counter_amount: t["counter_amount"].as_str()?.parse().ok()?,
        price: n / d,
        src: format!("{base_url}/trades?cursor={token}"),
    })
}

/// "2026-02-22T00:10:21Z" -> unix seconds (UTC only, as Horizon returns).
pub fn parse_iso(s: &str) -> Option<u64> {
    let (date, time) = s.trim_end_matches('Z').split_once('T')?;
    let d: Vec<i64> = date.split('-').map(|x| x.parse().ok()).collect::<Option<_>>()?;
    let t: Vec<i64> = time.split(':').map(|x| x.parse::<f64>().ok().map(|f| f as i64)).collect::<Option<_>>()?;
    let (y, m, dd) = (d[0], d[1], d[2]);
    // days from civil (Howard Hinnant)
    let y2 = if m <= 2 { y - 1 } else { y };
    let era = y2.div_euclid(400);
    let yoe = y2 - era * 400;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + dd - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468;
    Some((days * 86400 + t[0] * 3600 + t[1] * 60 + t[2]) as u64)
}

impl Horizon {
    pub fn new(url: &str) -> Self {
        let http = reqwest::Client::builder().timeout(Duration::from_secs(30)).build().expect("http client");
        Horizon { url: url.trim_end_matches('/').into(), http }
    }

    /// Trades after `cursor` (ascending). Returns observations and the last paging token.
    pub async fn trades(&self, base: &str, counter: &str, cursor: &str, limit: u32) -> Result<(Vec<Observation>, String)> {
        let mut q = asset_params("base", base);
        q.extend(asset_params("counter", counter));
        q.push(("order".into(), "asc".into()));
        q.push(("limit".into(), limit.to_string()));
        q.push(("cursor".into(), cursor.into()));
        let v: Value = self.http.get(format!("{}/trades", self.url)).query(&q).send().await?.json().await?;
        let recs = v["_embedded"]["records"].as_array().cloned().unwrap_or_default();
        let last = recs.last().and_then(|r| r["paging_token"].as_str()).unwrap_or(cursor).to_string();
        Ok((recs.iter().filter_map(|t| trade_obs(t, base, counter, &self.url)).collect(), last))
    }

    pub async fn account(&self, id: &str) -> Result<Value> {
        Ok(self.http.get(format!("{}/accounts/{id}", self.url)).send().await?.json().await?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn iso_and_trade() {
        assert_eq!(parse_iso("2026-02-22T00:10:21Z"), Some(1771719021));
        let t = serde_json::json!({"paging_token":"263454423513071617-0","ledger_close_time":"2026-02-22T00:10:21Z",
            "base_amount":"0.0501003","counter_amount":"5.3475699","price":{"n":"1067372828","d":"10000000"}});
        let o = trade_obs(&t, "USTRY:G", "USDC:G", "h").unwrap();
        match o {
            Observation::Trade { ledger, price, base, .. } => {
                assert_eq!(ledger, 61340263);
                assert!((price - 106.7372828).abs() < 1e-9);
                assert_eq!(base, "USTRY");
            }
            _ => panic!(),
        }
    }
}
