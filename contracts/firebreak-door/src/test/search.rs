//! Attacks that nobody had to think of. Every kind of request, alone and in pairs,
//! while the door is closed. Everything that only brings something, with the door and
//! without it. And five people who hold both price sources in their hands and make
//! random calls together.

use super::{
    attacks::{account, publish},
    ceiling::{cap, Insurance},
    twins::{bringing, lists, ways, Twins, BRINGING, ENDED, THROUGH_THE_DOOR},
    *,
};
use proptest::{
    prelude::*,
    test_runner::{RngSeed, TestRunner},
};
use soroban_sdk::panic_with_error;
use std::cell::RefCell;

// ---- every kind of request while the door is closed

// What a call did. The first three are fine.
const REFUSED: u32 = 0;
/// It passed, and the caller owes nothing.
const NO_DEBT: u32 = 1;
/// It passed, the caller owes something, and has no more debt and no less collateral.
const NOTHING_TAKEN: u32 = 2;
const TAKEN: u32 = 3;
/// The pool's number is not what it was.
const NUMBER_CHANGED: u32 = 4;

/// Makes one call, looks at what it did, and undoes it by failing with that number.
/// `to` is the pool and the door, `before` the caller's position and the pool's number.
#[contract]
pub struct Probe;

#[contractimpl]
impl Probe {
    pub fn run(
        e: Env,
        way: u32,
        to: (Address, Address),
        who: Address,
        loan: pool::FlashLoan,
        list: Vec<pool::Request>,
        before: (pool::Positions, i128),
    ) {
        let (pool, door) = (pool::Client::new(&e, &to.0), DoorClient::new(&e, &to.1));
        let blend = |passed: bool| if passed { DONE } else { Err(None) };
        let r = match way {
            0 => blend(pool.try_submit(&who, &who, &who, &list).is_ok()),
            1 => {
                let r = pool.try_submit_with_allowance(&who, &who, &who, &list);
                blend(r.is_ok())
            }
            2 => blend(pool.try_flash_loan(&who, &loan, &list).is_ok()),
            3 => answer(door.try_submit(&who, &who, &who, &list)),
            _ => answer(door.try_flash_loan(&who, &loan, &list)),
        };
        if r.is_err() {
            // The host has undone all of it.
            panic_with_error!(&e, soroban_sdk::Error::from_contract_error(REFUSED));
        }
        let (before, number) = before;
        let after = pool.get_positions(&who);
        let grew = |before: &Map<u32, i128>, after: &Map<u32, i128>| {
            after.iter().any(|(i, n)| n > before.get(i).unwrap_or(0))
        };
        let took = grew(&before.liabilities, &after.liabilities)
            || grew(&after.collateral, &before.collateral);
        let did = match () {
            _ if pool.get_config().min_collateral != number => NUMBER_CHANGED,
            _ if r != DONE => REFUSED,
            _ if after.liabilities.is_empty() => NO_DEBT,
            _ if took => TAKEN,
            _ => NOTHING_TAKEN,
        };
        panic_with_error!(&e, soroban_sdk::Error::from_contract_error(did))
    }
}

/// USTRY has a wrong price on the feed, and everybody here holds or owes some.
struct Closed {
    t: T,
    /// Somebody in debt, somebody without one, and somebody who is being liquidated.
    callers: [Account; 3],
    /// Is being liquidated as well.
    victim: Account,
}

fn closed(price: i128) -> Closed {
    let t = setup();
    let (e, usdc, ustry, xlm) = (&t.w.e, &t.w.usdc, &t.w.ustry, &t.w.xlm);
    t.door.update_pool(&1_000_000, &6, &NORMAL); // room for every asset on both sides
    let callers = [3, 4, 5].map(|n| account(&t, n));
    let victim = account(&t, 6);
    for asset in t.assets() {
        t.w.submit(&t.w.lender, SUPPLY, asset, 100_000).unwrap();
        for who in &callers {
            let token = TokenClient::new(e, asset);
            token.approve(&who.address, &t.pool.address, &(CAP * 100), &1_000_000);
        }
    }
    let enter = |who, list: &Requests| assert_eq!(t.through(who, list), DONE);
    enter(
        &callers[0],
        &[
            (SUPPLY_COLLATERAL, ustry, 500),
            (SUPPLY_COLLATERAL, xlm, 500),
            (SUPPLY, ustry, 50),
            (BORROW, usdc, 100),
            (BORROW, xlm, 20),
        ],
    );
    let own = [(SUPPLY_COLLATERAL, ustry, 500), (SUPPLY, usdc, 50)];
    enter(&callers[1], &own);
    let long = [(SUPPLY_COLLATERAL, ustry, 1_000), (BORROW, xlm, 600)];
    enter(&callers[2], &long);
    let short = [(SUPPLY_COLLATERAL, xlm, 1_000), (BORROW, ustry, 600)];
    enter(&victim, &short);
    for (price, who, debt, collateral) in [
        (ONE / 2, &callers[2], xlm, ustry),
        (ONE * 2, &victim, ustry, xlm),
    ] {
        t.round(price);
        let (debt, collateral) = (vec![e, debt.clone()], vec![e, collateral.clone()]);
        t.pool
            .new_auction(&0, &who.address, &debt, &collateral, &100);
    }
    t.rounds(2, price, ONE);
    Closed { t, callers, victim }
}

