//! Adds one account and its trustlines, as Stellar's history archive has them at the copy's checkpoint, to a copy that
//! `stellar snapshot create` made. CLI 30.0.1 finds such entries but keeps only contract data (create.rs: `_ => false`).
//!
//!     archive_accounts <copy.json> <account G...> <bucket file>...
//!
//! The bucket files are the ones the CLI downloaded for that checkpoint, in the order of the archive's state file
//! (each level's `curr`, then its `snap`), as the CLI reads them: the first version of an entry found is the newest.
use serde_json::{json, Value};
use soroban_sdk::{
    xdr::{BucketEntry, Frame, LedgerKey, Limited, Limits, ReadXdr, ScAddress},
    Address, Env,
};

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let (copy, account, buckets) = (&args[0], &args[1], &args[2..]);
    let e = Env::default();
    let ScAddress::Account(id) = ScAddress::from(&Address::from_str(&e, account)) else {
        panic!("{account}: not a G address");
    };
    let mut seen = std::collections::HashSet::new();
    let mut found = Vec::new();
    for bucket in buckets {
        let file = std::fs::File::open(bucket).expect("a bucket file");
        let limited = &mut Limited::new(std::io::BufReader::new(file), Limits::depth(500));
        for entry in Frame::<BucketEntry>::read_xdr_iter(limited) {
            let (key, live) = match entry.expect("a bucket entry").0 {
                BucketEntry::Liveentry(l) | BucketEntry::Initentry(l) => (l.to_key(), Some(l)),
                BucketEntry::Deadentry(k) => (k, None),
                BucketEntry::Metaentry(_) => continue,
            };
            let mine = match &key {
                LedgerKey::Account(k) => k.account_id == id,
                LedgerKey::Trustline(k) => k.account_id == id,
                _ => false,
            };
            if mine && seen.insert(key) {
                if let Some(l) = live {
                    found.push(l);
                }
            }
        }
    }
    assert!(!found.is_empty(), "{account}: not in the archive");
    let mut snapshot: Value =
        serde_json::from_str(&std::fs::read_to_string(copy).unwrap()).unwrap();
    let entries = snapshot["ledger_entries"].as_array_mut().unwrap();
    for l in &found {
        println!(
            "{account}: {} entry, last changed in ledger {}",
            kind(&l.to_key()),
            l.last_modified_ledger_seq
        );
        entries.push(json!({ "entry": l, "live_until": u32::MAX }));
    }
    std::fs::write(copy, snapshot.to_string()).unwrap();
}

fn kind(k: &LedgerKey) -> &'static str {
    match k {
        LedgerKey::Account(_) => "account",
        _ => "trustline",
    }
}
