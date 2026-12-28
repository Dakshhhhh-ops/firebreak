//! The lock on copies of the two pools on Blend's code that lend today, Fixed v2.1 and BLNT Fixed: it
//! goes in, 842 real loans run again, a price turns false, ordinary requests, and it comes out.
//!
//!     cargo run --locked --release -p firebreak-replay-lab --bin rehearsal
//!
//! It writes eval/rehearsal/results.json. The copies next to that file hold the pools' public ledger
//! entries, all from one ledger, with the code and the data of every contract that a request touches: the
//! pools' admin contracts, price contracts, backstops and tokens. The lock is our built files, as in
//! deployments/wasm. Everybody who lends, borrows or owns here is made up, and every signature is
//! simulated. Neither pool's team had a part in this.
use firebreak_backfill::load;
use firebreak_fixtures::{
    pool, BORROW, REPAY, SUPPLY_COLLATERAL, UNIT, WITHDRAW, WITHDRAW_COLLATERAL,
};
use serde_json::{json, Value};
use soroban_sdk::{
    map,
    testutils::{EnvTestConfig, HostError, Ledger as _, SnapshotSource, SnapshotSourceInput},
    token::TokenClient,
    vec,
    xdr::{
        ContractCodeEntry, ContractCodeEntryExt, ContractId, Hash, LedgerEntry, LedgerEntryData,
        LedgerEntryExt, LedgerKey, Limits, ReadXdr, ScAddress, ScVal, WriteXdr,
    },
    Address, Bytes, BytesN, ConversionError, Env, IntoVal, InvokeError, Map, String as Text,
    Symbol, TryIntoVal, Val, Vec as SVec, U256,
};
use std::{
    cell::{Cell, RefCell},
    collections::{BTreeMap, BTreeSet},
    path::PathBuf,
    rc::Rc,
};
use thin_market_oracle::{Asset as Name, ThinMarketOracleClient as Feed};

/// `rehearsal boxes <folder>`: what a loan in a box costs here.
#[path = "rehearsal/boxes.rs"]
mod boxes;

mod engine {
    soroban_sdk::contractimport!(file = "../../deployments/wasm/firebreak_policy.wasm");
}
#[allow(clippy::too_many_arguments)] // generated
mod door {
    soroban_sdk::contractimport!(file = "../../deployments/wasm/firebreak_door.wasm");
}
#[allow(clippy::too_many_arguments)] // generated
mod switch {
    soroban_sdk::contractimport!(file = "../../deployments/wasm/firebreak_switch.wasm");
}

/// Takes a flash loan and hands it to the borrower.
const RECEIVER: &[u8] = include_bytes!("../../../../deployments/wasm/flash_receiver.wasm");

/// The switch and the door. A third file is the code of the loan boxes.
type Files = &'static [&'static [u8]];
const DEPLOYED: Files = &[switch::WASM, door::WASM];

const POOLS: [&str; 2] = ["fixed-v2.1", "blnt-fixed"];
/// Our name, the place on Reflector's feed, and RedStone's name. In the order of both pools' reserves.
const ASSETS: [(&str, usize, &str); 3] = [
    ("XLM", 13, "XLM"),
    ("USDC", 5, "USDC"),
    ("EURC", 15, "EUROC"),
];
/// Where RedStone's contract keeps its prices.
const STORE: &str = "CA526Y2NQWGWVVQ7RFFPGAZMU66PSYJ3UC2MTVAV4ZU7OM5BOPHDXUSG";
const DEPOSIT: u32 = 0;
const FILL_LIQUIDATION: u32 = 6;
const ROUND: u64 = 300;
const HOUR: u64 = 3600;
/// How much of what lenders have in an asset may leave in an hour. Everything runs with the first, the real
/// loans also with the others.
const CEILINGS: [i128; 3] = [5, 10, 20];
/// What the network limits for one transaction.
const USES: [&str; 4] = ["instructions", "memory", "entries", "written"];
const NO_FILES: EnvTestConfig = EnvTestConfig {
    capture_snapshot_at_drop: false,
};
/// Enough of every token for whatever somebody pays back.
const PLENTY: i128 = 1_000_000_000_000 * UNIT;