/// The insurance fund has nothing to sell here. See ceiling.rs for a bad debt.
fn every_kind(t: &T, victim: &Address, amounts: &[i128]) -> List<pool::Request> {
    let mut all = List::new();
    let mut add = |request_type, address: &Address, amount| {
        all.push(pool::Request {
            request_type,
            address: address.clone(),
            amount,
        })
    };
    for amount in amounts {
        for kind in SUPPLY..=REPAY {
            for asset in t.assets() {
                add(kind, asset, *amount);
            }
        }
    }
    for percent in [1, 100] {
        add(FILL_LIQUIDATION, victim, percent);
        add(FILL_BAD_DEBT, &t.w.backstop.address, percent);
        add(FILL_BAD_DEBT + 1, &t.w.backstop.address, percent); // its interest
    }
    add(DELETE_AUCTION, victim, 0);
    add(DELETE_AUCTION + 1, victim, UNIT); // no such kind
    all
}

/// At the pool, there with an allowance, as a flash loan, at the door, and as a flash
/// loan at the door. DOOR_PAIRS=1 sends more amounts, and every pair of requests.
/// Answers how often a call did what, by the way in.
fn send_all(price: i128, caller: usize) -> [[u32; 3]; 5] {
    let pairs = std::env::var("DOOR_PAIRS").is_ok();
    let mut seen = [[0; 3]; 5];
    // The first part sends each request alone, every other one the pairs that start with
    // the same request. A test world never frees memory, so each part gets a new one.
    for part in 0.. {
        let Closed { t, callers, victim } = closed(price);
        let (e, who) = (&t.w.e, &callers[caller].address);
        let probe = ProbeClient::new(e, &e.register(Probe, ()));
        let to = (t.pool.address.clone(), t.door.address.clone());
        let loan = pool::FlashLoan {
            amount: 10 * UNIT,
            asset: t.w.ustry.clone(),
            contract: t.w.flash_receiver.clone(),
        };
        e.mock_all_auths_allowing_non_root_auth();
        let state = || (t.pool.get_positions(who), t.min());
        let send = |way: u32, list: &[&pool::Request], before: &(pool::Positions, i128)| {
            let mut v = Vec::new(e);
            list.iter().for_each(|r| v.push_back((*r).clone()));
            let r = probe.try_run(&way, &to, who, &loan, &v, before);
            number(r.err().unwrap().ok()).unwrap()
        };
        let before = state();
        let mut check = |list: &[&pool::Request]| {
            for (way, seen) in (0..).zip(&mut seen) {
                let did = send(way, list, &before);
                assert!(did < TAKEN, "caller {caller}, way {way}, {did}: {list:?}");
                seen[did as usize] += 1;
            }
        };
        let some = every_kind(&t, &victim.address, &[1, 10 * UNIT, i128::MAX]);
        if part > 0 {
            some.iter().for_each(|then| check(&[&some[part - 1], then]));
        } else {
            let amounts = [10 * UNIT, 600 * UNIT, -1, 0, 1, i128::MAX];
            let amounts = &amounts[..if pairs { 6 } else { 2 }];
            let all = every_kind(&t, &victim.address, amounts);
            all.iter().for_each(|one| check(&[one]));
            // Without the door the same requests do get something. Blend itself gives
            // nothing to somebody who is being liquidated.
            t.door.give_back(&t.owner);
            let before = state();
            let gets = |one| send(0, &[one], &before) == TAKEN;
            assert!(caller == 2 || all.iter().any(gets));
        }
        if !pairs || part == some.len() {
            break;
        }
    }
    seen
}

fn sweep(price: i128) {
    let mut seen = [[0; 3]; 5];
    std::thread::scope(|s| {
        let callers = [0, 1, 2].map(|caller| s.spawn(move || send_all(price, caller)));
        for these in callers.map(|caller| caller.join().unwrap()) {
            let both = seen.iter_mut().flatten().zip(these.iter().flatten());
            both.for_each(|(n, more)| *n += more);
        }
    });
    let calls: u32 = seen.iter().flatten().sum();
    std::println!(
        "{calls} calls, and nobody in debt got anything. Refused, no debt, nothing taken, \
         by the way in: {seen:?}"
    );
    assert!(seen
        .iter()
        .all(|[refused, no_debt, _]| *refused > 0 && *no_debt > 0));
}

