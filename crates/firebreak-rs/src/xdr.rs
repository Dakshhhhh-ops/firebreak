//! ScVal builders, invoke-tx build / assemble / sign, and ScVal -> JSON for event decoding.
use anyhow::{anyhow, bail, Context, Result};
use ed25519_dalek::{Signer, SigningKey};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
pub use stellar_xdr::curr as x;
use stellar_xdr::curr::{Limits, ReadXdr, WriteXdr};
use x::{
    ContractId, DecoratedSignature, Hash, HostFunction, InvokeContractArgs, InvokeHostFunctionOp, Memo, MuxedAccount,
    Operation, OperationBody, Preconditions, PublicKey, ScAddress, ScMap, ScMapEntry, ScSymbol, ScVal, ScVec,
    SequenceNumber, Signature, SignatureHint, SorobanAuthorizationEntry, SorobanTransactionData, Transaction,
    TransactionEnvelope, TransactionExt, TransactionSignaturePayload, TransactionSignaturePayloadTaggedTransaction,
    TransactionV1Envelope, Uint256,
};

pub fn to_b64<T: WriteXdr>(v: &T) -> Result<String> {
    Ok(v.to_xdr_base64(Limits::none())?)
}
pub fn from_b64<T: ReadXdr>(s: &str) -> Result<T> {
    Ok(T::from_xdr_base64(s, Limits::none())?)
}

/// G... or C... strkey -> ScAddress.
pub fn address(s: &str) -> Result<ScAddress> {
    match stellar_strkey::Strkey::from_string(s).map_err(|e| anyhow!("bad strkey {s}: {e:?}"))? {
        stellar_strkey::Strkey::PublicKeyEd25519(pk) => Ok(ScAddress::Account(x::AccountId(PublicKey::PublicKeyTypeEd25519(Uint256(pk.0))))),
        stellar_strkey::Strkey::Contract(c) => Ok(ScAddress::Contract(ContractId(Hash(c.0)))),
        _ => bail!("unsupported address {s}"),
    }
}

pub fn addr(s: &str) -> Result<ScVal> {
    Ok(ScVal::Address(address(s)?))
}
pub fn sym(s: &str) -> Result<ScVal> {
    Ok(ScVal::Symbol(ScSymbol(s.try_into()?)))
}
pub fn u32v(v: u32) -> ScVal {
    ScVal::U32(v)
}
pub fn bytes32(b: [u8; 32]) -> Result<ScVal> {
    Ok(ScVal::Bytes(x::ScBytes(b.to_vec().try_into()?)))
}
pub fn vec(items: Vec<ScVal>) -> Result<ScVal> {
    Ok(ScVal::Vec(Some(ScVec(items.try_into()?))))
}
/// A `#[contracttype]` struct: map keyed by field-name symbols, sorted.
pub fn struct_v(mut fields: Vec<(&str, ScVal)>) -> Result<ScVal> {
    fields.sort_by(|a, b| a.0.cmp(b.0));
    let entries = fields
        .into_iter()
        .map(|(k, v)| Ok(ScMapEntry { key: sym(k)?, val: v }))
        .collect::<Result<Vec<_>>>()?;
    Ok(ScVal::Map(Some(ScMap(entries.try_into()?))))
}
/// SEP-40 / Reflector `Asset::Stellar(address)`.
pub fn asset_stellar(contract: &str) -> Result<ScVal> {
    vec(vec![sym("Stellar")?, addr(contract)?])
}

pub struct Keypair {
    pub signing: SigningKey,
}

impl Keypair {
    pub fn from_secret(s: &str) -> Result<Self> {
        let sk = stellar_strkey::ed25519::PrivateKey::from_string(s).map_err(|_| anyhow!("bad secret seed"))?;
        Ok(Keypair { signing: SigningKey::from_bytes(&sk.0) })
    }
    pub fn public_bytes(&self) -> [u8; 32] {
        self.signing.verifying_key().to_bytes()
    }
    pub fn public_key(&self) -> String {
        stellar_strkey::ed25519::PublicKey(self.public_bytes()).to_string()
    }
}

/// Unsigned single-op InvokeContract transaction.
pub fn build_invoke(source: [u8; 32], seq: i64, contract: &str, function: &str, args: Vec<ScVal>) -> Result<Transaction> {
    let op = Operation {
        source_account: None,
        body: OperationBody::InvokeHostFunction(InvokeHostFunctionOp {
            host_function: HostFunction::InvokeContract(InvokeContractArgs {
                contract_address: address(contract)?,
                function_name: ScSymbol(function.try_into()?),
                args: args.try_into()?,
            }),
            auth: Default::default(),
        }),
    };
    Ok(Transaction {
        source_account: MuxedAccount::Ed25519(Uint256(source)),
        fee: 100,
        seq_num: SequenceNumber(seq),
        cond: Preconditions::None,
        memo: Memo::None,
        operations: vec![op].try_into()?,
        ext: TransactionExt::V0,
    })
}

