//! Live ingest: Reflector `update` events + pool events (Soroban RPC), SDEX trades (Horizon),
//! and a periodic admin / WASM poll. Cursors persist in SQLite so a restart resumes.
use crate::Pipeline;
use anyhow::Result;
use firebreak_rs::horizon::{self, Horizon};
use firebreak_rs::rpc::SorobanRpc;
use firebreak_rs::{client, xdr, Observation, Policy};
use serde_json::Value;
use std::time::Duration;

/// Blend v2 pool event names -> `submit` request type.
/// ASSUMED from blend-contracts-v2 `pool/src/events.rs` naming (topics: [name, asset, from], data: [amount, tokens]).
pub fn request_type(name: &str) -> Option<u32> {
    Some(match name {
        "supply" => 0,
        "withdraw" => 1,
        "supply_collateral" => 2,
        "withdraw_collateral" => 3,
        "borrow" => 4,
        "repay" => 5,
        _ => return None,
    })
}

/// Turns one getEvents record into observations.
pub fn decode_event(e: &Value, p: &Policy) -> Vec<Observation> {
    let topics: Vec<Value> = e["topic"].as_array().map(|t| t.iter().filter_map(|x| x.as_str()).filter_map(|b| xdr::decode_json(b).ok()).collect()).unwrap_or_default();
    let Some(value) = e["value"].as_str().and_then(|b| xdr::decode_json(b).ok()) else { return vec![] };
    let ledger = e["ledger"].as_u64().unwrap_or(0) as u32;
    let ts = e["ledgerClosedAt"].as_str().and_then(horizon::parse_iso).unwrap_or(0);
    let contract = e["contractId"].as_str().unwrap_or_default();
    let src = format!("getEvents id={}", e["id"].as_str().unwrap_or_default());
    let scale = 10f64.powi(p.feed_decimals as i32);
    if contract == p.feed && topics.first().and_then(|t| t.as_str()) == Some("REFLECTOR") && topics.get(1).and_then(|t| t.as_str()) == Some("update") {
        // value: {update_data: [[asset_address, price_i128], ...]}; topic[2] = timestamp in ms.
        let rec_ts = topics.get(2).and_then(|t| t.as_str()).and_then(|s| s.parse::<u64>().ok()).map(|ms| ms / 1000).unwrap_or(ts);
        return value["update_data"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|pair| {
                let addr = pair[0].as_str()?;
                let a = p.assets.iter().find(|a| a.contract == addr)?;
                let raw: f64 = pair[1].as_str()?.parse().ok()?;
                Some(Observation::Price { ledger, ts: rec_ts, feed: p.feed.clone(), asset: addr.into(), symbol: a.symbol.clone(), price: raw / scale, src: src.clone() })
            })
            .collect();
    }
    if contract == p.pool {
        let (Some(rt), Some(asset)) = (topics.first().and_then(|t| t.as_str()).and_then(request_type), topics.get(1).and_then(|t| t.as_str())) else { return vec![] };
        let amount: f64 = value[0].as_str().and_then(|s| s.parse().ok()).unwrap_or(0.0) / 1e7; // shortcut: 7-decimal classic/SAC assets only
        let symbol = p.assets.iter().find(|a| a.contract == asset).map(|a| a.symbol.clone()).unwrap_or_else(|| asset.to_string());
        return vec![Observation::PoolRequest { ledger, ts, pool: p.pool.clone(), asset: asset.into(), symbol, request_type: rt, amount, src }];
    }
    vec![]
}

pub struct LiveCfg {
    pub rpc: SorobanRpc,
    pub horizon: Horizon,
    pub passphrase: String,
    pub poll: Duration,
    /// Stop after this many polls (tests / smoke runs). None = forever.
    pub max_polls: Option<u32>,
}

pub async fn run(p: &mut Pipeline, cfg: LiveCfg) -> Result<()> {
    let policy = p.engine.policy.clone();
    let contracts = vec![policy.feed.clone(), policy.pool.clone()];
    let mut ev_cursor = p.store.cursor("events")?;
    if ev_cursor.is_none() {
        let start = cfg.rpc.latest_ledger().await?.saturating_sub(policy.lookback_ledgers + 720); // ~1h of feed history to seed the median
        p.store.set_cursor("events_start", &start.to_string())?;
    }
    let base = policy.assets.iter().find(|a| policy.base_symbols.contains(&a.symbol)).map(|a| a.sdex.clone());
    let trades_from = ((cfg.rpc.latest_ledger().await? as u64) << 32).to_string(); // TOID of the current ledger
    let mut polls = 0u32;
    loop {
        // 1. contract events
        let start = p.store.cursor("events_start")?.and_then(|s| s.parse().ok());
        match cfg.rpc.events(&contracts, if ev_cursor.is_some() { None } else { start }, ev_cursor.as_deref(), 200).await {
            Ok(page) => {
                for e in page["events"].as_array().into_iter().flatten() {
                    for o in decode_event(e, &policy) {
                        p.handle(&o).await?;
                    }
                }
                if let Some(c) = page["cursor"].as_str() {
                    ev_cursor = Some(c.to_string());
                    p.store.set_cursor("events", c)?;
                }
            }
            Err(e) => eprintln!("rpc events: {e}"),
        }
        // 2. SDEX trades vs the feed base
        if let Some(base) = &base {
            for a in policy.assets.iter().filter(|a| Some(&a.sdex) != Some(base)) {
                let key = format!("trades:{}", a.symbol);
                let cur = p.store.cursor(&key)?.unwrap_or_else(|| trades_from.clone());
                match cfg.horizon.trades(&a.sdex, base, &cur, 200).await {
                    Ok((obs, last)) => {
                        for o in obs {
                            p.handle(&o).await?;
                        }
                        p.store.set_cursor(&key, &last)?;
                    }
                    Err(e) => eprintln!("horizon trades {}: {e}", a.symbol),
                }
            }
        }
        // 3. admin / WASM poll (every 12th poll)
        if polls % 12 == 0 {
            if let Err(e) = poll_admin(p, &cfg, &policy).await {
                eprintln!("admin poll: {e}");
            }
        }
        polls += 1;
        if cfg.max_polls.is_some_and(|m| polls >= m) {
            return Ok(());
        }
        tokio::time::sleep(cfg.poll).await;
    }
}

