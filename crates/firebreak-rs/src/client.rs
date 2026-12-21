//! Simulate-then-send contract calls. Keys come only from the caller (the watcher reads them from env).
use crate::rpc::SorobanRpc;
use crate::xdr::{self, Keypair, ScVal};
use anyhow::{anyhow, bail, Context, Result};
use serde::Serialize;
use serde_json::Value;

#[derive(Serialize, Debug, Clone)]
pub struct CallOutcome {
    pub contract: String,
    pub function: String,
    /// Return value from simulation (JSON view).
    pub simulated: Value,
    /// Set only when the tx was actually sent.
    pub tx_hash: Option<String>,
    /// "dry-run" | "SUCCESS" | "FAILED" | RPC send status.
    pub status: String,
}

/// Read-only call: simulate with a throwaway source (no key, no account needed).
pub async fn read(rpc: &SorobanRpc, passphrase: &str, contract: &str, function: &str, args: Vec<ScVal>) -> Result<Value> {
    let _ = passphrase; // simulation does not check signatures
    let tx = xdr::build_invoke([0u8; 32], 1, contract, function, args)?;
    let sim = rpc.simulate(&xdr::to_b64(&xdr::envelope(tx, vec![])?)?).await?;
    let ret = sim["results"][0]["xdr"].as_str().context("simulation returned no result")?;
    xdr::decode_json(ret)
}

/// Simulates as `kp`; if `send`, assembles, signs, submits and waits for the result.
pub async fn invoke(
    rpc: &SorobanRpc,
    passphrase: &str,
    kp: &Keypair,
    contract: &str,
    function: &str,
    args: Vec<ScVal>,
    send: bool,
) -> Result<CallOutcome> {
    let entries = rpc.ledger_entries(&[xdr::account_key(kp.public_bytes())?]).await?;
    let entry = entries["entries"][0]["xdr"].as_str().ok_or_else(|| anyhow!("keeper account {} not found", kp.public_key()))?;
    let seq = xdr::account_seq(entry)? + 1;
    let tx = xdr::build_invoke(kp.public_bytes(), seq, contract, function, args)?;
    let sim = rpc.simulate(&xdr::to_b64(&xdr::envelope(tx.clone(), vec![])?)?).await?;
    let simulated = sim["results"][0]["xdr"].as_str().map(xdr::decode_json).transpose()?.unwrap_or(Value::Null);
    let mut out = CallOutcome { contract: contract.into(), function: function.into(), simulated, tx_hash: None, status: "dry-run".into() };
    if !send {
        return Ok(out);
    }
    let tx = xdr::assemble(tx, &sim, 20)?;
    let (env, hash) = xdr::sign(tx, passphrase, kp)?;
    let sent = rpc.send(&env).await?;
    out.tx_hash = Some(hash.clone());
    match sent["status"].as_str() {
        Some("PENDING") | Some("DUPLICATE") => {
            let r = rpc.wait_tx(&hash).await?;
            out.status = r["status"].as_str().unwrap_or("UNKNOWN").into();
        }
        Some(s) => {
            out.status = s.into();
            if s == "ERROR" {
                bail!("send failed: {sent}");
            }
        }
        None => bail!("bad sendTransaction response: {sent}"),
    }
    Ok(out)
}
