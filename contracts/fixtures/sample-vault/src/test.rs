//! The price check for any app, in the vault that uses it and next to the one that doesn't.
//! The engine is always the deployed file. `FIREBREAK_WASM_DIR` puts in the vault's built file.
extern crate std;

use super::*;
use firebreak_check::{engine, Policy, Price, Refusal, ENGINE};
use firebreak_fixtures::{deploy_feed, wasm, ONE, ROUND_LEDGERS, ROUND_SECS, UNIT};
use proptest::prelude::*;
use soroban_sdk::{
    testutils::{Address as _, Deployer as _, EnvTestConfig, Ledger as _},
    token::StellarAssetClient,
    vec, Env, IntoVal, Val,
};
use std::vec::Vec as List;
use thin_market_oracle::{Asset as Name, ThinMarketOracleClient};

const BAD: i128 = ONE * 100;
/// The rounds in the window: the newest and 19 before it.
const WINDOW: u32 = 20;

/// Two vaults that differ only in the check, on the same two price sources.
struct T {
    e: Env,
    feed: ThinMarketOracleClient<'static>,
    second: ThinMarketOracleClient<'static>,
    collateral: Address,
    money: Address,
    checked: SampleVaultClient<'static>,
    plain: SampleVaultClient<'static>,
}

/// Nothing on the feeds yet.
fn empty() -> T {
    let e = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    e.mock_all_auths();
    e.cost_estimate().budget().reset_unlimited();
    e.ledger().with_mut(|l| {
        l.timestamp = 1_771_700_100;
        l.sequence_number = 1_000;
        l.min_persistent_entry_ttl = 100_000;
        l.max_entry_ttl = 3_110_400;
    });
    let code = e.deployer().upload_contract_wasm(engine::WASM);
    assert_eq!(code.to_array(), ENGINE);
    let token = || {
        let admin = Address::generate(&e);
        e.register_stellar_asset_contract_v2(admin).address()
    };
    let (collateral, money) = (token(), token());
    let (feed, second) = (deploy_feed(&e, 14), deploy_feed(&e, 14));
    let vault = |checked: bool| {
        let args = (&collateral, &money, &feed.address, &second.address, checked);
        let id = match wasm("sample_vault") {
            Some(code) => e.register(code.as_slice(), args),
            None => e.register(SampleVault, args),
        };
        StellarAssetClient::new(&e, &money).mint(&id, &(1_000_000 * UNIT));
        SampleVaultClient::new(&e, &id)
    };
    let (checked, plain) = (vault(true), vault(false));
    T {
        feed,
        second,
        collateral,
        money,
        checked,
        plain,
        e,
    }
}

/// Twenty rounds at 1 on both sources.
fn setup() -> T {
    let t = empty();
    t.rounds(WINDOW, ONE, ONE);
    t
}

impl T {
    fn wait(&self, rounds: u32) {
        self.e.ledger().with_mut(|l| {
            l.timestamp += rounds as u64 * ROUND_SECS;
            l.sequence_number += rounds * ROUND_LEDGERS;
        });
    }

    fn rounds(&self, n: u32, price: i128, second: i128) {
        for _ in 0..n {
            self.wait(1);
            let (name, now) = (
                Name::Stellar(self.collateral.clone()),
                self.e.ledger().timestamp(),
            );
            self.feed.set_price(&name, &price, &now);
            self.second.set_price(&name, &second, &now);
        }
    }

    /// Somebody new with 1,000 tokens to leave as security, and some money for repaying.
    fn somebody(&self) -> Address {
        let who = Address::generate(&self.e);
        for token in [&self.collateral, &self.money] {
            StellarAssetClient::new(&self.e, token).mint(&who, &(1_000 * UNIT));
        }
        who
    }

    fn has(&self, who: &Address, token: &Address) -> i128 {
        TokenClient::new(&self.e, token).balance(who)
    }
}

/// `None` if it was paid, or the number of the error.
fn borrow(v: &SampleVaultClient, who: &Address, collateral: i128, amount: i128) -> Option<u32> {
    match v.try_borrow(who, &(collateral * UNIT), &(amount * UNIT)) {
        Ok(_) => None,
        Err(Ok(e)) => Some(e.get_code()),
        Err(Err(e)) => panic!("no error of a contract: {e:?}"),
    }
}
const NOT_COVERED: Option<u32> = Some(Error::NotCovered as u32);
const fn refused(why: Refusal) -> Option<u32> {
    Some(why as u32)
}

// ---- the same lie at both vaults

