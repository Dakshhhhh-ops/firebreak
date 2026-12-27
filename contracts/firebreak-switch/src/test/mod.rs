//! The unchanged door, the switch, Blend's deployed pool code and the deployed
//! pool-status-admin together. The calls of borrowers carry real signatures.
//!
//! `FIREBREAK_WASM_DIR=<dir>` runs the same tests on the built contract WASMs
//! instead of the native code.
extern crate std;

mod loans;
#[path = "../../../firebreak-door/src/test/signed.rs"]
mod signed;

use crate::*;
use firebreak_door::{Door, DoorClient, Outcome, Why};
use firebreak_fixtures::{
    deploy_feed, deploy_status_admin, status_admin as fixture_admin, wasm, World, BORROW, ONE,
    REPAY, SUPPLY_COLLATERAL, UNIT,
};
use firebreak_policy::{
    Asset as Name, Policy, PolicyEngine, PolicyEngineClient, RefCfg, RefSource,
};
use signed::Account;
use soroban_sdk::{
    testutils::{Address as _, Ledger as _, MockAuthInvoke},
    vec, InvokeError,
};
use std::vec::Vec as List;
use thin_market_oracle::{Asset as FeedAsset, ThinMarketOracleClient};

/// Tokens an hour, far above what most tests move.
const CAP: i128 = 1_000_000 * UNIT;

const ON_ICE: u32 = 2;
const INVALID_HF: u32 = 1205;
const INVALID_STATUS: u32 = 1206;

/// What the pool said. `None` stands for a failure without a contract's code.
type Code = Result<(), Option<u32>>;
/// What the door said.
type Answer = Result<Outcome, Option<u32>>;
type Requests<'a> = [(u32, &'a Address, i128)];

const DONE: Answer = Ok(Outcome::Done);
const NO_LOANS: Code = Err(Some(INVALID_STATUS));

struct T {
    w: World,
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
/// in charge, with a policy and a rule for each asset.
fn setup() -> T {
    let t = bare();
    for asset in t.assets() {
        t.set_policy(asset);
        t.door.set_rule(asset, &CAP, &100);
    }
    let until = t.w.e.ledger().sequence() + 1_000;
    t.status_admin.transfer_ownership(&t.switch.address, &until);
    t.switch.accept_status_admin();
    t.switch.propose_admin(&t.door.address);
    t.door.install();
    t
}

/// The same with nothing handed over. Auth is mocked, except in the calls that
/// say they are signed.
fn bare() -> T {
    let w = World::new();
    let e = &w.e;
    let owner = Address::generate(e);
    let status_admin = deploy_status_admin(e, &owner);
    w.move_behind(&status_admin);
    status_admin.set_status(&w.pool.address, &0); // as on Fixed v2.1
    let args = (&owner, &w.pool.address);
    let switch = match wasm("firebreak_switch") {
        Some(code) => e.register(code.as_slice(), args),
        None => e.register(Switch, args),
    };
    let args = (&owner, Address::generate(e)); // Shadow needs no guardian
    let engine = match wasm("firebreak_policy") {
        Some(code) => e.register(code.as_slice(), args),
        None => e.register(PolicyEngine, args),
    };
    let args = (&owner, &switch, &engine);
    let door = match wasm("firebreak_door") {
        Some(code) => e.register(code.as_slice(), args),
        None => e.register(Door, args),
    };
    let tokens = [&w.usdc, &w.ustry, &w.xlm];
    let t = T {
        switch: SwitchClient::new(e, &switch),
        door: DoorClient::new(e, &door),
        engine: PolicyEngineClient::new(e, &engine),
        second: deploy_feed(e, 14),
        user: Account::new(e, 1, &tokens, 1_000_000 * UNIT),
        spare: Account::new(e, 2, &tokens, 1_000_000 * UNIT),
        owner,
        status_admin,
        w,
    };
    t.round(ONE);
    let start = [
        (SUPPLY_COLLATERAL, &t.w.ustry, 1_000),
        (BORROW, &t.w.usdc, 100),
    ];
    t.direct(&t.user, &start).unwrap();
    t
}

impl T {
    fn assets(&self) -> [&Address; 3] {
        [&self.w.usdc, &self.w.ustry, &self.w.xlm]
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
        self.w.round(price, ONE);
        let now = self.w.e.ledger().timestamp();
        for asset in self.assets() {
            let name = FeedAsset::Stellar(asset.clone());
            self.second.set_price(&name, &ONE, &now);
        }
    }

    fn requests(&self, list: &Requests) -> Vec<pool::Request> {
        let mut v = Vec::new(&self.w.e);
        for (kind, address, n) in list {
            v.push_back(pool::Request {
                request_type: *kind,
                address: (*address).clone(),
                amount: n * UNIT,
            });
        }
        v
    }

    /// One signature of `who` for one tree of calls: `path` from the outside in,
    /// all with the same arguments, and the transfers inside the last one.
    fn sign(&self, who: &Account, path: &[&Address], func: &str, args: &Vec<Val>, list: &Requests) {
        let (e, pool) = (&self.w.e, &self.w.pool.address);
        let pays = |token: &Address| -> i128 {
            let paid = list.iter().filter(|(kind, asset, _)| {
                [SUPPLY_COLLATERAL, REPAY].contains(kind) && *asset == token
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
                args: (&who.address, pool, pays(token)).into_val(e),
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
        let call = if path.len() == 1 { &inner[0] } else { &outer };
        e.set_auths(&[who.sign(e, call)]);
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
        r.map(|_| ()).map_err(|r| number(r.ok()))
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
        let requests = requests.into_val(e); // the door's own type of the same shape
        let r = self.door.try_submit(user, user, user, &requests);
        e.mock_all_auths();
        answer(r)
    }

    /// The same USDC flash loan straight to the pool and then through the door,
    /// both signed for real. The receiver keeps the money and nobody repays.
    fn flash(&self, who: &Account, tokens: i128) -> (Code, Answer) {
        let (e, user) = (&self.w.e, &who.address);
        let pool = pool::Client::new(e, &self.w.pool.address);
        let loan = pool::FlashLoan {
            amount: tokens * UNIT,
            asset: self.w.usdc.clone(),
            contract: self.w.flash_receiver.clone(),
        };
        let none = self.requests(&[]);
        let args: Vec<Val> = (user, &loan, &none).into_val(e);
        self.sign(who, &[&pool.address], "flash_loan", &args, &[]);
        let direct = pool.try_flash_loan(user, &loan, &none);
        let path = [&self.door.address, &pool.address];
        self.sign(who, &path, "flash_loan", &args, &[]);
        let (loan, none) = (loan.into_val(e), none.into_val(e));
        let door = self.door.try_flash_loan(user, &loan, &none);
        e.mock_all_auths();
        let direct = direct.map(|_| ()).map_err(|r| number(r.ok()));
        (direct, answer(door))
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

fn number(err: Option<soroban_sdk::Error>) -> Option<u32> {
    match err.map(InvokeError::from) {
        Some(InvokeError::Contract(n)) => Some(n),
        _ => None,
    }
}

type DoorResult = Result<
    Result<Outcome, soroban_sdk::ConversionError>,
    Result<firebreak_door::Error, InvokeError>,
>;

fn answer(r: DoorResult) -> Answer {
    match r {
        Ok(outcome) => Ok(outcome.unwrap()),
        Err(Ok(err)) => Err(Some(err as u32)),
        Err(Err(InvokeError::Contract(n))) => Err(Some(n)), // Blend's own code
        Err(Err(InvokeError::Abort)) => Err(None),
    }
}