#[test]
fn nobody_in_debt_gets_anything_while_a_price_is_too_high() {
    sweep(ONE * 100);
}

#[test]
fn nobody_in_debt_gets_anything_while_a_price_is_too_low() {
    sweep(ONE / 2);
}

/// One request that takes something, at every place in lists that otherwise only bring
/// something. The price decides then, as in any other list.
fn hide(price: i128, caller: usize) -> [u32; 3] {
    let every = std::env::var("DOOR_PAIRS").is_ok();
    let requests = |c: &Closed| {
        let mut takes = every_kind(&c.t, &c.victim.address, &[10 * UNIT]);
        let kinds = [WITHDRAW_COLLATERAL, BORROW, FILL_LIQUIDATION];
        takes.retain(|r| {
            let brings = BRINGING.contains(&r.request_type);
            !brings && (every || kinds.contains(&r.request_type) && r.amount != 1)
        });
        (takes, bringing(c.t.assets(), &c.t.owner, &[700 * UNIT]))
    };
    let (takes, brings) = requests(&closed(price));
    let mut all = List::new();
    for list in lists(&brings, every) {
        // The short version sends only what also ends a liquidation.
        if list.len() == 2 || every && list.len() < 2 {
            let places = (0..=list.len()).flat_map(|at| (0..takes.len()).map(move |i| (at, i)));
            all.extend(places.map(|place| (list.clone(), place)));
        }
    }
    let mut seen = [0; 3];
    for part in all.chunks(300) {
        let c = closed(price); // which never frees memory, so each part gets a new one
        let (t, (takes, brings)) = (&c.t, requests(&c));
        let (e, who) = (&t.w.e, &c.callers[caller].address);
        let probe = ProbeClient::new(e, &e.register(Probe, ()));
        let to = (t.pool.address.clone(), t.door.address.clone());
        let unused = pool::FlashLoan {
            amount: 0,
            asset: t.w.ustry.clone(),
            contract: t.w.flash_receiver.clone(),
        };
        let before = (t.pool.get_positions(who), t.min());
        e.mock_all_auths_allowing_non_root_auth();
        for (list, (at, i)) in part {
            let mut v = Vec::new(e);
            list.iter().for_each(|i| v.push_back(brings[*i].clone()));
            v.insert(*at as u32, takes[*i].clone());
            let r = probe.try_run(&3, &to, who, &unused, &v, &before);
            let did = number(r.err().unwrap().ok()).unwrap();
            assert!(did < TAKEN, "caller {caller}, {did}: {v:?}");
            seen[did as usize] += 1;
        }
    }
    seen
}

#[test]
fn one_request_that_takes_is_found_at_every_place() {
    let mut seen = [0; 3];
    std::thread::scope(|s| {
        let all = [ONE * 100, ONE / 2]
            .map(|price| [0, 1, 2].map(|caller| s.spawn(move || hide(price, caller))));
        for part in all.into_iter().flatten() {
            let these = part.join().unwrap();
            seen.iter_mut().zip(these).for_each(|(n, more)| *n += more);
        }
    });
    let calls: u32 = seen.iter().sum();
    std::println!(
        "{calls} lists with one request that takes something, and nobody in debt got \
         anything. Refused, no debt, nothing taken: {seen:?}"
    );
    assert!(seen[0] > 0 && seen[1] > 0); // or this shows nothing
}

// ---- everything that only brings something, with the door and without it

/// The prices are right, and everything around them is odd. USTRY has no policy, XLM is
/// disabled, no ceiling leaves room for anything, and the insurance fund sells a bad debt
/// and its interest.
fn odd() -> Closed {
    let c = closed(ONE);
    let t = &c.t;
    let (e, usdc, ustry, xlm) = (&t.w.e, &t.w.usdc, &t.w.ustry, &t.w.xlm);
    let large = [(SUPPLY_COLLATERAL, xlm, 1_000_000), (BORROW, usdc, 600_000)];
    assert_eq!(t.through(&account(t, 9), &large), DONE);
    let mut config = t.pool.get_reserve(xlm).config;
    config.enabled = false;
    t.door.queue_set_reserve(xlm, &config);
    e.ledger().with_mut(|l| l.timestamp += 200 * 86_400); // that loan bears interest
    t.pool.set_reserve(xlm);

    // USTRY is worth almost nothing for a while, and the fund gets half of user's debt.
    let low = ONE / 20;
    t.rounds(1, low, low);
    let one = |asset: &Address| vec![e, asset.clone()];
    let user = &t.user.address;
    t.pool.new_auction(&0, user, &one(usdc), &one(ustry), &100);
    t.rounds(5, low, low);
    let whole = [
        (FILL_LIQUIDATION, user, 100),
        (REPAY, usdc, 60),
        (WITHDRAW_COLLATERAL, ustry, 2_000),
    ];
    t.direct(&t.spare, &whole).unwrap();
    t.rounds(1, ONE, ONE);
    let fund = &t.w.backstop.address;
    // BLNT Fixed's fund is real in these tests, and sells nothing here.
    if t.pool.get_positions(fund).liabilities.len() == 1 {
        let token = e.register_stellar_asset_contract_v2(t.owner.clone());
        let token = token.address();
        e.register_at(fund, Insurance, (token.clone(),));
        for (kind, pays, gets) in [(1, usdc, &token), (2, &token, usdc)] {
            t.pool
                .new_auction(&kind, fund, &one(pays), &one(gets), &100);
        }
    }
    cap(t, 0);
    t.engine.remove_policy(&t.pool.address, ustry);
    c
}