/// One number for each asset.
type Prices = [i128; 3];
type Requests<'a> = &'a [(u32, &'a str, i128)];

fn path(file: &str) -> PathBuf {
    PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/../../eval")).join(file)
}

fn read(file: &str) -> String {
    let path = path("rehearsal").join(file);
    std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
}

fn parse(text: &str) -> Value {
    serde_json::from_str(text).unwrap()
}

/// An amount. The files keep them as text, because they don't fit into a JSON number.
fn amount(v: &Value) -> i128 {
    v.as_str().unwrap().parse().unwrap()
}

fn place(asset: &str) -> usize {
    ASSETS.iter().position(|a| a.0 == asset).unwrap()
}

/// The copied entries. `unknown` collects what somebody asked for and nobody looked up on the real ledger.
#[derive(Clone)]
struct Copied {
    entries: BTreeMap<LedgerKey, (Rc<LedgerEntry>, Option<u32>)>,
    absent: Rc<BTreeSet<LedgerKey>>,
    closed_at: u64,
    /// Addresses that this program made up and that are hashes: the loan boxes.
    hashes: Rc<RefCell<Vec<[u8; 32]>>>,
    unknown: Rc<RefCell<BTreeSet<LedgerKey>>>,
}

impl Copied {
    /// Not in the copy for a reason: it belongs to somebody whom this program made up (their addresses have a
    /// run of zeros), it is a price round after the copy, or a simulated signature looks for its signer.
    fn made_up(&self, key: &LedgerKey) -> bool {
        let zeros = |b: &[u8]| b.windows(24).any(|w| w == [0; 24]);
        let known = match key {
            LedgerKey::Account(_) => true,
            LedgerKey::ContractData(d) => match d.key {
                ScVal::LedgerKeyNonce(_) => true,
                ScVal::U64(round) => round > self.closed_at * 1000,
                _ => false,
            },
            _ => false,
        };
        let bytes = key.to_xdr(Limits::none()).unwrap();
        let hashes = self.hashes.borrow();
        let hash = |b: &[u8]| hashes.iter().any(|h| b.windows(32).any(|w| w == h));
        known || zeros(&bytes) || hash(&bytes)
    }
}

/// An empty test ledger in front of these entries.
fn ledger(source: &Copied) -> Env {
    let mut e = Env::from_ledger_snapshot(SnapshotSourceInput {
        source: Rc::new(source.clone()),
        ledger_info: None,
        snapshot: None,
    });
    e.set_config(NO_FILES);
    e.mock_all_auths();
    e.cost_estimate().budget().reset_unlimited();
    e.cost_estimate().disable_resource_limits(); // `replay` compares, and counts what is over
    e
}

impl SnapshotSource for Copied {
    fn get(
        &self,
        key: &Rc<LedgerKey>,
    ) -> Result<Option<(Rc<LedgerEntry>, Option<u32>)>, HostError> {
        let key: &LedgerKey = key;
        let hit = self.entries.get(key).cloned();
        if hit.is_none() && !self.absent.contains(key) && !self.made_up(key) {
            self.unknown.borrow_mut().insert(key.clone());
        }
        Ok(hit)
    }
}

/// A made-up address: zeros and a number.
fn stranger(e: &Env, number: u32) -> Address {
    let mut id = [0; 32];
    id[28..].copy_from_slice(&number.to_be_bytes());
    let address = ScAddress::Contract(ContractId(Hash(id)));
    address.try_into_val(e).unwrap()
}

/// The same address on another test ledger.
fn moved(e: &Env, address: &Address) -> Address {
    ScAddress::from(address).try_into_val(e).unwrap()
}

struct Lock {
    door: door::Client<'static>,
    switch: Address,
    /// What the owners signed, in order.
    signed: Vec<String>,
}

/// One pool on a copy of the ledger, with the lock or without.
struct World {
    e: Env,
    copy: Value,
    policies: Value,
    source: Copied,
    /// How many addresses are made up so far.
    people: Cell<u32>,
    pool: pool::Client<'static>,
    feed: Feed<'static>,
    owner: Address,
    receiver: Address,
    files: Files,
    lock: Option<Lock>,
}

impl World {
    fn new(name: &str) -> World {
        World::with_files(name, DEPLOYED)
    }

    fn with_files(name: &str, files: Files) -> World {
        let copy = parse(&read(&format!("{name}.json")));
        let number = |v: &Value| v.as_u64().unwrap() as u32;
        let entries = copy["entries"].as_array().unwrap().iter().map(|row| {
            let xdr = row["xdr"].as_str().unwrap();
            let entry = LedgerEntry {
                last_modified_ledger_seq: number(&row["changed"]),
                data: LedgerEntryData::from_xdr_base64(xdr, Limits::none()).unwrap(),
                ext: LedgerEntryExt::V0,
            };
            (
                entry.to_key(),
                (Rc::new(entry), Some(number(&row["until"]))),
            )
        });
        let mut entries: BTreeMap<_, _> = entries.collect();
        // The lock's own files too, as if somebody had uploaded them before. Otherwise every call in here would
        // pay for reading them in, and on the network none does.
        let env = Env::new_with_config(NO_FILES);
        for wasm in [engine::WASM, RECEIVER].iter().chain(files).copied() {
            let hash = env.crypto().sha256(&Bytes::from_slice(&env, wasm));
            let entry = LedgerEntry {
                last_modified_ledger_seq: 0,
                data: LedgerEntryData::ContractCode(ContractCodeEntry {
                    ext: ContractCodeEntryExt::V0,
                    hash: Hash(hash.to_array()),
                    code: wasm.try_into().unwrap(),
                }),
                ext: LedgerEntryExt::V0,
            };
            let until = number(&copy["ledger"]) + 1_000_000;
            entries.insert(entry.to_key(), (Rc::new(entry), Some(until)));
        }
        let absent = copy["absent"].as_array().unwrap().iter();
        let absent =
            absent.map(|k| LedgerKey::from_xdr_base64(k.as_str().unwrap(), Limits::none()));
        let closed_at = copy["closed_at"].as_u64().unwrap();
        let source = Copied {
            entries,
            absent: Rc::new(absent.map(Result::unwrap).collect()),
            closed_at,
            hashes: Rc::default(),
            unknown: Rc::default(),
        };
        let e = ledger(&source);
        e.ledger().with_mut(|l| {
            l.sequence_number = number(&copy["ledger"]);
            l.timestamp = closed_at;
            l.min_persistent_entry_ttl = 1_000_000;
            l.min_temp_entry_ttl = 1_000_000;
            l.max_entry_ttl = 3_110_400;
        });

        let policies = parse(&read("policies.json"));
        let at = |v: &Value| Address::from_str(&e, v.as_str().unwrap());
        let admin = firebreak_fixtures::status_admin::Client::new(&e, &at(&copy["status_admin"]));
        let w = World {
            pool: pool::Client::new(&e, &at(&copy["pool"])),
            feed: Feed::new(&e, &at(&policies["XLM"]["policy"]["feed"])),
            owner: admin.get_owner().unwrap(),
            receiver: stranger(&e, 0),
            people: Cell::new(1),
            files,
            lock: None,
            copy,
            policies,
            source,
            e,
        };
        w.e.register_at(&w.receiver, RECEIVER, ());
        for (asset, _, _) in ASSETS {
            w.give(&w.receiver, asset, 0); // for a new entry the token would look at its issuer's account
        }
        w
    }

    /// The same state on an empty test ledger. A test ledger charges for everything that it touched since it
    /// began, the network only for what the transaction touches. So each loan needs a new one.
    fn renew(&mut self) {
        // shortcut: an entry of the copy that was deleted would come back, no request here deletes one
        for (key, (entry, until)) in self.e.to_ledger_snapshot().ledger_entries {
            // A new test ledger numbers its simulated signatures from the start again.
            let signature = matches!(&*key, LedgerKey::ContractData(d) if matches!(d.key, ScVal::LedgerKeyNonce(_)));
            if !signature {
                self.source.entries.insert(*key, (Rc::new(*entry), until));
            }
        }
        let e = ledger(&self.source);
        e.ledger().set(self.e.ledger().get());
        self.pool = pool::Client::new(&e, &moved(&e, &self.pool.address));
        self.feed = Feed::new(&e, &moved(&e, &self.feed.address));
        self.owner = moved(&e, &self.owner);
        self.receiver = moved(&e, &self.receiver);
        if let Some(lock) = &mut self.lock {
            lock.door = door::Client::new(&e, &moved(&e, &lock.door.address));
            lock.switch = moved(&e, &lock.switch);
        }
        self.e = e;
    }

    fn made_up(&self) -> Address {
        self.people.set(self.people.get() + 1);
        stranger(&self.e, self.people.get())
    }

    fn with_lock(name: &str, rest: u32, ceilings: Prices) -> World {
        let mut w = World::new(name);
        w.put_in(rest, ceilings);
        w
    }

    // ---- the way in and the way out

    /// Notes a call that the owners signed, and that nobody else had to.
    fn signed(&self, call: String) -> String {
        let auths = self.e.auths();
        assert!(!auths.is_empty() && auths.iter().all(|(who, _)| *who == self.owner));
        call
    }

    /// The lock goes in as docs/DOOR.md says, with a policy that eval/rehearsal/policies.json proposes.
    fn put_in(&mut self, rest: u32, ceilings: Prices) {
        let (e, owner) = (&self.e, &self.owner);
        let made = || self.made_up();
        // Anybody can deploy these three. None of them has a right at the pool yet.
        let engine = e.register_at(&made(), engine::WASM, (owner, made()));
        let switch = e.register_at(&made(), self.files[0], (owner, &self.pool.address, rest));
        let door = e.register_at(&made(), self.files[1], (owner, &switch, &engine));
        let (engine, door) = (engine::Client::new(e, &engine), door::Client::new(e, &door));
        let mut signed = Vec::new();
        for (asset, _, _) in ASSETS {
            let (token, p) = (self.token(asset), &self.policies[asset]);
            engine.set_policy(&switch, &token, &policy(e, &p["policy"]));
            signed.push(self.signed(format!("engine: set_policy for {asset}")));
        }
        for ((asset, _, _), ceiling) in ASSETS.iter().zip(ceilings) {
            let gap = self.policies[asset]["max_gap_bps"].as_u64().unwrap() as u32;
            door.set_rule(&self.token(asset), &ceiling, &gap);
            signed.push(self.signed(format!("door: set_rule for {asset}")));
        }
        let hand = switch::Client::new(e, &switch);
        hand.hand_over(&door.address, &(e.ledger().sequence() + 1_000));
        signed.push(self.signed("switch: hand_over".into()));
        door.install();
        signed.push(self.signed("door: install".into()));
        assert_eq!(self.pool.get_config().status, rest);
        self.lock = Some(Lock {
            door,
            switch,
            signed,
        });
    }

    /// One call, and the pool is its owners' again.
    fn take_out(&mut self) {
        let lock = self.lock.take().unwrap();
        lock.door.give_back(&self.owner);
        self.signed("door: give_back".into());
        assert!(!lock.door.installed());
    }

    /// What lenders have in each asset now, in tokens. The owners set a ceiling once, as a part of this.
    fn deposits(&self) -> Prices {
        ASSETS.map(|a| {
            let d = self.pool.get_reserve(&self.token(a.0)).data;
            d.b_supply * d.b_rate / 1_000_000_000_000
        })
    }

    /// Every field of every saved entry of the pool and of its admin contract, as it is now. Without `data`
    /// only the settings: not what changes with every loan, the reserves' totals and the rewards.
    fn fields(&self, data: bool) -> BTreeMap<String, String> {
        let e = &self.e;
        let mut out = BTreeMap::new();
        let admin = Address::from_str(e, self.copy["status_admin"].as_str().unwrap());
        for of in [&self.pool.address, &admin] {
            let address = ScAddress::from(of);
            for row in self.copy["entries"].as_array().unwrap() {
                let xdr = row["xdr"].as_str().unwrap();
                let saved = LedgerEntryData::from_xdr_base64(xdr, Limits::none()).unwrap();
                let LedgerEntryData::ContractData(saved) = saved else {
                    continue;
                };
                let name = short(&saved.key);
                let moves = ["ResData", "EmisData", "ProtocolFees"];
                let moves = moves.iter().any(|m| name.starts_with(m));
                if saved.contract != address || (moves && !data) {
                    continue;
                }
                let now: ScVal = if saved.key == ScVal::LedgerKeyContractInstance {
                    self.instance(of)
                } else {
                    let key: Val = saved.key.try_into_val(e).unwrap();
                    let get = || e.storage().persistent().get::<Val, Val>(&key).unwrap();
                    e.as_contract(of, get).try_into_val(e).unwrap()
                };
                split(name, &now, &mut out);
            }
        }
        out
    }

    fn instance(&self, of: &Address) -> ScVal {
        self.e.as_contract(of, || ()); // reads it, so that the snapshot has it
        let of = ScAddress::from(of);
        let entries = self.e.to_ledger_snapshot().ledger_entries;
        let mut found = entries
            .into_iter()
            .filter_map(|(_, (entry, _))| match entry.data {
                LedgerEntryData::ContractData(d)
                    if d.contract == of && d.key == ScVal::LedgerKeyContractInstance =>
                {
                    Some(d.val)
                }
                _ => None,
            });
        found.next().unwrap()
    }

    // ---- tokens, prices and time

    fn token(&self, asset: &str) -> Address {
        Address::from_str(&self.e, self.policies[asset]["token"].as_str().unwrap())
    }

    fn balance(&self, who: &Address, asset: &str) -> i128 {
        TokenClient::new(&self.e, &self.token(asset)).balance(who)
    }

    fn give(&self, who: &Address, asset: &str, amount: i128) {
        let e = &self.e;
        // How Stellar's own token contract keeps a balance.
        let balance: Map<Symbol, Val> = map![
            e,
            (Symbol::new(e, "amount"), amount.into_val(e)),
            (Symbol::new(e, "authorized"), true.into()),
            (Symbol::new(e, "clawback"), false.into()),
        ];
        let key = (Symbol::new(e, "Balance"), who.clone());
        e.as_contract(&self.token(asset), || {
            e.storage().persistent().set(&key, &balance)
        });
    }

    /// Somebody new with plenty of every token, who lets the pool take what it is owed.
    fn somebody(&self) -> Address {
        let who = self.made_up();
        let until = self.e.ledger().sequence() + 1_000_000;
        for (asset, _, _) in ASSETS {
            self.give(&who, asset, PLENTY);
            let token = TokenClient::new(&self.e, &self.token(asset));
            token.approve(&who, &self.pool.address, &PLENTY, &until);
        }
        who
    }

    fn now(&self) -> u64 {
        self.e.ledger().timestamp()
    }

    fn wait_until(&self, ts: u64) {
        assert!(ts >= self.now());
        self.e.ledger().with_mut(|l| l.timestamp = ts);
    }

    /// The feed's newest prices and the time of their round.
    fn newest(&self) -> (Prices, u64) {
        let of = |asset: &str| {
            let name = Name::Other(Symbol::new(&self.e, asset));
            self.feed.lastprice(&name).unwrap()
        };
        (ASSETS.map(|a| of(a.0).price), of("XLM").timestamp)
    }

    /// A round of the feed through its own `set_price`, in the ledger that closes at `closed`.
    fn publish(&self, ts: u64, closed: u64, prices: Prices) {
        let e = &self.e;
        self.wait_until(closed);
        let mut new: Vec<(usize, i128)> = ASSETS.iter().map(|a| a.1).zip(prices).collect();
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
    }

    /// RedStone's price, written at `ts`, put where its contract keeps it. It has 8 decimals.
    fn second(&self, asset: &str, ts: u64, price: i128) {
        let e = &self.e;
        let entry: Map<Symbol, Val> = map![
            e,
            (Symbol::new(e, "package_timestamp"), (ts * 1000).into_val(e)),
            (
                Symbol::new(e, "price"),
                U256::from_u128(e, price as u128).into_val(e)
            ),
            (Symbol::new(e, "write_timestamp"), (ts * 1000).into_val(e)),
        ];
        let key = Text::from_str(e, ASSETS[place(asset)].2);
        e.as_contract(&Address::from_str(e, STORE), || {
            e.storage().persistent().set(&key, &entry)
        });
    }

    /// The next round, five minutes later: what the feed shows, and what the second source says.
    fn next(&self, shown: Prices, second: Prices) {
        let ts = self.newest().1 + ROUND;
        self.e.ledger().with_mut(|l| l.sequence_number += 60);
        self.publish(ts, self.now().max(ts + 20), shown);
        for ((asset, _, _), price) in ASSETS.iter().zip(second) {
            self.second(asset, self.now() - 5, price / 1_000_000);
        }
    }

    // ---- requests

    fn list(&self, list: Requests) -> SVec<pool::Request> {
        let list = list.iter().map(|(kind, asset, amount)| pool::Request {
            request_type: *kind,
            address: self.token(asset),
            amount: *amount,
        });
        SVec::from_iter(&self.e, list)
    }

    /// Straight to the pool, as everybody does it today.
    fn straight(&self, who: &Address, list: Requests) -> String {
        of_pool(self.pool.try_submit(who, who, who, &self.list(list)))
    }

    /// Through the lock if there is one.
    fn ask(&self, who: &Address, flash: Option<(&str, i128)>, list: Requests) -> String {
        let loan = flash.map(|(asset, amount)| pool::FlashLoan {
            asset: self.token(asset),
            amount,
            contract: self.receiver.clone(),
        });
        let list = self.list(list);
        let Some(lock) = &self.lock else {
            return of_pool(match loan {
                Some(loan) => self.pool.try_flash_loan(who, &loan, &list),
                None => self.pool.try_submit(who, who, who, &list),
            });
        };
        let same = |r: pool::Request| door::Request {
            address: r.address,
            amount: r.amount,
            request_type: r.request_type,
        };
        let list = SVec::from_iter(&self.e, list.into_iter().map(same));
        let answer = match loan {
            Some(l) => {
                let loan = door::FlashLoan {
                    asset: l.asset,
                    amount: l.amount,
                    contract: l.contract,
                };
                lock.door.try_flash_loan(who, &loan, &list)
            }
            None => lock.door.try_submit(who, who, who, &list),
        };
        match answer {
            Ok(Ok(door::Outcome::Done)) => DONE.into(),
            Ok(Ok(door::Outcome::Refused(asset, why))) => {
                let asset = ASSETS.iter().find(|a| self.token(a.0) == asset).unwrap().0;
                format!("{why:?}: {asset}")
            }
            Err(Ok(code)) => format!("{code:?}"),
            Err(Err(InvokeError::Contract(code))) => format!("pool error {code}"),
            other => format!("{other:?}"),
        }
    }

    /// What somebody has at the pool and in their pocket.
    fn holds(&self, who: &Address) -> String {
        let p = self.pool.get_positions(who);
        let sides = [p.liabilities, p.collateral, p.supply].map(|m| m.iter().collect::<Vec<_>>());
        let tokens = ASSETS.map(|a| self.balance(who, a.0));
        format!("{sides:?} {tokens:?}")
    }

    /// Nobody asked for an entry that isn't in the copy and wasn't looked up either.
    fn complete(&self) {
        let unknown = self.source.unknown.borrow();
        for key in unknown.iter().take(20) {
            eprintln!("not in the copy: {key:?}");
        }
        assert!(unknown.is_empty(), "the copy is not complete");
    }
}

const DONE: &str = "done";

type OfPool =
    Result<Result<pool::Positions, ConversionError>, Result<soroban_sdk::Error, InvokeError>>;

fn of_pool(answer: OfPool) -> String {
    match answer {
        Ok(Ok(_)) => DONE.into(),
        Err(Ok(code)) => format!("pool error {}", code.get_code()),
        other => format!("{other:?}"),
    }
}

/// The name of an entry or a field, without addresses' forty letters in the middle.
fn short(key: &ScVal) -> String {
    match key {
        ScVal::Symbol(s) => s.0.to_string(),
        ScVal::String(s) => s.0.to_string(),
        ScVal::Vec(Some(v)) => v.iter().map(short).collect::<Vec<_>>().join(" "),
        ScVal::Address(a) => a.to_string()[..6].into(),
        ScVal::LedgerKeyContractInstance => "instance".into(),
        ScVal::U32(n) => n.to_string(),
        other => format!("{other:?}"),
    }
}

/// Takes a value apart into its single fields.
fn split(name: String, value: &ScVal, out: &mut BTreeMap<String, String>) {
    match value {
        ScVal::Map(Some(m)) => {
            for field in m.iter() {
                split(format!("{name}, {}", short(&field.key)), &field.val, out);
            }
        }
        ScVal::Vec(Some(v)) => {
            for (i, item) in v.iter().enumerate() {
                split(format!("{name}, {i}"), item, out);
            }
        }
        ScVal::ContractInstance(i) => {
            out.insert(format!("{name}, code"), format!("{:?}", i.executable));
            for field in i.storage.iter().flat_map(|m| m.iter()) {
                split(format!("{name}, {}", short(&field.key)), &field.val, out);
            }
        }
        one => assert!(
            out.insert(name, format!("{one:?}")).is_none(),
            "a field twice"
        ),
    }
}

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

// ---- real loans

/// Puts the pool back to just before the loan, for a made-up borrower who has what the real one had:
/// position, the reserves that the loan touches, and the pool's tokens. `later` moves its times to ours.
fn rewind(w: &World, who: &Address, before: &Value, later: u64) {
    let e = &w.e;
    let side = |i: usize| {
        let shares = before["position"][i].as_object().into_iter().flatten();
        let mut m = Map::new(e);
        shares.for_each(|(reserve, n)| m.set(reserve.parse().unwrap(), amount(n)));
        m
    };
    let position = pool::Positions {
        liabilities: side(0),
        collateral: side(1),
        supply: side(2),
    };
    e.as_contract(&w.pool.address, || {
        let s = e.storage().persistent();
        s.set(&(Symbol::new(e, "Positions"), who.clone()), &position);
        for (asset, r) in before["reserves"].as_object().unwrap() {
            let token = w.token(asset);
            s.set(
                &(Symbol::new(e, "ResData"), token.clone()),
                &reserve(r, later),
            );
            if let Some(fee) = fee(e, r) {
                let mut all: Fees = s.get(&fees(e)).unwrap();
                all.set(token, fee);
                s.set(&fees(e), &all);
            }
        }
    });
    for (asset, n) in before["tokens"].as_object().unwrap() {
        w.give(&w.pool.address, asset, amount(n));
    }
}

fn reserve(r: &Value, later: u64) -> pool::ReserveData {
    pool::ReserveData {
        b_rate: amount(&r["b_rate"]),
        b_supply: amount(&r["b_supply"]),
        backstop_credit: amount(&r["backstop_credit"]),
        d_rate: amount(&r["d_rate"]),
        d_supply: amount(&r["d_supply"]),
        ir_mod: amount(&r["ir_mod"]),
        last_time: amount(&r["last_time"]) as u64 + later,
    }
}

type Fees = Map<Address, Map<Symbol, i128>>;

/// Where BLNT V3's pool keeps what it owes for fees, all assets in one entry. Fixed v2.1 has none.
fn fees(e: &Env) -> (Symbol,) {
    (Symbol::new(e, "ProtocolFees"),)
}

fn fee(e: &Env, reserve: &Value) -> Option<Map<Symbol, i128>> {
    let fee = reserve.get("fee")?;
    let fields = ["carry", "credit"].map(|k| (Symbol::new(e, k), amount(&fee[k])));
    Some(Map::from_array(e, fields))
}

/// Whether the borrower's position, the reserves and the pool's tokens are what the real ledger says.
fn as_recorded(w: &World, who: &Address, side: &Value, later: u64) -> bool {
    let p = w.pool.get_positions(who);
    let position = [p.liabilities, p.collateral, p.supply]
        .iter()
        .enumerate()
        .all(|(i, m)| {
            let shares = side["position"][i].as_object().into_iter().flatten();
            let real: BTreeMap<u32, i128> = shares
                .map(|(k, n)| (k.parse().unwrap(), amount(n)))
                .collect();
            m.iter().collect::<BTreeMap<_, _>>() == real
        });
    let stored = |asset: &str, r: &Value| {
        let (e, token) = (&w.e, w.token(asset));
        e.as_contract(&w.pool.address, || {
            let s = e.storage().persistent();
            let now: pool::ReserveData =
                s.get(&(Symbol::new(e, "ResData"), token.clone())).unwrap();
            let owed = s.get(&fees(e)).and_then(|all: Fees| all.get(token));
            now == reserve(r, later) && owed == fee(e, r)
        })
    };
    let mut reserves = side["reserves"].as_object().unwrap().iter();
    let mut tokens = side["tokens"].as_object().unwrap().iter();
    position
        && reserves.all(|(asset, r)| stored(asset, r))
        && tokens.all(|(asset, n)| w.balance(&w.pool.address, asset) == amount(n))
}

type Used = [i64; USES.len()];

/// A real loan, run again.
struct Again {
    tx: String,
    answer: String,
    /// Whether everything ended as on the real ledger, or stayed as it was if the loan was refused.
    same: bool,
    /// Whether it left a debt. The others were repaid in the same transaction.
    stayed_open: bool,
    assets: usize,
    used: Used,
    /// What the network counted for the whole real transaction: instructions and memory.
    real: [i64; 2],
}

/// Whether the borrower owed more after the real transaction than before it, in any asset.
fn stayed_open(loan: &Value) -> bool {
    let owed = |side: &str| loan[side]["position"][0].as_object().cloned();
    let (before, after) = (owed("before").unwrap_or_default(), owed("after").unwrap());
    let grew = |(asset, now): (&String, &Value)| {
        amount(now) > before.get(asset).map_or(0, amount) // no debt before is not in the file
    };
    after.iter().any(grew)
}

fn flash(loan: &Value) -> bool {
    let calls = loan["calls"].as_array().unwrap();
    calls.iter().any(|call| call.get("loan").is_some())
}

/// How many assets a loan is about: those that the borrower has, owes or asks for.
fn assets(loan: &Value) -> usize {
    let mut all = BTreeSet::new();
    for side in [0, 1] {
        let shares = loan["before"]["position"][side].as_object();
        let shares = shares.into_iter().flatten(); // nothing if this is the borrower's first loan
        all.extend(shares.map(|(reserve, _)| reserve.parse::<usize>().unwrap()));
    }
    for call in loan["calls"].as_array().unwrap() {
        let named = call["list"].as_array().unwrap().iter().map(|r| &r[1]);
        let named = named.chain(call.get("loan").map(|l| &l[0]));
        all.extend(named.map(|a| place(a.as_str().unwrap())));
    }
    all.len()
}

/// Every loan again, in its order and at its own distance in time, at the prices of its own time. The feed
/// writes every round that it wrote in those days, and before each loan the second source says what
/// RedStone's contract said then. Chainlink's copied prices are too old by then and don't count.
fn replay(w: &mut World, loans: &[Value]) -> Vec<Again> {
    let at = |l: &Value| l["at"].as_u64().unwrap();
    let start = at(&loans[0]) / HOUR * HOUR - 3 * HOUR;
    let later = (w.now() / HOUR + 72) * HOUR - start; // whole hours, because the ceiling counts by the hour
    let rounds = load(&path("real-loans/prices-exchanges.csv.gz"));
    let mut rounds = rounds.iter().filter(|r| r.close > start).peekable();
    let limits = limits(w);
    let mut out = Vec::new();
    for loan in loans {
        while let Some(r) = rounds.next_if(|r| r.close < at(loan)) {
            let prices = std::array::from_fn(|i| r.prices[i].unwrap());
            w.publish(r.ts + later, r.close + later, prices);
        }
        w.wait_until(at(loan) + later);
        for (asset, _, _) in ASSETS {
            let said = &loan["second"][asset];
            let ts = said[0].as_u64().unwrap() + later;
            w.second(asset, ts, said[1].as_i64().unwrap() as i128);
        }
        let user = w.somebody();
        // Whose position it is. A box has no way to take a flash loan.
        let boxed = w.files.len() > 2 && !flash(loan);
        let who = if boxed { boxes::open(w, &user) } else { user };
        rewind(w, &who, &loan["before"], later);
        w.renew();
        let who = moved(&w.e, &who);
        let mut answer = String::from(DONE);
        let mut used: Used = [0; USES.len()];
        for call in loan["calls"].as_array().unwrap() {
            let list = call["list"].as_array().unwrap().iter().map(|r| {
                let kind = r[0].as_u64().unwrap() as u32;
                (kind, r[1].as_str().unwrap(), amount(&r[2]))
            });
            let list: Vec<_> = list.collect();
            let flash = call
                .get("loan")
                .map(|l| (l[0].as_str().unwrap(), amount(&l[1])));
            answer = if boxed {
                boxes::ask(w, &who, &list)
            } else {
                w.ask(&who, flash, &list)
            };
            let r = w.e.cost_estimate().resources();
            let entries = r.disk_read_entries + r.memory_read_entries + r.write_entries;
            // Some transactions made two calls. Their work adds up, but they touch the same entries.
            used = [
                used[0] + r.instructions,
                used[1] + r.mem_bytes,
                used[2].max(entries.into()),
                used[3].max(r.write_entries.into()),
            ];
            if let Some(i) = (0..USES.len()).find(|i| used[*i] > limits[*i]) {
                answer = format!("more {} than one transaction may use", USES[i]);
                rewind(w, &who, &loan["before"], later); // the network would undo it
            }
            if answer != DONE {
                break;
            }
        }
        let side = if answer == DONE { "after" } else { "before" };
        let same = as_recorded(w, &who, &loan[side], later);
        out.push(Again {
            tx: loan["tx"].as_str().unwrap().into(),
            answer,
            same,
            stayed_open: stayed_open(loan),
            assets: assets(loan),
            used,
            real: [0, 1].map(|i| loan["used"][i].as_i64().unwrap()),
        });
    }
    out
}

fn limits(w: &World) -> Used {
    USES.map(|what| w.copy["limits"][what].as_i64().unwrap())
}

/// By the number of assets that a loan is about: how many such loans, and the most that one of them used.
fn usage(loans: &[Again]) -> Value {
    let mut rows: BTreeMap<usize, (u32, Used)> = BTreeMap::new();
    for l in loans {
        let (count, most) = rows.entry(l.assets).or_default();
        *count += 1;
        *most = std::array::from_fn(|i| most[i].max(l.used[i]));
    }
    let row = |(assets, (count, most)): (usize, (u32, Used))| {
        let mut row: Value = USES.into_iter().zip(most).collect();
        row["loans"] = json!(count);
        (format!("{assets} assets"), row)
    };
    rows.into_iter().map(row).collect()
}

// ---- a false price

/// February's trick, with each asset in turn: its price turns a hundred times too high and stays there, and
/// somebody borrows ten times what their collateral is really worth. Says only whether the pool paid.
fn trick(w: &World) -> Vec<String> {
    let mut out = Vec::new();
    for (i, (asset, _, _)) in ASSETS.iter().enumerate() {
        let (real, _) = w.newest();
        let mut shown = real;
        shown[i] *= 100;
        w.next(shown, real);
        w.next(shown, real);
        let other = if *asset == "USDC" { "XLM" } else { "USDC" };
        let brings = 100 * UNIT;
        let takes = brings * real[i] / real[place(other)] * 10;
        let list = [(SUPPLY_COLLATERAL, *asset, brings), (BORROW, other, takes)];
        let who = w.somebody();
        let before = w.holds(&who);
        let answer = w.ask(&who, None, &list);
        if w.lock.is_some() {
            assert_ne!(w.straight(&who, &list), DONE, "a way past the lock");
            assert_eq!(w.holds(&who), before);
        }
        out.push(if answer == DONE {
            "paid".into()
        } else {
            answer
        });
        // The price is right again.
        w.next(real, real);
        w.next(real, real);
        let honest = [(SUPPLY_COLLATERAL, *asset, brings), (BORROW, other, UNIT)];
        assert_eq!(w.ask(&w.somebody(), None, &honest), DONE);
    }
    out
}

/// Every price source lies: the feed that the pool reads, and RedStone. Chainlink's copied price is too old by
/// then and doesn't count. After 100 minutes the door believes them. Somebody brings a tenth of what a
/// loan is worth, and it counts for ten times the loan. Says for each asset what ends it: the ceiling, or what
/// the pool itself lets out. Each asset on a copy of its own, because what one attacker brings can be lent out.
fn every_source_lies(name: &str, ceilings: Prices) -> Value {
    let ends = |i: usize| {
        let w = World::with_lock(name, 4, ceilings);
        let (real, _) = w.newest();
        let start = (w.now() + 30 * HOUR) / ROUND * ROUND;
        w.publish(start, start + 20, real);
        let rounds = |n: usize, prices| (0..n).for_each(|_| w.next(prices, prices));
        let (asset, most) = (ASSETS[i].0, ceilings[i]);
        let other = if asset == "USDC" { "XLM" } else { "USDC" };
        let mut wrong = real;
        wrong[place(other)] *= 100;
        rounds(25, real);
        rounds(20, wrong);
        let brings = most / 10 * real[i] / real[place(other)];
        // Ten of the smallest units less, because the door rounds up.
        let list = [
            (SUPPLY_COLLATERAL, other, brings),
            (BORROW, asset, most - 10),
        ];
        let answer = w.ask(&w.somebody(), None, &list);
        if answer != DONE {
            assert_eq!(answer, "pool error 1207"); // InvalidUtilRate
            return "the pool's own limit on lending";
        }
        // The next one gets nothing in the same 60 minutes, but does after two clock hours.
        let more = [(SUPPLY_COLLATERAL, other, UNIT), (BORROW, asset, UNIT)];
        for _ in 0..3 {
            assert_eq!(w.ask(&w.somebody(), None, &more), "OverCeiling");
            rounds(3, wrong);
        }
        rounds(16, wrong);
        assert_eq!(w.ask(&w.somebody(), None, &more), DONE);
        w.complete();
        "the ceiling"
    };
    let ends = (0..ASSETS.len()).map(|i| (ASSETS[i].0, ends(i)));
    ends.collect::<BTreeMap<_, _>>().into_iter().collect()
}

// ---- everything else

/// Deposits, repayments, leaving and a liquidation. What everybody has after each step.
fn ordinary(w: &World, frozen: bool) -> Vec<String> {
    let mut seen = Vec::new();
    let mut note = |step: &str, answer: String, who: &Address| {
        assert_eq!(answer, DONE, "{step}");
        seen.push(format!("{step}: {}", w.holds(who)));
    };
    let deposit = |who: &Address, list: Requests| {
        if !frozen {
            return w.straight(who, list);
        }
        // Blend takes no deposit in a frozen pool. The door does.
        assert_eq!(w.straight(who, list), "pool error 1206");
        w.ask(who, None, list)
    };
    let [lender, borrower, late, liquidator] = std::array::from_fn(|_| w.somebody());
    let (real, _) = w.newest();

    note(
        "deposit",
        deposit(&lender, &[(DEPOSIT, "USDC", 500 * UNIT)]),
        &lender,
    );
    note(
        "collateral",
        deposit(&borrower, &[(SUPPLY_COLLATERAL, "XLM", 10_000 * UNIT)]),
        &borrower,
    );
    note(
        "loan",
        w.ask(&borrower, None, &[(BORROW, "USDC", 500 * UNIT)]),
        &borrower,
    );
    // As much as 10,000 XLM are good for, less 5%.
    let most = 10_000 * UNIT * real[0] / real[1] * 75 / 100 * 95 / 100 * 95 / 100;
    let risky = [
        (SUPPLY_COLLATERAL, "XLM", 10_000 * UNIT),
        (BORROW, "USDC", most),
    ];
    note("loan near the limit", w.ask(&late, None, &risky), &late);

    w.next(real, real);
    note(
        "repayment",
        w.straight(&borrower, &[(REPAY, "USDC", 100 * UNIT)]),
        &borrower,
    );
    note(
        "withdrawal",
        w.straight(&lender, &[(WITHDRAW, "USDC", PLENTY)]),
        &lender,
    );
    let leave = [
        (REPAY, "USDC", PLENTY),
        (WITHDRAW_COLLATERAL, "XLM", PLENTY),
    ];
    note("leaving", w.straight(&borrower, &leave), &borrower);

    // XLM really falls by 10%. The door takes no new loan with it now, but a liquidation doesn't ask the door.
    let mut fallen = real;
    fallen[0] = real[0] * 90 / 100;
    w.next(fallen, fallen);
    let (bid, lot) = (vec![&w.e, w.token("USDC")], vec![&w.e, w.token("XLM")]);
    let start = |percent: &u32| {
        let started = w.pool.try_new_auction(&0, &late, &bid, &lot, percent);
        started.is_ok()
    };
    let percent = (1..=100).rev().find(start).unwrap(); // the largest that the pool allows
    note(
        &format!("start of a liquidation of {percent}%"),
        DONE.into(),
        &late,
    );
    for _ in 0..3 {
        w.next(fallen, fallen); // after 180 ledgers it is worth it for a liquidator
    }
    let list = [
        (REPAY, "USDC", PLENTY),
        (WITHDRAW_COLLATERAL, "XLM", PLENTY),
    ];
    let mut list = w.list(&list);
    list.push_front(pool::Request {
        request_type: FILL_LIQUIDATION,
        address: late.clone(),
        amount: 100,
    });
    let answer = w
        .pool
        .try_submit(&liquidator, &liquidator, &liquidator, &list);
    note("liquidation taken over", of_pool(answer), &liquidator);
    note("what the borrower keeps", DONE.into(), &late);
    seen
}

/// What the copy says without the lock. With it everything has to come out the same.
struct Without {
    settings: BTreeMap<String, String>,
    everything: BTreeMap<String, String>,
    day: Vec<String>,
    loans: Vec<Again>,
}

/// How the real loans end with the lock: those that stayed open and those repaid at once, each on its own.
fn split_up(replayed: &[Again]) -> Value {
    let mut refused = Vec::new();
    for l in replayed {
        assert!(l.same, "{}: {}, but not as recorded", l.tx, l.answer);
        if l.answer != DONE {
            // What comes back in the same transaction doesn't count for the ceiling.
            assert!(l.stayed_open, "{}: {}, but repaid at once", l.tx, l.answer);
            refused.push(json!({ "tx": l.tx, "why": l.answer }));
        }
    }
    let group = |open: bool| {
        let all = || replayed.iter().filter(|l| l.stayed_open == open);
        json!({ "loans": all().count(), "through": all().filter(|l| l.answer == DONE).count() })
    };
    json!({ "stayed_open": group(true), "repaid_at_once": group(false), "refused": refused })
}

/// The real loans with other ceilings, and what an attacker gets past them.
fn with_ceilings(name: &str, loans: &[Value], ceilings: Prices) -> Value {
    let mut w = World::with_lock(name, 4, ceilings);
    let mut out = split_up(&replay(&mut w, loans));
    w.complete();
    out["when_every_price_source_lies_a_loan_stops_at"] = every_source_lies(name, ceilings);
    out
}

/// Everything with the lock, for one choice of what the closed pool shows.
fn locked(name: &str, rest: u32, ceilings: Prices, loans: &[Value], without: &Without) -> Value {
    // In and out at once: nothing at the pool may be different.
    let mut w = World::with_lock(name, rest, ceilings);
    let signed = w.lock.as_ref().unwrap().signed.clone();
    w.take_out();
    assert_eq!(w.fields(true), without.everything);
    w.complete();

    let w = World::with_lock(name, rest, ceilings);
    assert_eq!(ordinary(&w, rest == 4), without.day);
    w.complete();

    let w = World::with_lock(name, rest, ceilings);
    for (answer, (asset, _, _)) in trick(&w).iter().zip(ASSETS) {
        assert_eq!(*answer, format!("Abnormal: {asset}"));
    }
    w.complete();

    let mut w = World::with_lock(name, rest, ceilings);
    let replayed = replay(&mut w, loans);
    w.take_out();
    assert_eq!(w.fields(false), without.settings);
    let loan = [
        (SUPPLY_COLLATERAL, "XLM", 100 * UNIT),
        (BORROW, "USDC", UNIT),
    ];
    assert_eq!(w.straight(&w.somebody(), &loan), DONE);
    w.complete();

    // The whole real transaction with the lock: what it used, and what the lock adds to the loan in it.
    let limits = limits(&w);
    let mut whole = [0i64; 2];
    let mut too_big = 0;
    for (l, plain) in replayed.iter().zip(&without.loans) {
        let sum: [i64; 2] = std::array::from_fn(|i| l.real[i] + l.used[i] - plain.used[i]);
        whole = std::array::from_fn(|i| whole[i].max(sum[i]));
        too_big += (0..2).any(|i| sum[i] > limits[i]) as u32;
    }
    let mut out = split_up(&replayed);
    out["calls_in"] = json!(signed);
    out["calls_out"] = json!(["door: give_back"]);
    out["through"] = json!(replayed.iter().filter(|l| l.answer == DONE).count());
    out["most_that_one_loan_uses"] = usage(&replayed);
    out["real_transactions_with_the_lock"] = json!({ "most_instructions": whole[0], "most_memory": whole[1], "over_the_limit": too_big });
    out
}

/// The study in eval/real-loans counts the same loans without a contract. Its ceiling is 5% of what lenders had
/// on 17 December, not on the day of the copy. With that number of tokens the real door has to refuse the same.
fn as_in_the_study(name: &str, loans: &[Value]) -> Value {
    let called = ["Fixed v2.1", "BLNT Fixed"][POOLS.iter().position(|p| *p == name).unwrap()];
    let file = |f: &str| parse(&std::fs::read_to_string(path("real-loans").join(f)).unwrap());
    let had = file("supply-at-start.json");
    let had = ASSETS.map(|a| had[format!("{called} {}", a.0)].as_i64().unwrap() as i128);
    let mut w = World::with_lock(name, 4, had.map(|n| n * CEILINGS[0] / 100));
    let ours = split_up(&replay(&mut w, loans))["refused"].clone();
    let theirs = &file("results.json")["hourly_limit"]["door"]["refused"]["5%"]["list"];
    let theirs = theirs.as_array().unwrap().iter();
    let theirs = theirs.filter(|r| r["pool"] == called && r["loan"] == true);
    let tx = |r: &Value| r["tx"].clone();
    let ours: Vec<_> = ours.as_array().unwrap().iter().map(tx).collect();
    assert_eq!(ours, theirs.map(tx).collect::<Vec<_>>());
    json!({ "refused": ours, "the_same_as_in_eval_real_loans": true })
}

fn report(name: &str, loans: &[Value]) -> Value {
    let loans: Vec<Value> = loans
        .iter()
        .filter(|l| l["pool"] == name)
        .cloned()
        .collect();
    let flash = loans.iter().filter(|l| l["calls"][0].get("loan").is_some());

    // Without the lock the copy has to do what the real pool did, or nothing here would count.
    let mut w = World::new(name);
    let without = Without {
        settings: w.fields(false),
        everything: w.fields(true),
        day: ordinary(&World::new(name), false),
        loans: replay(&mut w, &loans),
    };
    w.complete();
    for l in &without.loans {
        assert!(l.answer == DONE && l.same, "without the lock: {}", l.tx);
        if l.used[0] > l.real[0] || l.used[1] > l.real[1] {
            println!(
                "{name}: above the real transaction: {} {:?} {:?}",
                l.tx, l.used, l.real
            );
        }
    }
    let paid = trick(&World::new(name));
    assert!(paid.iter().all(|a| a == "paid"), "{paid:?}");

    let deposits = World::new(name).deposits();
    let part = |percent: i128| deposits.map(|n| n * percent / 100);
    let ([on_ice, frozen], ceilings, study) = std::thread::scope(|s| {
        let (loans, without, usual) = (&loans, &without, part(CEILINGS[0]));
        let runs = [2, 4].map(|rest| s.spawn(move || locked(name, rest, usual, loans, without)));
        let others = CEILINGS.map(|percent| {
            let ceilings = part(percent);
            s.spawn(move || with_ceilings(name, loans, ceilings))
        });
        let study = s.spawn(move || as_in_the_study(name, loans));
        (
            runs.map(|run| run.join().unwrap()),
            others.map(|run| run.join().unwrap()),
            study.join().unwrap(),
        )
    });
    let ceilings: BTreeMap<_, _> = CEILINGS
        .iter()
        .map(|c| format!("{c}% of the deposits"))
        .zip(ceilings)
        .collect();
    let open = |flash_only: bool| {
        let all = loans.iter().filter(|l| stayed_open(l));
        all.filter(|l| !flash_only || l["calls"][0].get("loan").is_some())
            .count()
    };
    json!({
        "ledger": w.copy["ledger"],
        "closed_at": w.copy["closed_at"],
        "network_limits": w.copy["limits"],
        "fields_compared": { "settings": without.settings.len(), "all": without.everything.len() },
        "loans": loans.len(),
        "loans_that_stayed_open": open(false),
        "flash_loans_that_stayed_open": open(true),
        "flash_loans_among_them": flash.count(),
        "as_recorded_without_the_lock": without.loans.len(),
        "most_that_one_loan_uses_without_the_lock": usage(&without.loans),
        "false_price_without_the_lock": paid,
        "false_price_with_the_lock": "refused",
        "same_with_and_without": without.day.iter().map(|s| s.split(':').next().unwrap()).collect::<Vec<_>>(),
        "closed_status_2": on_ice,
        "closed_status_4": frozen,
        "ceilings": ceilings,
        "ceiling_of_5_percent_of_the_deposits_on_17_december": study,
    })
}

fn main() {
    // Only the message: the events after it hold more of the pools' data than anybody needs in a log.
    std::panic::set_hook(Box::new(|info| {
        let text = info.to_string();
        eprintln!("{}", text.split("Event log").next().unwrap());
    }));
    let loans: Vec<Value> = read("loans.jsonl").lines().map(parse).collect();
    let loans = &loans;
    let args: Vec<String> = std::env::args().skip(1).collect();
    if let [mode, folder] = &args[..] {
        assert_eq!(mode, "boxes");
        return boxes::measure(folder, loans);
    }
    let results: serde_json::Map<String, Value> = std::thread::scope(|s| {
        let runs = POOLS.map(|name| (name, s.spawn(move || report(name, loans))));
        let done = runs
            .into_iter()
            .map(|(name, run)| (name.to_string(), run.join().unwrap()));
        done.collect()
    });
    let text = serde_json::to_string_pretty(&results).unwrap() + "\n";
    std::fs::write(path("rehearsal/results.json"), &text).unwrap();
    println!("{text}");
}
