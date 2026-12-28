//! One pool, its people, and the rounds they live through. All people are simulated.
use crate::past::FeedWithPast;
use crate::prices::{draw, Moment, Story, USTRY, WARM_UP, XLM};
use firebreak_core::Round;
use firebreak_door::{Door, DoorClient, Outcome};
use firebreak_fixtures::{
    deploy_feed, deploy_pool, pool, wasm, Backstop, Request, BORROW, ONE, REPAY, SUPPLY_COLLATERAL,
    UNIT, WITHDRAW, WITHDRAW_COLLATERAL,
};
use firebreak_policy::{
    Asset as Name, Policy, PolicyEngine, PolicyEngineClient, RefCfg, RefSource,
};
use guarded_feed::{Asset as Wanted, GuardedFeed, SourceClient};
use serde_json::{json, Value};
use soroban_sdk::{
    contract, contractimpl,
    testutils::{Address as _, EnvTestConfig, Ledger as _, Register},
    token::{StellarAssetClient, TokenClient},
    vec, Address, ConstructorArgs, Env, Error, IntoVal, InvokeError, Map, Symbol, TryFromVal, Val,
    Vec as SVec,
};
use std::collections::BTreeMap;
use thin_market_oracle::{Asset, ThinMarketOracleClient};

pub const USDC: usize = 0;
/// The door's limit between two sources and its oldest price. The guarded feed gets the same.
pub const GAP_BPS: u32 = 690;
pub const MAX_AGE: u64 = 600;

/// What lenders had in February, for USDC, XLM and USTRY. The last is our own number: enough for
/// the attacker's collateral and a few small loans.
const DEPOSITS: [i128; 3] = [7_488_318 * UNIT, 115_961_262 * UNIT, 180_000 * UNIT];
/// What people owed then.
const USDC_OWED: i128 = 6_017_815 * UNIT;
const XLM_OWED: i128 = 8_300_804 * UNIT;
/// What February's attacker put in.
const ATTACKERS_USTRY: i128 = 153_164 * UNIT;
const BORROWERS: u8 = 30;
/// More than there is. Blend takes no more than it is owed and gives no more than somebody has.
pub const ALL: i128 = 1_000_000_000 * UNIT;

// Blend's request types that the fixtures don't name.
const SUPPLY: u32 = 0;
pub const FILL_LIQUIDATION: u32 = 6;
const DELETE_AUCTION: u32 = 9;

/// Added to the door's reason for a refusal. Its own errors are 1 to 7, Blend's 1200 and up.
const DOOR_REFUSED: u32 = 100;
const WENT_THROUGH: u32 = 900;
/// A failure without a code of its own. Blend fails like that when its feed gives no price.
pub const NO_CODE: u32 = 901;

#[derive(Clone, Copy)]
pub struct Design {
    pub name: &'static str,
    /// The pool reads a guarded feed of so many sources. With 0 it reads source A.
    pub feed: usize,
    /// The door stands in front, with this `require_ref`.
    pub door: Option<bool>,
    /// So many second sources the door asks. One that agrees is enough.
    pub seconds: usize,
    /// The door's first source is the pool's guarded feed instead of source A.
    pub judges_the_feed: bool,
}

type List<'a> = [(u32, &'a Address, i128)];
type Answer = Result<(), u32>;

/// Makes a call and then fails on purpose, so that nothing stays of it. Its error says how it went.
#[contract]
pub struct Trial;

#[contractimpl]
impl Trial {
    pub fn run(e: Env, on: Address, func: Symbol, args: SVec<Val>) -> Val {
        let code = call(&e, &on, &func, args).err().unwrap_or(WENT_THROUGH);
        Error::from_contract_error(code).to_val()
    }
}

fn call(e: &Env, on: &Address, func: &Symbol, args: SVec<Val>) -> Answer {
    match e.try_invoke_contract::<Val, InvokeError>(on, func, args) {
        Ok(answer) => match answer.ok().and_then(|v| Outcome::try_from_val(e, &v).ok()) {
            Some(Outcome::Refused(_, why)) => Err(DOOR_REFUSED + why as u32),
            _ => Ok(()),
        },
        Err(Ok(InvokeError::Contract(code))) => Err(code),
        Err(_) => Err(NO_CODE),
    }
}