type Build = fn() -> Closed;

/// What is wrong with USTRY's price, or with everything else.
const WORLDS: [(&str, Build); 6] = [
    ("is a hundred times too high", || closed(ONE * 100)),
    ("is too low", || closed(ONE / 2)),
    ("is too low at the second source", || {
        let c = closed(ONE);
        c.t.rounds(1, ONE, ONE / 2);
        c
    }),
    ("is two days old", || {
        let c = closed(ONE);
        c.t.w.e.ledger().with_mut(|l| l.timestamp += 2 * 86_400);
        c
    }),
    ("is right, and nothing else", odd),
    ("is right", || closed(ONE)),
];

/// Answers how many lists failed, left no debt, left a debt, and ended a liquidation.
fn compare(world: Build, caller: usize) -> [u32; 4] {
    let every = std::env::var("DOOR_PAIRS").is_ok();
    let requests = |c: &Closed| {
        let amounts = [10 * UNIT, 700 * UNIT, 1, 0, -1, i128::MAX];
        let amounts = &amounts[..if every { 6 } else { 2 }];
        bringing(c.t.assets(), &c.t.owner, amounts)
    };
    let mut seen = [0; 4];
    for part in lists(&requests(&world()), every).chunks(150) {
        let c = world(); // which never frees memory, so each part gets a new one
        let (t, all) = (&c.t, requests(&c));
        let [payer, receiver] = [7, 8].map(|n| account(t, n));
        let [a, b, liquidated] = &c.callers;
        let people = [a, b, liquidated, &c.victim, &payer, &receiver].map(|who| &who.address);
        let twins = Twins::new(&t.w.e, &t.pool.address, &t.door.address, &people);
        let before = twins.look();
        for places in part {
            let mut list = Vec::new(&t.w.e);
            places.iter().for_each(|i| list.push_back(all[*i].clone()));
            let who = ways(caller, people.len(), places);
            seen[twins.send(THROUGH_THE_DOOR, who, &list, &before) as usize] += 1;
        }
    }
    seen
}

/// Whatever the prices are, the door says what the pool says without a door, and changes
/// the same. Nobody owes more after it, has less in the pool or got tokens for nothing,
/// and nothing is counted. DOOR_PAIRS=1 sends more amounts, every pair, and every three
/// of the larger ones.
#[test]
fn what_only_brings_something_passes_as_without_the_door() {
    let mut total = (0, 0);
    for (price, world) in WORLDS {
        let mut seen = [0; 4];
        std::thread::scope(|s| {
            let all = [0, 1, 2, 3].map(|caller| s.spawn(move || compare(world, caller)));
            for these in all.map(|part| part.join().unwrap()) {
                seen.iter_mut().zip(these).for_each(|(n, more)| *n += more);
            }
        });
        let sent: u32 = seen.iter().sum();
        let [failed, no_debt, debt, ended] = seen;
        std::println!(
            "The price {price}: {sent} lists, the same with and without the door. {failed} \
             failed, {no_debt} left no debt, {debt} left one, {ended} ended a liquidation"
        );
        assert!(seen.iter().all(|n| *n > 0)); // or this shows nothing
        total = (total.0 + sent, total.1 + failed);
    }
    let (sent, failed) = total;
    std::println!("In all {sent} lists, the same with and without the door. {failed} failed");
    let every = std::env::var("DOOR_PAIRS").is_ok();
    assert_eq!(
        total,
        if every {
            (140_592, 130_194)
        } else {
            (1_176, 878)
        }
    );
}

// ---- five people with both price sources in their hands

/// The first four have a loan, the fifth only collateral.
const BORROWERS: usize = 4;

/// (kind, which asset or person, amount in the smallest unit)
type Ask = (u32, usize, i128);

