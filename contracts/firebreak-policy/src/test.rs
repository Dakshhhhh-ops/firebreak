//! Policy engine, guardian and the deployed Blend v2 pool WASM together.
//!
//! `FIREBREAK_WASM_DIR=<dir>` runs the same tests on the built contract WASMs
//! instead of the native code.
extern crate std;

use super::*;
use firebreak_fixtures::{
    deploy_feed, World, BORROW, ONE, REPAY, ROUND_LEDGERS, WITHDRAW_COLLATERAL,
};
use firebreak_guardian::{Guardian as GuardianContract, GuardianClient as GuardianAdmin};
use proptest::prelude::*;
use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, Ledger},
    vec, BytesN, Map, Symbol, Vec, I256,
};

const BAD: i128 = ONE * 100;
/// Good rounds the default policy asks for before it recovers.
const K: u32 = 6;

struct T {
    w: World,
    p: PolicyEngineClient<'static>,
    g: GuardianAdmin<'static>,
    pool: Address,
    dao: Address,
}

fn wasm(name: &str) -> Option<std::vec::Vec<u8>> {
    let dir = std::env::var("FIREBREAK_WASM_DIR").ok()?;
    Some(std::fs::read(std::format!("{dir}/{name}.wasm")).unwrap())
}

fn deploy_engine(e: &Env, dao: &Address, guardian: &Address) -> PolicyEngineClient<'static> {
    let args = (dao.clone(), guardian.clone());
    let id = match wasm("firebreak_policy") {
        Some(code) => e.register(code.as_slice(), args),
        None => e.register(PolicyEngine, args),
    };
    PolicyEngineClient::new(e, &id)
}

/// Fully wired, with USTRY and XLM policies in Shadow.
fn setup() -> T {
    let w = World::new();
    let dao = Address::generate(&w.e);
    let args = (dao.clone(), None::<Address>);
    let g_id = match wasm("firebreak_guardian") {
        Some(code) => w.e.register(code.as_slice(), args),
        None => w.e.register(GuardianContract, args),
    };
    let g = GuardianAdmin::new(&w.e, &g_id);
    let p = deploy_engine(&w.e, &dao, &g_id);
    let pool = w.pool.address.clone();
    g.set_policy_engine(&Some(p.address.clone()));
    w.pool.propose_admin(&g_id);
    g.accept_pool_admin(&pool);
    g.set_target(&pool, &true);
    let t = T { w, p, g, pool, dao };
    for asset in [&t.w.ustry, &t.w.xlm] {
        t.p.set_policy(&t.pool, asset, &t.policy(asset));
    }
    t
}

fn active() -> T {
    let t = setup();
    for asset in [&t.w.ustry, &t.w.xlm] {
        t.p.set_mode(&t.pool, asset, &Mode::Active);
    }
    t
}

impl T {
    /// The default policy, with the thresholds in `eval/thresholds.json`.
    fn policy(&self, asset: &Address) -> Policy {
        Policy {
            feed: self.w.feed.address.clone(),
            feed_asset: Asset::Stellar(asset.clone()),
            records: 19,
            min_history: 9,
            max_dev_bps: 750,
            max_age: 600,
            refs: Vec::new(&self.w.e),
            ref_max_dev_bps: 750,
            require_ref: false,
            level: 2,
            min_hold_ledgers: 6 * ROUND_LEDGERS,
            normal_rounds: K,
            band_bps: 750,
        }
    }

    /// `trigger` and `recover` are called by a stranger: no signature exists.
    fn trigger(&self, asset: &Address) -> Result<Incident, Error> {
        self.w.e.set_auths(&[]);
        let r = self.p.try_trigger(&self.pool, asset);
        self.w.e.mock_all_auths();
        r.map(|v| v.unwrap()).map_err(|err| err.unwrap())
    }

    fn recover(&self, asset: &Address) -> Result<Incident, Error> {
        self.w.e.set_auths(&[]);
        let r = self.p.try_recover(&self.pool, asset);
        self.w.e.mock_all_auths();
        r.map(|v| v.unwrap()).map_err(|err| err.unwrap())
    }

