use anyhow::{anyhow, bail, Result};
use serde_json::{json, Value};
use std::time::Duration;

/// Minimal Soroban RPC JSON-RPC client with ordered failover across URLs.
#[derive(Clone)]
pub struct SorobanRpc {
    pub urls: Vec<String>,
    http: reqwest::Client,
}

impl SorobanRpc {
    pub fn new(urls: Vec<String>) -> Self {
        let http = reqwest::Client::builder().timeout(Duration::from_secs(30)).build().expect("http client");
        SorobanRpc { urls, http }
    }

    /// Calls `method` on each URL in order until one answers with a `result`.
    pub async fn call(&self, method: &str, params: Value) -> Result<Value> {
        let mut last = anyhow!("no rpc urls");
        for url in &self.urls {
            let body = json!({"jsonrpc": "2.0", "id": 1, "method": method, "params": params});
            match self.http.post(url).json(&body).send().await {
                Ok(r) => match r.json::<Value>().await {
                    Ok(v) if v.get("result").is_some() => return Ok(v["result"].clone()),
                    Ok(v) => last = anyhow!("{url} {method}: {}", v.get("error").unwrap_or(&v)),
                    Err(e) => last = anyhow!("{url} {method}: {e}"),
                },
                Err(e) => last = anyhow!("{url} {method}: {e}"),
            }
        }
        Err(last)
    }

    pub async fn latest_ledger(&self) -> Result<u32> {
        let r = self.call("getLatestLedger", json!({})).await?;
        r["sequence"].as_u64().map(|s| s as u32).ok_or_else(|| anyhow!("bad getLatestLedger: {r}"))
    }

    /// One page of contract events. Pass `cursor` to continue, else `start_ledger`.
    pub async fn events(&self, contract_ids: &[String], start_ledger: Option<u32>, cursor: Option<&str>, limit: u32) -> Result<Value> {
        let mut p = json!({
            "filters": [{"type": "contract", "contractIds": contract_ids}],
            "pagination": {"limit": limit}
        });
        match (cursor, start_ledger) {
            (Some(c), _) => p["pagination"]["cursor"] = json!(c),
            (None, Some(s)) => p["startLedger"] = json!(s),
            (None, None) => bail!("events needs a cursor or start ledger"),
        }
        self.call("getEvents", p).await
    }

    pub async fn simulate(&self, tx_b64: &str) -> Result<Value> {
        let r = self.call("simulateTransaction", json!({"transaction": tx_b64})).await?;
        if let Some(e) = r.get("error") {
            bail!("simulation failed: {e}");
        }
        Ok(r)
    }

    pub async fn send(&self, tx_b64: &str) -> Result<Value> {
        self.call("sendTransaction", json!({"transaction": tx_b64})).await
    }

    /// Polls getTransaction until it leaves NOT_FOUND (cap: 60 attempts, 1 s apart).
    pub async fn wait_tx(&self, hash: &str) -> Result<Value> {
        for _ in 0..60 {
            let r = self.call("getTransaction", json!({"hash": hash})).await?;
            if r["status"] != "NOT_FOUND" {
                return Ok(r);
            }
            tokio::time::sleep(Duration::from_secs(1)).await;
        }
        bail!("tx {hash} not found after 60 s")
    }

    pub async fn ledger_entries(&self, keys_b64: &[String]) -> Result<Value> {
        self.call("getLedgerEntries", json!({"keys": keys_b64})).await
    }
}