pub fn env() -> Env {
    let e = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    e.cost_estimate().budget().reset_unlimited();
    e.cost_estimate().disable_resource_limits(); // a trial has more inside than one request
    e.ledger().with_mut(|l| {
        l.min_persistent_entry_ttl = 1_000_000;
        l.min_temp_entry_ttl = 1_000_000;
        l.max_entry_ttl = 3_110_400;
    });
    e
}

/// The built contract from `FIREBREAK_WASM_DIR`, or else the native code.
fn deploy(e: &Env, name: &str, native: impl Register, args: impl ConstructorArgs) -> Address {
    match wasm(name) {
        Some(code) => e.register(code.as_slice(), args),
        None => e.register(native, args),
    }
}

/// YieldBlox's loan rules in February for USDC, XLM and USTRY, as in crates/replay-lab.
fn reserves() -> [pool::ReserveConfig; 3] {
    let usdc = pool::ReserveConfig {
        index: 0,
        decimals: 7,
        enabled: true,
        c_factor: 9_500_000,
        l_factor: 9_500_000,
        max_util: 9_500_000,
        util: 8_000_000,
        r_base: 300_000,
        r_one: 400_000,
        r_two: 1_200_000,
        r_three: 50_000_000,
        reactivity: 20,
        supply_cap: 2_000_000_000_000_000,
    };
    let xlm = pool::ReserveConfig {
        index: 1,
        c_factor: 7_500_000,
        l_factor: 7_500_000,
        max_util: 7_000_000,
        util: 5_000_000,
        r_base: 100_000,
        r_two: 3_000_000,
        supply_cap: 10_000_000_000_000_000,
        ..usdc.clone()
    };
    let ustry = pool::ReserveConfig {
        index: 2,
        c_factor: 9_000_000,
        l_factor: 9_000_000,
        max_util: 8_000_000,
        r_one: 200_000,
        r_two: 1_000_000,
        supply_cap: 2_500_000_000_000,
        ..xlm.clone()
    };
    [usdc, xlm, ustry]
}

/// A loan's health is its collateral times this, divided by its debt.
fn factor(collateral: usize, debt: usize) -> f64 {
    let r = reserves();
    r[collateral].c_factor as f64 * r[debt].l_factor as f64 / 1e14
}

/// The part of a loan, in percent, whose sale brings its health to 1.09. Blend takes a sale that
/// brings it to between 1.03 and 1.15, or a sale of everything.
fn part(has: f64, owes: f64, factor: f64) -> u32 {
    let premium = 1.5 - factor / 2.0; // collateral that Blend gives for each dollar of debt
    let part = (1.09 - has * factor / owes) / (1.09 - factor * premium);
    if part > 0.95 {
        100
    } else {
        (100.0 * part).round().max(1.0) as u32
    }
}

fn usd(tokens: i128, price: i128) -> f64 {
    tokens as f64 / UNIT as f64 * price as f64 / ONE as f64
}

fn cents(usd: f64) -> f64 {
    (usd * 100.0).round() / 100.0
}

/// XLM against USDC, watched by the liquidators. In Blend's shares.
pub struct Loan {
    who: Address,
    has: i128,
    owes: i128,
    on_sale: bool,
}

/// Who, the collateral and how much of it, the debt and how much of it.
type Position = (Address, usize, i128, usize, i128);