    fn check(&self) -> Verdict {
        self.p.check(&self.pool, &self.w.ustry)
    }

    /// `n` rounds with USTRY at `price` and XLM at 1.
    fn rounds(&self, n: u32, price: i128) {
        for _ in 0..n {
            self.w.round(price, ONE);
        }
    }

    fn can_borrow(&self) -> bool {
        let w = &self.w;
        w.submit(&w.borrower, BORROW, &w.usdc, 1).is_some()
    }

    /// Replaces the USTRY policy with one that uses these references for an hour each.
    fn set_refs(&self, sources: &[RefSource], require_ref: bool) {
        let mut p = self.policy(&self.w.ustry);
        for source in sources {
            p.refs.push_back(RefCfg {
                source: source.clone(),
                max_age: 3_600,
            });
        }
        p.require_ref = require_ref;
        self.p.set_policy(&self.pool, &self.w.ustry, &p);
    }

    fn sep40(&self, contract: &Address) -> RefSource {
        RefSource::Sep40(contract.clone(), Asset::Stellar(self.w.ustry.clone()))
    }

    fn chainlink(&self, contract: &Address) -> RefSource {
        RefSource::Chainlink(contract.clone(), BytesN::from_array(&self.w.e, &[7; 32]))
    }
}

// ---- modes

#[test]
fn shadow_records_and_never_touches_the_pool() {
    let t = setup();
    // No authority at all: this engine's guardian is an address with nothing behind it.
    let p = deploy_engine(&t.w.e, &t.dao, &Address::generate(&t.w.e));
    p.set_policy(&t.pool, &t.w.ustry, &t.policy(&t.w.ustry));
    t.rounds(1, BAD);
    t.w.e.set_auths(&[]);
    let i = p.trigger(&t.pool, &t.w.ustry);
    t.w.e.mock_all_auths();

    assert_eq!((i.mode, i.reason), (Mode::Shadow, Reason::Deviation));
    assert_eq!((i.price, i.baseline, i.dev_bps), (BAD, ONE, 990_000));
    assert_eq!((i.prev_status, i.new_status), (1, 2)); // what it would have done
    assert_eq!(t.w.status(), 1);
    assert!(t.can_borrow());
    let again = p.try_trigger(&t.pool, &t.w.ustry);
    assert_eq!(again, Err(Ok(Error::AlreadyOpen)));

    t.rounds(K, ONE);
    let closed = p.recover(&t.pool, &t.w.ustry);
    assert_eq!(closed.outcome, Outcome::Recovered);
    assert_eq!(p.incident(&1), Some(closed));
    assert_eq!(t.w.status(), 1);
}

#[test]
fn active_stops_borrowing_until_the_price_is_normal_again() {
    let t = active();
    let (w, ustry) = (&t.w, &t.w.ustry);
    assert!(t.can_borrow());
    t.rounds(1, BAD);
    let i = t.trigger(ustry).unwrap();
    assert_eq!((i.mode, i.prev_status, i.new_status), (Mode::Active, 1, 2));
    assert_eq!(w.status(), 2);
    assert!(!t.can_borrow());
    w.submit(&w.borrower, REPAY, &w.usdc, 1).unwrap();
    w.submit(&w.borrower, WITHDRAW_COLLATERAL, ustry, 1)
        .unwrap();

    t.rounds(1, BAD);
    t.rounds(K - 2, ONE);
    assert_eq!(t.recover(ustry), Err(Error::HoldNotElapsed));
    t.rounds(1, ONE);
    assert_eq!(t.recover(ustry), Err(Error::NotRecovered)); // one good round short
    t.rounds(1, ONE);
    let i = t.recover(ustry).unwrap();
    assert_eq!(i.closed_ledger, w.e.ledger().sequence());
    assert_eq!(w.status(), 1);
    assert!(t.can_borrow());
    assert_eq!(t.recover(ustry), Err(Error::NoOpenIncident));
}

/// Mainnet Reflector refuses `prices` above 20 records, and so does the test feed.
/// 19 prior rounds and the newest one just fit.
#[test]
fn the_longest_window_fits_the_feed_limit() {
    let t = setup();
    let name = thin_market_oracle::Asset::Stellar(t.w.ustry.clone());
    assert!(t.w.feed.prices(&name, &21).is_none());
    t.rounds(1, BAD);
    assert_eq!((t.check().history, t.check().tripped), (19, true));
}

