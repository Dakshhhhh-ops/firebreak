//! The unchanged door, the switch, Blend's deployed pool code and the deployed
//! pool-status-admin together. The calls of borrowers carry real signatures.
//!
//! `FIREBREAK_WASM_DIR=<dir>` runs the same tests on the built contract WASMs
//! instead of the native code.
extern crate std;

mod attacks;
#[cfg(feature = "boxes")]
mod boxes;
mod limits;
mod loans;
mod others;
mod owners;
mod precept;
mod random;
#[path = "../../../firebreak-door/src/test/signed.rs"]
mod signed;
#[path = "../../../firebreak-door/src/test/twins.rs"]
mod twins;
mod ways;

use crate::*;
use firebreak_door::{pool, Door, DoorClient, Outcome, Why};
use firebreak_fixtures::{
    deploy_feed, deploy_status_admin, status_admin as fixture_admin, wasm, World, BORROW, ONE,
    REPAY, SUPPLY_COLLATERAL, UNIT, WITHDRAW, WITHDRAW_COLLATERAL,
};
use firebreak_policy::{
    Asset as Name, Policy, PolicyEngine, PolicyEngineClient, RefCfg, RefSource,
};
use signed::Account;
use soroban_sdk::{
    testutils::{Address as _, Ledger as _, MockAuthInvoke},
    token::TokenClient,
    vec, ConversionError, InvokeError, Symbol,
};
use std::vec::Vec as List;
use thin_market_oracle::{Asset as FeedAsset, ThinMarketOracleClient};

const SUPPLY: u32 = 0;
const FILL_LIQUIDATION: u32 = 6;
const DELETE_AUCTION: u32 = 9;
/// Blend's share prices have 12 decimals.
const RATE: i128 = 1_000_000_000_000;
/// Tokens an hour, far above what most tests move.
const CAP: i128 = 1_000_000 * UNIT;

const ON_ICE: u32 = 2;
const FROZEN: u32 = 4;
const INVALID_HF: u32 = 1205;
const INVALID_STATUS: u32 = 1206;

/// What a call said. `None` stands for a failure without a contract's code.
type Code = Result<(), Option<u32>>;
/// What the door said.
type Answer = Result<Outcome, Option<u32>>;
type Requests<'a> = [(u32, &'a Address, i128)];

const DONE: Answer = Ok(Outcome::Done);
/// The pool is on ice or frozen, straight and through the door. A frozen pool gives
/// the same answer to a deposit.
const NO_LOANS: Code = Err(Some(INVALID_STATUS));
const STOPPED: Answer = Err(Some(INVALID_STATUS));

struct T {
    w: World,
    /// The pool's status while the door is closed: 2 or 4.
    rest: u32,
    /// Owns the status admin before the switch does, and the door.
    owner: Address,
    status_admin: fixture_admin::Client<'static>,
    switch: SwitchClient<'static>,
    door: DoorClient<'static>,
    engine: PolicyEngineClient<'static>,
    /// The second source, for all three assets.
    second: ThinMarketOracleClient<'static>,
    /// Holds 1,000 USTRY as collateral and owes 100 USDC.
    user: Account,
    /// Holds nothing in the pool.
    spare: Account,
}

/// The pool behind its status admin, the switch as owner of that, and the door
/// in charge, with a policy and a rule for each asset. At rest the pool is on ice.
fn setup() -> T {
    setup_at(ON_ICE)
}

/// For what holds whether the pool rests on ice or frozen.
fn both() -> [T; 2] {
    [ON_ICE, FROZEN].map(setup_at)
}

fn setup_at(rest: u32) -> T {
    let t = bare_at(rest);
    t.hand_over();
    t
}

/// The same with nothing handed over yet. Auth is mocked, except in the calls that
/// say they are signed.
fn bare() -> T {
    bare_at(ON_ICE)
}

fn bare_at(rest: u32) -> T {
    let w = World::new();
    let owner = Address::generate(&w.e);
    owned_by(w, owner, rest)
}

fn owned_by(w: World, owner: Address, rest: u32) -> T {
    let e = &w.e;
    let status_admin = deploy_status_admin(e, &owner);
    w.move_behind(&status_admin);
    status_admin.set_status(&w.pool.address, &0); // as on Fixed v2.1
    let switch = deploy_switch(e, &owner, &w.pool.address, rest);
    let args = (&owner, Address::generate(e)); // Shadow needs no guardian
    let engine = match wasm("firebreak_policy") {
        Some(code) => e.register(code.as_slice(), args),
        None => e.register(PolicyEngine, args),
    };
    let tokens = [&w.usdc, &w.ustry, &w.xlm];
    let t = T {
        door: deploy_door(e, &owner, &switch.address, &engine),
        engine: PolicyEngineClient::new(e, &engine),
        second: deploy_feed(e, 14),
        user: Account::new(e, 1, &tokens, 1_000_000 * UNIT),
        spare: Account::new(e, 2, &tokens, 1_000_000 * UNIT),
        owner,
        status_admin,
        switch,
        rest,
        w,
    };
    t.round(ONE);
    let start = [
        (SUPPLY_COLLATERAL, &t.w.ustry, 1_000),
        (BORROW, &t.w.usdc, 100),
    ];
    t.direct(&t.user, &start).unwrap();
    for asset in t.assets() {
        t.set_policy(asset);
        t.door.set_rule(asset, &CAP, &100);
    }
    t
}

