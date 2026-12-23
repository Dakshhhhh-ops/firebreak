//! Stellar RPC over plain JSON, with failover, plus the XDR needed to call a contract.

pub mod volley;

use anyhow::{anyhow, bail, Context, Result};
use ed25519_dalek::{Signer, SigningKey};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{thread::sleep, time::Duration};
use stellar_strkey::{ed25519, Contract, Strkey};
use stellar_xdr::*;

/// The only network this bot signs for. A transaction it signs is invalid on mainnet.
const TESTNET_PASSPHRASE: &str = "Test SDF Network ; September 2015";
/// Most the bot bids to be included ahead of others, in stroops, on top of the resource fee.
/// The bot signs only for testnet, where on 24 Dec 2026 a bid of 10,000 was never included.
const INCLUSION_FEE: u64 = 1_000_000;

pub struct Rpc {
    urls: Vec<String>,
    http: ureq::Agent,
}

/// What a simulated call did, and the ledger whose state it read.
pub struct Simulated {
    pub ledger: u32,
    /// The return value, or the contract's error text.
    pub result: Result<Value, String>,
    raw: Value,
}

#[derive(Clone, Debug)]
pub struct Sent {
    pub tx: String,
    pub status: String,
    pub ledger: u32,
    pub closed_at: u64,
}

impl Rpc {
    pub fn new(urls: Vec<String>) -> Self {
        let http = ureq::Agent::config_builder()
            .timeout_global(Some(Duration::from_secs(20)))
            .build()
            .into();
        Rpc { urls, http }
    }

    /// Tries every URL, three times over, before giving up. Public nodes drop requests often.
    pub fn call(&self, method: &str, params: Value) -> Result<Value> {
        let body = json!({"jsonrpc": "2.0", "id": 1, "method": method, "params": params});
        let mut last = anyhow!("no RPC url given");
        for round in 0..3 {
            sleep(Duration::from_secs(round * 2));
            for url in &self.urls {
                let answer = self.http.post(url).send_json(&body);
                match answer.and_then(|mut r| r.body_mut().read_json::<Value>()) {
                    Ok(mut v) if v.get("result").is_some() => return Ok(v["result"].take()),
                    Ok(v) => last = anyhow!("{url} {method}: {}", v["error"]),
                    Err(e) => last = anyhow!("{url} {method}: {e}"),
                }
            }
        }
        Err(last)
    }

    fn simulate_tx(&self, tx: Transaction) -> Result<Simulated> {
        let tx = envelope(tx, vec![])?.to_xdr_base64(Limits::none())?;
        let raw = self.call("simulateTransaction", json!({"transaction": tx}))?;
        let ledger = raw["latestLedger"].as_u64().context("no latestLedger")? as u32;
        let result = match raw["error"].as_str() {
            Some(e) => Err(e.to_string()),
            None => Ok(decode(&raw["results"][0]["xdr"])?),
        };
        Ok(Simulated {
            ledger,
            result,
            raw,
        })
    }

    /// Runs a call without sending it. Needs no key and no account.
    pub fn simulate(&self, contract: &str, function: &str, args: Vec<ScVal>) -> Result<Simulated> {
        self.simulate_tx(invoke_tx([0; 32], 1, contract, function, args)?)
    }

    /// Simulates, then signs, sends and waits for the ledger. `Err` inside means the
    /// contract refused in simulation and nothing was sent.
    pub fn send(
        &self,
        key: &SigningKey,
        contract: &str,
        function: &str,
        args: Vec<ScVal>,
    ) -> Result<Result<Sent, String>> {
        let public = key.verifying_key().to_bytes();
        let seq = self.next_sequence(public)?;
        let tx = invoke_tx(public, seq, contract, function, args)?;
        let sim = self.simulate_tx(tx.clone())?;
        if let Err(e) = sim.result {
            return Ok(Err(e));
        }
        let (tx, hash) = sign(assemble(tx, &sim.raw)?, key)?;
        self.submit(&tx, &hash)?;
        self.wait(&hash).map(Ok)
    }

    fn submit(&self, tx: &str, hash: &str) -> Result<()> {
        let sent = self.call("sendTransaction", json!({"transaction": tx}))?;
        if !matches!(sent["status"].as_str(), Some("PENDING" | "DUPLICATE")) {
            bail!("the network did not accept {hash}: {sent}");
        }
        Ok(())
    }