#[test]
fn normal_prices_store_nothing() {
    let t = active();
    t.rounds(1, ONE * 105 / 100);
    assert_eq!(t.trigger(&t.w.ustry), Err(Error::NotTripped));
    assert_eq!(t.p.incident_count(), 0);
    assert_eq!(t.w.status(), 1);
}

#[test]
fn only_configured_pairs_can_be_triggered() {
    let t = active();
    t.rounds(1, BAD);
    let other_pool = Address::generate(&t.w.e);
    let r = t.p.try_trigger(&other_pool, &t.w.ustry);
    assert_eq!(r, Err(Ok(Error::NoPolicy)));
    assert_eq!(t.trigger(&t.w.usdc), Err(Error::NoPolicy));
    assert_eq!(t.p.incident_count(), 0);
}

/// The hole a cooldown would open: force a false freeze, let it lapse, attack
/// while trips are blocked.
#[test]
fn a_false_freeze_never_buys_a_trip_free_window() {
    let t = active();
    for n in 1..=4 {
        // The round right after each recovery is bad again, and trips at once.
        t.rounds(1, BAD);
        assert_eq!(t.trigger(&t.w.ustry).unwrap().id, n);
        assert!(!t.can_borrow());
        t.rounds(K, ONE);
        t.recover(&t.w.ustry).unwrap();
        assert_eq!(t.w.status(), 1);
    }
}

// ---- recovery

#[test]
fn recovery_refuses_a_dragged_baseline() {
    let t = active();
    t.rounds(1, BAD);
    t.trigger(&t.w.ustry).unwrap();
    // The attacker holds the bad price until the live median believes it.
    t.rounds(19, BAD);
    let v = t.check();
    assert_eq!((v.tripped, v.median), (false, BAD));
    assert_eq!(t.recover(&t.w.ustry), Err(Error::NotRecovered));
    assert_eq!(t.w.status(), 2);
    let open = t.p.open_incident(&t.pool, &t.w.ustry).unwrap();
    assert_eq!(open.baseline, ONE);
}

/// While the window is still poisoned the true price looks abnormal. Closing
/// then would let anyone open a new incident with a poisoned baseline.
#[test]
fn recovery_waits_for_a_clean_window() {
    let t = active();
    t.rounds(1, BAD);
    t.trigger(&t.w.ustry).unwrap();
    t.rounds(11, BAD);
    t.rounds(K, ONE);
    assert!(t.check().tripped);
    assert_eq!(t.recover(&t.w.ustry), Err(Error::NotRecovered));
    assert_eq!(t.trigger(&t.w.ustry), Err(Error::AlreadyOpen));
    t.rounds(5, ONE);
    t.recover(&t.w.ustry).unwrap();
    assert_eq!(t.w.status(), 1);
}

#[test]
fn a_real_crash_waits_for_the_dao() {
    let t = active();
    t.rounds(1, ONE / 2);
    t.trigger(&t.w.ustry).unwrap();
    t.rounds(30, ONE / 2);
    assert_eq!(t.recover(&t.w.ustry), Err(Error::NotRecovered));

    let i = t.p.resolve(&t.pool, &t.w.ustry);
    assert_eq!(i.outcome, Outcome::Resolved);
    assert_eq!(t.w.status(), 2); // resolve leaves the pool alone
    t.g.set_status(&t.pool, &0);
    assert!(t.can_borrow());
}

/// After the DAO closes a crash by hand, a cheap false trip on another asset
/// must not reopen the pool when that trip recovers.
#[test]
fn a_false_trip_cannot_lift_a_freeze_the_dao_kept() {
    let t = active();
    t.rounds(1, ONE / 2);
    t.trigger(&t.w.ustry).unwrap();
    t.p.resolve(&t.pool, &t.w.ustry);
    t.w.round(ONE / 2, BAD);
    t.trigger(&t.w.xlm).unwrap();
    t.rounds(K, ONE / 2);
    t.recover(&t.w.xlm).unwrap();
    assert_eq!(t.w.status(), 2);
}

