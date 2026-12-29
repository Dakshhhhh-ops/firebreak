//! Our policy engine and price door, the same files as on testnet, against the price contracts that
//! run on Stellar's main network: Reflector's two feeds, RedStone, Chainlink, the contract that Fixed
//! v2.1 and BLNT Fixed ask for prices, and the feed that the issuer of USTRY writes. Their code and
//! entries are as they were at one ledger (eval/second-sources/contracts.json). The policies are in
//! policies.json and ustry.json next to it.
//!
//! The lending pools here are our own, new and empty, on Blend's pool code. The tokens are stand-ins at
//! the real tokens' addresses, because the price contracts know assets by address. Signatures are mocked.
use firebreak_backfill::{blend, data, load};
use firebreak_core::Round;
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
    Address, Bytes, BytesN, ConversionError, Env, IntoVal, InvokeError, Map, String as Text,
    Symbol, Val, Vec as SVec, U256,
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
#[path = "second_sources/any_app.rs"]
mod any_app;
#[path = "second_sources/memory_feed.rs"]
mod memory_feed;

const TOKEN: &[u8] = include_bytes!("../../../deployments/wasm/token.wasm");
const ASSETS: [&str; 3] = ["XLM", "USDC", "EURC"];
/// The second prices in the order of the policies. The further one is Chainlink, and for USTRY its issuer.
const REDSTONE: usize = 0;
const FURTHER: usize = 1;
/// Where RedStone's contract keeps its prices.
const STORE: &str = "CA526Y2NQWGWVVQ7RFFPGAZMU66PSYJ3UC2MTVAV4ZU7OM5BOPHDXUSG";
const ROUND: u64 = 300;
/// What a lender leaves in the pool, of each asset.
const DEPOSIT: i128 = 1_000_000 * UNIT;

/// A pool to build.
struct Kind {
    policies: &'static str,
    /// What the pool asks for prices.
    oracle: &'static str,
    /// The collateral first, with their places on Reflector's feed.
    assets: &'static [(&'static str, Option<usize>)],
}

/// Fixed v2.1 and BLNT Fixed.
const BOTH_POOLS: Kind = Kind {
    policies: "policies.json",
    oracle: "CCVTVW2CVA7JLH4ROQGP3CU4T3EXVCK66AZGSM4MUQPXAI4QHCZPOATS",
    assets: &[("XLM", Some(13)), ("USDC", Some(5)), ("EURC", Some(15))],
};
/// A pool for the token whose price was false in February 2026, on the feed where it was false. That
/// feed counts in USDC, so USDC has no place there.
const FEBRUARY: Kind = Kind {
    policies: "ustry.json",
    oracle: "CALI2BYU2JE6WVRUFYTS6MSBNEHGJ35P4AVCZYF3B6QOE3QKOB2PLE6M",
    assets: &[("USTRY", Some(13)), ("USDC", None)],
};

/// What counts of an asset's price, as collateral and as debt: Fixed v2.1's and BLNT Fixed's numbers, and
/// for USTRY what the pool of February needed at least.
fn factor(asset: &str) -> u32 {
    match asset {
        "XLM" => 7_500_000,
        "USTRY" => 9_000_000,
        _ => 9_500_000,
    }
}

/// Collateral, and what is borrowed of the pool's other assets. In the tokens' smallest units.
type Loan = (i128, Vec<i128>);
type Answer = Result<Result<Outcome, ConversionError>, Result<door::Error, InvokeError>>;
const DONE: Answer = Ok(Ok(Outcome::Done));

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

/// A token of ours at the real one's address.
fn stand_in(e: &Env, rule: &Value, asset: &str, admin: &Address) -> Address {
    let at = Address::from_str(e, rule["token"].as_str().unwrap());
    let token = e.register_at(&at, TOKEN, ());
    let name = Text::from_str(e, asset);
    e.invoke_contract::<()>(
        &token,
        &Symbol::new(e, "initialize"),
        vec![
            e,
            admin.into_val(e),
            7u32.into_val(e),
            name.into_val(e),
            name.into_val(e),
        ],
    );
    token
}

