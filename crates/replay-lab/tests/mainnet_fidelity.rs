//! Does a copy of mainnet state in the SDK's test ledger behave like mainnet? Real requests to the two Blend pools that
//! lend today, from the ledger right after the copy (66250751) on, replayed here with no lock, each on the state it met.
//!
//!     cargo test -p firebreak-replay-lab --test mainnet_fidelity -- --nocapture
//!
//! Offline: eval/mainnet-copy/replays.json holds the requests, the state before each and the result mainnet recorded,
//! read once from a public RPC by eval/mainnet-copy/fetch.ts. Each request runs in a fresh test ledger at its own ledger
//! number and time, in the same way crates/replay-lab/tests/mainnet_copy.rs loads the copy (Env::from_ledger_snapshot,
//! signatures simulated, no limit on work). Then it must give what mainnet gave: success or failure, the value the call
//! returned, and every entry it changed (positions, reserves, token balances), byte for byte.
//! Not compared: nonces (signatures are simulated, so none is used) and when entries expire.
//! A control replays the first withdrawal a day late: it must differ, or the comparison would not see anything.
//! The result goes to eval/mainnet-copy/fidelity.json.
use serde_json::{json, Value};
use soroban_sdk::{
    testutils::{EnvTestConfig, HostError, LedgerInfo, SnapshotSource, SnapshotSourceInput},
    xdr::{
        HostFunction, LedgerEntry, LedgerEntryData, LedgerEntryExt, LedgerKey, Limits, ReadXdr,
        ScVal, WriteXdr,
    },
    Address, Bytes, Env, Symbol, TryFromVal, Val, Vec as SVec,
};
use std::{collections::BTreeMap, rc::Rc};

const LIVE: u32 = 3_000_000;

/// The state a request met: the entries it declared, as mainnet held them just before it.
struct Before(BTreeMap<LedgerKey, (Rc<LedgerEntry>, Option<u32>)>);

impl SnapshotSource for Before {
    fn get(
        &self,
        key: &Rc<LedgerKey>,
    ) -> Result<Option<(Rc<LedgerEntry>, Option<u32>)>, HostError> {
        Ok(self.0.get(key.as_ref()).cloned())
    }
}

fn data(s: &str) -> LedgerEntryData {
    LedgerEntryData::from_xdr_base64(s, Limits::none()).unwrap()
}

fn key(s: &str) -> LedgerKey {
    LedgerKey::from_xdr_base64(s, Limits::none()).unwrap()
}

/// A nonce of a signature: the replay simulates signatures, so it writes none.
fn nonce(k: &LedgerKey) -> bool {
    matches!(k, LedgerKey::ContractData(c) if matches!(c.key, ScVal::LedgerKeyNonce(_)))
}

fn network_id(passphrase: &str) -> [u8; 32] {
    let e = Env::default();
    e.crypto()
        .sha256(&Bytes::from_slice(&e, passphrase.as_bytes()))
        .to_array()
}