pub fn envelope(tx: Transaction, sigs: Vec<DecoratedSignature>) -> Result<TransactionEnvelope> {
    Ok(TransactionEnvelope::Tx(TransactionV1Envelope { tx, signatures: sigs.try_into()? }))
}

/// Applies a simulateTransaction result: soroban data, auth entries, fee = base + minResourceFee (+ margin).
pub fn assemble(mut tx: Transaction, sim: &Value, fee_margin_pct: u32) -> Result<Transaction> {
    let data: SorobanTransactionData = from_b64(sim["transactionData"].as_str().context("sim: no transactionData")?)?;
    let min_fee: u64 = sim["minResourceFee"].as_str().context("sim: no minResourceFee")?.parse()?;
    let auth: Vec<SorobanAuthorizationEntry> = sim["results"][0]["auth"]
        .as_array()
        .map(|a| a.iter().filter_map(|e| e.as_str()).map(from_b64).collect::<Result<_>>())
        .transpose()?
        .unwrap_or_default();
    let mut ops: Vec<Operation> = tx.operations.to_vec();
    if let OperationBody::InvokeHostFunction(ref mut ihf) = ops[0].body {
        ihf.auth = auth.try_into()?;
    }
    tx.operations = ops.try_into()?;
    tx.ext = TransactionExt::V1(data);
    let fee = 100 + min_fee + min_fee * fee_margin_pct as u64 / 100;
    tx.fee = u32::try_from(fee).map_err(|_| anyhow!("fee {fee} exceeds u32"))?;
    Ok(tx)
}

pub fn tx_hash(tx: &Transaction, passphrase: &str) -> Result<[u8; 32]> {
    let payload = TransactionSignaturePayload {
        network_id: Hash(Sha256::digest(passphrase.as_bytes()).into()),
        tagged_transaction: TransactionSignaturePayloadTaggedTransaction::Tx(tx.clone()),
    };
    Ok(Sha256::digest(payload.to_xdr(Limits::none())?).into())
}

/// Signs and returns (base64 envelope, hex hash).
pub fn sign(tx: Transaction, passphrase: &str, kp: &Keypair) -> Result<(String, String)> {
    let h = tx_hash(&tx, passphrase)?;
    let sig = kp.signing.sign(&h).to_bytes();
    let pk = kp.public_bytes();
    let ds = DecoratedSignature {
        hint: SignatureHint([pk[28], pk[29], pk[30], pk[31]]),
        signature: Signature(sig.to_vec().try_into()?),
    };
    Ok((to_b64(&envelope(tx, vec![ds])?)?, hex::encode(h)))
}

fn strkey_of(a: &ScAddress) -> String {
    match a {
        ScAddress::Account(x::AccountId(PublicKey::PublicKeyTypeEd25519(Uint256(b)))) => stellar_strkey::ed25519::PublicKey(*b).to_string(),
        ScAddress::Contract(ContractId(Hash(b))) => stellar_strkey::Contract(*b).to_string(),
        other => format!("{other:?}"),
    }
}

/// Lossless-enough JSON view of an ScVal (i128/u64 as strings, addresses as strkeys).
pub fn to_json(v: &ScVal) -> Value {
    match v {
        ScVal::Bool(b) => json!(b),
        ScVal::Void => Value::Null,
        ScVal::U32(n) => json!(n),
        ScVal::I32(n) => json!(n),
        ScVal::U64(n) => json!(n.to_string()),
        ScVal::I64(n) => json!(n.to_string()),
        ScVal::Timepoint(t) => json!(t.0.to_string()),
        ScVal::U128(p) => json!(((p.hi as u128) << 64 | p.lo as u128).to_string()),
        ScVal::I128(p) => json!(((p.hi as i128) << 64 | p.lo as i128).to_string()),
        ScVal::Symbol(s) => json!(s.0.to_utf8_string_lossy()),
        ScVal::String(s) => json!(s.0.to_utf8_string_lossy()),
        ScVal::Bytes(b) => json!(hex::encode(b.0.as_slice())),
        ScVal::Address(a) => json!(strkey_of(a)),
        ScVal::Vec(Some(items)) => Value::Array(items.0.iter().map(to_json).collect()),
        ScVal::Map(Some(m)) => {
            let mut o = serde_json::Map::new();
            for e in m.0.iter() {
                let k = match to_json(&e.key) {
                    Value::String(s) => s,
                    other => other.to_string(),
                };
                o.insert(k, to_json(&e.val));
            }
            Value::Object(o)
        }
        other => json!(format!("{other:?}")),
    }
}

