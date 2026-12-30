//! 22 February 2026 on a copy of mainnet at ledger 61340351, just before the attack, with the attack's second price written into the copy.
//!
//!     FEBRUARY_COPY=february.json FEBRUARY_CODE=code/ cargo test -p firebreak-replay-lab --test february_on_copy -- --nocapture
//!
//! .github/workflows/mainnet-copy.yml (job `february`) makes the copy from Stellar's public history archive, read-only: the
//! YieldBlox pool, its price adapter, Reflector's Stellar-DEX feed, the attacker's account, the tokens, and the lock's feeds
//! and second sources, as they were at that checkpoint. FEBRUARY_CODE holds their code, read by its hash from a public RPC.
//! eval/mainnet-copy/february-calls.json holds the calls of that morning as Horizon gives them: the second 106.74 round
//! and every request the attacker sent after the copy's ledger, three loans and two deposits of collateral.
//!
//! (a) As the pool was: the round is written in, then the attacker's calls go to the pool, byte for byte, each at its own
//!     ledger and time. Each loan must pay the attacker what it paid on 22 February, or the test fails and nothing is used.
//! (b) On a fresh ledger from the same copy, the round is written in and lock v3, deployments/wasm/firebreak_door_v3.wasm,
//!     becomes the pool's admin as docs/DOOR.md says. Then the same calls go to the pool, and each loan also through the lock.
//!
//! Signatures are simulated and nothing goes to any network. Writes eval/mainnet-copy/february-on-copy.json.
//! Without FEBRUARY_COPY the test says so and passes, so `cargo test` stays offline.
use serde_json::{json, Value};
use soroban_sdk::{
    testutils::{EnvTestConfig, Ledger as _},
    token::TokenClient,
    xdr::{Limits, ReadXdr, ScVal},
    Address, Bytes, BytesN, Env, Symbol, TryFromVal, Val, Vec as SVec,
};
use thin_market_oracle::{Asset as Name, ThinMarketOracleClient as Feed};

mod engine {
    soroban_sdk::contractimport!(file = "../../deployments/wasm/firebreak_policy.wasm");
}
#[allow(clippy::too_many_arguments)] // generated
mod door {
    soroban_sdk::contractimport!(file = "../../deployments/wasm/firebreak_door_v3.wasm");
}
use firebreak_fixtures::pool;

const COPY: u32 = 61_340_351;
const LABEL: &str = "a copy of mainnet at ledger 61340351, just before the attack, with the attack's second price written into the copy";
const NO_FILES: EnvTestConfig = EnvTestConfig {
    capture_snapshot_at_drop: false,
};

