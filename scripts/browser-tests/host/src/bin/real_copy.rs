//! Repeats on Stellar's own host what the page "Copy of a real pool" did, and compares after every transaction: what it answered, the
//! error's number, and a hash of everything that the pool, its price contract, its admin contract, our engine, our small contract in
//! between and our lock hold, and of the balances of everybody in it.
//!
//!   node scripts/browser-tests/real-copy.ts | real_copy eval/rehearsal/fixed-v2.1.json <engine.wasm> <switch.wasm> <lock.wasm>
//!
//! The pool and everything around it come from the saved ledger entries themselves, not from what the page made of them. The two price
//! sources and the insurance fund are stand-ins here as well. The tokens are the network's own. Not compared: fees, limits, events, and
//! until when an entry is kept.

use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use soroban_ledger_snapshot::LedgerSnapshot;
use soroban_sdk::{
    contract, contractimpl, contracttype, symbol_short,
    testutils::{EnvTestConfig, Ledger, LedgerInfo},
    xdr::{
        ContractDataDurability, LedgerEntry, LedgerEntryData, LedgerEntryExt, LedgerKey, Limits,
        ReadXdr, ScVal,
    },
    Address, Env, Error, IntoVal, InvokeError, Map, Symbol, TryFromVal, Val, Vec,
};
use std::{collections::BTreeMap, io::BufRead};

#[contracttype]
#[derive(Clone)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

/// A price source that says what it was told. Like Reflector it hands out one price more than it is asked for.
#[contract]
struct Feed;

#[contractimpl]
impl Feed {
    pub fn tell(e: Env, asset: Symbol, token: Address, rounds: Vec<PriceData>) {
        e.storage().instance().set(&token, &asset);
        e.storage().instance().set(&asset, &rounds);
    }
    pub fn decimals(_e: Env) -> u32 {
        14
    }
    pub fn resolution(_e: Env) -> u32 {
        300
    }
    pub fn last_timestamp(e: Env) -> u64 {
        let xlm: Vec<PriceData> = e.storage().instance().get(&symbol_short!("XLM")).unwrap();
        xlm.first_unchecked().timestamp
    }
    pub fn lastprice(e: Env, asset: Vec<Val>) -> Option<PriceData> {
        Self::said(&e, asset).first()
    }
    pub fn price(e: Env, asset: Vec<Val>, timestamp: u64) -> Option<PriceData> {
        Self::said(&e, asset).iter().find(|r| r.timestamp == timestamp)
    }
    pub fn prices(e: Env, asset: Vec<Val>, records: u32) -> Option<Vec<PriceData>> {
        let all = Self::said(&e, asset);
        Some(all.slice(0..(records + 1).min(all.len())))
    }
}

impl Feed {
    fn said(e: &Env, asset: Vec<Val>) -> Vec<PriceData> {
        let kind: Symbol = asset.get(0).unwrap().into_val(e);
        let name: Symbol = if kind == Symbol::new(e, "Other") {
            asset.get(1).unwrap().into_val(e)
        } else {
            let token: Address = asset.get(1).unwrap().into_val(e);
            e.storage().instance().get(&token).unwrap()
        };
        e.storage().instance().get(&name).unwrap()
    }
}

#[contracttype]
pub struct PoolData {
    pub blnd: i128,
    pub q4w_pct: i128,
    pub shares: i128,
    pub token_spot_price: i128,
    pub tokens: i128,
    pub usdc: i128,
}

/// The insurance fund: always full.
#[contract]
struct Fund;

#[contractimpl]
impl Fund {
    pub fn pool_data(_e: Env, _pool: Address) -> PoolData {
        let n = 10_000_000_000_000;
        PoolData {
            blnd: n,
            q4w_pct: 0,
            shares: n,
            token_spot_price: 10_000_000,
            tokens: n,
            usdc: n,
        }
    }
}

struct World {
    e: Env,
    case: Value,
    codes: BTreeMap<String, std::vec::Vec<u8>>,
}