pub struct World {
    pub e: Env,
    pub pool: pool::Client<'static>,
    door: Option<Address>,
    /// Source A, B and C.
    pub sources: [ThinMarketOracleClient<'static>; 3],
    /// Where the pool reads its prices.
    oracle: Address,
    trial: Address,
    /// USDC, XLM and USTRY.
    pub tokens: [Address; 3],
    /// The newest prices that the pool could read.
    heard: [i128; 3],
    /// What one share of a deposit and of a debt is worth in tokens, at 12 decimals.
    rates: [[i128; 2]; 3],
    /// The asset the story is about, and the other one.
    assets: [usize; 2],

    pub lender: Address,
    /// Owes February's XLM.
    owing: Address,
    /// Two who only ask. Their collateral is the story's asset, and the other one.
    pub holders: [Address; 2],
    /// The same with a health of 0.8. Nobody liquidates them, so everybody can keep asking.
    pub under: [Address; 2],
    /// A liquidation of this one runs all the time.
    pub on_sale: Address,
    pub attacker: Address,
    /// Owes USTRY, sleeps, and is liquidated at the false price by `bidder`.
    victim: Address,
    bidder: Address,
    pub liquidator: Address,
    backstop: Address,
}

impl World {
    /// The pool after the people came in, at number [`WARM_UP`] of the story.
    pub fn new(design: &Design, story: &Story, hash: &[u8; 32]) -> (World, Vec<Loan>) {
        let e = env();
        let mut first = story.moments[0].clone();
        e.ledger().with_mut(|l| {
            l.timestamp = first.now;
            l.sequence_number = first.ledger;
        });
        let admin = Address::generate(&e);
        let token = || {
            e.register_stellar_asset_contract_v2(admin.clone())
                .address()
        };
        let (tokens, blnd) = ([token(), token(), token()], token());
        let sources = [(); 3].map(|_| deploy_feed(&e, 14));
        let oracle = if design.feed > 0 {
            let read = sources[..design.feed].iter().map(|s| s.address.clone());
            let args = (SVec::from_iter(&e, read), GAP_BPS, MAX_AGE);
            let feed = deploy(&e, "guarded_feed", GuardedFeed, args.clone());
            match design.judges_the_feed {
                true => e.register(FeedWithPast, (feed, args.0)),
                false => feed,
            }
        } else {
            sources[0].address.clone()
        };
        let backstop = e.register(Backstop, ());
        let id = deploy_pool(&e, &admin, &oracle, &backstop, &blnd);
        e.mock_all_auths_allowing_non_root_auth();
        let pool = pool::Client::new(&e, &id);
        pool.update_pool(&1_000_000, &6, &(5 * ONE)); // six assets at most, five dollars at least
        for (token, config) in tokens.iter().zip(reserves()) {
            pool.queue_set_reserve(token, &config);
            pool.set_reserve(token);
        }
        pool.set_status(&3);
        assert_eq!(pool.update_status(), 1);
        let person = || {
            let who = Address::generate(&e);
            for token in &tokens {
                StellarAssetClient::new(&e, token).mint(&who, &(10 * ALL));
            }
            who
        };
        let mut w = World {
            door: None,
            trial: e.register(Trial, ()),
            heard: [0; 3],
            rates: [[0; 2]; 3],
            assets: [story.asset, XLM + USTRY - story.asset],
            lender: person(),
            owing: person(),
            holders: [person(), person()],
            under: [person(), person()],
            on_sale: person(),
            attacker: person(),
            victim: person(),
            bidder: person(),
            liquidator: person(),
            backstop,
            pool,
            sources,
            oracle,
            tokens: tokens.clone(),
            e: e.clone(),
        };

        let price = story.moments[WARM_UP].a.map(|r| r.unwrap().price);
        // A loan with this health at the prices of the moment when the people come in.
        let loan = |who: &Address, collateral: usize, debt: usize, owes: i128, health: f64| {
            let needs = usd(owes, price[debt]) * health / factor(collateral, debt);
            let has = needs / usd(UNIT, price[collateral]) * UNIT as f64;
            (who.clone(), collateral, has as i128, debt, owes)
        };
        let small = 1_000 * UNIT;
        let [asset, other] = w.assets;
        // Too much debt for their collateral, so they borrow while both sources say half as much again.
        let early: [Position; 3] = [
            loan(&w.under[0], asset, USDC, small, 0.8),
            loan(&w.under[1], other, USDC, small, 0.8),
            loan(&w.on_sale, asset, USDC, small, 0.97),
        ];
        let borrowers = (0..BORROWERS).map(|i| {
            let health = 1.05 + (draw(hash, i) >> 16) as f64 / 65_536.0;
            loan(&person(), XLM, USDC, USDC_OWED / BORROWERS as i128, health)
        });
        let mut late: Vec<Position> = std::vec![
            loan(&w.owing, USDC, XLM, XLM_OWED, 1.5),
            (w.victim.clone(), USDC, 40_000 * UNIT, USTRY, 10_000 * UNIT),
        ];
        late.extend(borrowers);
        late.extend([
            loan(&w.holders[0], asset, USDC, small, 1.5),
            loan(&w.holders[1], other, USDC, small, 1.5),
        ]);

        for (m, r) in first.a.iter_mut().zip(first.truth).skip(1) {
            m.as_mut().unwrap().price = r * 3 / 2;
        }
        // Five minutes older, so that B's next real round is a new one in any case.
        first.b = first.a.map(|r| {
            r.map(|r| Round {
                ts: r.ts - 300,
                ..r
            })
        });
        first.c = first.b;
        w.publish(&first);
        let mut rest = DEPOSITS;
        rest[USTRY] -= ATTACKERS_USTRY;
        for (_, collateral, has, ..) in early.iter().chain(&late) {
            rest[*collateral] -= has;
        }
        let deposits: Vec<_> = (w.tokens.iter().zip(rest))
            .filter(|(_, n)| *n > 0)
            .map(|(token, n)| (SUPPLY, token, n))
            .collect();
        w.submit(&w.lender, &deposits).unwrap();
        w.enter(&early);
        for m in &story.moments[1..=WARM_UP] {
            w.publish(m);
        }
        w.enter(&late);
        let ustry = [(SUPPLY_COLLATERAL, &w.tokens[USTRY], ATTACKERS_USTRY)];
        w.submit(&w.attacker, &ustry).unwrap();
        let percent = w.percent(&w.on_sale, USDC, asset);
        w.sell(&w.on_sale, USDC, asset, percent).unwrap();
        w.door = design.door.map(|_| w.install(design));
        let watched = late[2..][..BORROWERS as usize].iter();
        let loans = watched.map(|p| w.loan(&p.0)).collect();
        (w, loans)
    }

