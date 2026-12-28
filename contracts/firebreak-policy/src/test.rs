//! Policy engine, guardian and the deployed Blend v2 pool WASM together.
//!
//! `FIREBREAK_WASM_DIR=<dir>` runs the same tests on the built contract WASMs
//! instead of the native code.
extern crate std;

mod odd;
mod planted;

use super::*;
use firebreak_fixtures::{
    deploy_feed, deploy_status_admin, status_admin, wasm, World, BORROW, ONE, REPAY, ROUND_LEDGERS,
    WITHDRAW_COLLATERAL,
};
use firebreak_guardian::{Guardian as GuardianContract, GuardianClient as GuardianAdmin};
use proptest::prelude::*;
use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, Events as _, Ledger, MockAuth, MockAuthInvoke},
    vec, Bytes, BytesN, Event as _, Map, Symbol, Vec, I256,
};
use thin_market_oracle::ThinMarketOracleClient;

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
    let t = deployed();
    t.w.pool.propose_admin(&t.g.address);
    t.g.accept_pool_admin(&t.pool);
    t
}

/// Same, but the pool's admin is a status-admin contract that the guardian owns.
fn setup_behind() -> (T, status_admin::Client<'static>) {
    let t = deployed();
    let sa = deploy_status_admin(&t.w.e, &t.dao);
    t.w.move_behind(&sa);
    t.g.set_status_admin(&t.pool, &Some(sa.address.clone()));
    sa.transfer_ownership(&t.g.address, &(t.w.e.ledger().sequence() + 100));
    t.g.accept_status_admin(&sa.address);
    (t, sa)
}

/// Everything but the guardian's power over the pool.
fn deployed() -> T {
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
    g.set_target(&pool, &true);
    let t = T { w, p, g, pool, dao };
    for asset in [&t.w.ustry, &t.w.xlm] {
        t.p.set_policy(&t.pool, asset, &t.policy(asset));
    }
    t
}

fn active() -> T {
    let t = setup();
    t.activate_all();
    t
}

