//! The door, the policy engine and Blend's deployed pool code together.
//!
//! `FIREBREAK_WASM_DIR=<dir>` runs the same tests on the built contract WASMs
//! instead of the native code.
extern crate std;

mod attacks;
mod blend;
mod ceiling;
#[cfg(feature = "worst-price")]
mod chaos;
mod compare;
mod odd;
mod owner;
mod planted;
mod prices;
mod random;
mod reference;
mod search;
mod signed;
mod twins;
#[cfg(feature = "worst-price")]
mod worst;

use crate::*;
use firebreak_fixtures::{deploy_feed, wasm, World, ONE, REPAY, UNIT, WITHDRAW};
use firebreak_policy::{
    Asset as Name, Policy, PolicyEngine, PolicyEngineClient, RefCfg, RefSource,
};
use signed::Account;
use soroban_sdk::{
    testutils::{Address as _, Ledger as _, MockAuthInvoke},
    token::TokenClient,
    vec, IntoVal, Val,
};
use std::vec::Vec as List;
use thin_market_oracle::{Asset as FeedAsset, ThinMarketOracleClient};

const SUPPLY: u32 = 0;
const DELETE_AUCTION: u32 = 9;
/// The owner's own `min_collateral`: five dollars, at the 14 decimals of the feed, or at the 7 of BLNT's price contract.
const NORMAL: i128 = match option_env!("FIREBREAK_POOL") {
    Some(p) if matches!(p.as_bytes(), b"blnt-v3") => 5 * UNIT,
    _ => 5 * ONE,
};
/// Tokens an hour, far above what most tests move.
const CAP: i128 = 1_000_000 * UNIT;

const INVALID_HF: u32 = 1205;
const MIN_COLLATERAL: u32 = 1224;

const DONE: Answer = Ok(Outcome::Done);

/// What the pool said. `None` stands for a failure without a contract's code.
type Code = Result<(), Option<u32>>;
/// What the door said.
type Answer = Result<Outcome, Option<u32>>;
type Requests<'a> = [(u32, &'a Address, i128)];

fn over_ceiling() -> Answer {
    Err(Some(Error::OverCeiling as u32))
}

struct T {
    w: World,
    owner: Address,
    /// The world's pool, with the door's own types.
    pool: pool::Client<'static>,
    door: DoorClient<'static>,
    engine: PolicyEngineClient<'static>,
    /// The second source, for all three assets.
    second: ThinMarketOracleClient<'static>,
    /// Holds 1,000 USTRY as collateral and owes 100 USDC.
    user: Account,
    /// Holds nothing in the pool.
    spare: Account,
}

/// A pool with the door installed, and a policy and a rule for each asset.
fn setup() -> T {
    let t = bare();
    for asset in t.assets() {
        t.set_policy(asset, &t.w.feed.address, false);
        t.door.set_rule(asset, &CAP, &100);
    }
    t.door.install();
    t
}

/// The same pool with the admin role on offer to the door, and nothing set yet.
/// Auth is mocked, except in the calls that say they are signed.
fn bare() -> T {
    let w = World::new();
    let e = &w.e;
    let owner = Address::generate(e);
    let args = (owner.clone(), Address::generate(e)); // Shadow needs no guardian
    let engine = match wasm("firebreak_policy") {
        Some(code) => e.register(code.as_slice(), args),
        None => e.register(PolicyEngine, args),
    };
    let tokens = [&w.usdc, &w.ustry, &w.xlm];
    let t = T {
        pool: pool::Client::new(e, &w.pool.address),
        door: deploy_door(e, &owner, &w.pool.address, &engine),
        engine: PolicyEngineClient::new(e, &engine),
        second: deploy_feed(e, 14),
        user: Account::new(e, 1, &tokens, 1_000_000 * UNIT),
        spare: Account::new(e, 2, &tokens, 1_000_000 * UNIT),
        owner,
        w,
    };
    t.round(ONE);
    let start = [
        (SUPPLY_COLLATERAL, &t.w.ustry, 1_000),
        (BORROW, &t.w.usdc, 100),
    ];
    t.direct(&t.user, &start).unwrap();
    let cfg = t.pool.get_config();
    t.pool
        .update_pool(&cfg.bstop_rate, &cfg.max_positions, &NORMAL);
    t.pool.propose_admin(&t.door.address);
    t
}