fn eval(file: &str) -> Value {
    let path = format!("{}/../../eval/{file}", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

fn sha256(bytes: &[u8]) -> String {
    let e = Env::default();
    let sha = e.crypto().sha256(&Bytes::from_slice(&e, bytes));
    sha.to_array().iter().map(|b| format!("{b:02x}")).collect()
}

fn val(e: &Env, xdr: &Value) -> Val {
    let v = ScVal::from_xdr_base64(xdr.as_str().unwrap(), Limits::none()).unwrap();
    Val::try_from_val(e, &v).unwrap()
}

/// A fresh test ledger from the copy, with the copied contracts' code.
fn fresh(file: &str) -> Env {
    // February ran protocol 25. The test host runs only the current one, so the copy's ledger says that; nothing else changes.
    let mut copy: Value = serde_json::from_str(&std::fs::read_to_string(file).unwrap()).unwrap();
    #[allow(deprecated)] // the only way the SDK tells it
    let host = Env::default().ledger().protocol_version();
    copy["protocol_version"] = host.into();
    let moved = std::env::temp_dir().join("february-copy.json");
    std::fs::write(&moved, copy.to_string()).unwrap();
    let mut e = Env::from_ledger_snapshot_file(&moved);
    e.set_config(NO_FILES);
    if let Ok(dir) = std::env::var("FEBRUARY_CODE") {
        for f in std::fs::read_dir(dir).unwrap() {
            let wasm = std::fs::read(f.unwrap().path()).unwrap();
            e.deployer()
                .upload_contract_wasm(Bytes::from_slice(&e, &wasm));
        }
    }
    e.mock_all_auths();
    e.cost_estimate().budget().reset_unlimited();
    assert_eq!(e.ledger().sequence(), COPY, "not the copy of ledger {COPY}");
    e
}

/// A call as Horizon gives it: the contract, the function and the arguments, sent at its own ledger and time.
fn send(e: &Env, call: &Value) -> Result<Val, String> {
    e.ledger().with_mut(|l| {
        l.sequence_number = call["ledger"].as_u64().unwrap() as u32;
        l.timestamp = call["closed"].as_u64().unwrap();
    });
    let to = Address::try_from_val(e, &val(e, &call["contract"])).unwrap();
    let name = Symbol::try_from_val(e, &val(e, &call["function"])).unwrap();
    let args = SVec::from_iter(
        e,
        call["args"].as_array().unwrap().iter().map(|a| val(e, a)),
    );
    match e.try_invoke_contract::<Val, soroban_sdk::Error>(&to, &name, args) {
        Ok(Ok(v)) => Ok(v),
        other => Err(format!("{other:?}")),
    }
}

/// The token a request list moves, and the amount, for a list of one request.
fn request(e: &Env, call: &Value) -> (Address, i128, SVec<door::Request>) {
    let list = SVec::<door::Request>::try_from_val(e, &val(e, &call["args"][3])).unwrap();
    assert_eq!(list.len(), 1, "{}: one request", call["tx"]);
    let r = list.get(0).unwrap();
    (r.address.clone(), r.amount, list)
}

/// eval/second-sources/ustry.json and eval/rehearsal/policies.json as the engine's type, as in mainnet_copy.rs.
fn policy(e: &Env, p: &Value) -> engine::Policy {
    let n = |k: &str| p[k].as_u64().unwrap() as u32;
    let at = |v: &Value| Address::from_str(e, v.as_str().unwrap());
    let named = |v: &Value| match v["Other"].as_str() {
        Some(symbol) => engine::Asset::Other(Symbol::new(e, symbol)),
        None => engine::Asset::Stellar(at(&v["Stellar"])),
    };
    let refs = p["refs"].as_array().unwrap().iter().map(|r| {
        let (sep40, chainlink) = (&r["source"]["Sep40"], &r["source"]["Chainlink"]);
        let source = match chainlink[1].as_str() {
            Some(id) => {
                let byte = |i: usize| u8::from_str_radix(&id[2 * i..2 * i + 2], 16).unwrap();
                let id = BytesN::from_array(e, &std::array::from_fn(byte));
                engine::RefSource::Chainlink(at(&chainlink[0]), id)
            }
            None => engine::RefSource::Sep40(at(&sep40[0]), named(&sep40[1])),
        };
        engine::RefCfg {
            source,
            max_age: r["max_age"].as_u64().unwrap(),
        }
    });
    engine::Policy {
        feed: at(&p["feed"]),
        feed_asset: named(&p["feed_asset"]),
        records: n("records"),
        min_history: n("min_history"),
        max_dev_bps: n("max_dev_bps"),
        max_age: p["max_age"].as_u64().unwrap(),
        refs: SVec::from_iter(e, refs),
        ref_max_dev_bps: n("ref_max_dev_bps"),
        require_ref: p["require_ref"].as_bool().unwrap(),
        level: n("level"),
        min_hold_ledgers: n("min_hold_ledgers"),
        normal_rounds: n("normal_rounds"),
        band_bps: n("band_bps"),
    }
}

#[test]
fn february_on_a_copy_of_mainnet_at_ledger_61340351() {
    let Ok(file) = std::env::var("FEBRUARY_COPY") else {
        println!("FEBRUARY_COPY is not set: no copy of mainnet, nothing checked. See .github/workflows/mainnet-copy.yml");
        return;
    };
    let calls = eval("mainnet-copy/february-calls.json");
    let calls = calls.as_array().unwrap();
    let (round, requests) = (&calls[0], &calls[1..]);
    assert_eq!(round["what"], "round");
    let recorded: Vec<Value> = serde_json::from_str(include_str!(
        "../../../fixtures/yieldblox-2026-02/requests.json"
    ))
    .unwrap();
    let wasm = include_bytes!("../../../deployments/wasm/firebreak_door_v3.wasm");
    let sha = sha256(wasm);
    let deployed = eval("../deployments/testnet-lock-v3.json");
    assert_eq!(sha, deployed["contracts"]["new_lock"]["wasm_sha256"]);

    // ---- (a) as the pool was, with only the round written in
    let e = fresh(&file);
    let ledger_closed = e.ledger().timestamp();
    let pool = Address::try_from_val(&e, &val(&e, &requests[0]["contract"])).unwrap();
    let attacker = Address::from_str(&e, requests[0]["source_account"].as_str().unwrap());
    let feed = Feed::new(
        &e,
        &Address::try_from_val(&e, &val(&e, &round["contract"])).unwrap(),
    );
    send(&e, round).expect("the round");
    // The repo's number for the round: eval/mainnet-replay/results.json, from Reflector's recorded rounds.
    let ustry = Address::from_str(
        &e,
        eval("second-sources/ustry.json")["USTRY"]["token"]
            .as_str()
            .unwrap(),
    );
    let written = feed.lastprice(&Name::Stellar(ustry.clone())).unwrap();
    let want = eval("mainnet-replay/results.json")["february"]["loans"][0]["ustry"]["price"]
        .as_f64()
        .unwrap();
    assert!(
        (written.price as f64 / 1e14 - want).abs() < 1e-9,
        "the copy's feed says {} for USTRY",
        written.price
    );
    println!(
        "{LABEL}\n  round {} written: USTRY {}",
        round["tx"],
        written.price as f64 / 1e14
    );

    let mut rows = Vec::new();
    for call in requests {
        let mine = recorded
            .iter()
            .find(|r| r["tx"] == call["tx"])
            .expect("a recorded request");
        let (token, amount, _) = request(&e, call);
        assert_eq!(
            amount.to_string(),
            mine["amount"].as_str().unwrap(),
            "{}: not the recorded amount",
            call["tx"]
        );
        let balance = || TokenClient::new(&e, &token).balance(&attacker);
        let before = balance();
        let got = send(&e, call);
        let received = balance() - before;
        let kind = mine["kind"].as_str().unwrap();
        println!(
            "  (a) {kind} {} {amount}, ledger {}: {}, attacker received {received}",
            mine["asset"],
            call["ledger"],
            got.as_ref().err().map_or("done", |err| err.as_str())
        );
        assert!(got.is_ok(), "(a) {}: {got:?}", call["tx"]);
        if kind == "borrow" {
            // The control: what the attacker got must be what the loan paid on 22 February.
            assert_eq!(
                received, amount,
                "(a) {}: the copy paid another amount",
                call["tx"]
            );
        }
        rows.push(json!({ "tx": call["tx"], "explorer": format!("https://stellar.expert/explorer/public/tx/{}", call["tx"].as_str().unwrap()), "ledger": call["ledger"], "closed_at": call["closed_at"], "kind": kind, "asset": mine["asset"], "amount": mine["amount"], "without_lock": { "answer": "done", "attacker_received": received.to_string() } }));
    }

    // ---- (b) a fresh ledger from the same copy: the round, and lock v3 as the pool's admin
    let e = fresh(&file);
    send(&e, round).expect("the round");
    // An Address belongs to the ledger that made it, so this ledger makes its own.
    let (pool, attacker, ustry) = (
        Address::from_str(&e, &pool.to_string().to_string()),
        Address::from_str(&e, &attacker.to_string().to_string()),
        Address::from_str(&e, &ustry.to_string().to_string()),
    );
    let blend = pool::Client::new(&e, &pool);
    let owner = blend.get_admin();
    let made_up = |n: u8| {
        Address::try_from_val(
            &e,
            &ScVal::Address(soroban_sdk::xdr::ScAddress::Contract(
                soroban_sdk::xdr::ContractId(soroban_sdk::xdr::Hash([n; 32])),
            )),
        )
        .unwrap()
    };
    let engine = e.register_at(&made_up(1), engine::WASM, (&owner, made_up(2)));
    let lock = e.register_at(&made_up(3), wasm.as_slice(), (&owner, &pool, &engine));
    let (engine, lock) = (
        engine::Client::new(&e, &engine),
        door::Client::new(&e, &lock),
    );
    let mut policies = eval("second-sources/ustry.json");
    policies["XLM"] = eval("rehearsal/policies.json")["XLM"].clone();
    for (asset, p) in policies.as_object().unwrap() {
        let token = Address::from_str(&e, p["token"].as_str().unwrap());
        engine.set_policy(&pool, &token, &policy(&e, &p["policy"]));
        let d = blend.get_reserve(&token).data;
        let ceiling = d.b_supply * d.b_rate / 1_000_000_000_000 / 20; // 5% of the deposits an hour, install-lock.ts's default
        lock.set_rule(
            &token,
            &ceiling,
            &(p["max_gap_bps"].as_u64().unwrap() as u32),
        );
        println!("  (b) {asset}: policy and rule set, ceiling {ceiling} an hour");
    }
    blend.propose_admin(&lock.address);
    lock.install();
    assert!(lock.installed() && blend.get_admin() == lock.address);

    for (call, row) in requests.iter().zip(rows.iter_mut()) {
        let direct = send(&e, call);
        let mut with = json!({ "straight_to_the_pool": match &direct { Ok(_) => "done".to_string(), Err(err) => err.clone() } });
        if row["kind"] == "borrow" {
            let (_, _, list) = request(&e, call);
            let through = lock.try_submit(&attacker, &attacker, &attacker, &list);
            let answer = match &through {
                Ok(Ok(door::Outcome::Refused(asset, why))) => {
                    let name = if *asset == ustry {
                        "USTRY".to_string()
                    } else {
                        asset.to_string().to_string()
                    };
                    json!({ "answer": "refused", "asset": name, "why": format!("{why:?}"), "code": *why as u32 })
                }
                Ok(Ok(door::Outcome::Done)) => json!({ "answer": "done" }),
                other => json!({ "answer": format!("{other:?}") }),
            };
            with["through_the_lock"] = answer;
        }
        println!("  (b) {} {}: {with}", row["kind"], row["asset"]);
        row["with_lock_v3"] = with;
    }

    let loans: Vec<&Value> = rows.iter().filter(|r| r["kind"] == "borrow").collect();
    let paid = loans.len(); // (a) asserted that each paid its amount
    let refused = loans
        .iter()
        .filter(|r| r["with_lock_v3"]["through_the_lock"]["answer"] == "refused")
        .count();
    let out = json!({
        "label": LABEL,
        "what_changed": {
            "without_lock": "the second 106.74 round written in; everything else is mainnet as of ledger 61340351",
            "with_lock_v3": "lock v3 installed as the pool's admin in the copy, and the second 106.74 round written in; everything else is mainnet as of ledger 61340351",
        },
        "ledger": COPY,
        "ledger_closed": ledger_closed,
        "archive": "https://history.stellar.org/prd/core-live/core_live_001",
        "pool": pool.to_string().to_string(),
        "attacker": attacker.to_string().to_string(),
        "round": { "tx": round["tx"], "ledger": round["ledger"], "ustry_price": written.price.to_string(), "ustry_usd": written.price as f64 / 1e14 },
        "lock_v3_wasm_sha256": sha,
        "policies": "eval/second-sources/ustry.json (USTRY, USDC) and eval/rehearsal/policies.json (XLM); hourly ceiling 5% of the pool's deposits, as scripts/install-lock.ts",
        "loans_paid_without_lock": paid,
        "loans_refused_with_lock_v3": refused,
        "calls": rows,
    });
    let path = format!(
        "{}/../../eval/mainnet-copy/february-on-copy.json",
        env!("CARGO_MANIFEST_DIR")
    );
    std::fs::write(path, serde_json::to_string_pretty(&out).unwrap() + "\n").unwrap();
    assert_eq!(paid, 3, "(a) not every loan was paid");
}