    fn wait(&self, hash: &str) -> Result<Sent> {
        for _ in 0..60 {
            let r = self.call("getTransaction", json!({"hash": hash}))?;
            if r["status"] != "NOT_FOUND" {
                return Ok(Sent {
                    tx: hash.into(),
                    status: r["status"].as_str().unwrap_or("UNKNOWN").into(),
                    ledger: r["ledger"].as_u64().context("no ledger")? as u32,
                    closed_at: number(&r["createdAt"]).context("no createdAt")?,
                });
            }
            sleep(Duration::from_secs(1));
        }
        bail!("{hash} was not in a ledger after 60 s")
    }

    fn next_sequence(&self, public: [u8; 32]) -> Result<i64> {
        let key = LedgerKey::Account(LedgerKeyAccount {
            account_id: AccountId(PublicKey::PublicKeyTypeEd25519(Uint256(public))),
        });
        let r = self.call(
            "getLedgerEntries",
            json!({"keys": [key.to_xdr_base64(Limits::none())?]}),
        )?;
        let entry = r["entries"][0]["xdr"]
            .as_str()
            .with_context(|| format!("account {} has no funds", ed25519::PublicKey(public)))?;
        match LedgerEntryData::from_xdr_base64(entry, Limits::none())? {
            LedgerEntryData::Account(a) => Ok(a.seq_num.0 + 1),
            _ => bail!("not an account entry"),
        }
    }

    pub fn ledger_closed_at(&self, ledger: u32) -> Result<u64> {
        let r = self.call(
            "getLedgers",
            json!({"startLedger": ledger, "pagination": {"limit": 1}}),
        )?;
        let l = &r["ledgers"][0];
        if l["sequence"] != ledger {
            bail!("ledger {ledger} not found");
        }
        number(&l["ledgerCloseTime"]).context("no ledgerCloseTime")
    }
}

/// RPC gives some integers as JSON strings and some as numbers.
pub fn number(v: &Value) -> Option<u64> {
    v.as_u64().or_else(|| v.as_str()?.parse().ok())
}

pub fn secret_key(seed: &str) -> Result<SigningKey> {
    let key = ed25519::PrivateKey::from_string(seed).map_err(|_| anyhow!("not a secret seed"))?;
    Ok(SigningKey::from_bytes(&key.0))
}

pub fn address(s: &str) -> Result<ScVal> {
    Ok(ScVal::Address(sc_address(s)?))
}

/// SEP-40's `Asset::Stellar(contract)`.
pub fn stellar_asset(contract: &str) -> Result<ScVal> {
    let tag = ScVal::Symbol(ScSymbol("Stellar".try_into()?));
    let items: VecM<ScVal> = vec![tag, address(contract)?].try_into()?;
    Ok(ScVal::Vec(Some(ScVec(items))))
}

fn sc_address(s: &str) -> Result<ScAddress> {
    match Strkey::from_string(s) {
        Ok(Strkey::Contract(c)) => Ok(ScAddress::Contract(ContractId(Hash(c.0)))),
        _ => bail!("not a contract address: {s}"),
    }
}

fn invoke_tx(
    source: [u8; 32],
    seq: i64,
    contract: &str,
    function: &str,
    args: Vec<ScVal>,
) -> Result<Transaction> {
    let call = InvokeHostFunctionOp {
        host_function: HostFunction::InvokeContract(InvokeContractArgs {
            contract_address: sc_address(contract)?,
            function_name: ScSymbol(function.try_into()?),
            args: args.try_into()?,
        }),
        // `trigger` and `recover` need nobody's authorisation, so there is never any to attach.
        auth: VecM::default(),
    };
    Ok(Transaction {
        source_account: MuxedAccount::Ed25519(Uint256(source)),
        fee: 100,
        seq_num: SequenceNumber(seq),
        cond: Preconditions::None,
        memo: Memo::None,
        operations: vec![Operation {
            source_account: None,
            body: OperationBody::InvokeHostFunction(call),
        }]
        .try_into()?,
        ext: TransactionExt::V0,
    })
}

fn envelope(tx: Transaction, signatures: Vec<DecoratedSignature>) -> Result<TransactionEnvelope> {
    Ok(TransactionEnvelope::Tx(TransactionV1Envelope {
        tx,
        signatures: signatures.try_into()?,
    }))
}

/// Adds the footprint and the fee that the simulation asked for.
fn assemble(mut tx: Transaction, sim: &Value) -> Result<Transaction> {
    let data = sim["transactionData"]
        .as_str()
        .context("no transactionData")?;
    let resource_fee = number(&sim["minResourceFee"]).context("no minResourceFee")?;
    tx.ext = TransactionExt::V1(SorobanTransactionData::from_xdr_base64(
        data,
        Limits::none(),
    )?);
    // A fifth more than simulated: the state can change before inclusion.
    tx.fee = u32::try_from(INCLUSION_FEE + resource_fee + resource_fee / 5)?;
    Ok(tx)
}