fn deploy_switch(e: &Env, owner: &Address, pool: &Address, rest: u32) -> SwitchClient<'static> {
    let args = (owner, pool, rest);
    let id = match wasm("firebreak_switch") {
        Some(code) => e.register(code.as_slice(), args),
        None => e.register(Switch, args),
    };
    SwitchClient::new(e, &id)
}

fn deploy_door(
    e: &Env,
    owner: &Address,
    switch: &Address,
    engine: &Address,
) -> DoorClient<'static> {
    let args = (owner, switch, engine);
    let id = match wasm("firebreak_door") {
        Some(code) => e.register(code.as_slice(), args),
        None => e.register(Door, args),
    };
    DoorClient::new(e, &id)
}

impl T {
    fn assets(&self) -> [&Address; 3] {
        [&self.w.usdc, &self.w.ustry, &self.w.xlm]
    }

    /// The two calls of the owners.
    fn hand_over(&self) {
        self.switch.hand_over(&self.door.address, &self.soon());
        self.door.install();
    }

    /// A ledger that offers may wait for.
    fn soon(&self) -> u32 {
        self.w.e.ledger().sequence() + 1_000
    }

    /// The thresholds in `eval/thresholds.json`, plus the second source. The
    /// engine files the policy under the switch, which the door takes for the pool.
    fn set_policy(&self, asset: &Address) {
        let second = RefCfg {
            source: RefSource::Sep40(self.second.address.clone(), Name::Stellar(asset.clone())),
            max_age: 600,
        };
        let policy = Policy {
            feed: self.w.feed.address.clone(),
            feed_asset: Name::Stellar(asset.clone()),
            records: 19,
            min_history: 9,
            max_dev_bps: 750,
            max_age: 600,
            refs: vec![&self.w.e, second],
            ref_max_dev_bps: 690,
            require_ref: false,
            level: 2,
            min_hold_ledgers: 360,
            normal_rounds: 6,
            band_bps: 750,
        };
        self.engine.set_policy(&self.switch.address, asset, &policy);
    }

    /// One round with USTRY at `price` on the feed. The second source and the
    /// other assets stay at 1.
    fn round(&self, price: i128) {
        self.rounds(1, price, ONE);
    }

    /// `n` rounds with USTRY at `price` on the feed and at `second` on the second source.
    fn rounds(&self, n: u32, price: i128, second: i128) {
        for _ in 0..n {
            self.w.round(price, ONE);
            let now = self.w.e.ledger().timestamp();
            for asset in self.assets() {
                let price = if *asset == self.w.ustry { second } else { ONE };
                let name = FeedAsset::Stellar(asset.clone());
                self.second.set_price(&name, &price, &now);
            }
        }
    }

    fn requests(&self, list: &Requests) -> Vec<pool::Request> {
        let mut v = Vec::new(&self.w.e);
        for (kind, address, n) in list {
            // Auctions count in percent, everything else in whole tokens here.
            let auction = (FILL_LIQUIDATION..=DELETE_AUCTION).contains(kind);
            v.push_back(pool::Request {
                request_type: *kind,
                address: (*address).clone(),
                amount: if auction { *n } else { n * UNIT },
            });
        }
        v
    }

    /// One signature of `who` for one tree of calls.
    fn sign(&self, who: &Account, path: &[&Address], func: &str, args: &Vec<Val>, list: &Requests) {
        let e = &self.w.e;
        self.tree(&who.address, path, func, args, list, |call| {
            e.set_auths(&[who.sign(e, call)])
        });
    }