fn active_behind() -> (T, status_admin::Client<'static>) {
    let (t, sa) = setup_behind();
    t.activate_all();
    (t, sa)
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

    fn check(&self) -> Check {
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

    /// Replaces the USTRY policy with one that uses these references for an hour
    /// each, at the widest limit the band allows.
    fn set_refs(&self, sources: &[RefSource], require_ref: bool) {
        let mut p = self.policy(&self.w.ustry);
        for source in sources {
            p.refs.push_back(RefCfg {
                source: source.clone(),
                max_age: 3_600,
            });
        }
        p.require_ref = require_ref;
        p.ref_max_dev_bps = 697;
        self.p.set_policy(&self.pool, &self.w.ustry, &p);
    }

    /// Same, with `n` honest feeds as references. Returns them.
    fn with_refs(&self, n: usize) -> std::vec::Vec<ThinMarketOracleClient<'static>> {
        let feeds: std::vec::Vec<_> = (0..n).map(|_| deploy_feed(&self.w.e, 14)).collect();
        for feed in &feeds {
            self.set_ref(feed, ONE);
        }
        let refs: std::vec::Vec<_> = feeds.iter().map(|f| self.sep40(&f.address)).collect();
        self.set_refs(&refs, false);
        feeds
    }

    fn set_ref(&self, feed: &ThinMarketOracleClient, price: i128) {
        let now = self.w.e.ledger().timestamp();
        let name = thin_market_oracle::Asset::Stellar(self.w.ustry.clone());
        feed.set_price(&name, &price, &now);
    }

    fn activate(&self, asset: &Address) {
        self.p.set_mode(&self.pool, asset, &Mode::Active);
    }

    fn activate_all(&self) {
        self.activate(&self.w.ustry);
        self.activate(&self.w.xlm);
    }

    fn try_activate(&self, asset: &Address) -> Result<(), Error> {
        let r = self.p.try_set_mode(&self.pool, asset, &Mode::Active);
        r.map(|v| v.unwrap()).map_err(|err| err.unwrap())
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

/// Same with a guardian that would let it freeze.
#[test]
fn shadow_leaves_a_pool_alone_that_it_could_freeze() {
    let t = setup();
    t.rounds(1, BAD);
    let i = t.trigger(&t.w.ustry).unwrap();
    assert_eq!((i.mode, i.hold), (Mode::Shadow, 0));
    assert_eq!((t.w.status(), t.g.hold_id(&t.pool)), (1, 0));
    assert!(t.can_borrow());
}

/// Going Active checks the new policy first, so replacing one can't skip that.
#[test]
fn a_replaced_policy_starts_in_shadow_again() {
    let t = active();
    let ustry = &t.w.ustry;
    t.p.set_policy(&t.pool, ustry, &t.policy(ustry));
    assert_eq!(t.p.mode(&t.pool, ustry), Some(Mode::Shadow));
    t.rounds(1, BAD);
    assert_eq!(t.trigger(ustry).unwrap().mode, Mode::Shadow);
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
fn duplicates_do_not_move_the_hold_and_a_new_bad_round_breaks_recovery() {
    let t = active();
    let asset = &t.w.ustry;
    t.rounds(1, BAD);
    let first = t.trigger(asset).unwrap();
    t.rounds(K - 1, ONE);
    for _ in 0..4 {
        assert_eq!(t.trigger(asset), Err(Error::AlreadyOpen));
    }
    t.rounds(1, BAD);
    t.rounds(K - 1, ONE);
    assert_eq!(t.recover(asset), Err(Error::NotRecovered));
    assert!(!t.can_borrow());
    assert_eq!(t.p.incident_count(), 1);
    let open = t.p.open_incident(&t.pool, asset).unwrap();
    assert_eq!(open.id, first.id);
    assert_eq!(open.opened_ledger, first.opened_ledger);
    assert_eq!(open.evidence_hash, first.evidence_hash);
    t.rounds(1, ONE);
    t.recover(asset).unwrap();
    assert!(t.can_borrow());
}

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
    assert_eq!(t.trigger(&t.w.xlm), Err(Error::AlreadyFrozen));
    assert_eq!(t.p.open_incident(&t.pool, &t.w.xlm), None);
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

/// The old baseline must not outlive the DAO's decision. Otherwise an attacker
/// could print the price from before a real crash and have the pool reopen on it.
#[test]
fn a_dao_status_change_ends_the_incident() {
    let t = active();
    let ustry = &t.w.ustry;
    t.rounds(1, ONE / 2); // a real crash
    let old = t.trigger(ustry).unwrap();
    t.rounds(30, ONE / 2);
    t.g.set_status(&t.pool, &0); // the DAO accepts the new price
    assert_eq!(t.trigger(ustry), Err(Error::NotTripped));

    t.rounds(1, ONE); // the attacker prints twice the price
    let new = t.trigger(ustry).unwrap();
    assert_eq!((new.id, new.baseline), (old.id + 1, ONE / 2));
    let old = t.p.incident(&old.id).unwrap();
    assert_eq!(old.outcome, Outcome::Superseded);
    t.rounds(25, ONE);
    assert_eq!(t.recover(ustry), Err(Error::NotRecovered));
    assert_eq!(t.w.status(), 2);
}

#[test]
fn an_incident_the_dao_ended_only_tidies_up() {
    for status in [0, 2, 4] {
        let t = active();
        t.rounds(1, BAD);
        t.trigger(&t.w.ustry).unwrap();
        t.g.set_status(&t.pool, &status);
        // The price is still bad, and nothing waits for it any more.
        let i = t.recover(&t.w.ustry).unwrap();
        assert_eq!(i.outcome, Outcome::Resolved);
        assert_eq!(t.w.status(), status);
    }
}

/// While the DAO has the pool on ice, nobody can open an incident to use later.
#[test]
fn nothing_can_be_planted_while_the_dao_has_the_pool_on_ice() {
    let t = active();
    t.g.set_status(&t.pool, &2);
    t.rounds(1, ONE / 2);
    assert_eq!(t.trigger(&t.w.ustry), Err(Error::AlreadyFrozen));
    assert_eq!(t.p.incident_count(), 0);
    t.rounds(30, ONE / 2);
    t.g.set_status(&t.pool, &0);
    t.rounds(1, ONE);
    assert_eq!(t.trigger(&t.w.ustry).unwrap().baseline, ONE / 2);
}

/// A level 4 policy may still tighten the DAO's own level 2, and gives back that.
#[test]
fn a_stricter_policy_returns_to_the_level_the_dao_chose() {
    let t = setup();
    let mut p = t.policy(&t.w.ustry);
    p.level = 4;
    t.p.set_policy(&t.pool, &t.w.ustry, &p);
    t.activate(&t.w.ustry);
    t.g.set_status(&t.pool, &2);
    t.rounds(1, BAD);
    let i = t.trigger(&t.w.ustry).unwrap();
    assert_eq!((i.prev_status, i.new_status), (2, 4));
    t.rounds(K, ONE);
    t.recover(&t.w.ustry).unwrap();
    assert_eq!(t.w.status(), 2);
}

#[test]
fn resolving_one_of_two_incidents_ends_the_claim_of_both() {
    let t = active();
    t.w.round(BAD, BAD);
    t.trigger(&t.w.ustry).unwrap();
    t.trigger(&t.w.xlm).unwrap(); // a cheap false trip next to a real one
    t.p.resolve(&t.pool, &t.w.ustry);
    t.rounds(12, BAD);
    let i = t.recover(&t.w.xlm).unwrap();
    assert_eq!(i.outcome, Outcome::Resolved);
    assert_eq!(t.w.status(), 2);
}

/// The DAO lifted USTRY's freeze, and XLM tripped later. Tidying up USTRY says
/// nothing about XLM.
#[test]
fn closing_a_dead_incident_leaves_other_freezes_alone() {
    let changes: [&dyn Fn(&T); 4] = [
        &|t| drop(t.p.resolve(&t.pool, &t.w.ustry)),
        &|t| t.p.set_policy(&t.pool, &t.w.ustry, &t.policy(&t.w.ustry)),
        &|t| t.p.set_mode(&t.pool, &t.w.ustry, &Mode::Shadow),
        &|t| t.p.remove_policy(&t.pool, &t.w.ustry),
    ];
    for change in changes {
        let t = active();
        t.rounds(1, BAD);
        t.trigger(&t.w.ustry).unwrap();
        t.g.set_status(&t.pool, &0);
        t.w.round(ONE, BAD);
        let live = t.trigger(&t.w.xlm).unwrap();
        change(&t);
        assert_eq!(t.p.incident(&1).unwrap().outcome, Outcome::Resolved);
        assert_eq!(t.g.hold_id(&t.pool), live.hold);
        t.rounds(K, ONE);
        let closed = t.recover(&t.w.xlm).unwrap();
        assert_eq!(closed.outcome, Outcome::Recovered);
        assert_eq!(t.w.status(), 0);
    }
}

/// A function's name, its arguments, and a call that says whether it succeeded.
type DaoCall<'a> = (
    &'a str,
    Vec<Val>,
    &'a dyn Fn(&T, &PolicyEngineClient) -> bool,
);

/// The guardian refuses calls from an engine it no longer lists, also while the
/// new engine holds a freeze of its own.
#[test]
fn a_replaced_engine_can_still_be_tidied_up() {
    let t = active();
    let e = &t.w.e;
    let (pool, asset) = (&t.pool, &t.w.ustry);
    let policy = t.policy(asset);
    let changes: [DaoCall; 4] = [
        ("resolve", (pool, asset).into_val(e), &|t, p| {
            p.try_resolve(&t.pool, &t.w.ustry).is_ok()
        }),
        ("set_policy", (pool, asset, &policy).into_val(e), &|t, p| {
            let policy = t.policy(&t.w.ustry);
            p.try_set_policy(&t.pool, &t.w.ustry, &policy).is_ok()
        }),
        (
            "set_mode",
            (pool, asset, Mode::Shadow).into_val(e),
            &|t, p| {
                let shadow = Mode::Shadow;
                p.try_set_mode(&t.pool, &t.w.ustry, &shadow).is_ok()
            },
        ),
        ("remove_policy", (pool, asset).into_val(e), &|t, p| {
            p.try_remove_policy(&t.pool, &t.w.ustry).is_ok()
        }),
    ];
    let mut old = t.p.address.clone();
    for (name, args, call) in changes {
        let engine = PolicyEngineClient::new(e, &old);
        t.rounds(25, ONE);
        t.rounds(1, BAD);
        engine.trigger(pool, asset);
        let new = deploy_engine(e, &t.dao, &t.g.address);
        t.g.set_policy_engine(&Some(new.address.clone()));
        t.g.set_status(pool, &0);
        new.set_policy(pool, asset, &policy);
        new.set_mode(pool, asset, &Mode::Active);
        let live = new.trigger(pool, asset);
        // Real auth: only the DAO signs, and only this one call.
        let dao = MockAuth {
            address: &t.dao,
            invoke: &MockAuthInvoke {
                contract: &old,
                fn_name: name,
                args,
                sub_invokes: &[],
            },
        };
        assert!(call(&t, &engine.mock_auths(&[dao])), "{name}");
        e.mock_all_auths();
        assert_eq!(engine.open_incident(pool, asset), None);
        assert_eq!(t.g.hold_id(pool), live.hold);
        t.g.set_status(pool, &0);
        new.resolve(pool, asset);
        old = new.address;
    }
}

#[test]
fn a_policy_change_hands_the_freeze_to_the_dao() {
    let changes: [&dyn Fn(&T); 3] = [
        &|t| t.p.set_policy(&t.pool, &t.w.ustry, &t.policy(&t.w.ustry)),
        &|t| t.p.set_mode(&t.pool, &t.w.ustry, &Mode::Shadow),
        &|t| t.p.remove_policy(&t.pool, &t.w.ustry),
    ];
    for change in changes {
        let t = active();
        t.rounds(1, BAD);
        t.trigger(&t.w.ustry).unwrap();
        change(&t);
        assert_eq!(t.p.incident(&1).unwrap().outcome, Outcome::Resolved);
        t.rounds(K, ONE);
        assert_eq!(t.recover(&t.w.ustry), Err(Error::NoOpenIncident));
        assert_eq!((t.w.status(), t.g.hold(&t.pool)), (2, None));
    }
}

#[test]
fn a_pool_that_left_and_came_back_owes_nothing_to_the_old_incident() {
    let t = active();
    t.rounds(1, BAD);
    t.trigger(&t.w.ustry).unwrap();
    t.g.return_admin(&t.pool, &t.w.admin);
    t.w.pool.accept_admin();
    t.rounds(K, ONE);
    // Handing the pool away was a DAO decision: the incident only tidies up.
    let closed = t.recover(&t.w.ustry).unwrap();
    assert_eq!((closed.outcome, t.w.status()), (Outcome::Resolved, 2));
    t.w.pool.set_status(&0);
    t.w.pool.propose_admin(&t.g.address);
    t.g.accept_pool_admin(&t.pool);
    assert_eq!(t.recover(&t.w.ustry), Err(Error::NoOpenIncident));
    assert_eq!(t.w.status(), 0);
}

// ---- strangers against an open incident

/// Depositors who hold 75% of the backstop can lift level 2 by queueing and
/// unqueueing. The next trigger freezes at 4, which they can't lift, even if the
/// feed's own median has come to believe the bad price.
#[test]
fn backstop_holders_cannot_keep_a_frozen_pool_open() {
    let t = active();
    let ustry = &t.w.ustry;
    let lift = || {
        t.w.backstop.set_queued(&80);
        let _ = t.w.pool.try_update_status();
        t.w.backstop.set_queued(&0);
        let _ = t.w.pool.try_update_status();
    };
    t.rounds(1, BAD);
    let first = t.trigger(ustry).unwrap();
    t.rounds(12, BAD);
    assert_eq!(t.check().reason, Reason::Ok as u32);
    lift();
    assert_eq!(t.w.status(), 1); // the limit of level 2, until the next trigger
    assert_eq!(t.trigger(ustry), Ok(first));
    assert_eq!((t.w.status(), t.p.incident_count()), (4, 1));
    lift();
    assert_eq!(t.w.status(), 4);
    assert!(!t.can_borrow());
    assert_eq!(t.recover(ustry), Err(Error::NotRecovered));

    t.rounds(20, ONE);
    t.recover(ustry).unwrap();
    assert_eq!(t.w.status(), 1);
}

#[test]
fn a_queued_backstop_cannot_weaken_a_new_freeze() {
    let t = active();
    t.w.backstop.set_queued(&80);
    t.rounds(1, BAD);
    assert_eq!(t.trigger(&t.w.ustry).unwrap().new_status, 4);
    t.w.backstop.set_queued(&0);
    assert!(t.w.pool.try_update_status().is_err());
    assert!(!t.can_borrow());
}

/// Blend won't reopen a pool while 75% of its backstop is leaving.
#[test]
fn recovery_waits_until_the_backstop_queue_drains() {
    let t = active();
    t.w.backstop.set_queued(&80);
    t.rounds(1, BAD);
    t.trigger(&t.w.ustry).unwrap();
    t.rounds(K, ONE);
    assert_eq!(t.recover(&t.w.ustry), Err(Error::GuardianRejected));
    assert!(t.p.open_incident(&t.pool, &t.w.ustry).is_some());
    t.w.backstop.set_queued(&0);
    t.recover(&t.w.ustry).unwrap();
    assert_eq!(t.w.status(), 1);
}

#[test]
fn a_pool_stays_frozen_while_another_asset_trips_unreported() {
    let t = active();
    t.w.round(ONE, BAD);
    t.trigger(&t.w.xlm).unwrap();
    t.rounds(K - 1, ONE);
    t.rounds(1, BAD); // nobody has triggered USTRY
    assert_eq!(t.recover(&t.w.xlm), Err(Error::OtherAssetTripping));
    assert_eq!(t.w.status(), 2);
    // A Shadow policy has no say.
    t.p.set_mode(&t.pool, &t.w.ustry, &Mode::Shadow);
    t.recover(&t.w.xlm).unwrap();
    assert_eq!(t.w.status(), 1);
}

/// A bad price nobody reported must not be forgotten because its feed went quiet.
#[test]
fn a_pool_stays_frozen_while_another_asset_cannot_be_judged() {
    let t = active();
    t.w.round(BAD, ONE);
    t.trigger(&t.w.ustry).unwrap();
    t.w.round(ONE, BAD);
    let check = || t.p.check(&t.pool, &t.w.xlm);
    assert!(check().tripped);
    let ustry_only = |n| {
        for _ in 0..n {
            t.w.e.ledger().with_mut(|l| {
                l.timestamp += 300;
                l.sequence_number += ROUND_LEDGERS;
            });
            t.set_ref(&t.w.feed, ONE);
        }
    };
    ustry_only(K);
    assert_eq!(check().reason, Reason::Stale as u32);
    assert_eq!(t.recover(&t.w.ustry), Err(Error::EvidenceUnusable));
    // The feed is back, with too little history after the gap.
    ustry_only(20);
    t.rounds(1, ONE);
    assert_eq!(check().reason, Reason::ShortHistory as u32);
    assert_eq!(t.recover(&t.w.ustry), Err(Error::EvidenceUnusable));
    assert_eq!(t.w.status(), 2);
    t.rounds(9, ONE);
    t.recover(&t.w.ustry).unwrap();
    assert_eq!(t.w.status(), 1);
}

/// With `require_ref`, a neighbour whose references are all stale says Ok at any
/// price. That is silence too.
#[test]
fn a_neighbour_that_needs_a_reference_must_have_a_fresh_one() {
    let t = active();
    let reference = &t.with_refs(1)[0];
    t.set_refs(&[t.sep40(&reference.address)], true);
    t.activate(&t.w.ustry);
    t.rounds(13, ONE); // the reference is over an hour old
    t.w.round(BAD, BAD);
    assert_eq!(t.check().reason, NO_REFERENCE);
    t.trigger(&t.w.xlm).unwrap();
    for _ in 0..K {
        t.w.round(BAD, ONE);
    }
    assert_eq!(t.recover(&t.w.xlm), Err(Error::EvidenceUnusable));
    t.rounds(20, ONE);
    t.set_ref(reference, ONE);
    t.recover(&t.w.xlm).unwrap();
}

mod hop {
    use soroban_sdk::{contract, contractimpl, symbol_short, Address, Env, Symbol, Val, Vec};

    /// Passes calls on to the next contract: one more level on the call stack.
    #[contract]
    pub struct Hop;

    #[contractimpl]
    impl Hop {
        pub fn next(e: Env, to: Address) {
            e.storage().instance().set(&symbol_short!("next"), &to);
        }
        pub fn lastprice(e: Env, asset: Val) -> Val {
            let args = Vec::from_array(&e, [asset]);
            e.invoke_contract(&to(&e), &symbol_short!("lastprice"), args)
        }
        pub fn decimals(e: Env) -> Val {
            e.invoke_contract(&to(&e), &symbol_short!("decimals"), Vec::new(&e))
        }
        /// Calls `func` on `target` from `depth` levels further down.
        pub fn dive(e: Env, depth: u32, target: Address, func: Symbol, args: Vec<Val>) {
            if depth == 0 {
                e.invoke_contract::<Val>(&target, &func, args);
            } else {
                HopClient::new(&e, &to(&e)).dive(&(depth - 1), &target, &func, &args);
            }
        }
    }

    fn to(e: &Env) -> Address {
        e.storage().instance().get(&symbol_short!("next")).unwrap()
    }
}
use hop::{Hop, HopClient};

/// The host allows 100 nested calls. Tries `func` from every depth close to that,
/// deepest first, until one succeeds. Returns whether any did.
fn try_near_the_depth_limit(t: &T, func: &str, asset: &Address) -> bool {
    let e = &t.w.e;
    let top = (0..100).fold(t.dao.clone(), |next, _| {
        let hop = HopClient::new(e, &e.register(Hop, ()));
        hop.next(&next);
        hop.address
    });
    let args = vec![e, t.pool.to_val(), asset.to_val()];
    let func = Symbol::new(e, func);
    e.set_auths(&[]);
    // One frame for the first hop and one for the engine itself.
    let reached = (90..99).rev().any(|depth| {
        let r = HopClient::new(e, &top).try_dive(&depth, &t.p.address, &func, &args);
        r.is_ok()
    });
    e.mock_all_auths();
    reached
}

/// A hundred nested native calls need more stack than a test thread has.
fn with_a_big_stack(test: fn()) {
    let thread = std::thread::Builder::new().stack_size(256 << 20);
    thread.spawn(test).unwrap().join().unwrap();
}

/// A caller deep in a call stack can make our own calls fail one by one. That
/// must neither close an incident nor pick a harder freeze.
#[test]
fn a_starved_call_stack_gains_nothing() {
    with_a_big_stack(|| {
        // A status-admin puts one more call between the guardian and the pool.
        for t in [active(), active_behind().0] {
            t.rounds(1, BAD);
            assert!(try_near_the_depth_limit(&t, "trigger", &t.w.ustry));
            assert_eq!(t.w.status(), 2);
            assert!(!try_near_the_depth_limit(&t, "recover", &t.w.ustry));
            assert!(t.p.open_incident(&t.pool, &t.w.ustry).is_some());
        }
    });
}

/// Same, against a reference that needs more of the stack than the pool does.
#[test]
fn a_starved_reference_does_not_count_as_silent() {
    with_a_big_stack(|| {
        let t = active();
        let honest = t.with_refs(2);
        let deep: std::vec::Vec<_> = honest
            .iter()
            .map(|feed| {
                (0..4).fold(feed.address.clone(), |next, _| {
                    let hop = HopClient::new(&t.w.e, &t.w.e.register(Hop, ()));
                    hop.next(&next);
                    hop.address
                })
            })
            .collect();
        t.set_refs(&[t.sep40(&deep[0]), t.sep40(&deep[1])], false);
        t.activate(&t.w.ustry);
        t.w.round(BAD, BAD);
        t.trigger(&t.w.ustry).unwrap();
        t.trigger(&t.w.xlm).unwrap();
        t.rounds(K, ONE);
        for feed in &honest {
            t.set_ref(feed, ONE / 2); // both still disagree with the feed
        }
        assert_eq!(t.recover(&t.w.ustry), Err(Error::NotRecovered));
        assert!(!try_near_the_depth_limit(&t, "recover", &t.w.ustry));
    });
}

// ---- a pool behind a status-admin contract

/// From the hand-over to the way back, on the deployed pool and status-admin.
#[test]
fn the_whole_life_of_a_pool_behind_a_status_admin() {
    let t = deployed();
    let (w, ustry, owner) = (&t.w, &t.w.ustry, &t.dao);
    let sa = deploy_status_admin(&w.e, owner);
    w.move_behind(&sa);
    let until = || w.e.ledger().sequence() + 100;

    // Shadow needs no hand-over.
    t.rounds(1, BAD);
    assert_eq!(t.trigger(ustry).unwrap().mode, Mode::Shadow);
    assert!(t.can_borrow());
    t.rounds(K, ONE);
    t.recover(ustry).unwrap();

    t.g.set_status_admin(&t.pool, &Some(sa.address.clone()));
    assert_eq!(t.try_activate(ustry), Err(Error::GuardianNotReady));
    sa.transfer_ownership(&t.g.address, &until());
    assert_eq!(t.try_activate(ustry), Err(Error::GuardianNotReady));
    t.g.accept_status_admin(&sa.address);
    assert_eq!(t.try_activate(ustry), Ok(()));
    assert!(sa.get_owner() == Some(t.g.address.clone()) && t.can_borrow());

    // A stranger freezes and reopens the pool.
    t.rounds(1, BAD);
    let i = t.trigger(ustry).unwrap();
    assert_eq!((i.mode, i.prev_status, i.new_status), (Mode::Active, 1, 2));
    assert_eq!(w.status(), 2);
    assert!(!t.can_borrow());
    w.submit(&w.borrower, REPAY, &w.usdc, 1).unwrap();
    w.submit(&w.borrower, WITHDRAW_COLLATERAL, ustry, 1)
        .unwrap();
    assert_eq!(t.recover(ustry), Err(Error::HoldNotElapsed));
    t.rounds(K, ONE);
    t.recover(ustry).unwrap();
    assert_eq!(w.status(), 1);
    assert!(t.can_borrow());

    // The DAO overrules a freeze, and the incident only tidies up.
    t.rounds(1, BAD);
    t.trigger(ustry).unwrap();
    t.g.set_status(&t.pool, &0);
    assert!(t.can_borrow());
    assert_eq!(t.recover(ustry).unwrap().outcome, Outcome::Resolved);
    assert_eq!(w.status(), 0);

    // Ownership goes back in the middle of a freeze.
    t.rounds(K, ONE);
    t.rounds(1, BAD);
    t.trigger(ustry).unwrap();
    t.g.return_status_admin(&sa.address, owner, &until());
    t.rounds(1, ONE);
    assert_eq!(t.recover(ustry).unwrap().outcome, Outcome::Resolved);
    assert_eq!(w.status(), 2); // the freeze is the DAO's
    sa.accept_ownership();
    sa.set_status(&t.pool, &0);
    assert!(t.can_borrow());
    t.rounds(1, BAD);
    assert_eq!(t.trigger(ustry), Err(Error::GuardianRejected));
    assert_eq!(w.status(), 0);
}

#[test]
fn a_queued_backstop_behind_a_status_admin_gets_level_4() {
    let (t, _) = active_behind();
    t.w.backstop.set_queued(&80);
    t.rounds(1, BAD);
    let i = t.trigger(&t.w.ustry).unwrap();
    assert_eq!((i.new_status, t.w.status()), (4, 4));
    t.w.backstop.set_queued(&0);
    t.rounds(K, ONE);
    t.recover(&t.w.ustry).unwrap();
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
    assert_eq!(t.p.resolve(&t.pool, &t.w.ustry).outcome, Outcome::Resolved);
    assert_eq!(t.w.status(), 2);
}

#[test]
fn an_engine_that_was_switched_off_lost_its_claim() {
    let t = active();
    t.rounds(1, BAD);
    t.trigger(&t.w.ustry).unwrap();
    t.g.set_policy_engine(&None);
    t.g.set_policy_engine(&Some(t.p.address.clone()));
    t.rounds(K, ONE);
    let i = t.recover(&t.w.ustry).unwrap();
    assert_eq!(i.outcome, Outcome::Resolved);
    assert_eq!(t.w.status(), 2);
}

/// A policy that could never trip must not look like protection.
#[test]
fn a_policy_without_usable_evidence_cannot_go_active() {
    let t = setup();
    let ustry = &t.w.ustry;
    let refused = Err(Error::EvidenceUnusable);
    let mut p = t.policy(ustry);
    p.feed_asset = Asset::Other(symbol_short!("USTYR"));
    t.p.set_policy(&t.pool, ustry, &p);
    assert_eq!(t.try_activate(ustry), refused);
    // One reference of two is dead, then stale, then fine.
    let feed = &t.with_refs(1)[0];
    let refs = [t.sep40(&feed.address), t.sep40(&t.dao)];
    t.set_refs(&refs, false);
    assert_eq!(t.try_activate(ustry), refused);
    t.set_refs(&refs[..1], false);
    t.rounds(13, ONE);
    assert_eq!(t.try_activate(ustry), refused);
    t.set_ref(feed, ONE);
    assert_eq!(t.try_activate(ustry), Ok(()));
    // The feed itself is stale.
    t.w.e.ledger().with_mut(|l| l.timestamp += 3_000);
    assert_eq!(t.try_activate(&t.w.xlm), refused);
    assert_eq!(t.p.mode(&t.pool, &t.w.xlm), Some(Mode::Shadow));
}

#[test]
fn a_pool_takes_a_limited_number_of_policies() {
    let t = setup();
    let p = t.policy(&t.w.ustry);
    for _ in 2..MAX_POLICIES {
        t.p.set_policy(&t.pool, &Address::generate(&t.w.e), &p);
    }
    let one_more = Address::generate(&t.w.e);
    let add = || t.p.try_set_policy(&t.pool, &one_more, &p);
    assert_eq!(add(), Err(Ok(Error::TooManyPolicies)));
    t.p.set_policy(&t.pool, &t.w.ustry, &p); // replacing one is fine
    t.p.remove_policy(&t.pool, &t.w.xlm);
    assert_eq!(add(), Ok(Ok(())));
    assert_eq!(t.p.assets(&t.pool).len(), MAX_POLICIES);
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
        five.push_back(reference(&Address::generate(e), 60));
    }
    let chainlink = |id| RefCfg {
        source: RefSource::Chainlink(other.clone(), BytesN::from_array(e, &[id; 32])),
        max_age: 60,
    };
    let mut other_name = reference(&other, 60);
    other_name.source = RefSource::Sep40(other.clone(), Asset::Other(symbol_short!("X")));
    let edits: [&dyn Fn(&mut Policy); 19] = [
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
        &|p| p.refs = vec![e, reference(&other, 60), other_name.clone()], // one contract
        &|p| p.refs = vec![e, chainlink(1), chainlink(2), chainlink(1)],
        &|p| {
            p.refs = vec![e, reference(&other, 60)];
            p.ref_max_dev_bps = 698;
        },
    ];
    for (i, edit) in edits.iter().enumerate() {
        let mut p = t.policy(&t.w.ustry);
        p.ref_max_dev_bps = 697; // so that a bad reference is the only reason
        edit(&mut p);
        let r = t.p.try_set_policy(&t.pool, &t.w.ustry, &p);
        assert_eq!(r, Err(Ok(Error::InvalidPolicy)), "edit {i}");
    }
    // One Chainlink contract serves many feeds.
    let mut p = t.policy(&t.w.ustry);
    p.refs = vec![e, reference(&other, 60), chainlink(1), chainlink(2)];
    p.ref_max_dev_bps = 697;
    t.p.set_policy(&t.pool, &t.w.ustry, &p);
}

/// A median that just agrees with a reference must have the reference's price
/// inside its band, for every limit `valid` accepts. Checked at the exact edge.
#[test]
fn an_agreeing_median_never_puts_the_true_price_outside_the_band() {
    let t = setup();
    let mut p = t.policy(&t.w.ustry);
    for band in 1..=5_000 {
        p.band_bps = band;
        let widest = (0..=band).rev().find(|r| {
            p.ref_max_dev_bps = *r;
            refs_fit_band(&p)
        });
        let r = widest.unwrap() as i128;
        // The lowest and the highest median still within `r` of 1.00.
        let step = (r + 1) * ONE / 10_000 - 1;
        for median in [ONE - step, ONE + step] {
            assert_eq!(deviation_bps(median, ONE), Some(r as u32));
            assert!(deviation_bps(ONE, median) <= Some(band), "band {band}");
        }
    }
    (p.band_bps, p.ref_max_dev_bps) = (u32::MAX, u32::MAX);
    assert!(!refs_fit_band(&p)); // no overflow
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
    assert_eq!(t.check().reason, Reason::NoPrice as u32); // every call panics
    for v in junk_answers(&t.w.e) {
        junk.answer(&v);
        assert_eq!(t.check().reason, Reason::NoPrice as u32);
        assert_eq!(t.trigger(&t.w.ustry), Err(Error::EvidenceUnusable));
    }
    // An address with no contract behind it.
    p.feed = Address::generate(&t.w.e);
    t.p.set_policy(&t.pool, &t.w.ustry, &p);
    assert_eq!(t.check().reason, Reason::NoPrice as u32);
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
    t.rounds(1, BAD);
    assert_eq!((t.check().tripped, t.check().refs_used), (true, 0)); // panics
    for v in junk_answers(e) {
        junk.answer(&v);
        assert_eq!((t.check().tripped, t.check().refs_used), (true, 0));
    }
}

/// A reference that dies later can't stop a freeze, but it does stop recovery:
/// silence is not agreement.
#[test]
fn a_dead_reference_leaves_recovery_to_the_dao() {
    let t = setup();
    let feed = &t.with_refs(1)[0];
    let hop = HopClient::new(&t.w.e, &t.w.e.register(Hop, ()));
    hop.next(&feed.address);
    t.set_refs(&[t.sep40(&hop.address)], false);
    t.activate(&t.w.ustry);
    hop.next(&t.dao); // nothing there
    t.rounds(1, BAD);
    t.trigger(&t.w.ustry).unwrap();
    t.rounds(K, ONE);
    assert_eq!(t.recover(&t.w.ustry), Err(Error::EvidenceUnusable));
    // It also holds up another asset's recovery once this one is resolved.
    t.p.resolve(&t.pool, &t.w.ustry);
    t.g.set_status(&t.pool, &0);
    t.activate(&t.w.xlm);
    t.w.round(ONE, BAD);
    t.trigger(&t.w.xlm).unwrap();
    t.rounds(K, ONE);
    assert_eq!(t.recover(&t.w.xlm), Err(Error::EvidenceUnusable));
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
    assert_eq!((v.refs_used, v.ref_dev_bps, v.reason), (2, 0, 0));
    t.rounds(1, BAD);
    let v = t.check();
    assert_eq!((v.refs_used, v.ref_dev_bps, v.tripped), (2, 990_000, true));
}

/// A feed that has been wrong from the start agrees with itself. Two references
/// catch it, and recovery is measured from them, not from the feed.
#[test]
fn a_poisoned_feed_cannot_become_the_baseline() {
    let t = setup();
    t.rounds(20, BAD);
    let refs = t.with_refs(2);
    t.activate(&t.w.ustry);
    let i = t.trigger(&t.w.ustry).unwrap();
    assert_eq!((i.reason, i.baseline), (Reason::RefDivergence, ONE));
    assert!(!i.dao_only);
    // The references go stale. The feed alone looks calm, at the bad price.
    t.rounds(13, BAD);
    assert_eq!((t.check().reason, t.check().refs_used), (0, 0));
    assert_eq!(t.recover(&t.w.ustry), Err(Error::NotRecovered));
    // At the price the references gave, it reopens without the DAO.
    t.rounds(20, ONE);
    for feed in &refs {
        t.set_ref(feed, ONE);
    }
    t.recover(&t.w.ustry).unwrap();
    assert_eq!(t.w.status(), 1);
}

/// Otherwise whoever moves one reference picks the price the pool reopens at.
#[test]
fn a_baseline_from_too_few_references_leaves_recovery_to_the_dao() {
    // One reference, and two that contradict each other.
    for prices in [&[BAD][..], &[BAD, BAD * 2]] {
        let t = setup();
        let refs = t.with_refs(prices.len());
        t.activate(&t.w.ustry);
        let set = |prices: &[i128]| {
            for (feed, price) in refs.iter().zip(prices) {
                t.set_ref(feed, *price);
            }
        };
        t.rounds(1, ONE);
        set(prices); // only the references move
        let i = t.trigger(&t.w.ustry).unwrap();
        assert!(i.dao_only);
        // Then the feed follows them to the bad price.
        t.rounds(20, i.baseline);
        set(&[i.baseline; 2]);
        assert_eq!(t.recover(&t.w.ustry), Err(Error::DaoOnly));
        assert_eq!(t.w.status(), 2);
        t.p.resolve(&t.pool, &t.w.ustry);
    }
}

// ---- "could not judge" is not "normal"

/// A required reference that went silent makes `decide` say Ok at any price.
#[test]
fn a_price_without_its_required_reference_is_not_called_normal() {
    let t = setup();
    let ustry = &t.w.ustry;
    let reference = &t.with_refs(1)[0];
    t.set_refs(&[t.sep40(&reference.address)], true);
    t.activate(ustry);
    assert_eq!(t.check().reason, Reason::Ok as u32);
    assert_eq!(t.trigger(ustry), Err(Error::NotTripped));

    t.rounds(13, ONE); // the reference is over an hour old
    for price in [ONE, BAD] {
        t.rounds(1, price);
        let v = t.check();
        assert_eq!((v.tripped, v.reason, v.refs_used), (false, NO_REFERENCE, 0));
        assert_eq!((v.current, v.median), (price, ONE)); // the numbers are still there
        assert_eq!(t.trigger(ustry), Err(Error::EvidenceUnusable));
    }
    t.set_ref(reference, ONE);
    assert_eq!(t.check().reason, Reason::Deviation as u32);
    t.trigger(ustry).unwrap();
}

/// Silence stops neither the freeze that is due nor the tidying up.
#[test]
fn silence_does_not_get_in_the_way_of_an_open_incident() {
    let t = active();
    t.rounds(1, BAD);
    let i = t.trigger(&t.w.ustry).unwrap();
    t.w.e.ledger().with_mut(|l| l.timestamp += 3_000);
    assert_eq!(t.check().reason, Reason::Stale as u32);
    assert_eq!(t.trigger(&t.w.ustry), Err(Error::AlreadyOpen));
    t.w.backstop.set_queued(&80);
    t.w.pool.update_status();
    assert_eq!(t.trigger(&t.w.ustry), Ok(i)); // refrozen
    t.w.backstop.set_queued(&0);
    t.g.set_status(&t.pool, &0);
    assert_eq!(t.trigger(&t.w.ustry), Err(Error::EvidenceUnusable));
    let closed = t.recover(&t.w.ustry).unwrap();
    assert_eq!(closed.outcome, Outcome::Resolved);
}

// ---- the evidence hash

/// Position in the policy's list, and the reference.
type Ref<'a> = (u32, &'a ThinMarketOracleClient<'static>);

/// The layout in docs/handoff/contracts.md, written a second time on purpose. It
/// only uses what is public: the policy, the feed and the incident.
fn rebuild(t: &T, i: &Incident, refs: &[Ref]) -> std::vec::Vec<u8> {
    let p = t.p.policy(&i.pool, &i.asset).unwrap();
    let name = thin_market_oracle::Asset::Stellar(i.asset.clone());
    let rounds = t.w.feed.prices(&name, &p.normal_rounds.max(p.records + 1));
    let mut out = b"FBEVID01".to_vec();
    let long = |out: &mut std::vec::Vec<u8>, v: u64| out.extend(v.to_be_bytes());
    let int = |out: &mut std::vec::Vec<u8>, v: u32| out.extend(v.to_be_bytes());
    long(&mut out, i.opened_ts);
    for v in [p.records, p.min_history, p.max_dev_bps] {
        int(&mut out, v);
    }
    long(&mut out, p.max_age);
    long(&mut out, t.w.feed.resolution() as u64);
    let rest = [p.ref_max_dev_bps, p.require_ref as u32, p.level];
    for v in rest
        .into_iter()
        .chain([p.min_hold_ledgers, p.normal_rounds, p.band_bps])
    {
        int(&mut out, v);
    }
    int(&mut out, rounds.as_ref().unwrap().len());
    for r in rounds.unwrap() {
        out.extend(r.price.to_be_bytes());
        long(&mut out, r.timestamp);
    }
    int(&mut out, refs.len() as u32);
    for (id, feed) in refs {
        let r = feed.lastprice(&name).unwrap();
        int(&mut out, *id);
        let price = r.price * 10i128.pow(14 - feed.decimals());
        out.extend(price.to_be_bytes());
        long(&mut out, r.timestamp);
        long(&mut out, p.refs.get(*id).unwrap().max_age);
    }
    out
}

fn sha256(e: &Env, bytes: &[u8]) -> BytesN<32> {
    let bytes = Bytes::from_slice(e, bytes);
    e.crypto().sha256(&bytes).to_bytes()
}

fn hex(bytes: &[u8]) -> std::string::String {
    bytes.iter().map(|b| std::format!("{b:02x}")).collect()
}

/// The worked example in docs/handoff/contracts.md, byte for byte.
#[test]
fn the_worked_example_of_the_evidence_hash() {
    let t = setup();
    let (e, ustry) = (&t.w.e, &t.w.ustry);
    let reference = &t.with_refs(1)[0];
    let nothing = t.sep40(&Address::generate(e)); // position 0 never answers
    t.set_refs(&[nothing, t.sep40(&reference.address)], false);
    let mut p = t.p.policy(&t.pool, ustry).unwrap();
    (p.records, p.min_history, p.normal_rounds) = (3, 2, 2);
    t.p.set_policy(&t.pool, ustry, &p);
    for price in [ONE * 99 / 100, ONE * 101 / 100, ONE, BAD] {
        t.rounds(1, price);
    }
    t.set_ref(reference, ONE);
    let i = t.trigger(ustry).unwrap();
    let event = IncidentOpened {
        pool: t.pool.clone(),
        asset: ustry.clone(),
        incident: i.clone(),
    };
    let events = e.events().all().filter_by_contract(&t.p.address);
    assert_eq!(events, [event.to_xdr(e, &t.p.address)]);

    let bytes = rebuild(&t, &i, &[(1, reference)]);
    assert_eq!(hex(&bytes), EXAMPLE);
    assert_eq!(hex(&i.evidence_hash.to_array()), EXAMPLE_SHA256);
    assert_eq!(sha256(e, &bytes), i.evidence_hash);
}

const EXAMPLE: &str = "\
    464245564944303100000000699a1ba40000000300000002000002ee000000000000025800000000\
    0000012c000002b900000000000000020000016800000002000002ee000000040000000000000000\
    002386f26fc1000000000000699a1b90000000000000000000005af3107a400000000000699a1a64\
    000000000000000000005bdbe51f500000000000699a1938000000000000000000005a0a3bd53000\
    00000000699a180c0000000100000001000000000000000000005af3107a400000000000699a1ba4\
    0000000000000e10";
const EXAMPLE_SHA256: &str = "38f61197a90b0113649b9a263b2614851cc9ce5dbb43b957cf6560b2ff45bc00";

/// Anyone can rebuild the hash of the largest evidence, see why the brake fired,
/// and would notice any other input.
#[test]
fn the_evidence_hash_can_be_rebuilt_from_public_data() {
    let t = setup();
    let (e, ustry) = (&t.w.e, &t.w.ustry);
    let refs: std::vec::Vec<_> = [14, 7, 14, 3].map(|d| deploy_feed(e, d)).into();
    let set = |i: usize, price: i128| t.set_ref(&refs[i], price);
    set(3, 1_000); // stale at the trip, and part of the evidence all the same
    t.rounds(13, ONE);
    for n in 1..=7 {
        t.rounds(1, ONE + n);
    }
    let sources: std::vec::Vec<_> = refs.iter().map(|f| t.sep40(&f.address)).collect();
    t.set_refs(&sources, true);
    t.rounds(1, BAD);
    set(0, ONE - 5);
    set(1, 10_000_001);
    set(2, ONE + 5);
    let i = t.trigger(ustry).unwrap();
    assert_eq!(i.refs, 3);
    let ids: std::vec::Vec<_> = (0..).zip(&refs).collect();
    let bytes = rebuild(&t, &i, &ids);
    assert_eq!(bytes.len(), 700);
    assert_eq!(sha256(e, &bytes), i.evidence_hash);
    for at in 0..bytes.len() {
        let mut other = bytes.clone();
        other[at] ^= 1;
        assert_ne!(sha256(e, &other), i.evidence_hash);
    }

    // The same bytes, read back into `decide`, give the incident's numbers.
    let int = |at: usize| u32::from_be_bytes(bytes[at..at + 4].try_into().unwrap());
    let long = |at: usize| u64::from_be_bytes(bytes[at..at + 8].try_into().unwrap());
    let wide = |at: usize| i128::from_be_bytes(bytes[at..at + 16].try_into().unwrap());
    let cfg = firebreak_core::DecideCfg {
        records: int(16),
        min_history: int(20),
        max_dev_bps: int(24),
        max_age: long(28),
        resolution: long(36),
        ref_max_dev_bps: int(44),
        require_ref: int(48) == 1,
    };
    let rounds: std::vec::Vec<_> = (0..int(68) as usize)
        .map(|n| firebreak_core::Round {
            price: wide(72 + 24 * n),
            ts: long(88 + 24 * n),
        })
        .collect();
    let at = 72 + 24 * rounds.len();
    let prices: std::vec::Vec<_> = (0..int(at) as usize)
        .map(|n| firebreak_core::RefPrice {
            price: wide(at + 8 + 36 * n),
            ts: long(at + 24 + 36 * n),
            max_age: long(at + 32 + 36 * n),
        })
        .collect();
    let v = decide(long(8), &rounds, &prices, &cfg);
    assert!(v.tripped);
    assert_eq!((v.reason, v.current), (i.reason, i.price));
    assert_eq!((v.baseline, v.dev_bps), (i.baseline, i.dev_bps));
    assert_eq!(v.refs_used, i.refs);
}

// ---- known limits, kept on purpose

/// One step of 7% is too small to trip, but held for 11 rounds it moves the
/// median. The honest price then trips and never comes back into the band.
#[test]
fn limit_one_step_down_without_references_leaves_recovery_to_the_dao() {
    let t = active();
    t.rounds(11, ONE * 93 / 100);
    assert_eq!(t.trigger(&t.w.ustry), Err(Error::NotTripped));
    t.rounds(1, ONE); // one honest trade
    let i = t.trigger(&t.w.ustry).unwrap();
    assert_eq!(i.baseline, ONE * 93 / 100);
    t.rounds(40, ONE);
    assert_eq!(t.recover(&t.w.ustry), Err(Error::NotRecovered));
    assert_eq!(t.w.status(), 2);
}

/// With two honest references the same step ends in a normal recovery.
#[test]
fn two_references_undo_a_step_that_would_lock_the_pool() {
    // 7% trips against the references at once, so the baseline is the true price.
    // 6.98% is just small enough not to. It becomes the baseline of the next trip.
    let (caught, missed) = (ONE * 93 / 100, ONE * 930_201 / 1_000_000);
    for (low, baseline) in [(caught, ONE), (missed, missed)] {
        let t = setup();
        let refs = t.with_refs(2);
        t.activate(&t.w.ustry);
        let round = |price| {
            t.rounds(1, price);
            refs.iter().for_each(|feed| t.set_ref(feed, ONE));
            let _ = t.trigger(&t.w.ustry);
        };
        for _ in 0..11 {
            round(low);
        }
        assert_eq!(t.w.status(), if low == caught { 2 } else { 1 });
        round(BAD);
        let i = t.p.open_incident(&t.pool, &t.w.ustry).unwrap();
        assert_eq!((i.baseline, i.dao_only), (baseline, false));
        for _ in 0..20 {
            round(ONE);
        }
        t.recover(&t.w.ustry).unwrap();
        assert_eq!(t.w.status(), 1);
    }
}

#[test]
fn limit_one_bad_fresh_reference_blocks_recovery() {
    let t = setup();
    let refs = t.with_refs(4);
    t.activate(&t.w.ustry);
    t.rounds(1, BAD);
    t.trigger(&t.w.ustry).unwrap();
    t.rounds(K, ONE);
    t.set_ref(&refs[3], BAD);
    assert_eq!(t.recover(&t.w.ustry), Err(Error::NotRecovered));
    t.rounds(1, ONE);
    t.set_ref(&refs[3], ONE);
    t.recover(&t.w.ustry).unwrap();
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

/// Mainnet allows 400M instructions, 400 ledger entries, 200 disk reads and
/// 40 MiB of memory per transaction (read on 22 Dec 2026). The numbers only mean something with `FIREBREAK_WASM_DIR` set;
/// native contract code is not metered.
#[test]
fn the_costliest_calls_fit_in_a_transaction() {
    costliest_calls(setup());
    costliest_calls(setup_behind().0);
}

fn costliest_calls(t: T) {
    let e = &t.w.e;
    t.p.remove_policy(&t.pool, &t.w.xlm);
    t.p.remove_policy(&t.pool, &t.w.ustry);
    // As many policies as fit, each with its own feed and four references.
    let assets: std::vec::Vec<_> = (0..MAX_POLICIES).map(|_| Address::generate(e)).collect();
    let feeds: std::vec::Vec<_> = (0..MAX_POLICIES * 5).map(|_| deploy_feed(e, 14)).collect();
    let round = |price: i128| {
        t.rounds(1, ONE);
        for (i, feed) in feeds.iter().enumerate() {
            let price = if i == 0 { price } else { ONE };
            t.set_ref(feed, price);
        }
    };
    for _ in 0..20 {
        round(ONE);
    }
    for (asset, group) in assets.iter().zip(feeds.chunks(5)) {
        let mut p = t.policy(&t.w.ustry);
        p.feed = group[0].address.clone();
        p.ref_max_dev_bps = 697;
        for feed in &group[1..] {
            p.refs.push_back(RefCfg {
                source: t.sep40(&feed.address),
                max_age: 3_600,
            });
        }
        t.p.set_policy(&t.pool, asset, &p);
        t.activate(asset);
    }
    let measure = |name: &str, call: &dyn Fn()| {
        e.cost_estimate().budget().reset_unlimited();
        call();
        let r = e.cost_estimate().resources();
        let entries = r.disk_read_entries + r.memory_read_entries + r.write_entries;
        std::println!(
            "{name}: {} instructions, {} bytes of memory, {entries} entries, {} written",
            r.instructions,
            r.mem_bytes,
            r.write_entries
        );
        // Half the instruction limit as margin; the other limits as read on mainnet.
        assert!(r.instructions < 200_000_000 && entries < 400);
        assert!(r.disk_read_entries < 200 && r.mem_bytes < 41_943_040);
    };
    round(BAD);
    measure("trigger", &|| drop(t.trigger(&assets[0]).unwrap()));
    for _ in 0..K {
        round(ONE);
    }
    measure("recover", &|| drop(t.recover(&assets[0]).unwrap()));
    assert_eq!(t.w.status(), 1);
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
                let due = tripped || t.p.open_incident(&t.pool, asset).is_some();
                prop_assert_eq!(due, t.trigger(asset) != Err(Error::NotTripped));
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