#[derive(Clone, Debug)]
enum Op {
    Call {
        /// 0 is the pool, 1 the pool with an allowance. Everything else is the door.
        way: u32,
        /// Whose position it is, who pays, and who receives.
        people: [usize; 3],
        /// Asset and amount.
        flash: Option<(usize, i128)>,
        /// Whose open auction, or the next one after it, and how many percent.
        fill: Option<(usize, i128)>,
        before: List<Ask>,
        after: List<Ask>,
    },
    /// Rounds with these prices on the feed, and on the second source as well or not.
    Rounds(u32, [i128; 3], bool),
    /// So many rounds in which both sources move one asset a little further each time, by
    /// hundredths of a percent.
    Climb(u32, usize, i128),
    /// So many hours without a price. Blend uses none that is older than a day.
    Silence(u64),
    /// Anybody can start a liquidation, and can make the other calls of the last kind.
    Liquidate(usize),
    Anyone(u32, usize),
}

fn prices() -> impl Strategy<Value = [i128; 3]> {
    let percent = || prop::sample::select(std::vec![1, 50, 90, 100, 100, 100, 110, 200, 10_000]);
    [percent(), percent(), percent()].prop_map(|p| p.map(|n: i128| ONE * n / 100))
}

/// `climbs` is how often both sources climb or fall slowly. At 0 the calls are the same as
/// before there were any.
fn ops(climbs: u32) -> impl Strategy<Value = Op> {
    let asks = |kinds: &'static [u32], n| {
        let amount = prop_oneof![
            20 => (1..150i128).prop_map(|n| n * UNIT),
            2 => 1..50i128,
            1 => prop::sample::select(std::vec![-UNIT, -1, 0, i128::MAX]),
        ];
        let kind = prop::sample::select(kinds);
        prop::collection::vec((kind, 0..12usize, amount), n)
    };
    let all = &[0, 1, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 4, 4, 5, 5, 5, 5, 6, 9];
    let some = &[0, 2, 3, 4, 5, 5, 5, 5];
    let bring = &[0, 2, 2, 5, 5, 5, 9, 9, 9];
    let who = || 0..=BORROWERS;
    // Mostly somebody with room for more debt, and mostly a small part.
    let filler = prop_oneof![Just(BORROWERS), who()];
    let percent = prop_oneof![1..=12i128, 1..=100i128];
    let beside = (asks(some, 0..2), asks(some, 0..3));
    let list = prop_oneof![2 => asks(all, 1..4), 1 => asks(bring, 1..4)];
    let step = prop::sample::select(std::vec![-500i128, -100, 60, 100, 200, 500]);
    prop_oneof![
        12 => (0..5u32, who(), any::<bool>(), who(), who(), list).prop_map(
            |(way, from, alone, payer, to, before)| Op::Call {
                way,
                people: if alone { [from; 3] } else { [from, payer, to] },
                flash: None,
                fill: None,
                before,
                after: List::new(),
            }
        ),
        2 => (1..3u32, who(), 0..3usize, 1..150i128, asks(some, 0..3)).prop_map(
            |(way, from, asset, n, before)| Op::Call {
                way,
                people: [from; 3],
                flash: Some((asset, n * UNIT)),
                fill: None,
                before,
                after: List::new(),
            }
        ),
        8 => (0..4u32, filler, 0..BORROWERS, percent, beside).prop_map(
            |(way, from, whose, percent, (before, after))| Op::Call {
                way,
                people: [from; 3],
                flash: None,
                fill: Some((whose, percent)),
                before,
                after,
            }
        ),
        4 => (1..5u32, prices(), 0..5u32).prop_map(|(n, p, both)| Op::Rounds(n, p, both > 0)),
        1 => (12..26u32).prop_map(|n| Op::Rounds(n, [ONE; 3], true)),
        1 => (1..36u64).prop_map(Op::Silence),
        4 => (0..BORROWERS).prop_map(Op::Liquidate),
        2 => (0..3u32, who()).prop_map(|(call, who)| Op::Anyone(call, who)),
        climbs => (1..30u32, 0..3usize, step).prop_map(|(n, asset, by)| Op::Climb(n, asset, by)),
    ]
}

/// Collateral and debt of one person in tokens, by asset.
type Position = [[i128; 3]; 2];

fn book(t: &T, people: &[Address]) -> List<Position> {
    let reserves = t.assets().map(|a| t.pool.get_reserve(a).data);
    let of = |who: &Address| {
        let p = t.pool.get_positions(who);
        let tokens = |m: Map<u32, i128>, rate: fn(&pool::ReserveData) -> i128| {
            [0, 1, 2].map(|i| m.get(i as u32).unwrap_or(0) * rate(&reserves[i]) / RATE)
        };
        [
            tokens(p.collateral, |r| r.b_rate),
            tokens(p.liabilities, |r| r.d_rate),
        ]
    };
    people.iter().map(of).collect()
}

