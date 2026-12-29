//! The exact WASM of the earlier lock and of lock v3 on a copy of mainnet state, read-only, nothing sent.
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
//! All of it runs twice, each on a fresh ledger from the same copy: with the earlier lock above and with
//! lock v3, deployments/wasm/firebreak_door_v3.wasm (SHA-256 5b65c0b3, deployments/testnet-lock-v3.json). Both must pass.
//! Then the cases that v3 was made for, as in contracts/firebreak-door/src/test/worst.rs and blend.rs:
//! - collateral that leaves while a debt stays: an honest withdrawal passes, and one that only a false price on
//!   both sources would cover is refused by the worst-price rule;
//! - a liquidation fill alone at a real fall that the second source confirms passes.
//!
//! Fixed v2.1's admin can only set the status, so here the lock stands behind the switch, and two answers are the
//! switch's known limit (docs/SWITCH.md, "What the switch leaves open"), pinned as they are: a withdrawal at a false
//! price on Reflector alone is let out, and a fill alone at a false fall on Reflector alone is let through.
//! A pool whose admin has every right doesn't need the switch; there the lock refuses both (worst.rs, blend.rs).
//!
//! The copy has no account that we may use for these, so the borrowers and the liquidators are made-up accounts
//! inside the test ledger, with small amounts. Those cases are asserted for v3 and only printed for the earlier lock.
//!
//! The borrower and the lock are made up, every signature is simulated, and nothing goes to any network.
//! The pool doesn't use the lock. Without MAINNET_COPY the test says so and passes, so `cargo test` stays offline.
use firebreak_fixtures::{pool, BORROW, SUPPLY_COLLATERAL, UNIT, WITHDRAW_COLLATERAL};
use serde_json::Value;
use soroban_sdk::{
    map,
    testutils::{EnvTestConfig, Ledger as _},
    token::TokenClient,
    vec,
    xdr::{ContractId, Hash, ScAddress},
    Address, Bytes, BytesN, ConversionError, Env, IntoVal, InvokeError, Map, String as Text,
    Symbol, TryIntoVal, Val, Vec as SVec, U256,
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
/// Lock v3. Its interface is the earlier lock's and two more functions, so `door`'s client calls it.
const V3: &[u8] = include_bytes!("../../../deployments/wasm/firebreak_door_v3.wasm");
const FILL_LIQUIDATION: u32 = 6;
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

type Tried = Result<Result<door::Outcome, ConversionError>, Result<door::Error, InvokeError>>;

fn answer(r: Tried) -> String {
    match r {
        Ok(Ok(door::Outcome::Done)) => "done".into(),
        Ok(Ok(door::Outcome::Refused(_, why))) => format!("refused: {why:?}"),
        // v3's worst-price rule, raised in the lock, so the call fails and nothing moves.
        Err(Err(InvokeError::Contract(8))) => "refused: NotCovered (error 8)".into(),
        other => format!("{other:?}"),
    }
}

fn sha256(bytes: &[u8]) -> String {
    let e = Env::default();
    let sha = e.crypto().sha256(&Bytes::from_slice(&e, bytes));
    sha.to_array().iter().map(|b| format!("{b:02x}")).collect()
}

/// One row of the table. `strict`: the answer must start with `want`.
fn note(rows: &mut Vec<(String, String)>, case: &str, got: String, want: &str, strict: bool) {
    println!("{case}: {got}");
    if strict {
        assert!(got.starts_with(want), "{case}: {got}, not {want}");
    }
    rows.push((case.into(), got));
}

#[test]
fn both_locks_on_a_copy_of_mainnet_state() {
    let Ok(file) = std::env::var("MAINNET_COPY") else {
        println!("MAINNET_COPY is not set: no copy of mainnet state, nothing checked. See .github/workflows/mainnet-copy.yml");
        return;
    };
    let locks: [(&str, &[u8], &str, bool); 2] = [
        (
            "earlier lock",
            door::WASM,
            "testnet-worst-price.json",
            false,
        ),
        ("lock v3", V3, "testnet-lock-v3.json", true),
    ];
    let mut tables = Vec::new();
    for (name, wasm, record, v3) in locks {
        // The exact file of the lock on testnet.
        let record = eval(&format!("../deployments/{record}"));
        let want = record["contracts"]["new_lock"]["wasm_sha256"]
            .as_str()
            .unwrap();
        assert_eq!(sha256(wasm), want, "{name}: not the file on testnet");
        if v3 {
            assert_eq!(
                want,
                "5b65c0b38cb6a8053bf00974edab5f1e328bf99f46bbb6b398cb31006fa39142"
            );
        }
        println!("\n---- {name} ({}), on a fresh ledger", &want[..8]);
        let (ledger, rows) = run(&file, wasm, v3);
        tables.push((name, want[..8].to_string(), ledger, rows));
    }
    for (name, sha, ledger, rows) in tables {
        println!("\n{name} ({sha}) on a copy of mainnet state at ledger {ledger}, read-only, nothing sent");
        println!("| case | answer |\n|---|---|");
        for (case, got) in rows {
            println!("| {case} | {got} |");
        }
    }
}

/// The lock with this code goes in on a fresh ledger from the copy, and every case runs.
fn run(file: &str, wasm: &[u8], v3: bool) -> (u32, Vec<(String, String)>) {
    let mut rows = Vec::new();
    let mut e = Env::from_ledger_snapshot_file(file);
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
    let ledger = e.ledger().sequence();
    println!(
        "a copy of mainnet state, read-only, nothing sent: ledger {ledger}, closed at {}, Fixed v2.1 status {}, Reflector's newest round {} s old, prices {real:?}",
        e.ledger().timestamp(),
        cfg.status,
        e.ledger().timestamp().saturating_sub(round),
    );

    // The lock goes in as docs/DOOR.md says. The owner of the status admin signs, simulated.
    let admin = firebreak_fixtures::status_admin::Client::new(&e, &at(&fixed["status_admin"]));
    let owner = admin.get_owner().unwrap();
    let engine = e.register_at(&c.made_up(), engine::WASM, (&owner, c.made_up()));
    let switch = e.register_at(&c.made_up(), switch::WASM, (&owner, &c.pool.address, REST));
    let lock = e.register_at(&c.made_up(), wasm, (&owner, &switch, &engine));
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

    let submit = |who: &Address, list: &[(u32, Address, i128)]| {
        let list = list.iter().map(|(kind, address, amount)| door::Request {
            request_type: *kind,
            address: address.clone(),
            amount: *amount,
        });
        answer(lock.try_submit(who, who, who, &SVec::from_iter(&e, list)))
    };
    let ask = |list: &[(u32, &str, i128)]| {
        let list: Vec<_> = list.iter().map(|(k, a, n)| (*k, c.token(a), *n)).collect();
        submit(&c.somebody(), &list)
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
    note(
        &mut rows,
        "honest loan at the real prices",
        first,
        "done",
        true,
    );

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
        let case = format!("loan at a false {asset} price, 20% too high, second source real");
        note(&mut rows, &case, lie, "refused", true);
        // Two true rounds, and the honest loan passes again.
        c.next(real, real);
        c.next(real, real);
        let again = honest(asset);
        note(
            &mut rows,
            "honest loan after two true rounds",
            again,
            "done",
            true,
        );
    }

    // XLM really rises by 20%, and the second source says so too: the honest loan isn't stopped.
    let mut moved = real;
    moved[0] = real[0] * 120 / 100;
    c.next(moved, moved);
    let confirmed = honest("XLM");
    let case = "honest loan after a real 20% XLM rise the second source confirms";
    note(&mut rows, case, confirmed, "done", true);

    // ---- The cases lock v3 was made for: asserted for v3, printed for the earlier lock.
    // The copy holds no account of ours, so the borrowers and the liquidators below are made up
    // inside the test ledger, with small amounts. 21 true rounds first, so the false rounds above
    // are out of the window that the worst-price rule reads.
    for _ in 0..21 {
        c.next(real, real);
    }
    let (x, u) = (place("XLM"), place("USDC"));
    let (xlm, usdc) = (c.token("XLM"), c.token("USDC"));
    let (rx, ru) = (
        c.pool.get_reserve(&xlm).config,
        c.pool.get_reserve(&usdc).config,
    );
    let (cf, lf) = (rx.c_factor as i128, ru.l_factor as i128);
    // What `tokens` of XLM as collateral let somebody owe in USDC at the real prices, by Blend's factors.
    let limit = |tokens: i128| tokens * real[x] / real[u] * cf / 10_000_000 * lf / 10_000_000;
    let borrower = |share: i128| {
        let who = c.somebody();
        let coll = 10_000 * UNIT;
        let list = [
            (SUPPLY_COLLATERAL, xlm.clone(), coll),
            (BORROW, usdc.clone(), limit(coll) * share / 100),
        ];
        assert_eq!(submit(&who, &list), "done", "a borrower at {share}%");
        who
    };
    // A liquidator with USDC as collateral, so the debt it takes over is covered.
    let liquidator = || {
        let who = c.somebody();
        let list = [(SUPPLY_COLLATERAL, usdc.clone(), 2 * limit(10_000 * UNIT))];
        assert_eq!(submit(&who, &list), "done", "a liquidator");
        who
    };
    let (out, first, second) = (borrower(50), borrower(90), borrower(90));
    let (fills_first, fills_second) = (liquidator(), liquidator());
    let positions = |who: &Address| c.pool.get_positions(who);

    // Collateral that leaves while a debt stays.
    let honest_out = submit(&out, &[(WITHDRAW_COLLATERAL, xlm.clone(), 1_000 * UNIT)]);
    let case = "honest withdrawal of collateral by an account with debt";
    note(&mut rows, case, honest_out, "done", v3);
    let mut shown = real;
    shown[x] = real[x] * 120 / 100;
    c.next(shown, real);
    let lie = submit(&out, &[(WITHDRAW_COLLATERAL, xlm.clone(), 1_000 * UNIT)]);
    // Fixed v2.1's admin can only set the status, so the lock stands behind the switch, and no status stops
    // collateral that leaves: the known limit in docs/SWITCH.md, "What the switch leaves open". Pinned here.
    let case = "withdrawal by an account with debt at a false XLM price, 20% too high, second source real (behind the switch: let out, a known limit)";
    note(&mut rows, case, lie, "done", v3);
    c.next(real, real);
    c.next(real, real);
    // Both sources say 20% too high: the pool would let out what only that price covers.
    c.next(shown, shown);
    let p = positions(&out);
    let (rate, d_rate) = (
        c.pool.get_reserve(&xlm).data.b_rate,
        c.pool.get_reserve(&usdc).data.d_rate,
    );
    let held = p.collateral.get(rx.index).unwrap() * rate / 1_000_000_000_000;
    let owed = p.liabilities.get(ru.index).unwrap() * d_rate / 1_000_000_000_000 + 1;
    // The XLM that covers the debt at the real price; 90% of it is covered only at the false one.
    let needed = owed * real[u] / real[x] * 10_000_000 / cf * 10_000_000 / lf;
    let take = held - needed * 9 / 10;
    let lie = submit(&out, &[(WITHDRAW_COLLATERAL, xlm.clone(), take)]);
    let case =
        "withdrawal by an account with debt that only a false XLM price on both sources covers";
    note(&mut rows, case, lie, "refused", v3);
    c.next(real, real);
    c.next(real, real);

    // A liquidation, and the fill alone, 200 ledgers later, when the whole lot is on offer.
    let fill = |user: &Address, by: &Address| {
        let (bid, lot) = (vec![&e, usdc.clone()], vec![&e, xlm.clone()]);
        let made = (1..=100u32)
            .rev()
            .find(|pct| matches!(c.pool.try_new_auction(&0, user, &bid, &lot, pct), Ok(Ok(_))));
        assert!(made.is_some(), "the pool started no liquidation");
        e.ledger().with_mut(|l| l.sequence_number += 200);
        submit(by, &[(FILL_LIQUIDATION, user.clone(), 100)])
    };
    // Reflector says XLM fell by 20%, the second source doesn't.
    let mut fell = real;
    fell[x] = real[x] * 80 / 100;
    c.next(fell, real);
    let lie = fill(&second, &fills_second);
    // The same limit: on ice, Blend lets fills through, so the lock's refusal doesn't hold them. Pinned here.
    let case = "liquidation fill alone at a false 20% XLM fall, second source real (behind the switch: let through, a known limit)";
    note(&mut rows, case, lie, "done", v3);
    c.next(real, real);
    c.next(real, real);
    // XLM really falls by 20%, and the second source says so too.
    c.next(fell, fell);
    let real_fill = fill(&first, &fills_first);
    let case = "liquidation fill alone at a real 20% XLM fall the second source confirms";
    note(&mut rows, case, real_fill, "done", v3);
    (ledger, rows)
}