/// A door for this pool. The role and `install` are up to the test.
fn deploy_door(e: &Env, owner: &Address, pool: &Address, engine: &Address) -> DoorClient<'static> {
    let args = (owner, pool, engine);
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

    /// The thresholds in `eval/thresholds.json`, plus the second source. MIN_HISTORY=<n> is
    /// another number of earlier prices.
    fn set_policy(&self, asset: &Address, feed: &Address, require_ref: bool) {
        let second = RefCfg {
            source: RefSource::Sep40(self.second.address.clone(), Name::Stellar(asset.clone())),
            max_age: 600,
        };
        let policy = Policy {
            feed: feed.clone(),
            feed_asset: Name::Stellar(asset.clone()),
            records: 19,
            min_history: reference::min_history() as u32,
            max_dev_bps: 750,
            max_age: 600,
            refs: vec![&self.w.e, second],
            ref_max_dev_bps: 690,
            require_ref,
            level: 2,
            min_hold_ledgers: 360,
            normal_rounds: 6,
            band_bps: 750,
        };
        self.engine.set_policy(&self.pool.address, asset, &policy);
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
            let auction = [FILL_LIQUIDATION, FILL_BAD_DEBT, DELETE_AUCTION].contains(kind);
            v.push_back(pool::Request {
                request_type: *kind,
                address: (*address).clone(),
                amount: if auction { *n } else { n * UNIT },
            });
        }
        v
    }

    /// The pool's `submit` as `who` signs it, with the transfers inside, and its arguments.
    fn signed<R>(
        &self,
        who: &Account,
        list: &Requests,
        sign: impl FnOnce(MockAuthInvoke, Vec<Val>) -> R,
    ) -> R {
        let (e, pool, user) = (&self.w.e, &self.pool.address, &who.address);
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
                args: (user, pool, pays(token)).into_val(e),
                sub_invokes: &[],
            })
            .collect();
        let args: Vec<Val> = (user, user, user, self.requests(list)).into_val(e);
        let submit = MockAuthInvoke {
            contract: pool,
            fn_name: "submit",
            args: args.clone(),
            sub_invokes: &transfers,
        };
        sign(submit, args)
    }

    /// Straight to the pool, signed for real.
    fn direct(&self, who: &Account, list: &Requests) -> Code {
        let (e, user) = (&self.w.e, &who.address);
        self.signed(who, list, |submit, _| {
            e.set_auths(&[who.sign(e, &submit)]);
        });
        let requests = self.requests(list);
        let r = self.pool.try_submit(user, user, user, &requests);
        e.mock_all_auths();
        r.map(|_| ()).map_err(|r| number(r.ok()))
    }

    /// Through the door, signed for real. The signature covers the door's call,
    /// the pool's call inside it and the transfers inside that, nothing else.
    fn through(&self, who: &Account, list: &Requests) -> Answer {
        let (e, user) = (&self.w.e, &who.address);
        self.signed(who, list, |submit, args| {
            let call = MockAuthInvoke {
                contract: &self.door.address,
                fn_name: "submit",
                args,
                sub_invokes: &[submit],
            };
            e.set_auths(&[who.sign(e, &call)]);
        });
        let requests = self.requests(list);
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
        amount: i128,
        repay: i128,
    ) -> (Code, Answer) {
        let (e, user) = (&self.w.e, &who.address);
        let loan = pool::FlashLoan {
            amount: amount * UNIT,
            asset: self.w.usdc.clone(),
            contract: receiver.clone(),
        };
        let list = [(REPAY, &self.w.usdc, repay)];
        let requests = self.requests(if repay > 0 { &list } else { &[] });
        let args: Vec<Val> = (user, &loan, &requests).into_val(e);
        let direct = MockAuthInvoke {
            contract: &self.pool.address,
            fn_name: "flash_loan",
            args: args.clone(),
            sub_invokes: &[],
        };
        e.set_auths(&[who.sign(e, &direct)]);
        let pool = self.pool.try_flash_loan(user, &loan, &requests);
        let call = MockAuthInvoke {
            contract: &self.door.address,
            fn_name: "flash_loan",
            args,
            sub_invokes: &[direct],
        };
        e.set_auths(&[who.sign(e, &call)]);
        let door = self.door.try_flash_loan(user, &loan, &requests);
        e.mock_all_auths();
        (pool.map(|_| ()).map_err(|r| number(r.ok())), answer(door))
    }

    /// Lets the pool take USDC from `who`, which repaying a flash loan needs.
    fn approve(&self, who: &Account) {
        let until = self.w.e.ledger().sequence() + 100_000;
        let usdc = TokenClient::new(&self.w.e, &self.w.usdc);
        usdc.approve(&who.address, &self.pool.address, &CAP, &until);
    }

    fn min(&self) -> i128 {
        self.pool.get_config().min_collateral
    }

    /// What `who` owes in USDC, the pool's first reserve. Rounded up, as Blend does.
    fn owes(&self, who: &Account) -> i128 {
        let debt = self.pool.get_positions(&who.address).liabilities.get(0);
        let rate = self.pool.get_reserve(&self.w.usdc).data.d_rate;
        (debt.unwrap_or(0) * rate + RATE - 1) / RATE
    }

    /// Debt and collateral shares of `who`, summed over all assets.
    fn holds(&self, who: &Account) -> (i128, i128) {
        let p = self.pool.get_positions(&who.address);
        let sum = |m: Map<u32, i128>| m.values().iter().sum();
        (sum(p.liabilities), sum(p.collateral))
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

#[allow(clippy::type_complexity)] // what a generated client returns
fn answer(r: Result<Result<Outcome, ConversionError>, Result<Error, InvokeError>>) -> Answer {
    match r {
        Ok(outcome) => Ok(outcome.unwrap()),
        Err(Ok(err)) => Err(Some(err as u32)),
        Err(Err(InvokeError::Contract(n))) => Err(Some(n)), // Blend's own code
        Err(Err(InvokeError::Abort)) => Err(None),
    }
}