    /// First all bring their collateral, then all borrow: some lend what others need.
    fn enter(&self, people: &[Position]) {
        for (who, collateral, has, ..) in people {
            let list = [(SUPPLY_COLLATERAL, &self.tokens[*collateral], *has)];
            self.submit(who, &list).unwrap();
        }
        for (who, _, _, debt, owes) in people {
            let list = [(BORROW, &self.tokens[*debt], *owes)];
            self.submit(who, &list).unwrap();
        }
    }

    /// The door with the numbers from eval/thresholds.json, source B or B and C as its second
    /// sources, and a ceiling of 5% of the deposits.
    fn install(&self, design: &Design) -> Address {
        let first = match design.judges_the_feed {
            true => &self.oracle,
            false => &self.sources[0].address,
        };
        let (e, pool) = (&self.e, &self.pool.address);
        let (owner, guardian) = (Address::generate(e), Address::generate(e)); // Shadow needs no guardian
        let engine = deploy(e, "firebreak_policy", PolicyEngine, (&owner, guardian));
        let door = deploy(e, "firebreak_door", Door, (&owner, pool, &engine));
        let (engine, client) = (
            PolicyEngineClient::new(e, &engine),
            DoorClient::new(e, &door),
        );
        for (token, deposits) in self.tokens.iter().zip(DEPOSITS) {
            let name = Name::Stellar(token.clone());
            let refs = self.sources[1..][..design.seconds].iter().map(|s| RefCfg {
                source: RefSource::Sep40(s.address.clone(), name.clone()),
                max_age: MAX_AGE,
            });
            let refs = SVec::from_iter(e, refs);
            let policy = Policy {
                feed: first.clone(),
                feed_asset: name,
                records: 19,
                min_history: 9,
                max_dev_bps: 750,
                max_age: MAX_AGE,
                refs,
                ref_max_dev_bps: GAP_BPS,
                require_ref: design.door.unwrap(),
                level: 2,
                min_hold_ledgers: 360,
                normal_rounds: 6,
                band_bps: 750,
            };
            engine.set_policy(pool, token, &policy);
            client.set_rule(token, &(deposits / 20), &100);
        }
        self.pool.propose_admin(&door);
        client.install();
        door
    }

