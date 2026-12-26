//! Stellar RPC over plain JSON, with failover, plus the XDR needed to call a contract.

pub mod volley;

use anyhow::{anyhow, bail, Context, Result};
use ed25519_dalek::{Signer, SigningKey};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    sync::atomic::{AtomicUsize, Ordering},
    thread::sleep,
    time::{Duration, Instant},
};
use stellar_strkey::{ed25519, Contract, Strkey};
use stellar_xdr::*;

/// The only network this bot signs for. A transaction it signs is invalid on mainnet.
pub const TESTNET_PASSPHRASE: &str = "Test SDF Network ; September 2015";
/// Most the bot bids to be included ahead of others, in stroops, on top of the resource fee.
/// The bot signs only for testnet, where on 24 Dec 2026 a bid of 10,000 was never included.
const INCLUSION_FEE: u64 = 1_000_000;
/// A transaction is valid in this many ledgers after the one it was simulated at. Counted in
/// ledgers, so a wrong clock on this machine changes nothing.
const VALID_LEDGERS: u32 = 3;
/// Most time from signing to an answer. Three ledgers take about 15 s.
const PATIENCE: Duration = Duration::from_secs(20);

pub struct Rpc {
    urls: Vec<String>,
    /// The URL that answered last.
    good: AtomicUsize,
    /// For one request.
    timeout: Duration,
    http: ureq::Agent,
}

/// What a simulated call did, and the ledger whose state it read.
pub struct Simulated {
    pub ledger: u32,
    /// The return value, or the contract's error text.
    pub result: Result<Value, String>,
    raw: Value,
}

impl Simulated {
    /// The last ledger that a transaction made from this can get into.
    fn valid_until(&self) -> u32 {
        self.ledger + VALID_LEDGERS
    }
}

#[derive(Clone, Debug)]
pub struct Sent {
    pub tx: String,
    pub status: String,
    pub ledger: u32,
    pub closed_at: u64,
}

impl Rpc {
    /// Separate connection pool and failover cursor for advisory reads.
    pub fn observer(&self) -> Self {
        Self::new(self.urls.clone(), self.timeout)
    }

    pub fn new(urls: Vec<String>, timeout: Duration) -> Self {
        Rpc {
            urls,
            good: AtomicUsize::new(0),
            timeout,
            http: ureq::Agent::new_with_defaults(),
        }
    }

    /// Tries every URL, three times over, before giving up. Public nodes drop requests often.
    /// Starts with the URL that answered last.
    pub fn call(&self, method: &str, params: Value) -> Result<Value> {
        self.call_until(method, params, None)
    }