    /// What `who` signs: `path` from the outside in, all with the same arguments, and
    /// the transfers inside the last one.
    fn tree(
        &self,
        who: &Address,
        path: &[&Address],
        func: &str,
        args: &Vec<Val>,
        list: &Requests,
        signed: impl FnOnce(&MockAuthInvoke),
    ) {
        let (e, pool) = (&self.w.e, &self.w.pool.address);
        let pays = |token: &Address| -> i128 {
            let paid = list.iter().filter(|(kind, asset, _)| {
                [SUPPLY, SUPPLY_COLLATERAL, REPAY].contains(kind) && *asset == token
            });
            paid.map(|(_, _, n)| n * UNIT).sum()
        };
        let transfers: List<_> = self
            .assets()
            .into_iter()
            .filter(|token| pays(token) > 0)
            .map(|token| MockAuthInvoke {
                contract: token,
                fn_name: "transfer",
                args: (who, pool, pays(token)).into_val(e),
                sub_invokes: &[],
            })
            .collect();
        let inner = [MockAuthInvoke {
            contract: path[path.len() - 1],
            fn_name: func,
            args: args.clone(),
            sub_invokes: &transfers,
        }];
        let outer = MockAuthInvoke {
            contract: path[0],
            fn_name: func,
            args: args.clone(),
            sub_invokes: &inner,
        };
        signed(if path.len() == 1 { &inner[0] } else { &outer });
    }

    /// Straight to the pool, signed for real.
    fn direct(&self, who: &Account, list: &Requests) -> Code {
        let (e, user) = (&self.w.e, &who.address);
        let pool = pool::Client::new(e, &self.w.pool.address);
        let requests = self.requests(list);
        let args = (user, user, user, &requests).into_val(e);
        self.sign(who, &[&pool.address], "submit", &args, list);
        let r = pool.try_submit(user, user, user, &requests);
        e.mock_all_auths();
        code(r)
    }

    /// Through the door, with one real signature. It covers the door's call, the
    /// pool's call inside it and the transfers inside that. The switch in between
    /// asks the user for nothing, so it isn't in there.
    fn through(&self, who: &Account, list: &Requests) -> Answer {
        let (e, user) = (&self.w.e, &who.address);
        let requests = self.requests(list);
        let args: Vec<Val> = (user, user, user, &requests).into_val(e);
        let path = [&self.door.address, &self.w.pool.address];
        self.sign(who, &path, "submit", &args, list);
        let r = self.door.try_submit(user, user, user, &requests);
        e.mock_all_auths();
        answer(r)
    }

    /// The same USDC flash loan straight to the pool and then through the door,
    /// both signed for real. The receiver keeps the money; `repay` comes from `who`.
    fn flash(
        &self,
        who: &Account,
        receiver: &Address,
        tokens: i128,
        repay: i128,
    ) -> (Code, Answer) {
        let (e, user) = (&self.w.e, &who.address);
        let pool = pool::Client::new(e, &self.w.pool.address);
        let loan = pool::FlashLoan {
            amount: tokens * UNIT,
            asset: self.w.usdc.clone(),
            contract: receiver.clone(),
        };
        let list = [(REPAY, &self.w.usdc, repay)];
        let requests = self.requests(if repay > 0 { &list } else { &[] });
        let args: Vec<Val> = (user, &loan, &requests).into_val(e);
        self.sign(who, &[&pool.address], "flash_loan", &args, &[]);
        let direct = pool.try_flash_loan(user, &loan, &requests);
        let path = [&self.door.address, &pool.address];
        self.sign(who, &path, "flash_loan", &args, &[]);
        let door = self.door.try_flash_loan(user, &loan, &requests);
        e.mock_all_auths();
        (code(direct), answer(door))
    }

    /// Lets the pool take USDC from `who`, which repaying a flash loan needs.
    fn approve(&self, who: &Account) {
        let until = self.w.e.ledger().sequence() + 100_000;
        let usdc = TokenClient::new(&self.w.e, &self.w.usdc);
        usdc.approve(&who.address, &self.w.pool.address, &CAP, &until);
    }

    /// Debt and collateral shares of `who`, summed over all assets.
    fn holds(&self, who: &Account) -> (i128, i128) {
        let p = self.w.pool.get_positions(&who.address);
        let (debts, collateral) = (p.liabilities.values(), p.collateral.values());
        (debts.iter().sum(), collateral.iter().sum())
    }
}

fn refused(asset: &Address, why: Why) -> Answer {
    Ok(Outcome::Refused(asset.clone(), why))
}

fn fails(why: Error) -> Code {
    Err(Some(why as u32))
}

/// The code of a failed call, whichever contract it comes from.
fn number<E: Into<InvokeError>>(r: Result<E, InvokeError>) -> Option<u32> {
    match r.map_or_else(|e| e, Into::into) {
        InvokeError::Contract(n) => Some(n),
        InvokeError::Abort => None,
    }
}

fn code<V, E: Into<InvokeError>>(r: Result<V, Result<E, InvokeError>>) -> Code {
    r.map(|_| ()).map_err(number)
}

#[allow(clippy::type_complexity)] // what a generated client returns
fn answer(
    r: Result<Result<Outcome, ConversionError>, Result<firebreak_door::Error, InvokeError>>,
) -> Answer {
    r.map(|outcome| outcome.unwrap()).map_err(number)
}