#[test]
fn a_pool_reopens_only_with_its_last_incident() {
    let t = active();
    t.w.round(BAD, BAD);
    t.trigger(&t.w.ustry).unwrap();
    let second = t.trigger(&t.w.xlm).unwrap();
    assert_eq!((second.prev_status, second.new_status), (2, 2));
    for _ in 0..K {
        t.w.round(ONE, BAD);
    }
    t.recover(&t.w.ustry).unwrap();
    assert_eq!(t.w.status(), 2);
    assert_eq!(t.recover(&t.w.xlm), Err(Error::NotRecovered));
    t.rounds(K, ONE);
    t.recover(&t.w.xlm).unwrap();
    assert_eq!(t.w.status(), 1);
}

// ---- the DAO acts in the middle of an incident

#[test]
fn a_shadow_incident_never_blocks_an_active_trip() {
    let t = setup();
    t.rounds(1, BAD);
    let shadow = t.trigger(&t.w.ustry).unwrap();
    t.p.set_mode(&t.pool, &t.w.ustry, &Mode::Active);
    let real = t.trigger(&t.w.ustry).unwrap();
    assert_eq!((real.id, real.mode), (shadow.id + 1, Mode::Active));
    assert_eq!(t.w.status(), 2);
    let old = t.p.incident(&shadow.id).unwrap();
    assert_eq!(old.outcome, Outcome::Superseded);
}

#[test]
fn a_reopened_pool_can_be_frozen_again_under_the_same_incident() {
    let t = active();
    t.rounds(1, BAD);
    let first = t.trigger(&t.w.ustry).unwrap();
    t.g.set_status(&t.pool, &0);
    t.rounds(1, BAD);
    assert_eq!(t.trigger(&t.w.ustry), Ok(first));
    assert_eq!((t.w.status(), t.p.incident_count()), (2, 1));
    // It goes back to what the DAO chose, not to the state before the incident.
    t.rounds(K, ONE);
    t.recover(&t.w.ustry).unwrap();
    assert_eq!(t.w.status(), 0);
}

#[test]
fn recovery_keeps_a_status_the_dao_set() {
    let t = active();
    t.rounds(1, BAD);
    t.trigger(&t.w.ustry).unwrap();
    t.g.set_status(&t.pool, &4);
    t.rounds(K, ONE);
    t.recover(&t.w.ustry).unwrap();
    assert_eq!(t.w.status(), 4);
}

#[test]
fn an_incident_keeps_the_policy_it_opened_under() {
    let t = active();
    let ustry = &t.w.ustry;
    t.rounds(1, BAD);
    t.trigger(ustry).unwrap();
    // Replacing the policy drops to Shadow. It neither loosens the open
    // incident's recovery nor lets a Shadow trigger disturb it.
    let mut loose = t.policy(ustry);
    loose.max_dev_bps = 2_000_000;
    loose.band_bps = 2_000_000;
    loose.normal_rounds = 1;
    t.p.set_policy(&t.pool, ustry, &loose);
    assert_eq!(t.p.mode(&t.pool, ustry), Some(Mode::Shadow));
    t.rounds(6, BAD);
    assert_eq!(t.recover(ustry), Err(Error::NotRecovered));
    t.p.set_policy(&t.pool, ustry, &t.policy(ustry));
    assert_eq!(t.trigger(ustry), Err(Error::AlreadyOpen));

    t.p.remove_policy(&t.pool, ustry);
    assert_eq!(t.trigger(ustry), Err(Error::NoPolicy));
    t.rounds(K, ONE);
    t.recover(ustry).unwrap();
    assert_eq!(t.w.status(), 1);
}

// ---- wiring

