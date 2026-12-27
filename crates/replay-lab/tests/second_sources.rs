//! Our policy engine and price door, the same files as on testnet, against the price contracts that
//! run on Stellar's main network: Reflector's feed, RedStone, Chainlink, and the contract that Fixed
//! v2.1 and BLNT Fixed ask for prices. Their code and entries are as they were at one ledger
//! (eval/second-sources/contracts.json). The policies are the ones in eval/second-sources/policies.json.
//!
//! The lending pool here is our own, new and empty, on Blend's pool code. The tokens are stand-ins at
//! the real tokens' addresses, because the price contracts know assets by address. Signatures are mocked.
use firebreak_fixtures::{
    deploy_pool, pool, reserve_config, Backstop, BORROW, SUPPLY_COLLATERAL, UNIT,
};
use serde_json::Value;
use soroban_sdk::{
    map,
    testutils::{
        Address as _, EnvTestConfig, HostError, Ledger as _, SnapshotSource, SnapshotSourceInput,
    },
    token::{StellarAssetClient, TokenClient},
    vec,
    xdr::{LedgerEntry, LedgerEntryData, LedgerEntryExt, LedgerKey, Limits, ReadXdr},
    Address, Bytes, BytesN, Env, IntoVal, Map, String as Text, Symbol, Val, Vec as SVec,
};
use std::rc::Rc;
use thin_market_oracle::{Asset as Name, PriceData, ThinMarketOracleClient as Feed};

mod engine {
    soroban_sdk::contractimport!(file = "../../deployments/wasm/firebreak_policy.wasm");
}
#[allow(clippy::too_many_arguments)] // generated
mod door {
    soroban_sdk::contractimport!(file = "../../deployments/wasm/firebreak_door.wasm");
}
use door::{Outcome, Why};

const TOKEN: &[u8] = include_bytes!("../../../deployments/wasm/token.wasm");
const ASSETS: [&str; 3] = ["XLM", "USDC", "EURC"];
/// Their places on Reflector's feed of exchange prices.
const PLACES: [usize; 3] = [13, 5, 15];
/// What Fixed v2.1 and BLNT Fixed ask for prices.
const ORACLE: &str = "CCVTVW2CVA7JLH4ROQGP3CU4T3EXVCK66AZGSM4MUQPXAI4QHCZPOATS";
const REDSTONE: usize = 0;
const CHAINLINK: usize = 1;
const ROUND: u64 = 300;

fn json(file: &str) -> Value {
    let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/../../eval/second-sources/");
    serde_json::from_str(&std::fs::read_to_string(format!("{dir}{file}")).unwrap()).unwrap()
}

/// The copied entries. What isn't among them doesn't exist.
struct Copied(Vec<(LedgerKey, LedgerEntry, Option<u32>)>);

impl SnapshotSource for Copied {
    fn get(
        &self,
        key: &Rc<LedgerKey>,
    ) -> Result<Option<(Rc<LedgerEntry>, Option<u32>)>, HostError> {
        let hit = self.0.iter().find(|(k, _, _)| *k == **key);
        Ok(hit.map(|(_, entry, until)| (Rc::new(entry.clone()), *until)))
    }
}

/// The main network's price contracts at the ledger they were copied, down to the second.
fn mainnet(copy: &Value) -> Env {
    let number = |v: &Value| v.as_u64().unwrap() as u32;
    let entries = copy["entries"].as_array().unwrap().iter().map(|e| {
        let entry = LedgerEntry {
            last_modified_ledger_seq: number(&e["lastModifiedLedgerSeq"]),
            data: LedgerEntryData::from_xdr_base64(e["xdr"].as_str().unwrap(), Limits::none())
                .unwrap(),
            ext: LedgerEntryExt::V0,
        };
        let until = number(&e["liveUntilLedgerSeq"]);
        (entry.to_key(), entry, Some(until))
    });
    let mut e = Env::from_ledger_snapshot(SnapshotSourceInput {
        source: Rc::new(Copied(entries.collect())),
        ledger_info: None,
        snapshot: None,
    });
    e.set_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    e.ledger().with_mut(|l| {
        l.sequence_number = number(&copy["ledger"]);
        l.timestamp = copy["closed_at"].as_u64().unwrap();
        l.min_persistent_entry_ttl = 1_000_000;
        l.min_temp_entry_ttl = 1_000_000;
        l.max_entry_ttl = 3_110_400;
    });
    e.mock_all_auths();
    e.cost_estimate().budget().reset_unlimited();
    e
}