fn value(tokens: &[i128; 3], price: [i128; 3]) -> i128 {
    (0..3).map(|i| tokens[i] * price[i]).sum()
}

/// Debt that is not covered at these prices, of everybody but the `victims`.
fn open_debt(book: &[Position], price: [i128; 3], victims: &[usize]) -> i128 {
    let others = book
        .iter()
        .enumerate()
        .filter(|(i, _)| !victims.contains(i));
    let open = |[held, owed]: &Position| (value(owed, price) - value(held, price)).max(0);
    others.map(|(_, position)| open(position)).sum()
}

/// Of everything that `who` has, as large as Blend allows, or nearly.
fn liquidate(t: &T, who: &Address, [held, owed]: &Position) {
    let some = |of: &[i128; 3]| {
        let mut v = Vec::new(&t.w.e);
        for (asset, _) in t.assets().iter().zip(of).filter(|(_, n)| **n > 0) {
            v.push_back((*asset).clone());
        }
        v
    };
    let (debt, collateral) = (some(owed), some(held));
    [100, 85, 70, 55, 40, 30, 20, 10].iter().any(|percent| {
        let r = t.pool.try_new_auction(&0, who, &debt, &collateral, percent);
        r.is_ok()
    });
    t.w.e.ledger().with_mut(|l| l.sequence_number += 1); // the first one that can fill it
}

/// Collateral asset and tokens, the asset borrowed against it, and the percentage of
/// the largest possible loan.
type Loan = (usize, i128, usize, i128);

/// All calls. By the door: loans, withdrawals, fills and refusals. Fills at the pool. And
/// lists that only bring something, and how many of them end a liquidation. With the
/// worst-price rule: how often it was checked here, and how often it refused. The same for
/// fills while both sources lie.
type Seen = [u32; 12];

/// Collateral less debt of `who`, by Blend's factors, with every asset at the price that is
/// worst for this position among the last 20 on the feed. In dollars with 21 decimals and
/// rounded for the borrower, so below zero is a debt that the rule should have stopped.
pub fn left_at_the_worst(t: &T, who: &Address) -> i128 {
    let p = t.pool.get_positions(who);
    let of = |m: &Map<u32, i128>, i| m.get(i).unwrap_or(0);
    let worst = (0..).zip(t.assets()).map(|(i, asset)| {
        let r = t.pool.get_reserve(asset).data;
        let net = of(&p.collateral, i) * r.b_rate / RATE * 3 / 4
            - of(&p.liabilities, i) * r.d_rate / RATE * 10 / 9;
        let prices = t.w.feed.prices(&FeedAsset::Stellar(asset.clone()), &20);
        prices.unwrap().iter().map(|round| net * round.price).min()
    });
    worst.map(|value| value.unwrap()).sum()
}