/// A round on a feed of Reflector, through its own `set_price`: places and their prices, in order.
fn set_price(e: &Env, feed: &Address, ts: u64, new: &[(usize, i128)]) {
    let mut mask = [0u8; 32];
    for (at, _) in new {
        mask[at / 8] |= 1 << (at % 8);
    }
    let prices = SVec::from_iter(e, new.iter().map(|(_, price)| *price));
    let update = map![
        e,
        (Symbol::new(e, "mask"), Bytes::from_array(e, &mask).to_val()),
        (Symbol::new(e, "prices"), prices.to_val()),
    ];
    let args = vec![e, update.to_val(), (ts * 1000).into_val(e)];
    e.invoke_contract::<()>(feed, &Symbol::new(e, "set_price"), args);
}

/// A new price at RedStone, put where its contract keeps it. For real that takes three of its signers.
/// `name` is RedStone's for the asset, and `price` has the feed's 14 decimals.
fn redstone_writes(e: &Env, name: &str, price: i128) {
    let now = e.ledger().timestamp() * 1000;
    let price = U256::from_u128(e, price as u128 / 1_000_000);
    let entry: Map<Symbol, Val> = map![
        e,
        (Symbol::new(e, "package_timestamp"), now.into_val(e)),
        (Symbol::new(e, "price"), price.into_val(e)),
        (Symbol::new(e, "write_timestamp"), now.into_val(e)),
    ];
    let set = || {
        e.storage()
            .persistent()
            .set(&Text::from_str(e, name), &entry)
    };
    e.as_contract(&Address::from_str(e, STORE), set);
}

struct T {
    e: Env,
    kind: &'static Kind,
    policies: Value,
    feed: Feed<'static>,
    oracle: Feed<'static>,
    engine: engine::Client<'static>,
    door: door::Client<'static>,
    pool: pool::Client<'static>,
    /// The same pool without the door.
    open: pool::Client<'static>,
}

impl T {
    /// A pool with the door and one without. For each asset the proposed policy with only these second sources.
    fn new(kind: &'static Kind, sources: &[usize]) -> T {
        let e = mainnet(&json("contracts.json"));
        let policies = json(kind.policies);
        let at = |s: &str| Address::from_str(&e, s);
        let feed = &policies[kind.assets[0].0]["policy"]["feed"];
        let feed = Feed::new(&e, &at(feed.as_str().unwrap()));
        let oracle = Feed::new(&e, &at(kind.oracle));

        let [admin, owner, lender, blnd] = std::array::from_fn(|_| Address::generate(&e));
        let backstop = e.register(Backstop, ());
        let [guarded, open] = std::array::from_fn(|_| {
            let id = deploy_pool(&e, &admin, &oracle.address, &backstop, &blnd);
            pool::Client::new(&e, &id)
        });
        let engine_id = e.register(engine::WASM, (&owner, Address::generate(&e)));
        let engine = engine::Client::new(&e, &engine_id);
        let door_id = e.register(door::WASM, (&owner, &guarded.address, &engine_id));
        let door = door::Client::new(&e, &door_id);
        for (i, (asset, _)) in kind.assets.iter().enumerate() {
            let rule = &policies[*asset];
            let token = stand_in(&e, rule, asset, &admin);
            let cfg = pool::ReserveConfig {
                c_factor: factor(asset),
                l_factor: factor(asset),
                ..reserve_config(i as u32)
            };
            for p in [&guarded, &open] {
                p.queue_set_reserve(&token, &cfg);
                p.set_reserve(&token);
            }
            StellarAssetClient::new(&e, &token).mint(&lender, &(2 * DEPOSIT));
            let policy = policy(&e, &rule["policy"], sources);
            engine.set_policy(&guarded.address, &token, &policy);
            let gap = rule["max_gap_bps"].as_u64().unwrap() as u32;
            door.set_rule(&token, &DEPOSIT, &gap);
        }
        for p in [&guarded, &open] {
            p.set_status(&3);
            assert_eq!(p.update_status(), 1);
        }
        guarded.propose_admin(&door_id);
        door.install();
        let t = T {
            kind,
            policies,
            feed,
            oracle,
            engine,
            door,
            pool: guarded,
            open,
            e,
        };
        for (asset, _) in kind.assets {
            let deposit = vec![&t.e, t.request(0, asset, DEPOSIT)];
            t.pool.submit(&lender, &lender, &lender, &deposit);
            t.open.submit(&lender, &lender, &lender, &deposit);
        }
        t
    }