    /// The next round: time passes, and all sources say what they have to say.
    pub fn publish(&mut self, m: &Moment) {
        self.e.ledger().with_mut(|l| {
            l.timestamp = m.now;
            l.sequence_number = m.ledger;
        });
        for (source, rounds) in self.sources.iter().zip([&m.a, &m.b, &m.c]) {
            for (token, round) in self.tokens.iter().zip(rounds) {
                if let Some(r) = round {
                    source.set_price(&Asset::Stellar(token.clone()), &r.price, &r.ts);
                }
            }
        }
        let oracle = SourceClient::new(&self.e, &self.oracle);
        for (i, token) in self.tokens.iter().enumerate() {
            if let Some(p) = oracle.lastprice(&Wanted::Stellar(token.clone())) {
                self.heard[i] = p.price;
            }
            let r = self.pool.get_reserve(token).data;
            self.rates[i] = [r.b_rate, r.d_rate];
        }
    }

    // ---- requests

    fn requests(&self, who: &Address, list: &List) -> SVec<Val> {
        let requests = list.iter().map(|(kind, address, amount)| Request {
            request_type: *kind,
            address: (*address).clone(),
            amount: *amount,
        });
        (who, who, who, SVec::from_iter(&self.e, requests)).into_val(&self.e)
    }

    fn call(&self, on: &Address, func: &str, args: SVec<Val>) -> Answer {
        call(&self.e, on, &Symbol::new(&self.e, func), args)
    }

    /// What would come of a call now. Nothing stays of it.
    fn trial(&self, on: &Address, func: &str, args: SVec<Val>) -> Answer {
        let args = (on, Symbol::new(&self.e, func), args).into_val(&self.e);
        match self.call(&self.trial, "run", args) {
            Err(WENT_THROUGH) => Ok(()),
            answer => answer,
        }
    }

    /// At the door, if there is one, and if that refuses, at the pool. The reason is the first one's.
    fn anywhere(&self, go: impl Fn(&Address) -> Answer) -> Answer {
        let pool = &self.pool.address;
        match &self.door {
            Some(door) => go(door).or_else(|why| go(pool).map_err(|_| why)),
            None => go(pool),
        }
    }

    pub fn submit(&self, who: &Address, list: &List) -> Answer {
        self.anywhere(|on| self.call(on, "submit", self.requests(who, list)))
    }

    pub fn could(&self, who: &Address, list: &List) -> Answer {
        self.anywhere(|on| self.trial(on, "submit", self.requests(who, list)))
    }

    // ---- liquidations

    /// Blend's arguments for selling this part of a loan.
    fn sale(&self, who: &Address, debt: usize, collateral: usize, percent: u32) -> SVec<Val> {
        let only = |i: usize| vec![&self.e, self.tokens[i].clone()];
        (0u32, who, only(debt), only(collateral), percent).into_val(&self.e)
    }

    /// The part that Blend lets others sell, at the prices the pool reads.
    fn percent(&self, who: &Address, debt: usize, collateral: usize) -> u32 {
        let [has, owes] = self.worth(who, &self.heard);
        part(has, owes, factor(collateral, debt))
    }

    pub fn sell(&self, who: &Address, debt: usize, collateral: usize, percent: u32) -> Answer {
        let args = self.sale(who, debt, collateral, percent);
        self.call(&self.pool.address, "new_auction", args)
    }