#[test]
fn promotion_needs_working_wiring() {
    let t = setup();
    let promote = |p: &PolicyEngineClient| {
        p.try_set_mode(&t.pool, &t.w.ustry, &Mode::Active)
            .map(|r| r.unwrap())
            .map_err(|err| err.unwrap())
    };
    let not_ready = Err(Error::GuardianNotReady);

    // The engine points at a guardian that doesn't know it, at a contract that
    // is no guardian, and at nothing.
    let nothing = Address::generate(&t.w.e);
    for g in [&t.g.address, &t.w.feed.address, &nothing] {
        let p = deploy_engine(&t.w.e, &t.dao, g);
        assert_eq!(promote(&p), Err(Error::NoPolicy));
        p.set_policy(&t.pool, &t.w.ustry, &t.policy(&t.w.ustry));
        assert_eq!(promote(&p), not_ready);
    }
    t.g.set_target(&t.pool, &false);
    assert_eq!(promote(&t.p), not_ready);
    t.g.set_target(&t.pool, &true);
    assert_eq!(promote(&t.p), Ok(()));
    t.g.return_admin(&t.pool, &t.w.admin);
    t.w.pool.accept_admin();
    assert_eq!(promote(&t.p), not_ready);
}

#[test]
fn a_dropped_engine_stores_nothing_and_can_still_be_resolved() {
    let t = active();
    t.rounds(1, BAD);
    t.trigger(&t.w.ustry).unwrap();
    t.g.set_policy_engine(&None);
    t.w.round(BAD, BAD);
    assert_eq!(t.trigger(&t.w.xlm), Err(Error::GuardianRejected));
    assert_eq!(t.p.incident_count(), 1);
    t.rounds(K, ONE);
    assert_eq!(t.recover(&t.w.ustry), Err(Error::GuardianRejected));
    assert!(t.p.open_incident(&t.pool, &t.w.ustry).is_some());
    t.p.resolve(&t.pool, &t.w.ustry);
}

#[test]
fn dao_functions_reject_everyone_else() {
    let t = setup();
    t.rounds(1, BAD);
    t.trigger(&t.w.ustry).unwrap();
    let (pool, asset) = (&t.pool, &t.w.ustry);
    t.w.e.set_auths(&[]);
    assert!(t.p.try_set_policy(pool, asset, &t.policy(asset)).is_err());
    assert!(t.p.try_set_mode(pool, asset, &Mode::Active).is_err());
    assert!(t.p.try_remove_policy(pool, asset).is_err());
    assert!(t.p.try_resolve(pool, asset).is_err());
    assert_eq!(t.p.mode(pool, asset), Some(Mode::Shadow));
    assert!(t.p.open_incident(pool, asset).is_some());
}

#[test]
fn invalid_policies_are_refused() {
    let t = setup();
    let e = &t.w.e;
    let reference = |contract: &Address, max_age| RefCfg {
        source: t.sep40(contract),
        max_age,
    };
    let other = Address::generate(e);
    let mut five = Vec::new(e);
    for _ in 0..5 {
        five.push_back(reference(&other, 60));
    }
    let edits: [&dyn Fn(&mut Policy); 16] = [
        &|p| p.records = 0,
        &|p| p.records = 20,
        &|p| p.min_history = 0,
        &|p| p.min_history = 20,
        &|p| p.max_dev_bps = 0,
        &|p| p.max_age = 0,
        &|p| p.ref_max_dev_bps = 0,
        &|p| p.require_ref = true, // with no reference it could never trip
        &|p| p.level = 3,
        &|p| p.min_hold_ledgers = 0,
        &|p| p.normal_rounds = 0,
        &|p| p.normal_rounds = 21,
        &|p| p.band_bps = 751,
        &|p| p.refs = five.clone(),
        &|p| p.refs = vec![e, reference(&other, 0)],
        &|p| p.refs = vec![e, reference(&t.w.feed.address, 60)], // not independent
    ];
    for (i, edit) in edits.iter().enumerate() {
        let mut p = t.policy(&t.w.ustry);
        edit(&mut p);
        let r = t.p.try_set_policy(&t.pool, &t.w.ustry, &p);
        assert_eq!(r, Err(Ok(Error::InvalidPolicy)), "edit {i}");
    }
}

// ---- feeds and references

mod junk {
    use soroban_sdk::{contract, contractimpl, symbol_short, Env, Val};

    /// A feed or reference that gives every question the answer a test picked,
    /// and panics before that.
    #[contract]
    pub struct Junk;