    fn token(&self, asset: &str) -> Address {
        Address::from_str(&self.e, self.policies[asset]["token"].as_str().unwrap())
    }

    fn check(&self, asset: &str) -> engine::Check {
        self.engine.check(&self.pool.address, &self.token(asset))
    }

    fn now(&self) -> u64 {
        self.e.ledger().timestamp()
    }

    /// The feed's newest round.
    fn newest(&self, asset: &str) -> PriceData {
        let name = match self.policies[asset]["policy"]["feed_asset"]["Other"].as_str() {
            Some(symbol) => Name::Other(Symbol::new(&self.e, symbol)),
            None => Name::Stellar(self.token(asset)),
        };
        self.feed.lastprice(&name).unwrap()
    }

    fn real(&self) -> Vec<i128> {
        let assets = self.kind.assets.iter();
        assets.map(|(asset, _)| self.newest(asset).price).collect()
    }

    /// What our pools count with, at the feed's 14 decimals.
    fn pool_price(&self, asset: &str) -> i128 {
        let price = self.oracle.lastprice(&Name::Stellar(self.token(asset)));
        price.unwrap().price * 10i128.pow(14 - self.oracle.decimals())
    }

    /// The feed's next round, 20 seconds before anybody reads it.
    fn next(&self, price: &[i128]) {
        let ts = self.newest("USDC").timestamp + ROUND;
        self.publish(ts, ts + 20, price);
    }

    /// A round at `ts`, through the feed's own `set_price`, in the ledger that closes at `closed`.
    fn publish(&self, ts: u64, closed: u64, price: &[i128]) {
        let e = &self.e;
        self.wait_until(closed);
        let places = self.kind.assets.iter().map(|(_, place)| *place);
        let new = places
            .zip(price)
            .filter_map(|(at, price)| Some((at?, *price)));
        let mut new: Vec<_> = new.collect();
        new.sort();
        set_price(e, &self.feed.address, ts, &new);
        for (asset, _) in self.kind.assets {
            assert_eq!(self.newest(asset).timestamp, ts);
        }
    }

    /// Time passes and no price moves: up to twenty rounds, the newest just before `end`.
    fn quiet_until(&self, end: u64) {
        let price = self.real();
        let recent = (end - 20 * ROUND) / ROUND * ROUND;
        let mut ts = self.newest("USDC").timestamp.max(recent) + ROUND;
        while ts + 20 <= end {
            self.publish(ts, ts + 20, &price);
            ts += ROUND;
        }
        self.wait_until(end);
    }

    /// The last second at which the source's newest price still counts.
    fn counts_until(&self, asset: &str, source: usize) -> u64 {
        let e = &self.e;
        let r = &self.policies[asset]["policy"]["refs"][source];
        let price: Map<Symbol, Val> = match ref_source(e, &r["source"]) {
            engine::RefSource::Sep40(at, name) => {
                let args = vec![e, name.into_val(e)];
                e.invoke_contract(&at, &Symbol::new(e, "lastprice"), args)
            }
            engine::RefSource::Chainlink(at, id) => {
                let args = vec![e, id.into_val(e), 18u32.into_val(e)];
                e.invoke_contract(&at, &Symbol::new(e, "latest_round"), args)
            }
        };
        let written: u64 = price.get(Symbol::new(e, "timestamp")).unwrap().into_val(e);
        written + r["max_age"].as_u64().unwrap()
    }

    /// A new price at RedStone.
    fn redstone_says(&self, asset: &str, price: i128) {
        redstone_writes(&self.e, asset, price);
        assert!(self.counts_until(asset, REDSTONE) > self.now());
    }

    /// A round on the feed of USTRY's issuer, through its own `set_price`. Its two other tokens get no price.
    fn issuer_says(&self, ts: u64, price: i128) {
        let e = &self.e;
        let feed = &self.policies["USTRY"]["policy"]["refs"][FURTHER]["source"]["Sep40"][0];
        let feed = Address::from_str(e, feed.as_str().unwrap());
        let prices = SVec::from_array(e, [price, 0, 0]).to_val();
        let args = vec![e, prices, (ts * 1000).into_val(e)];
        e.invoke_contract::<()>(&feed, &Symbol::new(e, "set_price"), args);
        assert!(self.counts_until("USTRY", FURTHER) > self.now());
    }

