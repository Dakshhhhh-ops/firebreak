//! The deployed lock's exact WASM on a copy of mainnet state, read-only, nothing sent.
//!
//!     stellar snapshot create --address <Fixed v2.1 and what it reads> ... --out mainnet.json
//!     MAINNET_COPY=mainnet.json cargo test -p firebreak-replay-lab --test mainnet_copy -- --nocapture
//!
//! .github/workflows/mainnet-copy.yml makes the copy from Stellar's public history archive and runs this.
//! The copy holds the real entries of Fixed v2.1, its status admin, Reflector's feed, the second price sources
//! and the tokens, all from one ledger. The CLI leaves the contracts' code out, so the job reads it by its hash from a
//! public RPC (read-only) and checks the hash; MAINNET_CODE names that folder. On it, in a test ledger of the SDK, the lock goes in as docs/DOOR.md says,
//! with deployments/wasm/firebreak_door_worst_price.wasm (SHA-256 3e0ff529, the lock deployed on testnet:
//! deployments/testnet-worst-price.json), firebreak_policy.wasm and firebreak_switch.wasm. Then:
//! - an honest loan at the copied real prices goes through;
//! - a false price on Reflector's feed that the second sources don't confirm is refused, for XLM and for USDC;
//! - after two true rounds the same honest loan goes through again;
//! - a real 20% rise of XLM that the second source confirms doesn't stop the honest loan.
//!
//! The borrower and the lock are made up, every signature is simulated, and nothing goes to any network.
//! The pool doesn't use the lock. Without MAINNET_COPY the test says so and passes, so `cargo test` stays offline.
use firebreak_fixtures::{pool, BORROW, SUPPLY_COLLATERAL, UNIT};
use serde_json::Value;
use soroban_sdk::{
    map,
    testutils::{EnvTestConfig, Ledger as _},
    token::TokenClient,
    vec,
    xdr::{ContractId, Hash, ScAddress},
    Address, Bytes, BytesN, Env, IntoVal, Map, String as Text, Symbol, TryIntoVal, Val,
    Vec as SVec, U256,
};
use std::cell::Cell;
use thin_market_oracle::{Asset as Name, ThinMarketOracleClient as Feed};

mod engine {
    soroban_sdk::contractimport!(file = "../../deployments/wasm/firebreak_policy.wasm");
}
#[allow(clippy::too_many_arguments)] // generated
mod door {
    soroban_sdk::contractimport!(file = "../../deployments/wasm/firebreak_door_worst_price.wasm");
}
#[allow(clippy::too_many_arguments)] // generated
mod switch {
    soroban_sdk::contractimport!(file = "../../deployments/wasm/firebreak_switch.wasm");
}

/// Our name, the place on Reflector's feed, and RedStone's name, as in crates/replay-lab/src/bin/rehearsal.rs.
const ASSETS: [(&str, usize, &str); 3] = [
    ("XLM", 13, "XLM"),
    ("USDC", 5, "USDC"),
    ("EURC", 15, "EUROC"),
];
/// Where RedStone's contract keeps its prices.
const STORE: &str = "CA526Y2NQWGWVVQ7RFFPGAZMU66PSYJ3UC2MTVAV4ZU7OM5BOPHDXUSG";
const ROUND: u64 = 300;
const PLENTY: i128 = 1_000_000_000_000 * UNIT;
/// The status the pool rests at while the lock is in charge: on ice, as in the rehearsal.
const REST: u32 = 2;
const NO_FILES: EnvTestConfig = EnvTestConfig {
    capture_snapshot_at_drop: false,
};
type Prices = [i128; 3];