    #[contractimpl]
    impl Junk {
        pub fn answer(e: Env, v: Val) {
            e.storage().instance().set(&symbol_short!("v"), &v);
        }
        pub fn lastprice(e: Env, _asset: Val) -> Val {
            get(&e)
        }
        pub fn prices(e: Env, _asset: Val, _records: u32) -> Val {
            get(&e)
        }
        pub fn latest_round(e: Env, _id: Val, _decimals: u32) -> Val {
            get(&e)
        }
        pub fn decimals(e: Env) -> Val {
            get(&e)
        }
        pub fn resolution(e: Env) -> Val {
            get(&e)
        }
    }

    fn get(e: &Env) -> Val {
        e.storage().instance().get(&symbol_short!("v")).unwrap()
    }
}
use junk::{Junk, JunkClient};

fn junk_answers(e: &Env) -> std::vec::Vec<Val> {
    let mut wrong_types = Map::<Symbol, Val>::new(e);
    wrong_types.set(symbol_short!("price"), true.into());
    wrong_types.set(symbol_short!("timestamp"), ().into());
    let mut wrong_fields = Map::<Symbol, i128>::new(e);
    wrong_fields.set(symbol_short!("surprise"), 1);
    std::vec![
        ().into(),
        7u32.into(),
        symbol_short!("hi").to_val(),
        Map::<Symbol, Val>::new(e).to_val(),
        wrong_types.to_val(),
        wrong_fields.to_val(),
        vec![e, 1u32, 2u32].to_val(),
        vec![e, wrong_types].to_val(),
        vec![e, wrong_fields].to_val(),
    ]
}

#[test]
fn a_junk_feed_is_no_evidence() {
    let t = active();
    let junk = JunkClient::new(&t.w.e, &t.w.e.register(Junk, ()));
    let mut p = t.policy(&t.w.ustry);
    p.feed = junk.address.clone();
    t.p.set_policy(&t.pool, &t.w.ustry, &p);
    assert_eq!(t.check().reason, Reason::NoPrice); // every call panics
    for v in junk_answers(&t.w.e) {
        junk.answer(&v);
        assert_eq!(t.check().reason, Reason::NoPrice);
        assert_eq!(t.trigger(&t.w.ustry), Err(Error::NotTripped));
    }
    // An address with no contract behind it.
    p.feed = Address::generate(&t.w.e);
    t.p.set_policy(&t.pool, &t.w.ustry, &p);
    assert_eq!(t.check().reason, Reason::NoPrice);
}

#[test]
fn a_junk_reference_cannot_block_a_trip() {
    let t = setup();
    let e = &t.w.e;
    let junk = JunkClient::new(e, &e.register(Junk, ()));
    let nothing = t.sep40(&Address::generate(e));
    t.set_refs(
        &[t.sep40(&junk.address), t.chainlink(&junk.address), nothing],
        false,
    );
    t.p.set_mode(&t.pool, &t.w.ustry, &Mode::Active);
    t.rounds(1, BAD);
    assert_eq!((t.check().tripped, t.check().refs_used), (true, 0)); // panics
    for v in junk_answers(e) {
        junk.answer(&v);
        assert_eq!((t.check().tripped, t.check().refs_used), (true, 0));
    }
    t.trigger(&t.w.ustry).unwrap();
    assert_eq!(t.w.status(), 2);
}

#[test]
fn references_are_rescaled_to_the_feed() {
    let t = setup();
    let e = &t.w.e;
    let now = e.ledger().timestamp();
    let usd7 = deploy_feed(e, 7);
    let name = thin_market_oracle::Asset::Stellar(t.w.ustry.clone());
    usd7.set_price(&name, &10_000_000, &now);
    // Chainlink answers are an I256 with 18 decimals.
    let chainlink = JunkClient::new(e, &e.register(Junk, ()));
    let mut round = Map::<Symbol, Val>::new(e);
    let answer = I256::from_i128(e, 1_000_000_000_000_000_000);
    round.set(symbol_short!("answer"), answer.to_val());
    round.set(symbol_short!("round_id"), 1u64.into_val(e));
    round.set(symbol_short!("timestamp"), now.into_val(e));
    chainlink.answer(&round.to_val());

    let refs = [t.sep40(&usd7.address), t.chainlink(&chainlink.address)];
    t.set_refs(&refs, true);
    let v = t.check();
    assert_eq!((v.refs_used, v.ref_dev_bps, v.reason), (2, 0, Reason::Ok));
    t.rounds(1, BAD);
    let v = t.check();
    assert_eq!((v.refs_used, v.ref_dev_bps, v.tripped), (2, 990_000, true));
}