    /// The same, but gives up at `until`, also in the middle of a request.
    fn call_until(&self, method: &str, params: Value, until: Option<Instant>) -> Result<Value> {
        let body = json!({"jsonrpc": "2.0", "id": 1, "method": method, "params": params});
        let left = || {
            until.map_or(Duration::MAX, |t| {
                t.saturating_duration_since(Instant::now())
            })
        };
        let first = self.good.load(Ordering::Relaxed);
        let mut last = anyhow!("{method}: no RPC URL given, or no time left");
        for round in 0..3 {
            sleep(Duration::from_secs(round * 2).min(left()));
            for i in 0..self.urls.len() {
                let i = (first + i) % self.urls.len();
                let (url, timeout) = (&self.urls[i], self.timeout.min(left()));
                if timeout.is_zero() {
                    return Err(last);
                }
                let request = self.http.post(url).config();
                let request = request.timeout_global(Some(timeout)).build();
                let answer = request.send_json(&body);
                match answer.and_then(|mut r| r.body_mut().read_json::<Value>()) {
                    Ok(mut v) if v.get("result").is_some() => {
                        self.good.store(i, Ordering::Relaxed);
                        return Ok(v["result"].take());
                    }
                    Ok(v) => last = failed(url, method, &v["error"].to_string()),
                    Err(e) => last = failed(url, method, &e.to_string()),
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

    fn submit(&self, tx: &str, hash: &str, until: Instant) -> Result<()> {
        let params = json!({"transaction": tx});
        let sent = self.call_until("sendTransaction", params, Some(until))?;
        if !matches!(sent["status"].as_str(), Some("PENDING" | "DUPLICATE")) {
            bail!("the network did not accept {hash}: {sent}");
        }
        Ok(())
    }

    /// Waits until the transaction is in a ledger, or `last` is closed without it, or `until`.
    fn wait(&self, hash: &str, last: u32, until: Instant) -> Result<Sent> {
        loop {
            // No answer is not an outcome, so it is asked again while there is time.
            let asked = self.call_until("getTransaction", json!({"hash": hash}), Some(until));
            let r = asked.unwrap_or_default();
            if let Some(status) = r["status"].as_str().filter(|s| *s != "NOT_FOUND") {
                return Ok(Sent {
                    tx: hash.into(),
                    status: status.into(),
                    ledger: r["ledger"].as_u64().context("no ledger")? as u32,
                    closed_at: number(&r["createdAt"]).context("no createdAt")?,
                });
            }
            if number(&r["latestLedger"]) >= Some(last as u64) {
                bail!("{hash} was in no ledger up to {last} and is not valid any more");
            }
            let left = until.saturating_duration_since(Instant::now());
            if left.is_zero() {
                bail!("{hash} was not seen in a ledger in time");
            }
            sleep(left.min(Duration::from_secs(1)));
        }
    }

    /// The next sequence number of each account, all in one request. `None`: it has no funds.
    fn next_sequences(&self, accounts: &[[u8; 32]]) -> Result<Vec<Option<i64>>> {
        let id = |a: &[u8; 32]| AccountId(PublicKey::PublicKeyTypeEd25519(Uint256(*a)));
        let key = |a: &[u8; 32]| {
            let account_id = id(a);
            LedgerKey::Account(LedgerKeyAccount { account_id }).to_xdr_base64(Limits::none())
        };
        let keys = accounts.iter().map(key).collect::<Result<Vec<_>, _>>()?;
        let r = self.call("getLedgerEntries", json!({ "keys": keys }))?;
        let next = |e: &Value| {
            let xdr = e["xdr"].as_str()?;
            match LedgerEntryData::from_xdr_base64(xdr, Limits::none()).ok()? {
                LedgerEntryData::Account(a) => Some((a.account_id, a.seq_num.0 + 1)),
                _ => None,
            }
        };
        let entries = r["entries"].as_array().into_iter().flatten();
        let found: BTreeMap<_, _> = entries.filter_map(next).collect();
        Ok(accounts
            .iter()
            .map(|a| found.get(&id(a)).copied())
            .collect())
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

/// Names only the host: the rest of the URL can hold a provider's key, and an error can repeat it.
fn failed(url: &str, method: &str, error: &str) -> anyhow::Error {
    let uri = url.parse::<ureq::http::Uri>().ok();
    let uri = uri.filter(|u| u.scheme().is_some());
    let host = uri.as_ref().and_then(|u| u.host()).unwrap_or("an RPC URL");
    let parts = url.split(['/', '?', '&', '=', '@', ':']);
    let parts = parts.filter(|p| p.len() >= 8 && *p != host);
    let error = parts.fold(error.to_string(), |e, p| e.replace(p, "***"));
    anyhow!("{host} {method}: {error}")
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

/// Adds the footprint and the fee that the simulation asked for, and the ledger it expires at.
fn assemble(mut tx: Transaction, sim: &Simulated) -> Result<Transaction> {
    let data = sim.raw["transactionData"]
        .as_str()
        .context("no transactionData")?;
    let resource_fee = number(&sim.raw["minResourceFee"]).context("no minResourceFee")?;
    tx.cond = Preconditions::V2(PreconditionsV2 {
        ledger_bounds: Some(LedgerBounds {
            min_ledger: 0,
            max_ledger: sim.valid_until() + 1, // the first one it is not valid in
        }),
        ..Default::default()
    });
    // A fifth more than simulated: rent can grow before inclusion. What isn't used comes back.
    let resource_fee = resource_fee + resource_fee / 5;
    let mut data = SorobanTransactionData::from_xdr_base64(data, Limits::none())?;
    data.resource_fee = i64::try_from(resource_fee)?;
    tx.ext = TransactionExt::V1(data);
    tx.fee = u32::try_from(INCLUSION_FEE + resource_fee)?;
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
        ScVal::Bytes(bytes) => json!(hex::encode(bytes.0.as_slice())),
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
    use super::{volley::Volley, *};
    use crate::alerts::tests::Fake;
    use ed25519_dalek::Verifier;

    #[test]
    fn rent_may_grow_by_a_fifth_before_inclusion() {
        let data = SorobanTransactionData::default().to_xdr_base64(Limits::none());
        let sim = Simulated {
            ledger: 100,
            result: Ok(Value::Null),
            raw: json!({"minResourceFee": "1000", "transactionData": data.unwrap()}),
        };
        let tx = assemble(Transaction::default(), &sim).unwrap();
        let TransactionExt::V1(data) = &tx.ext else {
            panic!("no resources")
        };
        assert_eq!(data.resource_fee, 1200);
        assert_eq!(u64::from(tx.fee), INCLUSION_FEE + 1200);
    }

    #[test]
    fn the_url_that_answered_is_asked_first_next_time() {
        let (hangs, works) = (
            Fake::new(&[0; 9]),
            Fake::answering(|_| (200, json!({"result": 7}).to_string())),
        );
        let urls = vec![hangs.url.clone(), works.url.clone()];
        let rpc = Rpc::new(urls, Duration::from_millis(300));
        for _ in 0..3 {
            assert_eq!(rpc.call("getHealth", json!({})).unwrap(), 7);
        }
        assert_eq!((hangs.bodies().len(), works.bodies().len()), (1, 3));
    }

    #[test]
    fn errors_name_the_host_and_never_the_key() {
        let echo = json!({"error": {"message": "no project SECRETKEY"}}).to_string();
        let fake = Fake::answering(move |_| (200, echo.clone()));
        let with_key = fake.url.replace("http://", "http://user:SECRETKEY@") + "KEY?k=SECRETKEY";
        for (url, want) in [
            (with_key.as_str(), "127.0.0.1 getHealth: "),
            ("http://127.0.0.1:1/SECRETKEY", "127.0.0.1 getHealth: "),
            ("rpc.example/SECRETKEY", "an RPC URL getHealth: "),
            ("SECRETKEY", "an RPC URL getHealth: "),
        ] {
            let rpc = Rpc::new(vec![url.into()], Duration::from_secs(3));
            let until = Instant::now() + Duration::from_millis(500);
            let e = rpc.call_until("getHealth", json!({}), Some(until));
            let e = format!("{:#}", e.unwrap_err());
            assert!(e.starts_with(want) && !e.contains("SECRET"), "{e}");
        }
    }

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

    /// Needs funded testnet keys in FIREBREAK_BOT_SECRET, one is enough: `cargo test -- --ignored`.
    #[test]
    #[ignore = "uses testnet"]
    fn sends_a_transaction_on_testnet() {
        const NATIVE_TOKEN: &str = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
        let mut keys = Volley::new(&std::env::var("FIREBREAK_BOT_SECRET").unwrap()).unwrap();
        let url = "https://soroban-testnet.stellar.org".into();
        let rpc = Rpc::new(vec![url], Duration::from_secs(3));
        let sent = keys.send_one(&rpc, NATIVE_TOKEN, "decimals", vec![]);
        let sent = sent.unwrap();
        let sent = sent.unwrap();
        assert_eq!(sent.status, "SUCCESS");
        assert_eq!(rpc.ledger_closed_at(sent.ledger).unwrap(), sent.closed_at);
        println!("{} in ledger {}", sent.tx, sent.ledger);
        let refused = keys.send_one(&rpc, NATIVE_TOKEN, "no_such_function", vec![]);
        assert!(refused.unwrap().is_err());

        let shot = keys.fire(&rpc, NATIVE_TOKEN, "decimals", vec![]);
        let shot = shot.unwrap().unwrap();
        for copy in &shot.copies {
            let sent = copy.as_ref().unwrap();
            assert_eq!(sent.status, "SUCCESS");
            println!("volley: {} in ledger {}", sent.tx, sent.ledger);
        }
        println!("simulated at ledger {}, ms {:?}", shot.ledger, shot.ms);
    }
}