struct T {
    e: Env,
    policies: Value,
    feed: Feed<'static>,
    oracle: Feed<'static>,
    engine: engine::Client<'static>,
    door: door::Client<'static>,
    pool: pool::Client<'static>,
    owner: Address,
}

impl T {
    /// A pool with the door, and for each asset the proposed policy with only these second sources.
    fn new(sources: &[usize]) -> T {
        let e = mainnet(&json("contracts.json"));
        let policies = json("policies.json");
        let at = |s: &str| Address::from_str(&e, s);
        let feed = Feed::new(&e, &at(policies["XLM"]["policy"]["feed"].as_str().unwrap()));
        let oracle = Feed::new(&e, &at(ORACLE));

        let (admin, owner, lender) = (
            Address::generate(&e),
            Address::generate(&e),
            Address::generate(&e),
        );
        let backstop = e.register(Backstop, ());
        let blnd = Address::generate(&e);
        let pool_id = deploy_pool(&e, &admin, &oracle.address, &backstop, &blnd);
        let p = pool::Client::new(&e, &pool_id);
        let engine_id = e.register(engine::WASM, (&owner, Address::generate(&e)));
        let engine = engine::Client::new(&e, &engine_id);
        let door_id = e.register(door::WASM, (&owner, &pool_id, &engine_id));
        let door = door::Client::new(&e, &door_id);
        for (i, asset) in ASSETS.into_iter().enumerate() {
            let rule = &policies[asset];
            let token = e.register_at(&at(rule["token"].as_str().unwrap()), TOKEN, ());
            let name = Text::from_str(&e, asset);
            e.invoke_contract::<()>(
                &token,
                &Symbol::new(&e, "initialize"),
                vec![
                    &e,
                    admin.into_val(&e),
                    7u32.into_val(&e),
                    name.into_val(&e),
                    name.into_val(&e),
                ],
            );
            // The factors that both pools use.
            let factor = if asset == "XLM" { 7_500_000 } else { 9_500_000 };
            let cfg = pool::ReserveConfig {
                c_factor: factor,
                l_factor: factor,
                ..reserve_config(i as u32)
            };
            p.queue_set_reserve(&token, &cfg);
            p.set_reserve(&token);
            StellarAssetClient::new(&e, &token).mint(&lender, &(1_000_000 * UNIT));
            engine.set_policy(&pool_id, &token, &policy(&e, &rule["policy"], sources));
            let gap = rule["max_gap_bps"].as_u64().unwrap() as u32;
            door.set_rule(&token, &(1_000_000 * UNIT), &gap);
        }
        p.set_status(&3);
        assert_eq!(p.update_status(), 1);
        p.propose_admin(&door_id);
        door.install();
        let t = T {
            policies,
            feed,
            oracle,
            engine,
            door,
            pool: p,
            owner,
            e,
        };
        for asset in ASSETS {
            let deposit = t.request(0, asset, 1_000_000);
            t.pool
                .submit(&lender, &lender, &lender, &vec![&t.e, deposit]);
        }
        t
    }

    fn token(&self, asset: &str) -> Address {
        Address::from_str(&self.e, self.policies[asset]["token"].as_str().unwrap())
    }

    fn check(&self, asset: &str) -> engine::Check {
        self.engine.check(&self.pool.address, &self.token(asset))
    }

    /// The feed's newest round.
    fn newest(&self, asset: &str) -> PriceData {
        let name = Name::Other(Symbol::new(&self.e, asset));
        self.feed.lastprice(&name).unwrap()
    }