async fn poll_admin(p: &mut Pipeline, cfg: &LiveCfg, policy: &Policy) -> Result<()> {
    let ledger = cfg.rpc.latest_ledger().await?;
    let admin = client::read(&cfg.rpc, &cfg.passphrase, &policy.pool, "get_admin", vec![]).await?;
    let admin = admin.as_str().unwrap_or_default().to_string();
    let entries = cfg.rpc.ledger_entries(&[xdr::instance_key(&policy.pool)?]).await?;
    let wasm = entries["entries"][0]["xdr"].as_str().map(xdr::instance_wasm).transpose()?.unwrap_or_default();
    for (field, new) in [("admin", admin), ("wasm", wasm)] {
        let key = format!("{field}:{}", policy.pool);
        match p.store.cursor(&key)? {
            Some(old) if old != new => {
                let o = Observation::AdminChange { ledger, ts: 0, contract: policy.pool.clone(), field: field.into(), old, new: new.clone(), src: "poll get_admin / getLedgerEntries".into() };
                p.handle(&o).await?;
            }
            _ => {}
        }
        p.store.set_cursor(&key, &new)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use firebreak_rs::xdr::{addr, to_b64, vec as scvec, x};

    #[test]
    fn decodes_reflector_update_event() {
        let p = Policy::default();
        let pair = scvec(vec![addr("CBLV4ATSIWU67CFSQU2NVRKINQIKUZ2ODSZBUJTJ43VJVRSBTZYOPNUR").unwrap(), x::ScVal::I128(x::Int128Parts { hi: 0, lo: 10673728301028136 })]).unwrap();
        let other = scvec(vec![addr("CBHIQPUXLFLC5O44ZJVUTCL5LMZFLVGU5DEIGSYKBSAPFMOGTKOQEPFM").unwrap(), x::ScVal::I128(x::Int128Parts { hi: 0, lo: 5 })]).unwrap();
        let value = xdr::struct_v(vec![("update_data", scvec(vec![pair, other]).unwrap())]).unwrap();
        let e = serde_json::json!({
            "contractId": p.feed, "ledger": 61340315, "ledgerClosedAt": "2026-02-22T00:15:22Z", "id": "x",
            "topic": [to_b64(&xdr::sym("REFLECTOR").unwrap()).unwrap(), to_b64(&xdr::sym("update").unwrap()).unwrap(), to_b64(&x::ScVal::U64(1771719300000)).unwrap()],
            "value": to_b64(&value).unwrap()
        });
        let obs = decode_event(&e, &p);
        assert_eq!(obs.len(), 1); // the untracked asset is skipped
        let Observation::Price { ts, symbol, price, .. } = &obs[0] else { panic!() };
        assert_eq!((*ts, symbol.as_str()), (1771719300, "USTRY"));
        assert!((price - 106.73728301028136).abs() < 1e-9);
    }

    #[test]
    fn decodes_pool_borrow_event() {
        let p = Policy::default();
        let e = serde_json::json!({
            "contractId": p.pool, "ledger": 61340384, "ledgerClosedAt": "2026-02-22T00:22:09Z", "id": "y",
            "topic": [to_b64(&xdr::sym("borrow").unwrap()).unwrap(), to_b64(&addr("CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75").unwrap()).unwrap()],
            "value": to_b64(&scvec(vec![x::ScVal::I128(x::Int128Parts { hi: 0, lo: 10001967040837 }), x::ScVal::I128(x::Int128Parts { hi: 0, lo: 1 })]).unwrap()).unwrap()
        });
        let obs = decode_event(&e, &p);
        let Observation::PoolRequest { request_type, symbol, amount, .. } = &obs[0] else { panic!() };
        assert_eq!((*request_type, symbol.as_str()), (4, "USDC"));
        assert!((amount - 1_000_196.7040837).abs() < 1e-6);
    }
}