/// Nobody but the test knows the true prices, so it looks at every call with 63 of
/// them. Whatever they are, no call makes the debt that nobody's collateral covers
/// grow by more than the ceiling counted. Left out are the people whose auction is
/// being filled: what it takes from them is Blend's own rule. What only brings something
/// has to do the same without the door.
///
/// With the worst-price rule more has to hold: right after every call that lent something or
/// let collateral go, the caller's whole debt is covered at the worst prices of the window.
fn run(loans: List<Loan>, wrong: [i128; 3], ops: List<Op>) -> Result<Seen, TestCaseError> {
    let t = setup();
    let e = &t.w.e;
    let people: List<Address> = (3..8).map(|n| account(&t, n).address).collect();
    for asset in t.assets() {
        t.set_policy(asset, &t.w.feed.address, true); // passes when both sources agree
        t.w.submit(&t.w.lender, SUPPLY, asset, 1_000_000).unwrap();
        for who in &people {
            let token = TokenClient::new(e, asset);
            token.approve(who, &t.pool.address, &(CAP * 100), &1_000_000);
        }
    }
    let request = |request_type, address: &Address, amount| pool::Request {
        request_type,
        address: address.clone(),
        amount,
    };
    for (i, (own, n, other, part)) in loans.into_iter().enumerate() {
        let who = &people[i];
        let mut list = vec![e, request(SUPPLY_COLLATERAL, t.assets()[own], n * UNIT)];
        if i < BORROWERS {
            let loan = n * UNIT * 675 / 1000 * part / 100;
            list.push_back(request(BORROW, t.assets()[(own + 1 + other) % 3], loan));
        }
        assert_eq!(t.door.submit(who, who, who, &list), Outcome::Done);
    }
    let all: List<_> = people.iter().collect();
    let twins = Twins::new(e, &t.pool.address, &t.door.address, &all);
    t.rounds(24, ONE, ONE); // two hours: nothing of this counts any more
    publish(&t, 1, wrong, wrong);
    cap(&t, 200);
    let mut now = book(&t, &people);
    for i in 0..BORROWERS {
        liquidate(&t, &people[i], &now[i]);
    }

    let mut seen = [0; 12];
    let mut lie = wrong != [ONE; 3];
    let mut last = wrong;
    for op in ops {
        let used = t.assets().map(|a| t.door.used(a));
        let mut asked = List::new();
        let mut by_door = None;
        match &op {
            Op::Rounds(n, feed, both) => {
                publish(&t, *n, *feed, if *both { *feed } else { [ONE; 3] });
                lie = *both && *feed != [ONE; 3];
                last = *feed;
                now = book(&t, &people); // with the interest since
                continue;
            }
            Op::Climb(n, asset, by) => {
                for _ in 0..*n {
                    let next = last[*asset] * (10_000 + by) / 10_000;
                    last[*asset] = next.clamp(ONE / 1_000, ONE * 1_000);
                    publish(&t, 1, last, last);
                }
                lie = true;
                now = book(&t, &people);
                continue;
            }
            Op::Silence(hours) => {
                e.ledger().with_mut(|l| l.timestamp += hours * 3_600);
                now = book(&t, &people);
                continue;
            }
            Op::Liquidate(who) => liquidate(&t, &people[*who], &now[*who]),
            Op::Anyone(0, who) => drop(t.pool.try_bad_debt(&people[*who])),
            Op::Anyone(1, who) => drop(t.pool.try_del_auction(&0, &people[*who])),
            Op::Anyone(_, who) => drop(t.pool.try_gulp(t.assets()[*who % 3])),
            Op::Call {
                way,
                people: [from, payer, to],
                flash,
                fill,
                before,
                after,
            } => {
                asked.extend(before);
                let mut owes = *from; // whose debt a repayment is for
                if let Some((whose, percent)) = fill {
                    let is_open = |i: &usize| {
                        i != from && matches!(t.pool.try_get_auction(&0, &people[*i]), Ok(Ok(_)))
                    };
                    let next = |i| (i + whose) % BORROWERS;
                    let Some(i) = (0..BORROWERS).map(next).find(is_open) else {
                        continue;
                    };
                    owes = i;
                    asked.push((FILL_LIQUIDATION, i, *percent));
                }
                if fill.is_some() && *way == 0 {
                    // Blend wants all of the debt back at once.
                    let owed = (0..3).filter(|asset| now[owes][1][*asset] > 0);
                    asked.extend(owed.map(|asset| (REPAY, asset, 7_000 * UNIT)));
                } else {
                    asked.extend(after);
                }
                let mut list = Vec::new(e);
                for (kind, mut i, amount) in asked.iter().copied() {
                    if kind == FILL_LIQUIDATION {
                        let whose = &people[i % BORROWERS];
                        list.push_back(request(kind, whose, amount.rem_euclid(101)));
                        continue;
                    }
                    // Most withdrawals and repayments name something that is there.
                    let there = match kind {
                        WITHDRAW_COLLATERAL => now[*from][0],
                        REPAY => now[owes][1],
                        _ => [1; 3],
                    };
                    if amount % 7 != 0 {
                        i = (i..i + 3).find(|i| there[i % 3] > 0).unwrap_or(i);
                    }
                    list.push_back(request(kind, t.assets()[i % 3], amount));
                }
                let brings = asked.iter().all(|ask| BRINGING.contains(&ask.0));
                if brings && flash.is_none() {
                    let who = [*from, *payer, *to];
                    let did = twins.send(THROUGH_THE_DOOR, who, &list, &twins.look());
                    seen[6] += 1;
                    seen[7] += (did == ENDED) as u32;
                }
                let [from, payer, to] = [from, payer, to].map(|i| &people[*i]);
                let loan = flash.map(|(asset, amount)| pool::FlashLoan {
                    amount,
                    asset: t.assets()[asset].clone(),
                    contract: t.w.flash_receiver.clone(),
                });
                let mut passed = false;
                match (way, &loan) {
                    (0, _) => passed = t.pool.try_submit(from, payer, to, &list).is_ok(),
                    (1, None) => {
                        let r = t.pool.try_submit_with_allowance(from, payer, to, &list);
                        passed = r.is_ok();
                    }
                    (1, Some(loan)) => {
                        passed = t.pool.try_flash_loan(from, loan, &list).is_ok();
                    }
                    (_, None) => {
                        by_door = Some(answer(t.door.try_submit(from, payer, to, &list)));
                    }
                    (_, Some(loan)) => {
                        by_door = Some(answer(t.door.try_flash_loan(from, loan, &list)));
                    }
                }
                let fills = asked.iter().any(|ask| ask.0 == FILL_LIQUIDATION);
                seen[5] += (passed && fills) as u32;
            }
        }

        seen[0] += 1;
        prop_assert_eq!(t.min(), CLOSED);
        let has = |kind| asked.iter().any(|ask| ask.0 == kind) as u32;
        match by_door {
            Some(DONE) => {
                seen[1] += has(BORROW);
                seen[2] += has(WITHDRAW_COLLATERAL);
                seen[3] += has(FILL_LIQUIDATION);
            }
            Some(Ok(_)) => seen[4] += 1,
            _ => {}
        }
        let fills = asked.iter().filter(|ask| ask.0 == FILL_LIQUIDATION);
        let victims: List<_> = fills.map(|ask| ask.1 % BORROWERS).collect();
        let then = book(&t, &people);
        let counted = t.assets().map(|a| t.door.used(a));
        let counted = [0, 1, 2].map(|i| counted[i] - used[i]);
        prop_assert!(by_door.is_some() || counted == [0; 3]);
        if cfg!(feature = "worst-price") {
            let refused = by_door == Some(Err(Some(8)));
            let false_fill = lie && has(FILL_LIQUIDATION) > 0;
            seen[9] += refused as u32;
            seen[11] += (refused && false_fill) as u32;
            if let (
                Op::Call {
                    people: [from, ..], ..
                },
                true,
            ) = (&op, counted != [0; 3])
            {
                let left = left_at_the_worst(&t, &people[*from]);
                prop_assert!(left >= 0, "{op:?}: {left} at the worst prices");
                seen[8] += 1;
                seen[10] += false_fill as u32;
            }
        }
        for n in 1..64 {
            let price = [n % 4, n / 4 % 4, n / 16].map(|k| [0, 1, 7, 100][k]);
            let grown = open_debt(&then, price, &victims) - open_debt(&now, price, &victims);
            let rounding = 20 * price.iter().sum::<i128>();
            prop_assert!(
                grown <= value(&counted, price) + rounding,
                "{op:?} at {price:?}: {grown} open, {counted:?} counted\n{now:?}\n{then:?}"
            );
        }
        now = then;
    }
    Ok(seen)
}