fn info(time: u64, ledger: u32) -> LedgerInfo {
    LedgerInfo {
        timestamp: time,
        protocol_version: 30,
        sequence_number: ledger,
        network_id: [7; 32],
        base_reserve: 10,
        min_persistent_entry_ttl: 2_073_600,
        min_temp_entry_ttl: 17_280,
        max_entry_ttl: 3_110_400,
    }
}

fn list(v: &Value) -> &std::vec::Vec<Value> {
    v.as_array().unwrap()
}
fn word(v: &Value) -> &str {
    v.as_str().unwrap()
}

/// The same text as `keyOf` in packages/web/src/test/host.ts.
fn show(v: &ScVal) -> String {
    let all = |xs: &mut dyn Iterator<Item = &ScVal>| {
        xs.map(show).collect::<std::vec::Vec<_>>().join(",")
    };
    match v {
        ScVal::Bool(b) => format!("0:{}", *b as u8),
        ScVal::Void => "1:2".into(),
        ScVal::U32(n) => format!("3:{n}"),
        ScVal::U64(n) => format!("5:{n}"),
        ScVal::U128(n) => format!("9:{}", u128::from(n)),
        ScVal::I128(n) => format!("10:{}", i128::from(n)),
        ScVal::Bytes(b) => {
            format!("b{}", b.iter().map(u8::to_string).collect::<std::vec::Vec<_>>().join(","))
        }
        ScVal::String(s) => format!("14\"{}\"", s.0.to_utf8_string_lossy()),
        ScVal::Symbol(s) => format!("15\"{}\"", s.0.to_utf8_string_lossy()),
        ScVal::Vec(Some(xs)) => format!("[{}]", all(&mut xs.iter())),
        ScVal::Map(Some(m)) => format!(
            "{{{}|{}}}",
            all(&mut m.iter().map(|x| &x.key)),
            all(&mut m.iter().map(|x| &x.val))
        ),
        ScVal::Address(a) => format!("18\"{a}\""),
        _ => format!("{v:?}"),
    }
}

impl World {
    fn new(saved: &Value, case: Value, codes: &BTreeMap<String, std::vec::Vec<u8>>) -> Self {
        let entries = list(&saved["entries"]).iter().map(|row| {
            let entry = LedgerEntry {
                last_modified_ledger_seq: 0,
                data: LedgerEntryData::from_xdr_base64(word(&row["xdr"]), Limits::none()).unwrap(),
                ext: LedgerEntryExt::V0,
            };
            let until = row["until"].as_u64().unwrap() as u32;
            (Box::new(entry.to_key()), (Box::new(entry), Some(until.max(100_000_000))))
        });
        let i = info(
            saved["closed_at"].as_u64().unwrap(),
            saved["ledger"].as_u64().unwrap() as u32,
        );
        let mut e = Env::from_ledger_snapshot(LedgerSnapshot {
            protocol_version: i.protocol_version,
            sequence_number: i.sequence_number,
            timestamp: i.timestamp,
            network_id: i.network_id,
            base_reserve: i.base_reserve,
            min_persistent_entry_ttl: i.min_persistent_entry_ttl,
            min_temp_entry_ttl: i.min_temp_entry_ttl,
            max_entry_ttl: i.max_entry_ttl,
            ledger_entries: entries.collect(),
        });
        e.set_config(EnvTestConfig {
            capture_snapshot_at_drop: false,
        });
        e.ledger().set(i);
        e.mock_all_auths_allowing_non_root_auth();
        e.cost_estimate().budget().reset_unlimited();
        let w = World {
            e,
            case,
            codes: codes.clone(),
        };
        for feed in list(&w.case["feeds"]) {
            w.e.register_at(&w.id(word(feed)), Feed, ());
        }
        w.e.register_at(&w.id(word(&w.case["fund"])), Fund, ());
        // For a new balance the token would look at its issuer's account, and the saved copy holds no accounts. The pool, the first of
        // the holders, has its balances from the copy.
        for token in list(&w.case["tokens"]) {
            list(&w.case["holders"])[1..].iter().for_each(|who| w.give(word(token), word(who), 0));
        }
        w
    }