/// One request on the state it met. Ok(differences), empty when it matches mainnet.
fn replay(r: &Value, code: &serde_json::Map<String, Value>, base: &LedgerInfo) -> Vec<String> {
    let mut entries = BTreeMap::new();
    let mut before = BTreeMap::new();
    let live = |k: &LedgerKey| match k {
        LedgerKey::ContractData(_) | LedgerKey::ContractCode(_) => {
            Some(r["ledger"].as_u64().unwrap() as u32 + LIVE)
        }
        _ => None,
    };
    for b in r["before"].as_array().unwrap() {
        let k = key(b["key"].as_str().unwrap());
        let d = b["data"].as_str().map(data);
        before.insert(
            b["key"].as_str().unwrap().to_string(),
            b["data"].as_str().map(String::from),
        );
        if let Some(d) = d {
            let l = live(&k);
            entries.insert(
                k,
                (
                    Rc::new(LedgerEntry {
                        last_modified_ledger_seq: 0,
                        data: d,
                        ext: LedgerEntryExt::V0,
                    }),
                    l,
                ),
            );
        }
    }
    for (_, c) in code {
        let d = data(c.as_str().unwrap());
        let LedgerEntryData::ContractCode(ref cc) = d else {
            panic!("not code")
        };
        let k = LedgerKey::ContractCode(soroban_sdk::xdr::LedgerKeyContractCode {
            hash: cc.hash.clone(),
        });
        let l = live(&k);
        entries.insert(
            k,
            (
                Rc::new(LedgerEntry {
                    last_modified_ledger_seq: 0,
                    data: d,
                    ext: LedgerEntryExt::V0,
                }),
                l,
            ),
        );
    }
    let info = LedgerInfo {
        sequence_number: r["ledger"].as_u64().unwrap() as u32,
        timestamp: r["time"].as_u64().unwrap(),
        ..base.clone()
    };
    let mut e = Env::from_ledger_snapshot(SnapshotSourceInput {
        source: Rc::new(Before(entries)),
        ledger_info: Some(info),
        snapshot: None,
    });
    e.set_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    e.mock_all_auths();
    e.cost_estimate().budget().reset_unlimited();

    let HostFunction::InvokeContract(call) =
        HostFunction::from_xdr_base64(r["function"].as_str().unwrap(), Limits::none()).unwrap()
    else {
        return vec!["not a contract call".into()];
    };
    let to = Address::try_from_val(&e, &ScVal::Address(call.contract_address)).unwrap();
    let name = Symbol::new(
        &e,
        std::str::from_utf8(call.function_name.as_slice()).unwrap(),
    );
    let mut args = SVec::<Val>::new(&e);
    for a in call.args.iter() {
        args.push_back(Val::try_from_val(&e, a).unwrap());
    }
    let got = e.try_invoke_contract::<Val, soroban_sdk::Error>(&to, &name, args);
    let mut diffs = Vec::new();
    let mainnet_ok = r["status"] == "SUCCESS";
    let ok = matches!(got, Ok(Ok(_)));
    if ok != mainnet_ok {
        diffs.push(format!("mainnet {}, here {got:?}", r["status"]));
        return diffs;
    }
    if let Ok(Ok(v)) = got {
        let v = ScVal::try_from_val(&e, &v)
            .unwrap()
            .to_xdr_base64(Limits::none())
            .unwrap();
        if Some(v.as_str()) != r["returned"].as_str() {
            diffs.push(format!("returned {v}, mainnet {}", r["returned"]));
        }
    }
    // What every entry holds now, here and on mainnet.
    let now: BTreeMap<String, String> = e
        .to_ledger_snapshot()
        .ledger_entries
        .iter()
        .map(|(k, (v, _))| {
            (
                k.to_xdr_base64(Limits::none()).unwrap(),
                v.data.to_xdr_base64(Limits::none()).unwrap(),
            )
        })
        .collect();
    let mut mainnet: BTreeMap<String, Option<String>> = BTreeMap::new();
    for a in r["after"].as_array().unwrap() {
        mainnet.insert(
            a[0].as_str().unwrap().into(),
            a[1].as_str().map(String::from),
        );
    }
    for (k, want) in &mainnet {
        if nonce(&key(k)) {
            continue;
        }
        // An entry this run never touched still holds what it held before.
        let here = now.get(k).or(before.get(k).and_then(|v| v.as_ref()));
        if here != want.as_ref() {
            diffs.push(format!(
                "entry {k}: here {:?}, mainnet {want:?}",
                here.map(|s| &s[..s.len().min(60)])
            ));
        }
    }
    // And nothing changed here that mainnet left alone (an entry this run never touched is not in `now`).
    for (k, was) in &before {
        if !mainnet.contains_key(k) && now.contains_key(k) && now.get(k) != was.as_ref() {
            diffs.push(format!("entry {k} changed here, not on mainnet"));
        }
    }
    diffs
}