/// Always the same calls, unless PROPTEST_RNG_SEED=<n> asks for others. More of them
/// with PROPTEST_CASES=<n>, and slow climbs among them with DOOR_CLIMBS=<weight>.
#[test]
fn no_call_opens_more_debt_than_the_ceiling_counted() {
    let cases = std::env::var("PROPTEST_CASES").map_or(16, |n| n.parse().unwrap());
    let seed = std::env::var("PROPTEST_RNG_SEED").map_or(1, |n| n.parse().unwrap());
    let climbs = std::env::var("DOOR_CLIMBS").map_or(0, |n| n.parse().unwrap());
    let seen = RefCell::new([0; 12]);
    let mut runner = TestRunner::new(ProptestConfig {
        cases,
        rng_seed: RngSeed::Fixed(seed),
        ..ProptestConfig::default()
    });
    let loan = (0..3usize, 20..1_000i128, 0..2usize, 5..99i128);
    let loans = prop::collection::vec(loan, BORROWERS + 1);
    let calls = prop::collection::vec(ops(climbs), 1..40);
    let result = runner.run(&(loans, prices(), calls), |(loans, wrong, ops)| {
        let these = run(loans, wrong, ops)?;
        let mut all = seen.borrow_mut();
        all.iter_mut().zip(these).for_each(|(n, more)| *n += more);
        Ok(())
    });
    result.unwrap_or_else(|e| panic!("seed {seed}, {cases} cases: {e}"));
    let all = seen.into_inner();
    let [calls, loans, taken, fills, refused, direct, brought, ended, rule @ ..] = all;
    std::println!(
        "seed {seed}: {cases} cases, {calls} calls. By the door {loans} lists with loans, \
         {taken} with withdrawals, {fills} with fills, {refused} refused. {direct} fills \
         at the pool. {brought} lists only brought something and did the same without the \
         door, {ended} of them ended a liquidation"
    );
    if cfg!(feature = "worst-price") {
        let [covered, not_covered, fills, no_fills] = rule;
        std::println!(
            "seed {seed}: after {covered} calls that took something the debt was covered at \
             the worst prices of the window, {not_covered} were refused for that. Fills at a \
             false price among them: {fills} and {no_fills}"
        );
        assert!(covered > 0 && not_covered > 0);
    }
    // Few of 50 cases end a liquidation, and sometimes none. The comparison above asserts that.
    assert!(cases < 50 || all[..7].iter().all(|n| *n > 0)); // or this shows nothing
}
