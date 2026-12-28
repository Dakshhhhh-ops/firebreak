//! Reads what scripts/browser-tests/cases.ts has written down, does the same on Stellar's own host (soroban-env-host, the
//! library that the network's nodes run) with the same contract files, and compares after every transaction: what it
//! answered, the error's number, and a hash of everything that the pools, the lock and the engine hold and of all balances.
//!
//!   node cases.ts attacks 1 0 1000 | firebreak-browser-compare <lock.wasm> <engine.wasm> <pool.wasm>
//!
//! Prints one JSON line with the counts and up to 20 differences, and fails if there is one. The price sources, the
//! insurance fund and the receiver of flash loans are stand-ins here as well. The tokens are the network's own.
//! Not compared: fees, limits, events, and until when an entry is kept.

use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use soroban_sdk::{
    contract, contractimpl, contracttype, panic_with_error,
    testutils::{Address as _, EnvTestConfig, Ledger, LedgerInfo, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    xdr::{
        ContractDataDurability, ContractExecutable, LedgerEntryData, LedgerKey, ScAddress, ScVal,
    },
    Address, Env, Error, IntoVal, InvokeError, Map, String as Text, Symbol, TryFromVal, Val, Vec,
};
use std::{
    collections::{BTreeMap, HashMap},
    io::BufRead,
};

type Rounds = Option<Vec<PriceData>>;

#[contracttype]
#[derive(Clone)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

/// Two mistakes that this program once had, to show that they caused the differences we saw: compare-broken.sh puts them back.
fn put_back(what: &str) -> bool {
    std::env::var("PUT_BACK").is_ok_and(|x| x == what)
}

/// A price source that says what it was told, as in packages/web/src/test/world.ts.
#[contract]
struct Feed;

#[contractimpl]
impl Feed {
    pub fn tell(e: Env, token: Address, rounds: Rounds) {
        e.storage().instance().set(&token, &rounds);
    }
    pub fn decimals(_e: Env) -> u32 {
        14
    }
    pub fn resolution(_e: Env) -> u32 {
        300
    }
    pub fn lastprice(e: Env, asset: Vec<Val>) -> Option<PriceData> {
        Self::said(&e, asset).first()
    }
    pub fn prices(e: Env, asset: Vec<Val>, records: u32) -> Rounds {
        let all = Self::said(&e, asset);
        let none = records > 20 || all.is_empty();
        (!none).then(|| all.slice(0..records.min(all.len())))
    }
}

impl Feed {
    fn said(e: &Env, asset: Vec<Val>) -> Vec<PriceData> {
        let token: Address = asset.get(1).unwrap().into_val(e);
        let rounds: Rounds = e.storage().instance().get(&token).unwrap();
        // The page's silent source gives error number 1, so this one does too.
        if rounds.is_none() && put_back("silence") {
            panic!("silent");
        }
        rounds.unwrap_or_else(|| panic_with_error!(e, Error::from_contract_error(1)))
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

/// Keeps what a flash loan brings.
#[contract]
struct Receiver;

#[contractimpl]
impl Receiver {
    pub fn exec_op(_e: Env, _caller: Address, _token: Address, _amount: i128, _fee: i128) {}
}

const FEEDS: [&str; 3] = ["1feed-a", "1feed-b", "1feed-pool"];
const TOKENS: [&str; 2] = ["1collateral", "1loan"];
/// Whose storage is compared, entry by entry.
const COMPARED: [&str; 4] = ["1engine", "1lock", "1pool-open", "1pool-locked"];

struct World {
    e: Env,
    /// Addresses as text, so that they outlive an `Env`.
    ids: HashMap<String, String>,
    names: HashMap<String, String>,
    people: std::vec::Vec<String>,
    /// What the host said about the last call that failed.
    last: String,
    marks: HashMap<u64, (soroban_ledger_snapshot::LedgerSnapshot, u64)>,
    codes: BTreeMap<&'static str, std::vec::Vec<u8>>,
}

fn text(address: &Address) -> String {
    address.to_string().to_string()
}

fn fresh(e: &Env) {
    e.mock_all_auths_allowing_non_root_auth();
    e.cost_estimate().budget().reset_unlimited();
}

fn info(time: u64, ledger: u32) -> LedgerInfo {
    LedgerInfo {
        timestamp: time,
        protocol_version: 30,
        sequence_number: ledger,
        network_id: [7; 32],
        base_reserve: 10,
        min_persistent_entry_ttl: 100_000_000,
        min_temp_entry_ttl: 100_000_000,
        max_entry_ttl: 200_000_000,
    }
}

impl World {
    fn new(codes: BTreeMap<&'static str, std::vec::Vec<u8>>, people: std::vec::Vec<String>) -> Self {
        let e = Env::new_with_config(EnvTestConfig {
            capture_snapshot_at_drop: false,
        });
        e.ledger().set(info(1, 1));
        fresh(&e);
        let mut w = World {
            e,
            ids: HashMap::new(),
            names: HashMap::new(),
            people,
            last: String::new(),
            marks: HashMap::new(),
            codes,
        };
        for name in FEEDS.into_iter().chain(["1fund", "1receiver"]).chain(COMPARED) {
            w.name(name, &Address::generate(&w.e));
        }
        for who in w.people.clone() {
            if who.starts_with('0') {
                w.name(&who, &Address::generate(&w.e));
            }
        }
        w.name("nobody", &Address::generate(&w.e));
        for token in TOKENS {
            let issuer = Address::generate(&w.e);
            let id = w.e.register_stellar_asset_contract_v2(issuer).address();
            w.name(token, &id);
        }
        w.stand_ins();
        // In the page's token everybody has allowed the pools to take tokens, which a flash loan needs.
        for who in w.people.clone() {
            for (token, pool) in TOKENS.map(|t| [(t, "1pool-open"), (t, "1pool-locked")]).concat() {
                if who.starts_with('0') {
                    TokenClient::new(&w.e, &w.id(token)).approve(
                        &w.id(&who),
                        &w.id(pool),
                        &i128::MAX,
                        &50_000_000,
                    );
                }
            }
        }
        w
    }

    fn name(&mut self, name: &str, address: &Address) {
        self.ids.insert(name.into(), text(address));
        self.names.insert(text(address), name.into());
    }

    fn id(&self, name: &str) -> Address {
        Address::from_str(&self.e, &self.ids[name])
    }

    /// The contracts that are written here, not files. A copied `Env` doesn't know them.
    fn stand_ins(&self) {
        for feed in FEEDS {
            self.e.register_at(&self.id(feed), Feed, ());
        }
        self.e.register_at(&self.id("1fund"), Fund, ());
        self.e.register_at(&self.id("1receiver"), Receiver, ());
    }

    fn value(&self, v: &Value) -> Val {
        let e = &self.e;
        let (kind, x) = (v[0].as_str().unwrap(), &v[1]);
        let s = || x.as_str().unwrap();
        match kind {
            "bool" => x.as_bool().unwrap().into_val(e),
            "void" => ().into_val(e),
            "u32" => s().parse::<u32>().unwrap().into_val(e),
            "u64" => s().parse::<u64>().unwrap().into_val(e),
            "i128" => s().parse::<i128>().unwrap().into_val(e),
            "string" => Text::from_str(e, s()).into_val(e),
            "symbol" => Symbol::new(e, s()).into_val(e),
            "address" => self.id(s()).into_val(e),
            "vec" => self.values(x).into_val(e),
            "map" => {
                let mut m: Map<Val, Val> = Map::new(e);
                for pair in x.as_array().unwrap() {
                    m.set(self.value(&pair[0]), self.value(&pair[1]));
                }
                m.into_val(e)
            }
            _ => panic!("no value of the kind {kind}"),
        }
    }

    fn values(&self, list: &Value) -> Vec<Val> {
        let mut out = Vec::new(&self.e);
        for v in list.as_array().unwrap() {
            out.push_back(self.value(v));
        }
        out
    }

    /// The same text as `keyOf` in packages/web/src/test/host.ts.
    fn show(&self, v: &ScVal) -> String {
        let list = |xs: &mut dyn Iterator<Item = &ScVal>| {
            xs.map(|x| self.show(x)).collect::<std::vec::Vec<_>>().join(",")
        };
        match v {
            ScVal::Bool(b) => format!("0:{}", *b as u8),
            ScVal::Void => "1:2".into(),
            ScVal::U32(n) => format!("3:{n}"),
            ScVal::I32(n) => format!("4:{n}"),
            ScVal::U64(n) => format!("5:{n}"),
            ScVal::I64(n) => format!("6:{n}"),
            ScVal::I128(n) => format!("10:{}", i128::from(n)),
            ScVal::String(s) => format!("14\"{}\"", s.0.to_utf8_string_lossy()),
            ScVal::Symbol(s) => format!("15\"{}\"", s.0.to_utf8_string_lossy()),
            ScVal::Vec(Some(xs)) => format!("[{}]", list(&mut xs.iter())),
            ScVal::Map(Some(m)) => format!(
                "{{{}|{}}}",
                list(&mut m.iter().map(|x| &x.key)),
                list(&mut m.iter().map(|x| &x.val))
            ),
            ScVal::Address(a) => format!("18\"{}\"", self.who(a)),
            _ => format!("{v:?}"),
        }
    }

    fn who(&self, a: &ScAddress) -> String {
        let id = a.to_string();
        self.names.get(&id).cloned().unwrap_or(id)
    }

    /// Everything that is compared, in the order of the other side.
    fn everything(&self) -> std::vec::Vec<String> {
        let mut found: BTreeMap<String, std::vec::Vec<String>> = BTreeMap::new();
        for (_, (entry, _)) in self.e.to_ledger_snapshot().ledger_entries {
            let LedgerEntryData::ContractData(d) = &entry.data else {
                continue;
            };
            let id = self.who(&d.contract);
            if !COMPARED.contains(&id.as_str()) {
                continue;
            }
            let rows = found.entry(id.clone()).or_default();
            if let ScVal::ContractInstance(i) = &d.val {
                assert!(matches!(i.executable, ContractExecutable::Wasm(_)));
                for x in i.storage.iter().flat_map(|m| m.iter()) {
                    rows.push(format!("{id}/2/{}={}", self.show(&x.key), self.show(&x.val)));
                }
            } else if !matches!(d.key, ScVal::LedgerKeyNonce(_)) {
                let kind = (d.durability == ContractDataDurability::Persistent) as u8;
                rows.push(format!("{id}/{kind}/{}={}", self.show(&d.key), self.show(&d.val)));
            }
        }
        let mut out = std::vec::Vec::new();
        for id in COMPARED {
            let mut rows = found.remove(id).unwrap_or_default();
            // As JavaScript sorts text. Everything here is plain ASCII.
            rows.sort();
            out.extend(rows);
        }
        for token in TOKENS {
            let client = TokenClient::new(&self.e, &self.id(token));
            for who in &self.people {
                out.push(format!("{token} of {who}: {}", client.balance(&self.id(who))));
            }
        }
        out
    }

    fn copy(&mut self, mark: u64) {
        let (mut snapshot, _) = self.marks[&mark].clone();
        // A copied `Env` draws the same numbers for signatures as the first one did, and the host refuses a number that somebody
        // has used before. On the network a wallet picks a new one. So the used numbers are forgotten here.
        if !put_back("numbers") {
            snapshot.ledger_entries.retain(|(key, _)| !matches!(&**key, LedgerKey::ContractData(d) if matches!(d.key, ScVal::LedgerKeyNonce(_))));
        }
        let mut e = Env::from_ledger_snapshot(snapshot);
        e.set_config(EnvTestConfig {
            capture_snapshot_at_drop: false,
        });
        self.e = e;
        fresh(&self.e);
        self.stand_ins();
    }

    /// The answer of one transaction, as text.
    fn call(&mut self, signers: &Value, id: &str, func: &str, args: &Value) -> String {
        let signers: std::vec::Vec<&str> =
            signers.as_array().unwrap().iter().map(|s| s.as_str().unwrap()).collect();
        let values = self.values(args);
        let e = self.e.clone();
        let (to, f) = (self.id(id), Symbol::new(&e, func));
        if func == "__constructor" {
            let name = match id {
                "1engine" => "engine",
                "1lock" => "lock",
                _ => "pool",
            };
            e.register_at(&to, self.codes[name].as_slice(), values);
            return "ok 1:2".into();
        }
        // Loans need signatures inside other calls: which ones is written down by the host, and each has to be
        // one of the signers. Everything else that a stranger tries is signed for exactly that call.
        let exact = !signers.is_empty()
            && signers != ["0owner"]
            && !["submit", "flash_loan"].contains(&func);
        let who = self.id(signers.first().unwrap_or(&"nobody"));
        if exact {
            let invoke = MockAuthInvoke {
                contract: &to,
                fn_name: func,
                args: values.clone(),
                sub_invokes: &[],
            };
            e.mock_auths(&[MockAuth {
                address: &who,
                invoke: &invoke,
            }]);
        }
        let before = (!exact).then(|| e.to_ledger_snapshot());
        let said = e.try_invoke_contract::<Val, Error>(&to, &f, values);
        let asked: std::vec::Vec<String> =
            e.auths().iter().map(|(a, _)| self.names.get(&text(a)).cloned().unwrap_or_default()).collect();
        if exact {
            e.mock_all_auths_allowing_non_root_auth();
        }
        self.last = format!("{said:?}");
        match said {
            Ok(Ok(v)) => {
                if !exact && asked.iter().any(|a| !signers.contains(&a.as_str())) {
                    self.marks.insert(u64::MAX, (before.unwrap(), 0));
                    self.copy(u64::MAX);
                    self.last = "somebody did not sign".into();
                    return "failed".into();
                }
                format!("ok {}", self.show(&ScVal::try_from_val(&e, &v).unwrap()))
            }
            Err(Ok(err)) => match InvokeError::from(err) {
                InvokeError::Contract(n) => format!("error {n}"),
                InvokeError::Abort => "failed".into(),
            },
            Err(Err(InvokeError::Contract(n))) => format!("error {n}"),
            _ => "failed".into(),
        }
    }

    fn step(&mut self, s: &Value) {
        let word = |i: usize| s[i].as_str().unwrap();
        match word(0) {
            "add" => {}
            "time" => {
                let (time, ledger) = (s[1].as_u64().unwrap(), s[2].as_u64().unwrap() as u32);
                self.e.ledger().set(info(time, ledger));
            }
            "feed" => {
                let rounds: Rounds = s[3].as_array().map(|all| {
                    let mut out = Vec::new(&self.e);
                    for r in all {
                        out.push_back(PriceData {
                            price: r[0].as_str().unwrap().parse().unwrap(),
                            timestamp: r[1].as_str().unwrap().parse().unwrap(),
                        });
                    }
                    out
                });
                FeedClient::new(&self.e, &self.id(word(1))).tell(&self.id(word(2)), &rounds);
            }
            "mint" => {
                let token = StellarAssetClient::new(&self.e, &self.id(word(1)));
                token.mint(&self.id(word(2)), &word(3).parse().unwrap());
            }
            "mark" => {
                let time = self.e.ledger().timestamp();
                self.marks.insert(s[1].as_u64().unwrap(), (self.e.to_ledger_snapshot(), time));
            }
            "back" => self.copy(s[1].as_u64().unwrap()),
            other => panic!("no step {other}"),
        }
    }
}

/// Counts of one kind of answer: every number of an error, every reason of the lock.
fn class(answer: &str, on: &str) -> String {
    let part = |s: &str| s.rsplit_once("3:").map(|x| x.1.trim_end_matches(']').to_string());
    if answer.contains("Refused") {
        format!("the lock refused, reason {}", part(answer).unwrap())
    } else if answer.starts_with("ok") {
        format!("done, {on}")
    } else {
        format!("{answer}, {on}")
    }
}

fn main() {
    let args: std::vec::Vec<String> = std::env::args().skip(1).collect();
    let files = ["lock", "engine", "pool"].into_iter().zip(&args);
    let codes: BTreeMap<_, _> = files.map(|(n, f)| (n, std::fs::read(f).unwrap())).collect();
    let hashes: BTreeMap<_, _> =
        codes.iter().map(|(n, c)| (*n, format!("{:x}", Sha256::digest(c)))).collect();
    let mut lines = std::io::stdin().lock().lines().map(|l| serde_json::from_str::<Value>(&l.unwrap()).unwrap());
    let show = std::env::var("SHOW").is_ok();
    // The first line sets up the pools.
    let setup = lines.next().expect("no cases");
    let people = setup["people"].as_array().unwrap();
    let people = people.iter().map(|p| p.as_str().unwrap().to_string()).collect();
    let mut w = World::new(codes, people);

    let (mut cases, mut calls) = (0u64, 0u64);
    let mut answers: BTreeMap<String, u64> = BTreeMap::new();
    let mut differ: std::vec::Vec<Value> = std::vec::Vec::new();
    let mut wrong = 0u64;
    for case in std::iter::once(setup).chain(lines) {
        cases += (case["case"] != "setup") as u64;
        for s in case["steps"].as_array().unwrap() {
            if s[0] != "call" {
                w.step(s);
                continue;
            }
            let (id, func) = (s[2].as_str().unwrap(), s[3].as_str().unwrap());
            let answer = w.call(&s[1], id, func, &s[4]);
            let all = w.everything();
            let hash = format!("{:x}", Sha256::digest(all.join("\n")))[..16].to_string();
            if case["case"] != "setup" {
                calls += 1;
                *answers.entry(class(&answer, &id[1..])).or_default() += 1;
            }
            if answer != s[5].as_str().unwrap() || hash != s[6].as_str().unwrap() {
                wrong += 1;
                if differ.len() < 20 {
                    differ.push(json!({ "case": case["case"], "call": format!("{id} {func}"), "stand_in": s[5], "stellar": answer, "host": w.last, "stored": if hash == s[6].as_str().unwrap() { "the same" } else { "different" } }));
                }
                if show {
                    eprintln!("{}\n{}", case["case"], all.join("\n"));
                    std::process::exit(1);
                }
            }
        }
    }
    println!("{}", json!({ "cases": cases, "transactions": calls, "different": wrong, "answers": answers, "differences": differ, "files": hashes }));
    if wrong > 0 {
        std::process::exit(1);
    }
}