fn eval(file: &str) -> Value {
    let path = format!("{}/../../eval/{file}", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

fn place(asset: &str) -> usize {
    ASSETS.iter().position(|a| a.0 == asset).unwrap()
}

struct Copy {
    e: Env,
    policies: Value,
    pool: pool::Client<'static>,
    feed: Feed<'static>,
    people: Cell<u32>,
}

impl Copy {
    fn token(&self, asset: &str) -> Address {
        Address::from_str(&self.e, self.policies[asset]["token"].as_str().unwrap())
    }

    /// A made-up address: zeros and a number. Nobody on mainnet has it.
    fn made_up(&self) -> Address {
        self.people.set(self.people.get() + 1);
        let mut id = [0; 32];
        id[28..].copy_from_slice(&self.people.get().to_be_bytes());
        ScAddress::Contract(ContractId(Hash(id)))
            .try_into_val(&self.e)
            .unwrap()
    }

    /// Somebody new with plenty of every token, written where Stellar's token contract keeps a balance.
    fn somebody(&self) -> Address {
        let (e, who) = (&self.e, self.made_up());
        let until = e.ledger().sequence() + 1_000_000;
        for (asset, _, _) in ASSETS {
            let balance: Map<Symbol, Val> = map![
                e,
                (Symbol::new(e, "amount"), PLENTY.into_val(e)),
                (Symbol::new(e, "authorized"), true.into()),
                (Symbol::new(e, "clawback"), false.into()),
            ];
            let key = (Symbol::new(e, "Balance"), who.clone());
            e.as_contract(&self.token(asset), || {
                e.storage().persistent().set(&key, &balance)
            });
            TokenClient::new(e, &self.token(asset)).approve(
                &who,
                &self.pool.address,
                &PLENTY,
                &until,
            );
        }
        who
    }

    /// Reflector's newest prices and the time of their round.
    fn newest(&self) -> (Prices, u64) {
        let of = |asset: &str| {
            let name = Name::Other(Symbol::new(&self.e, asset));
            self.feed.lastprice(&name).unwrap()
        };
        (ASSETS.map(|a| of(a.0).price), of("XLM").timestamp)
    }

    /// The next round, five minutes later, through the feed's own `set_price`, and RedStone's price beside it.
    fn next(&self, shown: Prices, second: Prices) {
        let e = &self.e;
        let ts = self.newest().1 + ROUND;
        e.ledger().with_mut(|l| {
            l.sequence_number += 60;
            l.timestamp = l.timestamp.max(ts + 20);
        });
        let mut new: Vec<(usize, i128)> = ASSETS.iter().map(|a| a.1).zip(shown).collect();
        new.sort();
        let mut mask = [0u8; 32];
        for (at, _) in &new {
            mask[at / 8] |= 1 << (at % 8);
        }
        let update = map![
            e,
            (Symbol::new(e, "mask"), Bytes::from_array(e, &mask).to_val()),
            (
                Symbol::new(e, "prices"),
                SVec::from_iter(e, new.iter().map(|n| n.1)).to_val()
            ),
        ];
        let args = vec![e, update.to_val(), (ts * 1000).into_val(e)];
        e.invoke_contract::<()>(&self.feed.address, &Symbol::new(e, "set_price"), args);
        let written = (e.ledger().timestamp() - 5) * 1000;
        for ((_, _, name), price) in ASSETS.iter().zip(second) {
            // RedStone has 8 decimals, Reflector 14.
            let entry: Map<Symbol, Val> = map![
                e,
                (Symbol::new(e, "package_timestamp"), written.into_val(e)),
                (
                    Symbol::new(e, "price"),
                    U256::from_u128(e, (price / 1_000_000) as u128).into_val(e)
                ),
                (Symbol::new(e, "write_timestamp"), written.into_val(e)),
            ];
            let key = Text::from_str(e, name);
            e.as_contract(&Address::from_str(e, STORE), || {
                e.storage().persistent().set(&key, &entry)
            });
        }
    }
}

/// eval/rehearsal/policies.json as the engine's type. The same as in the rehearsal.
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

fn answer(r: Result<Result<door::Outcome, impl std::fmt::Debug>, impl std::fmt::Debug>) -> String {
    match r {
        Ok(Ok(door::Outcome::Done)) => "done".into(),
        Ok(Ok(door::Outcome::Refused(_, why))) => format!("refused: {why:?}"),
        other => format!("{other:?}"),
    }
}

#[test]
fn deployed_lock_on_a_copy_of_mainnet_state() {
    let Ok(file) = std::env::var("MAINNET_COPY") else {
        println!("MAINNET_COPY is not set: no copy of mainnet state, nothing checked. See .github/workflows/mainnet-copy.yml");
        return;
    };
    // The exact file of the deployed lock.
    let record = eval("../deployments/testnet-worst-price.json");
    let record = record["contracts"]["new_lock"]["wasm_sha256"]
        .as_str()
        .unwrap();
    let plain = Env::default();
    let sha = plain
        .crypto()
        .sha256(&Bytes::from_slice(&plain, door::WASM));
    let sha: String = sha.to_array().iter().map(|b| format!("{b:02x}")).collect();
    assert_eq!(
        sha, record,
        "deployments/wasm/firebreak_door_worst_price.wasm is not the deployed lock"
    );

    let mut e = Env::from_ledger_snapshot_file(&file);
    e.set_config(NO_FILES);
    // The code of the copied contracts, if the copy lacks it: MAINNET_CODE holds one <sha256>.wasm for each, read from a public RPC.
    if let Ok(dir) = std::env::var("MAINNET_CODE") {
        for file in std::fs::read_dir(dir).unwrap() {
            let wasm = std::fs::read(file.unwrap().path()).unwrap();
            e.deployer()
                .upload_contract_wasm(Bytes::from_slice(&e, &wasm));
        }
    }
    e.mock_all_auths();
    e.cost_estimate().budget().reset_unlimited();
    let fixed = eval("rehearsal/fixed-v2.1.json");
    let policies = eval("rehearsal/policies.json");
    let at = |v: &Value| Address::from_str(&e, v.as_str().unwrap());
    let c = Copy {
        pool: pool::Client::new(&e, &at(&fixed["pool"])),
        feed: Feed::new(&e, &at(&policies["XLM"]["policy"]["feed"])),
        people: Cell::new(0),
        policies,
        e: e.clone(),
    };
    let (real, round) = c.newest();
    let cfg = c.pool.get_config();
    println!(
        "a copy of mainnet state, read-only, nothing sent: ledger {}, closed at {}, Fixed v2.1 status {}, Reflector's newest round {} s old, prices {real:?}",
        e.ledger().sequence(),
        e.ledger().timestamp(),
        cfg.status,
        e.ledger().timestamp().saturating_sub(round),
    );

    // The lock goes in as docs/DOOR.md says. The owner of the status admin signs, simulated.
    let admin = firebreak_fixtures::status_admin::Client::new(&e, &at(&fixed["status_admin"]));
    let owner = admin.get_owner().unwrap();
    let engine = e.register_at(&c.made_up(), engine::WASM, (&owner, c.made_up()));
    let switch = e.register_at(&c.made_up(), switch::WASM, (&owner, &c.pool.address, REST));
    let lock = e.register_at(&c.made_up(), door::WASM, (&owner, &switch, &engine));
    let (engine, lock) = (
        engine::Client::new(&e, &engine),
        door::Client::new(&e, &lock),
    );
    for (asset, _, _) in ASSETS {
        let p = &c.policies[asset];
        engine.set_policy(&switch, &c.token(asset), &policy(&e, &p["policy"]));
        let d = c.pool.get_reserve(&c.token(asset)).data;
        let ceiling = d.b_supply * d.b_rate / 1_000_000_000_000 / 20; // 5% of the deposits an hour
        let gap = p["max_gap_bps"].as_u64().unwrap() as u32;
        lock.set_rule(&c.token(asset), &ceiling, &gap);
    }
    switch::Client::new(&e, &switch).hand_over(&lock.address, &(e.ledger().sequence() + 1_000));
    lock.install();
    assert!(lock.installed());

    let ask = |list: &[(u32, &str, i128)]| {
        let list = list.iter().map(|(kind, asset, amount)| door::Request {
            request_type: *kind,
            address: c.token(asset),
            amount: *amount,
        });
        let who = c.somebody();
        answer(lock.try_submit(&who, &who, &who, &SVec::from_iter(&e, list)))
    };
    // 10,000 XLM as collateral, 100 USDC borrowed; or the other way round.
    let honest = |collateral: &str| {
        let other = if collateral == "USDC" { "XLM" } else { "USDC" };
        let brings = if collateral == "USDC" {
            2_000 * UNIT
        } else {
            10_000 * UNIT
        };
        let takes = if other == "USDC" {
            100 * UNIT
        } else {
            1_000 * UNIT
        };
        ask(&[
            (SUPPLY_COLLATERAL, collateral, brings),
            (BORROW, other, takes),
        ])
    };

    let first = honest("XLM");
    println!("honest loan at the real prices of the copy: {first}");
    assert_eq!(first, "done", "an honest loan at real prices did not pass");

    for asset in ["XLM", "USDC"] {
        // Reflector shows the asset 20% too high; RedStone stays at the real price.
        let mut shown = real;
        shown[place(asset)] = real[place(asset)] * 120 / 100;
        c.next(shown, real);
        let other = if asset == "USDC" { "XLM" } else { "USDC" };
        let brings = 1_000 * UNIT;
        // What the false price would let somebody borrow, a little under the pool's own limit.
        let takes = brings * shown[place(asset)] / real[place(other)] * 70 / 100;
        let lie = ask(&[(SUPPLY_COLLATERAL, asset, brings), (BORROW, other, takes)]);
        println!("false {asset} price, 20% too high, the second source not moved: {lie}");
        assert!(
            lie.starts_with("refused"),
            "a false {asset} price was not refused: {lie}"
        );
        // Two true rounds, and the honest loan passes again.
        c.next(real, real);
        c.next(real, real);
        let again = honest(asset);
        println!("honest loan after two true rounds: {again}");
        assert_eq!(again, "done");
    }

    // XLM really rises by 20%, and the second source says so too: the honest loan isn't stopped.
    let mut moved = real;
    moved[0] = real[0] * 120 / 100;
    c.next(moved, moved);
    let confirmed = honest("XLM");
    println!("XLM 20% higher, confirmed by the second source, honest loan: {confirmed}");
    assert_eq!(confirmed, "done");
}