/// A feed that has been wrong from the start agrees with itself. The reference
/// catches it, and recovery is measured from the reference, not from the feed.
#[test]
fn a_poisoned_feed_cannot_become_the_baseline() {
    let t = setup();
    let e = &t.w.e;
    t.rounds(20, BAD);
    let honest = deploy_feed(e, 14);
    let name = thin_market_oracle::Asset::Stellar(t.w.ustry.clone());
    honest.set_price(&name, &ONE, &e.ledger().timestamp());
    t.set_refs(&[t.sep40(&honest.address)], false);
    t.p.set_mode(&t.pool, &t.w.ustry, &Mode::Active);
    let i = t.trigger(&t.w.ustry).unwrap();
    assert_eq!((i.reason, i.baseline), (Reason::RefDivergence, ONE));
    // The reference goes silent. The feed alone looks calm, at the bad price.
    t.rounds(13, BAD);
    assert_eq!((t.check().reason, t.check().refs_used), (Reason::Ok, 0));
    assert_eq!(t.recover(&t.w.ustry), Err(Error::NotRecovered));
}

// ---- storage and cost

/// Entries that outlive their TTL are archived, not lost, and come back when used.
#[test]
fn an_incident_survives_its_ttl() {
    let t = active();
    t.rounds(1, BAD);
    let i = t.trigger(&t.w.ustry).unwrap();
    // 100 days without a single call.
    t.w.e.ledger().with_mut(|l| {
        l.sequence_number += 100 * DAY;
        l.timestamp += 100 * 86_400;
    });
    assert_eq!(t.p.open_incident(&t.pool, &t.w.ustry), Some(i));
    t.rounds(12, ONE);
    t.recover(&t.w.ustry).unwrap();
    assert_eq!(t.w.status(), 1);
}

/// The network allows 100M instructions per transaction. The number only means
/// something with `FIREBREAK_WASM_DIR` set; native contract code is not metered.
#[test]
fn trigger_fits_in_a_transaction() {
    let t = active();
    t.rounds(1, BAD);
    t.w.e.cost_estimate().budget().reset_default();
    t.trigger(&t.w.ustry).unwrap();
    let cpu = t.w.e.cost_estimate().budget().cpu_instruction_cost();
    std::println!("trigger: {cpu} instructions");
    assert!(cpu < 50_000_000, "{cpu}");
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(16))]

    /// Two assets, any prices, strangers calling at random. The pool is frozen
    /// exactly while an incident is open, and a trip always freezes it.
    #[test]
    fn the_pool_is_frozen_exactly_while_an_incident_is_open(
        steps in prop::collection::vec((0usize..12, 0usize..12, any::<bool>()), 1..40),
    ) {
        let t = active();
        let prices = [ONE / 3, BAD, ONE * 101 / 100];
        for (a, b, recover_first) in steps {
            // Mostly normal, so that incidents also get to close.
            let price = |i: usize| *prices.get(i).unwrap_or(&ONE);
            t.w.round(price(a), price(b));
            for asset in [&t.w.ustry, &t.w.xlm] {
                if recover_first {
                    let _ = t.recover(asset);
                }
                let tripped = t.p.check(&t.pool, asset).tripped;
                prop_assert_eq!(tripped, t.trigger(asset) != Err(Error::NotTripped));
                if tripped {
                    prop_assert_eq!(t.w.status(), 2);
                }
                let _ = t.recover(asset);
            }
            let open = [&t.w.ustry, &t.w.xlm]
                .into_iter()
                .any(|asset| t.p.open_incident(&t.pool, asset).is_some());
            prop_assert_eq!(t.w.status(), if open { 2 } else { 1 });
        }
    }
}