    /// Writes a balance as Stellar's own token contract keeps a contract's.
    fn give(&self, token: &str, who: &str, amount: i128) {
        let e = &self.e;
        let holds: Map<Symbol, Val> = Map::from_array(
            e,
            [
                (Symbol::new(e, "amount"), amount.into_val(e)),
                (Symbol::new(e, "authorized"), true.into_val(e)),
                (Symbol::new(e, "clawback"), false.into_val(e)),
            ],
        );
        let key = (Symbol::new(e, "Balance"), self.id(who));
        e.as_contract(&self.id(token), || e.storage().persistent().set(&key, &holds));
    }

    fn id(&self, s: &str) -> Address {
        Address::from_str(&self.e, s)
    }

    fn value(&self, v: &Value) -> Val {
        let (e, x) = (&self.e, &v[1]);
        match word(&v[0]) {
            "bool" => x.as_bool().unwrap().into_val(e),
            "u32" => word(x).parse::<u32>().unwrap().into_val(e),
            "u64" => word(x).parse::<u64>().unwrap().into_val(e),
            "i128" => word(x).parse::<i128>().unwrap().into_val(e),
            "symbol" => Symbol::new(e, word(x)).into_val(e),
            "address" => self.id(word(x)).into_val(e),
            "vec" => self.values(x).into_val(e),
            "map" => {
                let mut m: Map<Val, Val> = Map::new(e);
                list(x).iter().for_each(|p| m.set(self.value(&p[0]), self.value(&p[1])));
                m.into_val(e)
            }
            kind => panic!("no value of the kind {kind}"),
        }
    }

    fn values(&self, of: &Value) -> Vec<Val> {
        let mut out = Vec::new(&self.e);
        list(of).iter().for_each(|v| out.push_back(self.value(v)));
        out
    }

    /// Everything that is compared, in the order of the other side.
    fn everything(&self) -> std::vec::Vec<String> {
        let mut found: BTreeMap<String, std::vec::Vec<String>> = BTreeMap::new();
        for (key, (entry, _)) in self.e.to_ledger_snapshot().ledger_entries {
            let (LedgerKey::ContractData(_), LedgerEntryData::ContractData(d)) = (&*key, &entry.data) else {
                continue;
            };
            let id = d.contract.to_string();
            let rows = found.entry(id.clone()).or_default();
            if let ScVal::ContractInstance(i) = &d.val {
                for x in i.storage.iter().flat_map(|m| m.iter()) {
                    rows.push(format!("{id}/2/{}={}", show(&x.key), show(&x.val)));
                }
            } else if !matches!(d.key, ScVal::LedgerKeyNonce(_)) {
                let kind = (d.durability == ContractDataDurability::Persistent) as u8;
                rows.push(format!("{id}/{kind}/{}={}", show(&d.key), show(&d.val)));
            }
        }
        let mut out = std::vec::Vec::new();
        for id in list(&self.case["compared"]) {
            let mut rows = found.remove(word(id)).unwrap_or_default();
            // As JavaScript sorts text. Everything here is plain ASCII.
            rows.sort();
            out.extend(rows);
        }
        for token in list(&self.case["tokens"]).iter().map(word) {
            let client = soroban_sdk::token::TokenClient::new(&self.e, &self.id(token));
            for who in list(&self.case["holders"]).iter().map(word) {
                out.push(format!("{token} of {who}: {}", client.balance(&self.id(who))));
            }
        }
        out
    }

    /// The answer of one transaction, as text.
    fn call(&self, signers: &Value, id: &str, func: &str, args: &Value) -> String {
        let (e, to, values) = (&self.e, self.id(id), self.values(args));
        if func == "__constructor" {
            let code = &self.codes[word(&self.case["made"][id])];
            e.register_at(&to, code.as_slice(), values);
            return "ok 1:2".into();
        }
        let said = e.try_invoke_contract::<Val, Error>(&to, &Symbol::new(e, func), values);
        // Everybody's signature is there. Which ones were asked for is written down, and each has to be one of the signers.
        let asked = e.auths();
        match said {
            Ok(Ok(v)) => {
                let signed = |a: &Address| list(signers).iter().any(|s| *a == self.id(word(s)));
                if !asked.iter().all(|(a, _)| signed(a)) {
                    return "somebody did not sign".into();
                }
                format!("ok {}", show(&ScVal::try_from_val(e, &v).unwrap()))
            }
            Err(Ok(err)) => match InvokeError::from(err) {
                InvokeError::Contract(n) => format!("error {n}"),
                InvokeError::Abort => "failed".into(),
            },
            Err(Err(InvokeError::Contract(n))) => format!("error {n}"),
            _ => "failed".into(),
        }
    }