/// What the page shows: one false price on one source.
#[test]
fn the_same_false_price_empties_one_vault_and_not_the_other() {
    let t = setup();
    let (thief, honest) = (t.somebody(), t.somebody());
    assert_eq!(borrow(&t.checked, &honest, 100, 50), None);
    t.rounds(1, BAD, ONE);
    assert_eq!(borrow(&t.plain, &thief, 100, 5_000), None);
    assert_eq!(t.has(&thief, &t.money), 6_000 * UNIT);

    let before = t.has(&t.checked.address, &t.money);
    let no = refused(Refusal::Abnormal);
    for amount in [5_000, 50, 1] {
        assert_eq!(borrow(&t.checked, &thief, 100, amount), no);
    }
    assert_eq!(t.checked.position(&thief), Position::default());
    assert_eq!(t.has(&t.checked.address, &t.money), before);
    assert_eq!(t.has(&thief, &t.collateral), 900 * UNIT);

    // The honest borrower pays back and leaves while the price is false, and doesn't get out
    // with security that is still needed.
    let take = t.checked.try_withdraw(&honest, &UNIT);
    assert_eq!(take.err().unwrap().unwrap(), Refusal::Abnormal.into());
    assert_eq!(t.checked.repay(&honest, &(50 * UNIT)), 50 * UNIT);
    t.checked.withdraw(&honest, &(100 * UNIT));
    assert_eq!(t.has(&honest, &t.collateral), 1_000 * UNIT);
}

/// Honest sources differ too. The second one may be up to 6.9% away from the feed.
#[test]
fn the_second_source_may_be_a_little_away() {
    for (second, answer) in [
        (ONE * 1_068 / 1_000, None),
        (ONE * 1_075 / 1_000, refused(Refusal::Abnormal)),
    ] {
        let t = setup();
        t.rounds(1, ONE, second);
        assert_eq!(
            borrow(&t.checked, &t.somebody(), 100, 1),
            answer,
            "{second}"
        );
    }
}

/// A lie on both sources passes the engine, because it looks like a real move. The lowest
/// price of the window still holds it to what the security is worth, for 19 rounds.
#[test]
fn both_sources_lie_and_the_loan_stays_what_it_was_until_the_window_is_full() {
    let t = setup();
    for round in 1..=WINDOW {
        t.rounds(1, BAD, BAD);
        let who = t.somebody();
        assert_eq!(borrow(&t.plain, &who, 100, 5_000), None);
        let paid = borrow(&t.checked, &who, 100, 51);
        if round < WINDOW {
            assert_eq!(paid, NOT_COVERED, "round {round}");
            assert_eq!(borrow(&t.checked, &who, 100, 50), None);
            assert_eq!(borrow(&t.checked, &who, 0, 1), NOT_COVERED);
        } else {
            // A KNOWN LOSS: 5,000 for security worth 100.
            assert_eq!(paid, None);
            assert_eq!(borrow(&t.checked, &who, 0, 4_949), None);
            assert_eq!(borrow(&t.checked, &who, 0, 1), NOT_COVERED);
        }
    }
}

/// Another known loss: a real fall that no source shows.
#[test]
fn a_fall_that_nobody_shows_is_not_seen() {
    let t = setup();
    let who = t.somebody();
    assert_eq!(borrow(&t.checked, &who, 100, 50), None);
}

/// After a real fall, and after a dip that is over, the lowest price counts.
#[test]
fn a_dip_makes_loans_smaller_for_95_minutes_and_sells_nobody_out() {
    let t = setup();
    let early = t.somebody();
    assert_eq!(borrow(&t.checked, &early, 100, 50), None);
    t.rounds(1, ONE / 2, ONE / 2);
    for _ in 1..WINDOW {
        t.rounds(1, ONE, ONE);
        let who = t.somebody();
        assert_eq!(borrow(&t.checked, &who, 100, 26), NOT_COVERED);
        assert_eq!(borrow(&t.checked, &who, 100, 25), None);
    }
    t.rounds(1, ONE, ONE);
    assert_eq!(borrow(&t.checked, &t.somebody(), 100, 50), None);
    let still = Position {
        collateral: 100 * UNIT,
        debt: 50 * UNIT,
    };
    assert_eq!(t.checked.position(&early), still);
}

// ---- silence