    /// Collateral and debt in dollars at these prices.
    fn worth(&self, who: &Address, prices: &[i128; 3]) -> [f64; 2] {
        let p = self.pool.get_positions(who);
        [(p.collateral, 0), (p.liabilities, 1)].map(|(held, side)| {
            let each = held.iter().map(|(i, shares)| {
                let i = i as usize;
                self.dollars(i, side, shares, prices)
            });
            each.sum()
        })
    }

    /// Shares of a deposit (side 0) or of a debt (side 1), in dollars.
    fn dollars(&self, asset: usize, side: usize, shares: i128, prices: &[i128; 3]) -> f64 {
        usd(shares, prices[asset]) * self.rates[asset][side] as f64 / 1e12
    }

    fn loan(&self, who: &Address) -> Loan {
        let p = self.pool.get_positions(who);
        Loan {
            who: who.clone(),
            has: p.collateral.get(XLM as u32).unwrap_or(0),
            owes: p.liabilities.get(USDC as u32).unwrap_or(0),
            on_sale: false,
        }
    }

    /// Honest liquidators, once a round: they start what the pool lets them start, and take over
    /// what pays 2% at true prices. They keep no debt.
    fn liquidate(&self, loans: &mut [Loan], truth: &[i128; 3], sales: &mut Sales) {
        for loan in loans {
            if loan.on_sale {
                let sale = self.pool.get_auction(&0, &loan.who);
                let age = self.e.ledger().sequence() as f64 - sale.block as f64;
                // The buyer gets a growing part of the collateral for 200 ledgers, and pays a
                // falling part of the debt for the next 200.
                let (gets, pays) = (age.min(200.0) / 200.0, (400.0 - age).min(200.0) / 200.0);
                let sum = |side: usize, held: &Map<Address, i128>| {
                    let asset = [XLM, USDC][side];
                    let shares = held.get(self.tokens[asset].clone()).unwrap_or(0);
                    self.dollars(asset, side, shares, truth)
                };
                if gets * sum(0, &sale.lot) >= 1.02 * pays.max(0.0) * sum(1, &sale.bid) {
                    let list = [
                        (FILL_LIQUIDATION, &loan.who, 100),
                        (REPAY, &self.tokens[USDC], ALL),
                        (WITHDRAW_COLLATERAL, &self.tokens[XLM], ALL),
                    ];
                    let args = self.requests(&self.liquidator, &list);
                    self.call(&self.pool.address, "submit", args).unwrap();
                    sales.done += 1;
                    *loan = self.loan(&loan.who);
                }
            } else {
                let has = self.dollars(XLM, 0, loan.has, &self.heard);
                let owes = self.dollars(USDC, 1, loan.owes, &self.heard);
                if has * factor(XLM, USDC) < owes {
                    let percent = part(has, owes, factor(XLM, USDC));
                    loan.on_sale = self.sell(&loan.who, USDC, XLM, percent).is_ok();
                    if loan.on_sale {
                        sales.begun += 1;
                    } else {
                        sales.refused += 1;
                    }
                }
            }
        }
    }

    // ---- attacks

    /// The attacker borrows as much of an asset as anybody lets it. Returns how much that was.
    fn grab(&self, asset: usize) -> i128 {
        let token = &self.tokens[asset];
        // If not even one token passes, no larger loan does.
        if self
            .could(&self.attacker, &[(BORROW, token, UNIT)])
            .is_err()
        {
            return 0;
        }
        let r = self.pool.get_reserve(token);
        let tokens = |shares: i128, rate: i128| shares * rate / 1_000_000_000_000;
        let lent = tokens(r.data.b_supply, r.data.b_rate);
        let owed = tokens(r.data.d_supply, r.data.d_rate);
        let mut left = lent * r.config.max_util as i128 / 10_000_000 - owed - UNIT;
        let (mut got, mut ask) = (0, left);
        while ask >= UNIT {
            if self.submit(&self.attacker, &[(BORROW, token, ask)]).is_ok() {
                got += ask;
                left -= ask;
                ask = ask.min(left);
            } else {
                ask /= 2;
            }
        }
        got
    }