    fn step(&self, s: &Value) {
        let e = &self.e;
        match word(&s[0]) {
            "now" => {
                e.ledger().set(info(s[1].as_u64().unwrap(), s[2].as_u64().unwrap() as u32));
                for feed in list(&s[3]) {
                    let client = FeedClient::new(e, &self.id(word(&feed[0])));
                    for asset in list(&feed[1]) {
                        let mut rounds = Vec::new(e);
                        for r in list(&asset[2]) {
                            rounds.push_back(PriceData {
                                price: word(&r[0]).parse().unwrap(),
                                timestamp: word(&r[1]).parse().unwrap(),
                            });
                        }
                        client.tell(&Symbol::new(e, word(&asset[0])), &self.id(word(&asset[1])), &rounds);
                    }
                }
            }
            "mint" => self.give(word(&s[1]), word(&s[2]), word(&s[3]).parse().unwrap()),
            other => panic!("no step {other}"),
        }
    }
}

fn main() {
    let args: std::vec::Vec<String> = std::env::args().skip(1).collect();
    let saved: Value = serde_json::from_str(&std::fs::read_to_string(&args[0]).unwrap()).unwrap();
    let files = ["engine", "switch", "lock"].into_iter().zip(&args[1..]);
    let codes: BTreeMap<_, _> =
        files.map(|(n, f)| (n.to_string(), std::fs::read(f).unwrap())).collect();
    let hashes: BTreeMap<_, _> =
        codes.iter().map(|(n, c)| (n, format!("{:x}", Sha256::digest(c)))).collect();
    let (mut stories, mut calls, mut wrong) = (0u32, 0u32, 0u32);
    let mut answers: BTreeMap<String, u32> = BTreeMap::new();
    let mut differ: std::vec::Vec<Value> = std::vec::Vec::new();
    for line in std::io::stdin().lock().lines() {
        let case: Value = serde_json::from_str(&line.unwrap()).unwrap();
        let w = World::new(&saved, case, &codes);
        stories += 1;
        for s in list(&w.case["steps"]) {
            if s[0] != "call" {
                w.step(s);
                continue;
            }
            let answer = w.call(&s[1], word(&s[2]), word(&s[3]), &s[4]);
            let all = w.everything();
            let hash = format!("{:x}", Sha256::digest(all.join("\n")))[..16].to_string();
            calls += 1;
            if s[3] == "submit" {
                let short = if answer.starts_with("ok {") { "paid by the pool" } else { &answer };
                *answers.entry(short.into()).or_default() += 1;
            }
            let same = hash == word(&s[6]);
            if answer != word(&s[5]) || !same {
                wrong += 1;
                if differ.len() < 5 {
                    // With SHOW=1 the other side sends its rows, too.
                    let theirs: std::vec::Vec<&str> = s[7].as_array().into_iter().flatten().map(word).collect();
                    let only = |a: &[&str], b: &[&str]| a.iter().filter(|x| !b.contains(x)).take(6).map(|x| x.chars().take(600).collect::<String>()).collect::<std::vec::Vec<_>>();
                    let ours: std::vec::Vec<&str> = all.iter().map(String::as_str).collect();
                    differ.push(json!({ "case": w.case["case"], "call": s[3], "page": s[5], "stellar": answer, "stored": if same { "the same" } else { "different" }, "only_stellar": only(&ours, &theirs), "only_page": only(&theirs, &ours) }));
                }
            }
        }
    }
    println!("{}", json!({ "stories": stories, "calls": calls, "different": wrong, "requests": answers, "differences": differ, "files": hashes }));
    if wrong > 0 || stories == 0 {
        std::process::exit(1);
    }
}