    fn wait_until(&self, ts: u64) {
        assert!(ts >= self.now());
        self.e.ledger().with_mut(|l| l.timestamp = ts);
    }

    fn request(&self, kind: u32, asset: &str, amount: i128) -> pool::Request {
        pool::Request {
            request_type: kind,
            address: self.token(asset),
            amount,
        }
    }

    /// Well covered at the real price.
    fn honest(&self) -> Loan {
        (10_000 * UNIT, std::vec![100 * UNIT, 50 * UNIT])
    }

    /// So much USDC against collateral that is really worth 1% less. Who gets that never comes back.
    fn too_much(&self, real: &[i128], usdc: i128) -> Loan {
        (usdc * real[1] / real[0] * 100 / 101, std::vec![usdc])
    }

    /// Somebody new, and what they send.
    fn asks(&self, (brings, borrows): &Loan) -> (Address, Vec<pool::Request>) {
        let (collateral, others) = (self.kind.assets[0].0, &self.kind.assets[1..]);
        let who = Address::generate(&self.e);
        StellarAssetClient::new(&self.e, &self.token(collateral)).mint(&who, brings);
        let mut list = std::vec![self.request(SUPPLY_COLLATERAL, collateral, *brings)];
        let borrows = others.iter().zip(borrows);
        list.extend(borrows.map(|((asset, _), amount)| self.request(BORROW, asset, *amount)));
        (who, list)
    }

    fn through_the_door(&self, loan: &Loan) -> Answer {
        let (who, list) = self.asks(loan);
        let list = list.into_iter().map(|r| door::Request {
            address: r.address,
            amount: r.amount,
            request_type: r.request_type,
        });
        let list = SVec::from_iter(&self.e, list);
        let answer = self.door.try_submit(&who, &who, &who, &list);
        let usdc = TokenClient::new(&self.e, &self.token("USDC")).balance(&who);
        assert_eq!(usdc, if answer == DONE { loan.1[0] } else { 0 });
        answer
    }

    fn straight_to(&self, pool: &pool::Client, loan: &Loan) -> bool {
        let (who, list) = self.asks(loan);
        let list = SVec::from_iter(&self.e, list);
        pool.try_submit(&who, &who, &who, &list).is_ok()
    }

    fn refused(&self, asset: &str, why: Why) -> Answer {
        Ok(Ok(Outcome::Refused(self.token(asset), why)))
    }
}

fn percent(real: &[i128], percent: [i128; 3]) -> Vec<i128> {
    real.iter().zip(percent).map(|(r, p)| r * p / 100).collect()
}

fn feed_asset(e: &Env, name: &Value) -> engine::Asset {
    match name["Other"].as_str() {
        Some(symbol) => engine::Asset::Other(Symbol::new(e, symbol)),
        None => engine::Asset::Stellar(Address::from_str(e, name["Stellar"].as_str().unwrap())),
    }
}

fn ref_source(e: &Env, source: &Value) -> engine::RefSource {
    let at = |s: &Value| Address::from_str(e, s[0].as_str().unwrap());
    let s = &source["Chainlink"];
    match s[1].as_str() {
        Some(id) => engine::RefSource::Chainlink(at(s), bytes32(e, id)),
        None => {
            let s = &source["Sep40"];
            engine::RefSource::Sep40(at(s), feed_asset(e, &s[1]))
        }
    }
}