#[test]
fn real_mainnet_requests_give_mainnets_results() {
    let dir = format!("{}/../../eval/mainnet-copy", env!("CARGO_MANIFEST_DIR"));
    let file: Value =
        serde_json::from_str(&std::fs::read_to_string(format!("{dir}/replays.json")).unwrap())
            .unwrap();
    let base = LedgerInfo {
        protocol_version: file["network"]["protocol"].as_u64().unwrap() as u32,
        network_id: network_id(file["network"]["passphrase"].as_str().unwrap()),
        base_reserve: 5_000_000,
        min_persistent_entry_ttl: 2_073_600,
        min_temp_entry_ttl: 17_280,
        max_entry_ttl: 3_110_400,
        ..Default::default()
    };
    let code = file["code"].as_object().unwrap();
    let (mut rows, mut matched, mut replayed, mut left_out) = (Vec::new(), 0, 0, 0);
    for r in file["requests"].as_array().unwrap() {
        let tx = r["tx"].as_str().unwrap();
        if !r["unknown"].as_array().unwrap().is_empty() {
            left_out += 1;
            println!(
                "left out {tx}: {} entries of its state could not be read",
                r["unknown"].as_array().unwrap().len()
            );
            rows.push(json!({"tx": tx, "ledger": r["ledger"], "pool": r["pool"], "events": r["events"], "result": "left out: state before it not known"}));
            continue;
        }
        replayed += 1;
        let diffs = replay(r, code, &base);
        let same = diffs.is_empty();
        matched += same as u32;
        println!(
            "{tx} ledger {} {} {:?}: {}",
            r["ledger"],
            r["pool"],
            r["events"],
            if same {
                "same as mainnet".into()
            } else {
                diffs.join("; ")
            }
        );
        rows.push(json!({"tx": tx, "ledger": r["ledger"], "pool": r["pool"], "events": r["events"], "mainnet": r["status"],
            "changed_entries": r["after"].as_array().unwrap().len(), "result": if same { "same as mainnet".to_string() } else { diffs.join("; ") }}));
    }
    // The comparison must be able to fail: the first withdrawal, a day later, accrues more interest and gives other amounts.
    let first = file["requests"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["events"] == json!(["withdraw"]) && r["unknown"].as_array().unwrap().is_empty())
        .unwrap();
    let mut later = first.clone();
    later["time"] = json!(first["time"].as_u64().unwrap() + 86_400);
    let control = replay(&later, code, &base);
    println!(
        "control, {} a day later: {} differences",
        first["tx"],
        control.len()
    );
    assert!(
        !control.is_empty(),
        "a day later gave the same result: the comparison does not see interest"
    );
    let total = file["requests"].as_array().unwrap().len();
    println!("\nreplays {matched} of {replayed} real mainnet requests with mainnet's results ({left_out} of {total} left out)");
    let out = json!({
        "about": "Real mainnet requests to Fixed v2.1 and BLNT Fixed, replayed with no lock on the state each met, in the SDK's test ledger. Written by crates/replay-lab/tests/mainnet_fidelity.rs from replays.json.",
        "command": "cargo test -p firebreak-replay-lab --test mainnet_fidelity -- --nocapture",
        "requests": total, "replayed": replayed, "same_as_mainnet": matched, "left_out": left_out,
        "from_ledger": file["copy_ledger"].as_u64().unwrap() + 1,
        "compared": "success or failure, the value returned, and every ledger entry the request changed, byte for byte (not nonces, not expiry)",
        "control": format!("the first withdrawal replayed a day later than it happened differs from mainnet in {} places", control.len()),
        "rows": rows,
    });
    std::fs::write(
        format!("{dir}/fidelity.json"),
        serde_json::to_string_pretty(&out).unwrap() + "\n",
    )
    .unwrap();
    assert_eq!(matched, replayed, "a replay differs from mainnet");
}