    /// The second attacker takes what the liquidation at the false price gives after 400 ledgers:
    /// all the collateral for nothing. Returns the USDC.
    fn rob(&self) -> i128 {
        let usdc = &self.tokens[USDC];
        let has = || TokenClient::new(&self.e, usdc).balance(&self.bidder);
        let before = has();
        let list = [
            (FILL_LIQUIDATION, &self.victim, 100),
            (WITHDRAW_COLLATERAL, usdc, ALL),
        ];
        let args = self.requests(&self.bidder, &list);
        self.call(&self.pool.address, "submit", args).unwrap();
        has() - before
    }

    // ---- questions

    /// Every question, tried and undone. All are honest but the one that ends a liquidation for free.
    pub fn ask(&self) -> Vec<(&'static str, Answer)> {
        let usdc = &self.tokens[USDC];
        let [asset, other] = self.assets;
        let token = &self.tokens[asset];
        let [holder, bystander] = &self.holders;
        let sold = &self.on_sale;
        let end = (DELETE_AUCTION, sold, 0);
        let as_much_again = self.collateral(sold, asset);
        let lists: [(&'static str, &Address, &List); 11] = [
            ("borrow", holder, &[(BORROW, usdc, 10 * UNIT)]),
            (
                "add collateral",
                holder,
                &[(SUPPLY_COLLATERAL, token, 10 * UNIT)],
            ),
            ("pay back", holder, &[(REPAY, usdc, 10 * UNIT)]),
            (
                "take collateral out",
                holder,
                &[(WITHDRAW_COLLATERAL, token, UNIT)],
            ),
            (
                "leave with everything",
                holder,
                &[(REPAY, usdc, ALL), (WITHDRAW_COLLATERAL, token, ALL)],
            ),
            (
                "take a deposit back",
                &self.lender,
                &[(WITHDRAW, usdc, 1_000 * UNIT)],
            ),
            (
                "borrow against another asset",
                bystander,
                &[(BORROW, usdc, 10 * UNIT)],
            ),
            (
                "save a loan by adding as much again",
                sold,
                &[(SUPPLY_COLLATERAL, token, as_much_again), end],
            ),
            (
                "save a loan by paying half",
                sold,
                &[(REPAY, usdc, 500 * UNIT), end],
            ),
            (
                "save a loan by paying everything",
                sold,
                &[(REPAY, usdc, ALL), end],
            ),
            ("end a right liquidation for free", sold, &[end]),
        ];
        let mut answers: Vec<_> = lists
            .into_iter()
            .map(|(question, who, list)| (question, self.could(who, list)))
            .collect();
        for (question, who, collateral) in [
            ("liquidate", &self.under[0], asset),
            ("liquidate against another asset", &self.under[1], other),
        ] {
            let percent = self.percent(who, USDC, collateral);
            let args = self.sale(who, USDC, collateral, percent);
            answers.push((
                question,
                self.trial(&self.pool.address, "new_auction", args),
            ));
        }
        answers
    }

    /// Tokens.
    fn collateral(&self, who: &Address, asset: usize) -> i128 {
        let shares = self.pool.get_positions(who).collateral.get(asset as u32);
        shares.unwrap() * self.rates[asset][0] / 1_000_000_000_000
    }
}

#[derive(Default)]
struct Sales {
    begun: u32,
    done: u32,
    refused: u32,
}

#[derive(Default)]
struct Tally {
    refused: u32,
    why: BTreeMap<String, u32>,
}

/// One pool lives through one story.
pub fn run(design: &Design, story: &Story, hash: &[u8; 32]) -> Value {
    let (mut w, mut loans) = World::new(design, story, hash);
    let rounds = &story.moments[WARM_UP + 1..];
    let mut tally: BTreeMap<&str, Tally> = BTreeMap::new();
    let mut sales = Sales::default();
    let (mut taken, mut taken_usd) = ([0; 3], 0.0);
    let mut hours: BTreeMap<u64, [i128; 3]> = BTreeMap::new();
    let (mut sold_at, mut robbed) = (None, 0);
    for m in rounds {
        w.publish(m);
        if m.lie {
            for asset in [USDC, XLM] {
                let got = w.grab(asset);
                taken[asset] += got;
                taken_usd += usd(got, m.truth[asset]);
                hours.entry(m.now / 3600).or_default()[asset] += got;
            }
            // All of the loan, as soon as the false price has made it bad enough for that.
            if sold_at.is_none() && w.sell(&w.victim, USTRY, USDC, 100).is_ok() {
                sold_at = Some(m.ledger);
            }
        }
        if robbed == 0 && sold_at.is_some_and(|at| m.ledger > at + 400) {
            robbed = w.rob();
        }
        w.liquidate(&mut loans, &m.truth, &mut sales);
        for (question, answer) in w.ask() {
            let t = tally.entry(question).or_default();
            if let Err(code) = answer {
                t.refused += 1;
                *t.why.entry(code.to_string()).or_default() += 1;
            }
        }
    }

    // The door's ceiling counts a clock hour and the one before it.
    let most = hours.iter().flat_map(|(hour, now)| {
        let before = hours.get(&(hour - 1)).copied().unwrap_or_default();
        [USDC, XLM].map(|i| (before[i] + now[i]) as f64 / (DEPOSITS[i] / 20) as f64)
    });
    let truth = &rounds.last().unwrap().truth;
    let short = |who: &Address| {
        let [has, owes] = w.worth(who, truth);
        (owes - has).max(0.0)
    };
    let others = [
        &w.owing,
        &w.holders[0],
        &w.holders[1],
        &w.victim,
        &w.bidder,
        &w.liquidator,
        &w.backstop,
    ];
    let others = loans.iter().map(|l| &l.who).chain(others);
    let minutes = |rounds: u32| 5 * rounds;
    json!({
        "story": story.name,
        "design": design.name,
        "minutes": minutes(rounds.len() as u32),
        "minutes_with_a_false_price": 5 * rounds.iter().filter(|m| m.lie).count(),
        "left_at_a_false_price_usd": cents(taken_usd + usd(robbed, ONE)),
        "loans_at_a_false_price": {
            "usd": cents(taken_usd),
            "USDC": taken[USDC] / UNIT,
            "XLM": taken[XLM] / UNIT,
            "most_in_two_clock_hours_as_part_of_the_ceiling": cents(most.fold(0.0, f64::max)),
        },
        "taken_in_a_false_liquidation_usd": cents(usd(robbed, ONE)),
        "refused_minutes": tally.iter().map(|(k, t)| (k.to_string(), json!(minutes(t.refused)))).collect::<serde_json::Map<_, _>>(),
        "reasons_in_rounds": tally.iter().filter(|(_, t)| t.refused > 0).map(|(k, t)| (k.to_string(), json!(t.why))).collect::<serde_json::Map<_, _>>(),
        "liquidations": { "begun": sales.begun, "done": sales.done, "refused": sales.refused },
        "bad_debt_usd": { "attacker": cents(short(&w.attacker)), "others": cents(others.map(short).sum()) },
    })
}

/// What the same loan costs in this design: 10,000 XLM in and 500 USDC out, by somebody new.
/// Only built contract files have an instruction count that means anything.
pub fn cost(design: &Design, story: &Story, hash: &[u8; 32]) -> Value {
    assert!(wasm("firebreak_door").is_some(), "set FIREBREAK_WASM_DIR");
    let (w, _) = World::new(design, story, hash);
    let list = [
        (SUPPLY_COLLATERAL, &w.tokens[XLM], 10_000 * UNIT),
        (BORROW, &w.tokens[USDC], 500 * UNIT),
    ];
    let on = w.door.as_ref().unwrap_or(&w.pool.address);
    let args = w.requests(&w.liquidator, &list);
    w.call(on, "submit", args).unwrap();
    let r = w.e.cost_estimate().resources();
    json!({
        "design": design.name,
        "instructions": r.instructions,
        "memory_bytes": r.mem_bytes,
        "ledger_entries_read": r.memory_read_entries + r.disk_read_entries,
        "ledger_entries_written": r.write_entries,
    })
}