/// Returns the signed envelope in base64 and the transaction hash.
fn sign(tx: Transaction, key: &SigningKey) -> Result<(String, String)> {
    let payload = TransactionSignaturePayload {
        network_id: Hash(Sha256::digest(TESTNET_PASSPHRASE).into()),
        tagged_transaction: TransactionSignaturePayloadTaggedTransaction::Tx(tx.clone()),
    };
    let hash = Sha256::digest(payload.to_xdr(Limits::none())?);
    let public = key.verifying_key().to_bytes();
    let signature = DecoratedSignature {
        hint: SignatureHint([public[28], public[29], public[30], public[31]]),
        signature: Signature(key.sign(&hash).to_bytes().to_vec().try_into()?),
    };
    let signed = envelope(tx, vec![signature])?.to_xdr_base64(Limits::none())?;
    Ok((signed, hex::encode(hash)))
}

/// Decodes a base64 `ScVal`.
pub fn decode(v: &Value) -> Result<Value> {
    let b64 = v.as_str().context("expected base64 XDR")?;
    Ok(to_json(&ScVal::from_xdr_base64(b64, Limits::none())?))
}

/// 64-bit and wider integers become strings, addresses become strkeys.
fn to_json(v: &ScVal) -> Value {
    match v {
        ScVal::Bool(b) => json!(b),
        ScVal::Void => Value::Null,
        ScVal::U32(n) => json!(n),
        ScVal::I32(n) => json!(n),
        ScVal::U64(n) => json!(n.to_string()),
        ScVal::I64(n) => json!(n.to_string()),
        ScVal::I128(p) => json!((((p.hi as i128) << 64) | p.lo as i128).to_string()),
        ScVal::Symbol(s) => json!(s.0.to_utf8_string_lossy()),
        ScVal::String(s) => json!(s.0.to_utf8_string_lossy()),
        ScVal::Address(ScAddress::Contract(ContractId(Hash(c)))) => {
            json!(Contract(*c).to_string())
        }
        ScVal::Vec(Some(items)) => items.0.iter().map(to_json).collect(),
        ScVal::Map(Some(m)) => {
            m.0.iter()
                .map(|e| match to_json(&e.key) {
                    Value::String(k) => (k, to_json(&e.val)),
                    k => (k.to_string(), to_json(&e.val)),
                })
                .collect()
        }
        other => json!(format!("{other:?}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::Verifier;

    #[test]
    fn signature_covers_the_testnet_hash() {
        let key = SigningKey::from_bytes(&[7; 32]);
        let pool = "CCCCIQSDILITHMM7PBSLVDT5MISSY7R26MNZXCX4H7J5JQ5FPIYOGYFS";
        let args = vec![address(pool).unwrap(), address(pool).unwrap()];
        let tx = invoke_tx(key.verifying_key().to_bytes(), 42, pool, "trigger", args).unwrap();
        let (signed, hash) = sign(tx.clone(), &key).unwrap();
        let TransactionEnvelope::Tx(e) =
            TransactionEnvelope::from_xdr_base64(signed, Limits::none()).unwrap()
        else {
            panic!()
        };
        assert_eq!(e.tx, tx);
        let sig = ed25519_dalek::Signature::from_slice(&e.signatures[0].signature.0).unwrap();
        let hash = hex::decode(hash).unwrap();
        key.verifying_key().verify(&hash, &sig).unwrap();
    }

    /// Needs a funded testnet key in FIREBREAK_BOT_SECRET: `cargo test -- --ignored`.
    #[test]
    #[ignore = "uses testnet"]
    fn sends_a_transaction_on_testnet() {
        const NATIVE_TOKEN: &str = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
        let key = secret_key(&std::env::var("FIREBREAK_BOT_SECRET").unwrap()).unwrap();
        let rpc = Rpc::new(vec!["https://soroban-testnet.stellar.org".into()]);
        let sent = rpc.send(&key, NATIVE_TOKEN, "decimals", vec![]).unwrap();
        let sent = sent.unwrap();
        assert_eq!(sent.status, "SUCCESS");
        assert_eq!(rpc.ledger_closed_at(sent.ledger).unwrap(), sent.closed_at);
        println!("{} in ledger {}", sent.tx, sent.ledger);
        let refused = rpc.send(&key, NATIVE_TOKEN, "no_such_function", vec![]);
        assert!(refused.unwrap().is_err());
    }
}