/// Every silence is a refusal, never an old price. Paying back and leaving go on.
#[test]
fn a_silent_source_stops_loans_and_nobody_who_leaves() {
    type Silence = (&'static str, Refusal, fn(&T));
    let ways: [Silence; 4] = [
        ("both stop", Refusal::CannotJudge, |t| t.wait(3)),
        ("the feed stops", Refusal::CannotJudge, |t| {
            t.wait(3);
            let name = Name::Stellar(t.collateral.clone());
            let now = t.e.ledger().timestamp();
            t.second.set_price(&name, &ONE, &now);
        }),
        ("the second source stops", Refusal::NoSecondSource, |t| {
            for _ in 0..3 {
                t.wait(1);
                let name = Name::Stellar(t.collateral.clone());
                let now = t.e.ledger().timestamp();
                t.feed.set_price(&name, &ONE, &now);
            }
        }),
        ("three rounds are missing", Refusal::CannotJudge, |t| {
            t.wait(3);
            t.rounds(1, ONE, ONE);
        }),
    ];
    for (name, why, silence) in ways {
        let t = setup();
        let who = t.somebody();
        assert_eq!(borrow(&t.checked, &who, 100, 50), None, "{name}");
        silence(&t);
        assert_eq!(borrow(&t.checked, &who, 100, 1), refused(why), "{name}");
        assert!(t.checked.try_withdraw(&who, &1).is_err(), "{name}");
        assert_eq!(t.checked.repay(&who, &(60 * UNIT)), 50 * UNIT, "{name}");
        t.checked.withdraw(&who, &(100 * UNIT));
        assert_eq!(t.has(&who, &t.collateral), 1_000 * UNIT, "{name}");
        assert_eq!(t.has(&who, &t.money), 1_000 * UNIT, "{name}");
    }
}

#[test]
fn a_new_feed_lends_nothing_until_18_earlier_prices_are_there() {
    let t = empty();
    let who = t.somebody();
    let no = refused(Refusal::CannotJudge);
    assert_eq!(borrow(&t.checked, &who, 100, 1), no);
    for _ in 0..18 {
        t.rounds(1, ONE, ONE);
        assert_eq!(borrow(&t.checked, &who, 100, 1), no);
    }
    t.rounds(1, ONE, ONE);
    assert_eq!(borrow(&t.checked, &who, 100, 1), None);
}

// ---- who may do what

#[test]
fn the_vault_owns_its_engine_and_nobody_changes_the_rule() {
    let t = setup();
    let (vault, asset) = (&t.checked.address, &t.collateral);
    let address = t.checked.setup().engine.unwrap();
    let e = engine::Client::new(&t.e, &address);
    assert_eq!(t.plain.setup().engine, None);
    assert_eq!(e.dao(), *vault);
    let rule = e.policy(vault, asset).unwrap();
    let name = Asset::Stellar(asset.clone());
    let second = RefSource::Sep40(t.second.address.clone(), name.clone());
    let tested = firebreak_check::tested_rule(&t.e, t.feed.address.clone(), name, second);
    assert_eq!(rule, tested);

    // Without the vault's own call nobody gets through, whichever address they name.
    t.e.set_auths(&[]);
    let stranger = Address::generate(&t.e);
    let loose = Policy {
        max_dev_bps: 10_000,
        ..rule.clone()
    };
    for app in [vault, &stranger] {
        assert!(e.try_set_policy(app, asset, &loose).is_err());
    }
    assert!(e.try_remove_policy(vault, asset).is_err());
    assert!(e.try_set_mode(vault, asset, &engine::Mode::Active).is_err());
    assert!(e.try_resolve(vault, asset).is_err());
    assert_eq!(e.policy(vault, asset).unwrap(), rule);
    // What anybody may call changes nothing for the vault either.
    t.e.mock_all_auths();
    t.rounds(1, BAD, ONE);
    assert!(e.try_trigger(vault, asset).is_err());
    assert!(e.try_recover(vault, asset).is_err());
    t.rounds(1, ONE, ONE);
    assert_eq!(borrow(&t.checked, &t.somebody(), 100, 50), None);
}

#[test]
fn only_the_owner_of_the_security_moves_it() {
    let t = setup();
    let who = t.somebody();
    assert_eq!(borrow(&t.checked, &who, 100, 10), None);
    t.e.set_auths(&[]);
    assert!(t.checked.try_borrow(&who, &0, &1).is_err());
    assert!(t.checked.try_repay(&who, &1).is_err());
    assert!(t.checked.try_withdraw(&who, &1).is_err());
}

#[test]
fn amounts_that_make_no_sense_are_refused() {
    let t = setup();
    let who = t.somebody();
    assert_eq!(borrow(&t.checked, &who, 100, 10), None);
    let bad = Some(Error::BadAmount as u32);
    for (collateral, amount) in [(-1, 1), (0, 0), (0, -1)] {
        assert_eq!(borrow(&t.checked, &who, collateral, amount), bad);
    }
    for amount in [0, -1] {
        assert!(t.checked.try_repay(&who, &amount).is_err());
        assert!(t.checked.try_withdraw(&who, &amount).is_err());
    }
    assert!(t.checked.try_withdraw(&who, &(101 * UNIT)).is_err());
    let same = Position {
        collateral: 100 * UNIT,
        debt: 10 * UNIT,
    };
    assert_eq!(t.checked.position(&who), same);
}

/// Whoever asks for the price pays for the storage of the rule and of the engine.
#[test]
fn asking_keeps_the_engine_alive() {
    let t = setup();
    let engine = t.checked.setup().engine.unwrap();
    let left = || t.e.deployer().get_contract_instance_ttl(&engine);
    let days = |n: u32| n * 17_280;
    t.wait(days(2) / ROUND_LEDGERS);
    t.rounds(WINDOW, ONE, ONE);
    assert!(left() < days(29));
    assert_eq!(borrow(&t.checked, &t.somebody(), 100, 50), None);
    assert!(left() >= days(30) - 1, "{}", left());
}

// ---- the library alone, in an app with rules of its own

#[contract]
struct App;

#[contractimpl]
impl App {
    pub fn __constructor(e: Env) {
        let engine = firebreak_check::own_engine(&e);
        e.storage().instance().set(&0, &engine);
    }
    pub fn rule(e: Env, asset: Address, rule: Policy) {
        firebreak_check::set_rule(&e, &Self::engine(e.clone()), &asset, &rule);
    }
    pub fn engine(e: Env) -> Address {
        e.storage().instance().get(&0).unwrap()
    }
}

fn ask(e: &Env, app: &Address, engine: &Address, asset: &Address) -> Result<Price, Refusal> {
    e.as_contract(app, || firebreak_check::try_price(e, engine, asset))
}

/// An app can loosen every number, but not leave out the second source.
#[test]
fn no_rule_turns_the_second_source_off() {
    let t = setup();
    let app = AppClient::new(&t.e, &t.e.register(App, ()));
    let (engine, asset) = (app.engine(), &t.collateral);
    let get = || ask(&t.e, &app.address, &engine, asset);
    assert_eq!(get(), Err(Refusal::NoRule));

    let name = Asset::Stellar(asset.clone());
    let second = RefSource::Sep40(t.second.address.clone(), name.clone());
    let rule = firebreak_check::tested_rule(&t.e, t.feed.address.clone(), name, second);
    let one = Price {
        now: ONE,
        low: ONE,
        high: ONE,
        decimals: 14,
    };
    app.rule(asset, &rule);
    assert_eq!(get(), Ok(one));

    let without = Policy {
        refs: vec![&t.e],
        require_ref: false,
        ..rule.clone()
    };
    app.rule(asset, &without);
    assert_eq!(get(), Err(Refusal::NoSecondSource));

    // Named, but silent, and the rule doesn't insist.
    let lax = Policy {
        require_ref: false,
        ..rule
    };
    app.rule(asset, &lax);
    assert_eq!(get(), Ok(one));
    for _ in 0..3 {
        t.wait(1);
        let now = t.e.ledger().timestamp();
        t.feed.set_price(&Name::Stellar(asset.clone()), &ONE, &now);
    }
    assert_eq!(get(), Err(Refusal::NoSecondSource));

    // An engine that isn't there.
    let nobody = Address::generate(&t.e);
    let gone = ask(&t.e, &app.address, &nobody, asset);
    assert_eq!(gone, Err(Refusal::EngineFailed));
}

/// Low and high come from the whole window and not a round more, and both with the newest.
#[test]
fn the_range_is_the_window() {
    let t = setup();
    let engine = t.checked.setup().engine.unwrap();
    let get = || ask(&t.e, &t.checked.address, &engine, &t.collateral).unwrap();
    let (down, up) = (ONE * 97 / 100, ONE * 104 / 100);
    t.rounds(1, down, down);
    t.rounds(1, up, up);
    let price = |now, low, high| Price {
        now,
        low,
        high,
        decimals: 14,
    };
    assert_eq!(get(), price(up, down, up));
    t.rounds(18, ONE, ONE);
    assert_eq!(get(), price(ONE, down, up));
    t.rounds(1, ONE, ONE);
    assert_eq!(get(), price(ONE, ONE, up));
    t.rounds(1, ONE, ONE);
    assert_eq!(get(), price(ONE, ONE, ONE));
    t.rounds(1, down, down);
    assert_eq!(get(), price(down, down, ONE));
}

/// A feed that hands out whatever a test wrote, also what is no price at all.
#[contract]
struct Hand;

#[contractimpl]
impl Hand {
    pub fn write(e: Env, rounds: soroban_sdk::Vec<Val>) {
        e.storage().instance().set(&0, &rounds);
    }
    pub fn decimals(_e: Env) -> u32 {
        14
    }
    pub fn resolution(_e: Env) -> u32 {
        ROUND_SECS as u32
    }
    pub fn prices(e: Env, _asset: Asset, _records: u32) -> Option<soroban_sdk::Vec<Val>> {
        e.storage().instance().get(&0)
    }
}

/// The oldest of 20 rounds is no price. The engine has 18 others and is content.
#[test]
fn a_price_below_zero_is_skipped_and_an_unreadable_one_refused() {
    let t = setup();
    let app = AppClient::new(&t.e, &t.e.register(App, ()));
    let hand = HandClient::new(&t.e, &t.e.register(Hand, ()));
    let name = Asset::Stellar(t.collateral.clone());
    let second = RefSource::Sep40(t.second.address.clone(), name.clone());
    let rule = firebreak_check::tested_rule(&t.e, hand.address.clone(), name, second);
    app.rule(&t.collateral, &rule);
    let now = t.e.ledger().timestamp();
    let get = |oldest: Val| {
        let mut rounds = soroban_sdk::Vec::<Val>::new(&t.e);
        for i in 0..19 {
            let timestamp = now - i * ROUND_SECS;
            let round = PriceData {
                price: ONE,
                timestamp,
            };
            rounds.push_back(round.into_val(&t.e));
        }
        rounds.push_back(oldest);
        hand.write(&rounds);
        ask(&t.e, &app.address, &app.engine(), &t.collateral)
    };
    let one = Price {
        now: ONE,
        low: ONE,
        high: ONE,
        decimals: 14,
    };
    let timestamp = now - 19 * ROUND_SECS;
    for price in [-1, 0] {
        let round = PriceData { price, timestamp };
        assert_eq!(get(round.into_val(&t.e)), Ok(one));
    }
    assert_eq!(get(7u32.into()), Err(Refusal::CannotJudge));
}

// ---- random calls

#[derive(Clone, Debug)]
enum Step {
    /// One round with these prices in hundredths. None: the source is silent.
    Round(Option<i128>, Option<i128>),
    Borrow(usize, i128, i128),
    Repay(usize, i128),
    Withdraw(usize, i128),
}

fn steps() -> impl Strategy<Value = List<Step>> {
    let price = || {
        prop_oneof![
            12 => Just(Some(100)),
            4 => (90..112i128).prop_map(Some),
            2 => (1..20_000i128).prop_map(Some),
            1 => Just(None),
        ]
    };
    let step = prop_oneof![
        3 => (price(), price()).prop_map(|(a, b)| Step::Round(a, b)),
        2 => price().prop_map(|a| Step::Round(a, a)),
        4 => (0..3usize, 0..300i128, 1..600i128).prop_map(|(w, c, n)| Step::Borrow(w, c, n)),
        2 => (0..3usize, 1..400i128).prop_map(|(w, n)| Step::Repay(w, n)),
        2 => (0..3usize, 1..400i128).prop_map(|(w, n)| Step::Withdraw(w, n)),
    ];
    prop::collection::vec(step, 1..80)
}

/// What the vault should say, worked out here from the prices we wrote, not by its code.
struct Book {
    now: u64,
    /// Oldest first, with the time.
    feed: List<(u64, i128)>,
    second: Option<(u64, i128)>,
}

impl Book {
    /// The lowest price of the window, or the number of the refusal.
    fn low(&self) -> Result<i128, u32> {
        let cannot = Err(Refusal::CannotJudge as u32);
        let Some(&(at, newest)) = self.feed.last() else {
            return cannot;
        };
        if at + 600 < self.now {
            return cannot;
        }
        // The feed hands out 20 prices. Those older than 20 periods don't count as history.
        let given = &self.feed[self.feed.len().saturating_sub(20)..];
        let past = given[..given.len() - 1].iter();
        if past.filter(|(t, _)| t + 20 * 300 >= at).count() < 18 {
            return cannot;
        }
        match self.second {
            Some((t, price)) if t + 600 >= self.now => {
                // More than 6.9% away from the second source, in full hundredths of a percent.
                if (newest - price).abs() * 10_000 / price > 690 {
                    return Err(Refusal::Abnormal as u32);
                }
            }
            _ => return Err(Refusal::NoSecondSource as u32),
        }
        Ok(given.iter().map(|(_, price)| *price).min().unwrap())
    }
}

/// More with PROPTEST_CASES=<n>.
fn cases() -> u32 {
    std::env::var("PROPTEST_CASES").map_or(48, |n| n.parse().unwrap())
}

proptest! {
    #![proptest_config(ProptestConfig { cases: cases(), failure_persistence: None, ..ProptestConfig::default() })]

    /// Three people and whoever sets both prices. After every call: the answer is the one
    /// worked out by hand, no tokens appear or vanish, and at the end everybody gets out.
    #[test]
    fn random_calls_get_the_answers_worked_out_by_hand(steps in steps()) {
        let t = setup();
        let v = &t.checked;
        let people = [t.somebody(), t.somebody(), t.somebody()];
        let mut mine = [(0i128, 0i128); 3];
        let now = t.e.ledger().timestamp();
        let mut book = Book {
            now,
            feed: (0..20).rev().map(|i| (now - i * ROUND_SECS, ONE)).collect(),
            second: Some((now, ONE)),
        };
        let name = Name::Stellar(t.collateral.clone());
        let code = |low: Result<i128, u32>, (has, owes): (i128, i128)| match low {
            Err(why) => Some(why),
            Ok(low) if has * low < 2 * owes * ONE => NOT_COVERED,
            Ok(_) => None,
        };
        for step in steps {
            match step {
                Step::Round(a, b) => {
                    t.wait(1);
                    book.now += ROUND_SECS;
                    if let Some(p) = a.map(|p| p * ONE / 100) {
                        t.feed.set_price(&name, &p, &book.now);
                        book.feed.push((book.now, p));
                    }
                    if let Some(p) = b.map(|p| p * ONE / 100) {
                        t.second.set_price(&name, &p, &book.now);
                        book.second = Some((book.now, p));
                    }
                }
                Step::Borrow(i, c, n) => {
                    let after = (mine[i].0 + c, mine[i].1 + n);
                    let want = code(book.low(), after);
                    // Without the tokens for it, the token says no after the vault has said yes.
                    if want.is_none() && after.0 > 1_000 {
                        prop_assert!(v.try_borrow(&people[i], &(c * UNIT), &(n * UNIT)).is_err());
                        continue;
                    }
                    prop_assert_eq!(borrow(v, &people[i], c, n), want);
                    if want.is_none() {
                        mine[i] = after;
                    }
                }
                Step::Repay(i, n) => {
                    let paid = v.repay(&people[i], &(n * UNIT));
                    prop_assert_eq!(paid, n.min(mine[i].1) * UNIT);
                    mine[i].1 -= paid / UNIT;
                }
                Step::Withdraw(i, n) => {
                    let after = (mine[i].0 - n, mine[i].1);
                    let want = if after.0 < 0 {
                        Some(Error::BadAmount as u32)
                    } else if after.1 == 0 {
                        None
                    } else {
                        code(book.low(), after)
                    };
                    let got = match v.try_withdraw(&people[i], &(n * UNIT)) {
                        Ok(_) => None,
                        Err(Ok(e)) => Some(e.get_code()),
                        Err(Err(e)) => panic!("no error of a contract: {e:?}"),
                    };
                    prop_assert_eq!(got, want);
                    if want.is_none() {
                        mine[i] = after;
                    }
                }
            }
            for (who, (has, owes)) in people.iter().zip(mine) {
                let p = Position { collateral: has * UNIT, debt: owes * UNIT };
                prop_assert_eq!(v.position(who), p);
                prop_assert_eq!(t.has(who, &t.collateral), (1_000 - has) * UNIT);
                prop_assert_eq!(t.has(who, &t.money), (1_000 + owes) * UNIT);
            }
        }
        for (who, (has, owes)) in people.iter().zip(mine) {
            if owes > 0 {
                v.repay(who, &(owes * UNIT));
            }
            if has > 0 {
                v.withdraw(who, &(has * UNIT));
            }
            prop_assert_eq!(t.has(who, &t.collateral), 1_000 * UNIT);
        }
        prop_assert_eq!(t.has(&v.address, &t.money), 1_000_000 * UNIT);
    }
}