fn policy(e: &Env, p: &Value, sources: &[usize]) -> engine::Policy {
    let n = |k: &str| p[k].as_u64().unwrap() as u32;
    let refs = sources.iter().map(|i| engine::RefCfg {
        source: ref_source(e, &p["refs"][*i]["source"]),
        max_age: p["refs"][*i]["max_age"].as_u64().unwrap(),
    });
    engine::Policy {
        feed: Address::from_str(e, p["feed"].as_str().unwrap()),
        feed_asset: feed_asset(e, &p["feed_asset"]),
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

const CHOICES: [&[usize]; 3] = [&[REDSTONE], &[FURTHER], &[REDSTONE, FURTHER]];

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
    for kind in [&BOTH_POOLS, &FEBRUARY] {
        for sources in CHOICES {
            let t = T::new(kind, sources);
            for (asset, _) in kind.assets {
                let c = t.check(asset);
                println!(
                    "{asset} with {sources:?}: feed {}, median {} bps off, second price {} bps off",
                    c.current, c.dev_bps, c.ref_dev_bps
                );
                assert_eq!((c.tripped, c.reason), (false, 0));
                assert_eq!(c.refs_used as usize, sources.len());
                assert_eq!(c.current, t.newest(asset).price);
                // The pools' own price is the same round, for Fixed v2.1 and BLNT Fixed at 7 decimals.
                assert!((0..UNIT).contains(&(c.current - t.pool_price(asset))));
            }
            assert_eq!(t.through_the_door(&t.honest()), DONE);
            assert!(!t.straight_to(&t.pool, &t.honest()));
        }
    }
}

#[test]
fn a_feed_price_that_is_20_percent_off_is_refused() {
    for sources in CHOICES {
        for (i, asset) in ASSETS.into_iter().enumerate() {
            // The pools' price contract takes a step of 20% at most for USDC and EURC.
            for off in [81, 119] {
                let t = T::new(&BOTH_POOLS, sources);
                let real = t.real();
                let mut wrong = [100; 3];
                wrong[i] = off;
                let wrong = percent(&real, wrong);
                t.next(&wrong);
                for (k, other) in ASSETS.into_iter().enumerate() {
                    assert_eq!(t.check(other).tripped, k == i, "{asset} {off}% {other}");
                }
                // The pool would have used the wrong price.
                assert_eq!(t.pool_price(asset) / UNIT, wrong[i] / UNIT);
                assert_eq!(
                    t.through_the_door(&t.honest()),
                    t.refused(asset, Why::Abnormal)
                );
                // Without the door the same pool lends at it.
                assert!(t.straight_to(&t.open, &t.honest()));
            }
        }
    }
}

#[test]
fn the_door_lends_again_when_the_price_is_back() {
    let t = T::new(&BOTH_POOLS, &[REDSTONE, FURTHER]);
    let real = t.real();
    t.next(&percent(&real, [119, 100, 100]));
    let refused = t.refused("XLM", Why::Abnormal);
    assert_eq!(t.through_the_door(&t.honest()), refused);
    t.next(&real);
    assert_eq!(t.through_the_door(&t.honest()), DONE);
}

/// The feed goes on, and the second source writes nothing new.
#[test]
fn a_second_source_that_is_too_old_counts_for_nothing() {
    for (kind, asset) in [
        (&BOTH_POOLS, "XLM"),
        (&BOTH_POOLS, "USDC"),
        (&BOTH_POOLS, "EURC"),
        (&FEBRUARY, "USTRY"),
    ] {
        for source in [REDSTONE, FURTHER] {
            let t = T::new(kind, &[source]);
            let mut until = t.counts_until(asset, source);
            if (asset, source) == ("USTRY", FURTHER) {
                until -= 1; // the issuer's contract itself gives out no price that is ten minutes old
            }
            t.quiet_until(until);
            let c = t.check(asset);
            assert_eq!((c.tripped, c.reason, c.refs_used), (false, 0, 1), "{asset}");
            t.wait_until(until + 1);
            let c = t.check(asset);
            // XLM's policy requires a second price. For the others the door does, not the engine.
            let reason = if asset == "XLM" { 7 } else { 0 };
            assert_eq!((c.tripped, c.reason, c.refs_used), (false, reason, 0));
            let answer = t.through_the_door(&t.honest());
            assert!(matches!(
                answer,
                Ok(Ok(Outcome::Refused(_, Why::NoSecondSource)))
            ));
        }
    }
}

#[test]
fn chainlink_keeps_the_door_open_when_redstone_goes_silent() {
    let t = T::new(&BOTH_POOLS, &[REDSTONE, FURTHER]);
    t.quiet_until(t.counts_until("XLM", REDSTONE) + 1);
    assert_eq!(t.check("XLM").refs_used, 1);
    assert_eq!(t.through_the_door(&t.honest()), DONE);
}

/// Three assets, the most that Fixed v2.1 and BLNT Fixed have.
#[test]
fn the_dearest_loan_fits_into_a_transaction() {
    for sources in CHOICES {
        let t = T::new(&BOTH_POOLS, sources);
        let (who, list) = t.asks(&t.honest());
        let list = list.into_iter().map(|r| door::Request {
            address: r.address,
            amount: r.amount,
            request_type: r.request_type,
        });
        let list = SVec::from_iter(&t.e, list);
        assert_eq!(t.door.submit(&who, &who, &who, &list), Outcome::Done);
        let r = t.e.cost_estimate().resources();
        let entries = r.disk_read_entries + r.memory_read_entries + r.write_entries;
        println!("one loan with {sources:?}: {entries} ledger entries, {r:?}");
        // Half of mainnet's limits, read on 27 December 2026.
        assert!(r.instructions < 200_000_000 && r.mem_bytes < 20_971_520);
        assert!(entries < 200 && r.disk_read_entries < 100 && r.write_entries < 100);
    }
}

/// One round later. Since 22 December 2026 Reflector's software moves a price by at most 10% a round.
/// February's false price was 101 times the real one, which takes 49 such rounds, about four hours.
fn climb(price: i128, real: i128) -> i128 {
    (price * 11 / 10).min(real * 101)
}

/// The feed climbs for 49 rounds and stands still for 20. The second prices stay honest.
#[test]
fn a_feed_that_climbs_by_10_percent_a_round_gets_no_loan() {
    for (kind, sources, pays_from) in [
        (&FEBRUARY, CHOICES[0], 2),
        (&FEBRUARY, CHOICES[1], 2),
        (&FEBRUARY, CHOICES[2], 2),
        (&BOTH_POOLS, CHOICES[2], 4),
    ] {
        let t = T::new(kind, sources);
        let (asset, real) = (kind.assets[0].0, t.real());
        let loan = t.too_much(&real, 1_000 * UNIT);
        let (mut price, mut paid) = (real.clone(), Vec::new());
        for round in 1..=49 + 20 {
            let before = price[0];
            price[0] = climb(before, real[0]);
            assert_eq!(price[0] == real[0] * 101, round >= 49);
            t.next(&price);
            // YieldBlox's own price contract refused a step above 10%. None of these is.
            let ts = t.newest(asset).timestamp;
            let steps =
                [(price[0], ts), (before, ts - ROUND)].map(|(price, ts)| Round { price, ts });
            assert!(blend::accepted(t.now(), &steps).is_ok());
            if asset == "USTRY" {
                t.issuer_says(t.now() - 20, real[0]);
            }
            // RedStone writes USTRY's price every 12 hours, and XLM's every few minutes.
            if t.counts_until(asset, REDSTONE) < t.now() + 3_600 {
                t.redstone_says(asset, real[0]);
            }
            let refused = t.refused(asset, Why::Abnormal);
            assert_eq!(t.through_the_door(&loan), refused, "round {round}");
            if t.straight_to(&t.open, &loan) {
                paid.push(round);
            }
        }
        // By now the false price is the feed's own idea of normal. Only the second price contradicts it.
        let c = t.check(asset);
        assert_eq!((c.current, c.dev_bps), (real[0] * 101, 0));
        assert_eq!((c.tripped, c.refs_used as usize), (true, sources.len()));
        println!("{asset} with {sources:?}: 69 rounds refused, the pool without the door paid in {paid:?}");
        assert_eq!(paid, (pays_from..=69).collect::<Vec<_>>());
    }
}

/// The door can't see that two prices are wrong together, and one wrong second price is enough, even if the
/// other one stays honest. How soon that pays depends on the policy, and how much on the ceiling.
#[test]
fn when_two_prices_climb_together_only_the_ceiling_is_left() {
    // USTRY's price must also be near the feed's own median, so it has to stand still first. XLM's policy
    // doesn't ask for that, because XLM really moves that fast.
    for (kind, without_door, with_door) in [(&FEBRUARY, 2, 58), (&BOTH_POOLS, 4, 4)] {
        let t = T::new(kind, &[REDSTONE, FURTHER]);
        let (asset, real) = (kind.assets[0].0, t.real());
        let loan = t.too_much(&real, 1_000 * UNIT);
        let mut price = real.clone();
        let (mut round, mut without) = (0, 0);
        loop {
            round += 1;
            price[0] = climb(price[0], real[0]);
            t.next(&price);
            t.redstone_says(asset, price[0]);
            if asset == "USTRY" {
                t.issuer_says(t.now() - 20, real[0]);
            }
            if without == 0 && t.straight_to(&t.open, &loan) {
                without = round;
            }
            if t.through_the_door(&loan) == DONE {
                break;
            }
        }
        println!("{asset}: a loan worth more than its collateral is paid from round {without} on without the door, from round {round} on with it");
        assert_eq!((without, round), (without_door, with_door));

        // The owner allows 5% of the pool's USDC in any 60 minutes.
        let (usdc, ceiling) = (t.token("USDC"), DEPOSIT / 20);
        t.door.set_rule(&usdc, &ceiling, &10);
        let ceiling = ceiling - 10; // the door rounds up
        let rest = t.too_much(&real, ceiling - t.door.used(&usdc));
        assert_eq!(t.through_the_door(&rest), DONE);
        let more = t.too_much(&real, UNIT);
        let over = Err(Ok(door::Error::OverCeiling));
        assert_eq!(t.through_the_door(&more), over);
        // Two hours later it is open for as much again.
        t.quiet_until(t.now() + 7_200);
        t.redstone_says(asset, price[0]);
        let again = t.too_much(&real, ceiling);
        assert_eq!(t.through_the_door(&again), DONE);
        assert_eq!(t.through_the_door(&more), over);
    }
}

/// The night of 22 February 2026: every price that Reflector's feed and the issuer's feed wrote, to the
/// second, some months later. The issuer's feed ran this same code that night: transaction
/// 21ef2be91ae24703ec92fb0c56896e6cf4f1655e7362b89d04c28312be94c379. USDC is judged with a price of today.
#[test]
fn februarys_night_with_the_issuers_own_price_as_the_second() {
    const MIDNIGHT: u64 = 1_771_718_400;
    let t = T::new(&FEBRUARY, &[FURTHER]);
    let night = MIDNIGHT - 5_400..MIDNIGHT + 7_200;
    let later = (t.now() / ROUND + 3) * ROUND - night.start;
    let wrote = |file: &str, column: usize| {
        let rows = load(&data(file)).into_iter();
        let rows = rows.filter(|r| night.contains(&r.ts));
        rows.map(move |r| (r.close + later, r.ts, column, r.prices[column].unwrap()))
            .collect::<Vec<_>>()
    };
    let mut prices = wrote("holdout.csv.gz", 13);
    prices.extend(wrote("etherfuse-issuer-feed.csv.gz", 0));
    prices.sort();
    let loan = (1_000 * UNIT, std::vec![500 * UNIT]);
    let mut closed = Vec::new();
    for (now, ts, column, price) in prices {
        if column == 0 {
            t.wait_until(now);
            t.issuer_says(ts + later, price);
            continue;
        }
        t.publish(ts + later, now, &[price, 0]);
        // By midnight the feed's history is that night's.
        if ts >= MIDNIGHT && t.through_the_door(&loan) != DONE {
            assert_eq!(t.through_the_door(&loan), t.refused("USTRY", Why::Abnormal));
            closed.push((ts - MIDNIGHT) / 60);
        }
        // The first and the last of the three loans came at 00:20:50 and 00:24:27.
        if ts == MIDNIGHT + 1_200 {
            for second in [50, 267] {
                t.wait_until(ts + later + second);
                let loan = t.too_much(&[105_744_261_071_266, 100_000_000_000_000], 1_000 * UNIT);
                assert_eq!(t.through_the_door(&loan), t.refused("USTRY", Why::Abnormal));
                assert!(t.straight_to(&t.open, &loan));
            }
        }
    }
    println!("rounds after midnight at which the door was closed, in minutes: {closed:?}");
    assert_eq!(closed, [15, 20]);
}