    /// What our pool would count with, from the price contract that both real pools ask.
    fn pool_price(&self, asset: &str) -> i128 {
        let name = Name::Stellar(self.token(asset));
        self.oracle.lastprice(&name).unwrap().price
    }

    /// The feed's next round. Prices are in percent of `real`.
    fn round(&self, real: &[i128; 3], percent: [i128; 3]) {
        let prices = std::array::from_fn(|i| real[i] * percent[i] / 100);
        self.publish(self.newest("XLM").timestamp + ROUND, prices);
    }

    /// A round at `ts`, through the feed's own `set_price`, 20 seconds before anybody reads it.
    fn publish(&self, ts: u64, price: [i128; 3]) {
        let e = &self.e;
        self.wait_until(ts + 20);
        let mut order = [0, 1, 2];
        order.sort_by_key(|i| PLACES[*i]);
        let mut mask = [0u8; 32];
        PLACES.iter().for_each(|p| mask[p / 8] |= 1 << (p % 8));
        let prices = order.map(|i| price[i]);
        let update = map![
            e,
            (Symbol::new(e, "mask"), Bytes::from_array(e, &mask).to_val()),
            (
                Symbol::new(e, "prices"),
                SVec::from_array(e, prices).to_val()
            ),
        ];
        let args = vec![e, update.to_val(), (ts * 1000).into_val(e)];
        e.invoke_contract::<()>(&self.feed.address, &Symbol::new(e, "set_price"), args);
        for asset in ASSETS {
            assert_eq!(self.newest(asset).timestamp, ts);
        }
    }

    /// Time passes and no price moves: up to twenty rounds, the newest just before `end`.
    fn quiet_until(&self, end: u64) {
        let real = self.real();
        let recent = (end - 20 * ROUND) / ROUND * ROUND;
        let mut ts = self.newest("XLM").timestamp.max(recent) + ROUND;
        while ts + 20 <= end {
            self.publish(ts, real);
            ts += ROUND;
        }
        self.wait_until(end);
    }

    /// The last second at which the source's newest price still counts.
    fn counts_until(&self, asset: &str, source: usize) -> u64 {
        let e = &self.e;
        let r = &self.policy_json(asset)["refs"][source];
        let to = |s: &Value| Address::from_str(e, s.as_str().unwrap());
        let price: Map<Symbol, Val> = if source == REDSTONE {
            let name = Name::Stellar(self.token(asset)).into_val(e);
            let at = to(&r["source"]["Sep40"][0]);
            e.invoke_contract(&at, &Symbol::new(e, "lastprice"), vec![e, name])
        } else {
            let (at, id) = (&r["source"]["Chainlink"][0], &r["source"]["Chainlink"][1]);
            let args = vec![
                e,
                bytes32(e, id.as_str().unwrap()).to_val(),
                18u32.into_val(e),
            ];
            e.invoke_contract(&to(at), &Symbol::new(e, "latest_round"), args)
        };
        let written: u64 = price.get(Symbol::new(e, "timestamp")).unwrap().into_val(e);
        written + r["max_age"].as_u64().unwrap()
    }

    fn policy_json(&self, asset: &str) -> &Value {
        &self.policies[asset]["policy"]
    }

    fn wait_until(&self, ts: u64) {
        assert!(ts >= self.e.ledger().timestamp());
        self.e.ledger().with_mut(|l| l.timestamp = ts);
    }

    fn real(&self) -> [i128; 3] {
        ASSETS.map(|a| self.newest(a).price)
    }

    fn request(&self, kind: u32, asset: &str, tokens: i128) -> pool::Request {
        pool::Request {
            request_type: kind,
            address: self.token(asset),
            amount: tokens * UNIT,
        }
    }

    /// Somebody new brings 10,000 XLM as collateral and borrows 100 USDC and 50 EURC.
    fn loan(&self) -> [pool::Request; 3] {
        [
            self.request(SUPPLY_COLLATERAL, "XLM", 10_000),
            self.request(BORROW, "USDC", 100),
            self.request(BORROW, "EURC", 50),
        ]
    }