pub fn i128_of(v: &ScVal) -> Option<i128> {
    match v {
        ScVal::I128(p) => Some((p.hi as i128) << 64 | p.lo as i128),
        _ => None,
    }
}

/// Decodes a base64 ScVal and returns its JSON view.
pub fn decode_json(b64: &str) -> Result<Value> {
    Ok(to_json(&from_b64::<ScVal>(b64)?))
}

/// LedgerKey for an account (getLedgerEntries).
pub fn account_key(pk: [u8; 32]) -> Result<String> {
    to_b64(&x::LedgerKey::Account(x::LedgerKeyAccount { account_id: x::AccountId(PublicKey::PublicKeyTypeEd25519(Uint256(pk))) }))
}

/// LedgerKey for a contract's instance (getLedgerEntries) -> carries the WASM hash.
pub fn instance_key(contract: &str) -> Result<String> {
    to_b64(&x::LedgerKey::ContractData(x::LedgerKeyContractData {
        contract: address(contract)?,
        key: ScVal::LedgerKeyContractInstance,
        durability: x::ContractDataDurability::Persistent,
    }))
}

/// Account sequence number from a getLedgerEntries entry.
pub fn account_seq(entry_b64: &str) -> Result<i64> {
    match from_b64::<x::LedgerEntryData>(entry_b64)? {
        x::LedgerEntryData::Account(a) => Ok(a.seq_num.0),
        _ => bail!("not an account entry"),
    }
}

/// WASM hash (hex) from a contract-instance ledger entry.
pub fn instance_wasm(entry_b64: &str) -> Result<String> {
    match from_b64::<x::LedgerEntryData>(entry_b64)? {
        x::LedgerEntryData::ContractData(d) => match d.val {
            ScVal::ContractInstance(i) => match i.executable {
                x::ContractExecutable::Wasm(h) => Ok(hex::encode(h.0)),
                x::ContractExecutable::StellarAsset => Ok("stellar-asset".into()),
            },
            _ => bail!("not an instance"),
        },
        _ => bail!("not contract data"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::Verifier;

    #[test]
    fn build_sign_roundtrip() {
        let kp = Keypair { signing: SigningKey::from_bytes(&[7u8; 32]) };
        let args = vec![addr(&kp.public_key()).unwrap(), asset_stellar(crate::REFLECTOR_MAINNET).unwrap(), u32v(2)];
        let tx = build_invoke(kp.public_bytes(), 42, crate::YIELDBLOX_POOL, "set_status", args).unwrap();
        let (env_b64, hash) = sign(tx.clone(), crate::TESTNET_PASSPHRASE, &kp).unwrap();
        let env: TransactionEnvelope = from_b64(&env_b64).unwrap();
        let TransactionEnvelope::Tx(v1) = env else { panic!() };
        assert_eq!(v1.tx, tx);
        let h = tx_hash(&tx, crate::TESTNET_PASSPHRASE).unwrap();
        assert_eq!(hex::encode(h), hash);
        let sig = ed25519_dalek::Signature::from_slice(v1.signatures[0].signature.0.as_slice()).unwrap();
        kp.signing.verifying_key().verify(&h, &sig).unwrap();
    }

    #[test]
    fn struct_is_sorted_and_json_view() {
        let v = struct_v(vec![("signals", u32v(3)), ("hash", bytes32([1; 32]).unwrap())]).unwrap();
        let j = to_json(&v);
        assert_eq!(j["signals"], 3);
        let ScVal::Map(Some(m)) = v else { panic!() };
        assert_eq!(to_json(&m.0[0].key), "hash");
    }

    #[test]
    fn i128_roundtrip_via_b64() {
        let v = ScVal::I128(x::Int128Parts { hi: 0, lo: 10673728301028136 }); // USTRY @ L315, 14 decimals
        let back: ScVal = from_b64(&to_b64(&v).unwrap()).unwrap();
        assert_eq!(i128_of(&back), Some(10673728301028136));
        assert_eq!(decode_json(&to_b64(&v).unwrap()).unwrap(), "10673728301028136");
    }
}