    fn somebody(&self) -> Address {
        let who = Address::generate(&self.e);
        StellarAssetClient::new(&self.e, &self.token("XLM")).mint(&who, &(10_000 * UNIT));
        who
    }

    fn borrow(&self) -> (Outcome, Address) {
        let who = self.somebody();
        let list = self.loan().map(|r| door::Request {
            address: r.address,
            amount: r.amount,
            request_type: r.request_type,
        });
        let list = SVec::from_array(&self.e, list);
        (self.door.submit(&who, &who, &who, &list), who)
    }

    fn through_the_door(&self) -> Outcome {
        let (answer, who) = self.borrow();
        let usdc = TokenClient::new(&self.e, &self.token("USDC")).balance(&who);
        let lent = if answer == Outcome::Done {
            100 * UNIT
        } else {
            0
        };
        assert_eq!(usdc, lent);
        answer
    }

    fn straight_to_the_pool(&self) -> bool {
        let who = self.somebody();
        let list = SVec::from_array(&self.e, self.loan());
        self.pool.try_submit(&who, &who, &who, &list).is_ok()
    }

    fn refused(&self, asset: &str, why: Why) -> Outcome {
        Outcome::Refused(self.token(asset), why)
    }
}

fn policy(e: &Env, p: &Value, sources: &[usize]) -> engine::Policy {
    let n = |k: &str| p[k].as_u64().unwrap() as u32;
    let text = |v: &Value| v.as_str().unwrap().to_owned();
    let at = |v: &Value| Address::from_str(e, &text(v));
    let refs = sources.iter().map(|i| {
        let (r, source) = (&p["refs"][*i], &p["refs"][*i]["source"]);
        let source = if *i == REDSTONE {
            let s = &source["Sep40"];
            engine::RefSource::Sep40(at(&s[0]), engine::Asset::Stellar(at(&s[1]["Stellar"])))
        } else {
            let s = &source["Chainlink"];
            engine::RefSource::Chainlink(at(&s[0]), bytes32(e, &text(&s[1])))
        };
        engine::RefCfg {
            source,
            max_age: r["max_age"].as_u64().unwrap(),
        }
    });
    engine::Policy {
        feed: at(&p["feed"]),
        feed_asset: engine::Asset::Other(Symbol::new(e, &text(&p["feed_asset"]["Other"]))),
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

fn bytes32(e: &Env, hex: &str) -> BytesN<32> {
    let byte = |i: usize| u8::from_str_radix(&hex[2 * i..2 * i + 2], 16).unwrap();
    BytesN::from_array(e, &std::array::from_fn(byte))
}

const CHOICES: [&[usize]; 3] = [&[REDSTONE], &[CHAINLINK], &[REDSTONE, CHAINLINK]];

#[test]
fn the_copied_code_is_what_its_hash_says() {
    let copy = json("contracts.json");
    let e = mainnet(&copy);
    let mut code = std::collections::BTreeSet::new();
    for entry in copy["entries"].as_array().unwrap() {
        let xdr = entry["xdr"].as_str().unwrap();
        if let LedgerEntryData::ContractCode(c) =
            LedgerEntryData::from_xdr_base64(xdr, Limits::none()).unwrap()
        {
            let hash = e
                .crypto()
                .sha256(&Bytes::from_slice(&e, &c.code))
                .to_array();
            assert_eq!(hash, c.hash.0);
            code.insert(hash.iter().map(|b| format!("{b:02x}")).collect::<String>());
        }
    }
    let listed = copy["code_sha256"].as_object().unwrap().values();
    assert_eq!(code, listed.map(|h| h.as_str().unwrap().into()).collect());
}

#[test]
fn the_real_prices_pass_with_each_source_alone_and_with_both() {
    for sources in CHOICES {
        let t = T::new(sources);
        for asset in ASSETS {
            let c = t.check(asset);
            println!(
                "{asset} with {sources:?}: feed {}, median {} bps off, second price {} bps off",
                c.current, c.dev_bps, c.ref_dev_bps
            );
            assert_eq!((c.tripped, c.reason), (false, 0));
            assert_eq!(c.refs_used as usize, sources.len());
            assert_eq!(c.current, t.newest(asset).price);
            // The pools' own price is the same round, at 7 decimals.
            assert_eq!(t.pool_price(asset), c.current / UNIT);
        }
        assert_eq!(t.through_the_door(), Outcome::Done);
        assert!(!t.straight_to_the_pool());
    }
}

#[test]
fn a_feed_price_that_is_20_percent_off_is_refused() {
    for sources in CHOICES {
        for (i, asset) in ASSETS.into_iter().enumerate() {
            // The pools' price contract takes a step of 20% at most for USDC and EURC.
            for percent in [81, 119] {
                let t = T::new(sources);
                let real = t.real();
                let mut wrong = [100; 3];
                wrong[i] = percent;
                t.round(&real, wrong);
                for (k, other) in ASSETS.into_iter().enumerate() {
                    assert_eq!(t.check(other).tripped, k == i, "{asset} {percent}% {other}");
                }
                // The pool would have used the wrong price.
                assert_eq!(t.pool_price(asset), real[i] * percent / 100 / UNIT);
                assert_eq!(t.through_the_door(), t.refused(asset, Why::Abnormal));
                // Without the door the same pool lends at it.
                t.door.give_back(&t.owner);
                assert!(t.straight_to_the_pool());
            }
        }
    }
}

#[test]
fn the_door_lends_again_when_the_price_is_back() {
    let t = T::new(&[REDSTONE, CHAINLINK]);
    let real = t.real();
    t.round(&real, [119, 100, 100]);
    assert_eq!(t.through_the_door(), t.refused("XLM", Why::Abnormal));
    t.round(&real, [100; 3]);
    assert_eq!(t.through_the_door(), Outcome::Done);
}

/// The feed goes on, and the second source writes nothing new.
#[test]
fn a_second_source_that_is_too_old_counts_for_nothing() {
    for source in [REDSTONE, CHAINLINK] {
        for asset in ASSETS {
            let t = T::new(&[source]);
            let until = t.counts_until(asset, source);
            t.quiet_until(until);
            let c = t.check(asset);
            assert_eq!((c.tripped, c.reason, c.refs_used), (false, 0, 1), "{asset}");
            t.wait_until(until + 1);
            let c = t.check(asset);
            // XLM's policy requires a second price. For the others the door does, not the engine.
            let reason = if asset == "XLM" { 7 } else { 0 };
            assert_eq!((c.tripped, c.reason, c.refs_used), (false, reason, 0));
            let answer = t.through_the_door();
            assert!(matches!(answer, Outcome::Refused(_, Why::NoSecondSource)));
        }
    }
}

#[test]
fn chainlink_keeps_the_door_open_when_redstone_goes_silent() {
    let t = T::new(&[REDSTONE, CHAINLINK]);
    t.quiet_until(t.counts_until("XLM", REDSTONE) + 1);
    assert_eq!(t.check("XLM").refs_used, 1);
    assert_eq!(t.through_the_door(), Outcome::Done);
}

/// Three assets, the most that these pools have.
#[test]
fn the_dearest_loan_fits_into_a_transaction() {
    for sources in CHOICES {
        let t = T::new(sources);
        let (answer, _) = t.borrow();
        let r = t.e.cost_estimate().resources();
        let entries = r.disk_read_entries + r.memory_read_entries + r.write_entries;
        println!("one loan with {sources:?}: {entries} ledger entries, {r:?}");
        assert_eq!(answer, Outcome::Done);
        // Half of mainnet's limits, read on 27 December 2026.
        assert!(r.instructions < 200_000_000 && r.mem_bytes < 20_971_520);
        assert!(entries < 200 && r.disk_read_entries < 100 && r.write_entries < 100);
    }
}
