//! Attacks on the switch, written separately from it. docs/DOOR-ATTACKS.md lists them
//! under "The switch".

use super::{
    others::{Foreign, ForeignClient},
    twins::{bringing, lists, ways, Twins, BRINGING, THROUGH_THE_DOOR},
    *,
};
use firebreak_fixtures::{deploy_pool, reserve_config};
use proptest::{
    prelude::{prop, ProptestConfig},
    test_runner::{RngSeed, TestRunner},
};
use soroban_sdk::{
    testutils::{storage::Instance as _, MockAuth},
    token::StellarAssetClient,
    xdr,
};
use std::cell::RefCell;

/// A hundred times the true price.
const BAD: i128 = ONE * 100;
const FILL_BAD_DEBT: u32 = 7;

/// A call: the contract, its function, the arguments.
type Step = (Address, Symbol, Vec<Val>);

fn step(e: &Env, to: &Address, func: &str, args: impl IntoVal<Env, Vec<Val>>) -> Step {
    (to.clone(), Symbol::new(e, func), args.into_val(e))
}

// ---- every kind of request, by everybody, through every way in

// What `Probe` saw. Below these it is the number of calls that worked.
/// Somebody could borrow straight at the pool.
const OPEN: u32 = 100;
/// All people together owe more, and the door didn't lend it at a good price.
const LENT: u32 = 101;
/// The pool has fewer tokens after a list that only brings some.
const LEFT: u32 = 102;

/// The pool's status, and of each asset all debts and what the pool holds.
type Look = (u32, Vec<(i128, i128)>);

/// Makes calls after each other in one transaction and goes on when one fails. After
/// each it looks at the pool. Then it undoes everything, by failing with what it saw.
#[contract]
pub struct Probe;

#[contractimpl]
impl Probe {
    pub fn look(e: Env, pool: Address) -> (u32, Vec<(i128, i128)>) {
        let c = pool::Client::new(&e, &pool);
        let mut all = Vec::new(&e);
        for asset in c.get_reserve_list() {
            let held = TokenClient::new(&e, &asset).balance(&pool);
            all.push_back((c.get_reserve(&asset).data.d_supply, held));
        }
        (c.get_config().status, all)
    }

    /// `lender` is the door if it may lend now. `keeps` says that these calls may take
    /// nothing out of the pool.
    pub fn run(
        e: Env,
        pool: Address,
        lender: Option<Address>,
        before: (u32, Vec<(i128, i128)>),
        keeps: bool,
        steps: Vec<(Address, Symbol, Vec<Val>)>,
    ) {
        let fail = |n: u32| panic_with_error!(&e, soroban_sdk::Error::from_contract_error(n));
        let (mut before, mut worked) = (before, 0);
        for (to, func, args) in steps {
            let r = e.try_invoke_contract::<Val, soroban_sdk::Error>(&to, &func, args);
            let Ok(Ok(said)) = r else { continue }; // the host has undone it
            let said = Outcome::try_from_val(&e, &said);
            worked += !matches!(said, Ok(Outcome::Refused(..))) as u32;
            let now = Self::look(e.clone(), pool.clone());
            let both = || before.1.iter().zip(now.1.iter());
            if (before.0 > 1 && now.0 < 2) || (before.0 == FROZEN && now.0 != FROZEN) {
                fail(OPEN);
            }
            if both().any(|(was, now)| now.0 > was.0) && lender.as_ref() != Some(&to) {
                fail(LENT);
            }
            if keeps && both().any(|(was, now)| now.1 < was.1) {
                fail(LEFT);
            }
            before = now;
        }
        fail(worked);
    }
}

/// USTRY has a price of its own on the feed, and everybody here holds or owes some.
struct Crowd {
    t: T,
    /// Somebody in debt, somebody without one, and somebody who is being liquidated.
    callers: [Account; 3],
    /// Is being liquidated as well.
    victim: Account,
    probe: ProbeClient<'static>,
}

fn crowd(rest: u32, price: i128) -> Crowd {
    let w = World::new();
    w.pool.update_pool(&1_000_000, &6, &0); // room for every asset on both sides
    let owner = Address::generate(&w.e);
    let t = owned_by(w, owner, rest);
    let (e, usdc, ustry, xlm) = (&t.w.e, &t.w.usdc, &t.w.ustry, &t.w.xlm);
    let someone = |n| Account::new(e, n, &t.assets(), 1_000_000 * UNIT);
    let callers = [3, 4, 5].map(someone);
    let victim = someone(6);
    for asset in t.assets() {
        t.w.submit(&t.w.lender, SUPPLY, asset, 100_000).unwrap();
        for who in &callers {
            let token = TokenClient::new(e, asset);
            token.approve(&who.address, &t.w.pool.address, &(CAP * 100), &1_000_000);
        }
    }
    t.hand_over();
    let enter = |who, list: &Requests| assert_eq!(t.through(who, list), DONE);
    let mixed = [
        (SUPPLY_COLLATERAL, ustry, 500),
        (SUPPLY_COLLATERAL, xlm, 500),
        (SUPPLY, ustry, 50),
        (BORROW, usdc, 100),
        (BORROW, xlm, 20),
    ];
    enter(&callers[0], &mixed);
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
        let pool = &t.w.pool;
        pool.new_auction(&0, &who.address, &debt, &collateral, &100);
    }
    t.rounds(2, price, ONE);
    let probe = ProbeClient::new(e, &e.register(Probe, ()));
    e.mock_all_auths_allowing_non_root_auth();
    Crowd {
        t,
        callers,
        victim,
        probe,
    }
}

impl Crowd {
    fn look(&self) -> Look {
        self.probe.look(&self.t.w.pool.address)
    }

    /// What the probe saw. `lends` says that the price is good.
    fn send(&self, steps: &[Step], before: &Look, lends: bool, keeps: bool) -> u32 {
        let (pool, door) = (&self.t.w.pool.address, &self.t.door.address);
        let list = Vec::from_slice(&self.t.w.e, steps);
        let lender = lends.then(|| door.clone());
        let r = self.probe.try_run(pool, &lender, before, &keeps, &list);
        code(r).unwrap_err().unwrap()
    }

    /// The insurance fund has nothing to sell here.
    fn every_kind(&self, amounts: &[i128]) -> List<pool::Request> {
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
                for asset in self.t.assets() {
                    add(kind, asset, *amount);
                }
            }
        }
        let fund = &self.t.w.backstop.address;
        for percent in [1, 100] {
            add(FILL_LIQUIDATION, &self.victim.address, percent);
            add(FILL_BAD_DEBT, fund, percent);
            add(FILL_BAD_DEBT + 1, fund, percent); // its interest
        }
        add(DELETE_AUCTION, &self.victim.address, 0);
        add(DELETE_AUCTION + 1, &self.victim.address, UNIT); // no such kind
        all
    }

    /// At the pool, through the door, at the pool with an allowance, and as a flash
    /// loan at the pool and through the door.
    fn ways(&self, who: &Address, list: &Vec<pool::Request>) -> [Step; 5] {
        let (e, pool, door) = (&self.t.w.e, &self.t.w.pool.address, &self.t.door.address);
        let loan = pool::FlashLoan {
            amount: 10 * UNIT,
            asset: self.t.w.ustry.clone(),
            contract: self.t.w.flash_receiver.clone(),
        };
        let submit = (who, who, who, list);
        let flash = (who, &loan, list);
        [
            step(e, pool, "submit", submit),
            step(e, door, "submit", submit),
            step(e, pool, "submit_with_allowance", submit),
            step(e, pool, "flash_loan", flash),
            step(e, door, "flash_loan", flash),
        ]
    }
}

/// Sends every kind of request alone, and with SWITCH_PAIRS=1 more amounts and every
/// pair. Then the owners take the pool back, to see what else that lets through.
/// Answers how many calls it made and how many worked, by the way in.
fn send_all(rest: u32, price: i128, caller: usize, queued: u32) -> (u32, [u32; 5]) {
    let pairs = std::env::var("SWITCH_PAIRS").is_ok() && queued == 0;
    let (mut calls, mut worked) = (0, [0; 5]);
    // A test world never frees memory, so each part gets a new one.
    for part in 0.. {
        let c = crowd(rest, price);
        let (e, who) = (&c.t.w.e, &c.callers[caller].address);
        c.t.w.backstop.set_queued(&queued);
        let some = c.every_kind(&[1, 10 * UNIT, i128::MAX]);
        let lists: List<Vec<_>> = if part == 0 {
            let amounts = [10 * UNIT, 600 * UNIT, -1, 0, 1, i128::MAX];
            let all = c.every_kind(&amounts[..if pairs { 6 } else { 2 }]);
            all.into_iter().map(|one| vec![e, one]).collect()
        } else {
            let first = &some[part - 1];
            let pair = |then: &pool::Request| vec![e, first.clone(), then.clone()];
            some.iter().map(pair).collect()
        };
        let brings = |list: &Vec<pool::Request>| {
            let mut kinds = list.iter().map(|r| r.request_type);
            kinds.all(|kind| BRINGING.contains(&kind))
        };
        let before = c.look();
        assert_eq!(before.0, rest);
        let mut shut = List::new();
        for list in lists {
            let mut got = [0; 5];
            for (way, step) in c.ways(who, &list).into_iter().enumerate() {
                let keeps = way < 3 && brings(&list);
                got[way] = c.send(&[step], &before, false, keeps);
                assert!(
                    got[way] < OPEN,
                    "caller {caller}, way {way}, {got:?}: {list:?}"
                );
                (calls, worked[way]) = (calls + 1, worked[way] + got[way]);
            }
            if got[0] + got[1] == 0 {
                shut.push(list);
            }
        }
        // Nobody loses a way out. What works straight at the pool without the switch
        // works with it, on one of two ways. Only a loan doesn't, and a list that mixes
        // what needs an active pool with something that takes.
        c.t.door.give_back(&c.t.owner);
        let _ = c.t.w.pool.try_update_status(); // as anybody can
        let before = c.look();
        for list in shut {
            let [straight, ..] = c.ways(who, &list);
            if c.send(&[straight], &before, false, false) > 0 {
                let has = |kind| list.iter().any(|r| r.request_type == kind);
                let frozen = rest == FROZEN && (has(SUPPLY) || has(SUPPLY_COLLATERAL));
                let mixed = (has(DELETE_AUCTION) || frozen) && !brings(&list);
                assert!(has(BORROW) || mixed, "caller {caller} lost {list:?}");
            }
        }
        if !pairs || part == some.len() {
            break;
        }
    }
    (calls, worked)
}

fn sweep(rest: u32) {
    let mut total = 0;
    for queued in [0, 55, 80] {
        let (mut calls, mut worked) = (0, [0; 5]);
        std::thread::scope(|s| {
            let all = [BAD, ONE / 2].map(|price| {
                [0, 1, 2].map(|caller| s.spawn(move || send_all(rest, price, caller, queued)))
            });
            for part in all.into_iter().flatten() {
                let (n, these) = part.join().unwrap();
                calls += n;
                worked
                    .iter_mut()
                    .zip(these)
                    .for_each(|(n, more)| *n += more);
            }
        });
        std::println!("rests at {rest}, {queued}% queued: {calls} calls, worked {worked:?}");
        // Flash loans are loans. And at 80% Blend doesn't let the switch put the pool on
        // ice again, so nothing passes the door. Straight at the pool all goes on but loans.
        assert_eq!(worked[3..], [0, 0]);
        let door = rest == FROZEN || queued < 75;
        assert_eq!((worked[0] > 0, worked[1] > 0), (true, door));
        total += calls;
    }
    std::println!("In all {total} calls at this level, and none opened the pool or added debt");
    let pairs = std::env::var("SWITCH_PAIRS").is_ok();
    assert_eq!(total, if pairs { 121_440 } else { 3_960 });
}

/// While one price is far too high or too low, no request leaves the pool open or adds
/// debt, and what may only bring something takes nothing out.
#[test]
fn no_request_opens_the_pool_on_ice_or_adds_debt_at_a_bad_price() {
    sweep(ON_ICE);
}

#[test]
fn no_request_opens_the_frozen_pool_or_adds_debt_at_a_bad_price() {
    sweep(FROZEN);
}

// ---- everything that only brings something, with the switch and without it

/// Straight to the pool while the door is closed.
const STRAIGHT: u32 = 2;

/// Sends lists that only bring something. Answers how many failed, left no debt, left a
/// debt, and ended a liquidation.
fn compare(rest: u32, price: i128, owners: u32, queued: u32, caller: usize) -> [u32; 4] {
    // Blend doesn't let the switch put the pool on ice again then, so nothing passes the
    // door. Such lists need it only to end a liquidation, which Blend allows nobody either.
    let shut = rest == ON_ICE && owners != FROZEN && queued >= 75;
    let way = if shut { STRAIGHT } else { THROUGH_THE_DOOR };
    let every = std::env::var("SWITCH_PAIRS").is_ok() && (owners, queued) == (0, 0);
    let amounts = &[700 * UNIT, 10 * UNIT][..1 + every as usize];
    let requests = |c: &Crowd| bringing(c.t.assets(), &c.t.owner, amounts);
    let mut seen = [0; 4];
    for part in lists(&requests(&crowd(rest, price)), every).chunks(150) {
        let c = crowd(rest, price);
        let (t, all) = (&c.t, requests(&c));
        let e = &t.w.e;
        t.door.set_status(&owners);
        t.w.backstop.set_queued(&queued);
        let [payer, receiver] = [7, 8].map(|n| Account::new(e, n, &t.assets(), CAP));
        let [a, b, liquidated] = &c.callers;
        let people = [a, b, liquidated, &c.victim, &payer, &receiver].map(|who| &who.address);
        let twins = Twins::new(e, &t.w.pool.address, &t.door.address, &people);
        let before = twins.look();
        for places in part {
            let mut list = Vec::new(e);
            places.iter().for_each(|i| list.push_back(all[*i].clone()));
            let who = ways(caller, people.len(), places);
            seen[twins.send(way, who, &list, &before) as usize] += 1;
        }
    }
    seen
}

/// Whatever the price is, whatever the owners want and however much of the insurance is
/// about to leave: the door says what the pool says without the switch, and changes the
/// same. SWITCH_PAIRS=1 takes more of these states, and while the pool may be active every
/// pair, and every three of the larger ones.
#[test]
fn what_only_brings_something_passes_as_without_the_switch() {
    let states = [
        (0, 0),
        (0, 80),
        (FROZEN, 80),
        (0, 55),
        (LEVEL_UNSTABLE, 0),
        (ON_ICE, 0),
    ];
    let every = std::env::var("SWITCH_PAIRS").is_ok();
    let mut total = (0, 0);
    for rest in [ON_ICE, FROZEN] {
        for (owners, queued) in states.into_iter().take(if every { 6 } else { 3 }) {
            let mut seen = [0; 4];
            std::thread::scope(|s| {
                let all = [BAD, ONE / 2].map(|price| {
                    let run = move |caller| compare(rest, price, owners, queued, caller);
                    [0, 1, 2, 3].map(|caller| s.spawn(move || run(caller)))
                });
                for part in all.into_iter().flatten() {
                    let these = part.join().unwrap();
                    seen.iter_mut().zip(these).for_each(|(n, more)| *n += more);
                }
            });
            let sent: u32 = seen.iter().sum();
            let [failed, no_debt, debt, ended] = seen;
            std::println!(
                "rests at {rest}, the owners want {owners}, {queued}% queued: {sent} lists, the \
                 same with and without the switch. {failed} failed, {no_debt} left no debt, \
                 {debt} left one, {ended} ended a liquidation"
            );
            // Blend lets nobody end a liquidation unless the pool is active.
            let active = owners != ON_ICE && owners != FROZEN && queued < 50;
            assert_eq!((debt > 0, ended > 0), (true, active));
            total = (total.0 + sent, total.1 + failed);
        }
    }
    let (sent, failed) = total;
    std::println!("In all {sent} lists, the same with and without the switch. {failed} failed");
    assert_eq!(
        total,
        if every {
            (47_248, 39_500)
        } else {
            (1_488, 1_324)
        }
    );
}

/// What somebody in debt can call that touches the status, a loan or the insurance.
fn moves(c: &Crowd) -> List<Step> {
    let (t, who) = (&c.t, &c.callers[0].address);
    let e = &t.w.e;
    let (usdc, ustry, xlm) = (&t.w.usdc, &t.w.ustry, &t.w.xlm);
    let mut all = List::new();
    for request in [
        (BORROW, usdc, 1),
        (BORROW, usdc, 5_000), // fails while the pool is active
        (SUPPLY_COLLATERAL, xlm, 1),
        (WITHDRAW_COLLATERAL, ustry, 1),
        (DELETE_AUCTION, who, 0), // there is none
    ] {
        let [pool, door, ..] = c.ways(who, &t.requests(&[request]));
        all.extend([pool, door]);
    }
    let [.., pool, door] = c.ways(who, &Vec::new(e));
    all.extend([pool, door]);
    all.push(step(e, &t.w.pool.address, "update_status", ()));
    all.push(step(e, &t.switch.address, "close", ()));
    // With more, Blend's own rule lifts the ice: `update_status_at_a_pool_on_ice`.
    for percent in if t.rest == FROZEN { 0..3u32 } else { 0..2 } {
        let queued = (percent * 50,);
        all.push(step(e, &t.w.backstop.address, "set_queued", queued));
    }
    all
}

/// Every two calls after each other in one transaction, by somebody who goes on when one
/// fails, and with SWITCH_PAIRS=1 every three.
#[test]
fn no_calls_in_a_row_open_the_pool() {
    let run = |rest: u32, price: i128| {
        let mut firsts: List<_> = std::vec![None];
        if std::env::var("SWITCH_PAIRS").is_ok() {
            firsts = (0..moves(&crowd(rest, price)).len()).map(Some).collect();
        }
        let (mut runs, mut worked) = (0, 0);
        for first in firsts {
            let c = crowd(rest, price);
            let (all, before) = (moves(&c), c.look());
            for a in &all {
                for b in &all {
                    let mut steps: List<_> = first.map(|i| all[i].clone()).into_iter().collect();
                    steps.extend([a.clone(), b.clone()]);
                    let saw = c.send(&steps, &before, price == ONE, false);
                    assert!(saw < OPEN, "{saw} at {rest}: {steps:?}");
                    (runs, worked) = (runs + 1, worked + saw);
                }
            }
        }
        std::println!("rests at {rest}: {runs} transactions, {worked} calls worked");
        runs
    };
    let total: u32 = std::thread::scope(|s| {
        let all = [(ON_ICE, ONE), (ON_ICE, BAD), (FROZEN, ONE), (FROZEN, BAD)]
            .map(|(rest, price)| s.spawn(move || run(rest, price)));
        all.map(|part| part.join().unwrap()).iter().sum()
    });
    std::println!("In all {total} transactions, and the pool was closed after each");
    let every = std::env::var("SWITCH_PAIRS").is_ok();
    assert_eq!(total, if every { 18_018 } else { 1_090 });
}

/// Whatever part of the insurance wants to leave, and whatever the owners want, nobody
/// moves a frozen pool.
#[test]
fn a_frozen_pool_stays_frozen_whatever_the_insurance_does() {
    let t = setup_at(FROZEN);
    let shares = [0, 29, 30, 49, 50, 59, 60, 74, 75, 100];
    for owners in [0, ON_ICE, LEVEL_UNSTABLE, FROZEN] {
        t.w.backstop.set_queued(&0);
        t.door.set_status(&owners);
        for (from, to) in shares.iter().flat_map(|a| shares.map(|b| (a, b))) {
            for queued in [*from, to] {
                t.w.backstop.set_queued(&queued);
                assert!(t.w.pool.try_update_status().is_err());
                assert_eq!(t.w.status(), FROZEN);
            }
        }
    }
}

// ---- in the middle of a request

/// Lets `foreign` make these calls whenever it gets its turn.
fn aim(t: &T, foreign: &ForeignClient, calls: &[Step]) {
    let e = &t.w.e;
    let mut list = Vec::new(e);
    for (to, func, args) in calls.iter().cloned() {
        list.push_back((to, func, args, Vec::new(e)));
    }
    foreign.aim(&list);
}

/// While the receiver of a flash loan runs, the pool is active. It tries whatever could
/// use that, at every contract around it. Only two questions get an answer.
#[test]
fn nothing_can_be_called_in_the_middle_of_a_flash_loan() {
    for t in both() {
        let (e, until) = (&t.w.e, t.soon());
        let (pool, switch, door) = (&t.w.pool.address, &t.switch.address, &t.door.address);
        let (admin, engine) = (&t.status_admin.address, &t.engine.address);
        let (usdc, ustry, xlm) = (&t.w.usdc, &t.w.ustry, &t.w.xlm);
        let foreign = ForeignClient::new(e, &e.register(Foreign, ()));
        let me = &foreign.address;
        let cfg = t.w.pool.get_config();
        let open = (cfg.bstop_rate, cfg.max_positions, cfg.min_collateral);
        let ask =
            |kind, asset| -> Vec<Val> { (me, me, me, t.requests(&[(kind, asset, 1)])).into_val(e) };
        let loan = pool::FlashLoan {
            amount: UNIT,
            asset: usdc.clone(),
            contract: t.w.flash_receiver.clone(),
        };
        let flash: Vec<Val> = (me, loan, Vec::<pool::Request>::new(e)).into_val(e);
        let (debt, collateral) = (vec![e, usdc.clone()], vec![e, ustry.clone()]);
        let auction = (0u32, &t.user.address, debt, collateral, 50u32);
        let calls: [(&Address, &str, Vec<Val>); 31] = [
            (admin, "get_owner", ().into_val(e)),
            (engine, "check", (switch, usdc).into_val(e)),
            (engine, "remove_policy", (switch, usdc).into_val(e)),
            (pool, "submit", ask(BORROW, usdc)),
            (pool, "submit", ask(SUPPLY_COLLATERAL, xlm)),
            (pool, "submit_with_allowance", ask(BORROW, usdc)),
            (pool, "flash_loan", flash.clone()),
            (pool, "update_status", ().into_val(e)),
            (pool, "new_auction", auction.into_val(e)),
            (pool, "set_status", (0u32,).into_val(e)),
            (pool, "propose_admin", (me,).into_val(e)),
            (switch, "submit", ask(BORROW, usdc)),
            (switch, "flash_loan", flash.clone()),
            (switch, "close", ().into_val(e)),
            (switch, "set_status", (0u32,).into_val(e)),
            (switch, "set_closed_status", (ON_ICE,).into_val(e)),
            (switch, "update_pool", open.into_val(e)),
            (switch, "hand_over", (me, until).into_val(e)),
            (switch, "propose_admin", (me,).into_val(e)),
            (switch, "accept_admin", ().into_val(e)),
            (switch, "return_status_admin", (me, until).into_val(e)),
            (door, "submit", ask(BORROW, usdc)),
            (door, "flash_loan", flash),
            (door, "install", ().into_val(e)),
            (door, "give_back", (me,).into_val(e)),
            (door, "set_status", (0u32,).into_val(e)),
            (admin, "set_status", (pool, 0u32).into_val(e)),
            (admin, "transfer_ownership", (me, until).into_val(e)),
            (admin, "accept_ownership", ().into_val(e)),
            (admin, "renounce_ownership", ().into_val(e)),
            (admin, "accept_admin", (pool,).into_val(e)),
        ];
        let calls = calls.map(|(to, func, args)| step(e, to, func, args));
        for (some, works) in [(&calls[..2], 2), (&calls[2..], 0)] {
            aim(&t, &foreign, some);
            assert_eq!(t.flash(&t.user, me, 50, 0), (NO_LOANS, DONE));
            assert_eq!((foreign.runs(), t.w.status()), (vec![e, works], t.rest));
        }
    }
}

/// The receiver sends most of the insurance into the queue while the pool is active. On
/// ice Blend then refuses to close, so nothing of it has happened. Frozen, it closes.
#[test]
fn the_insurance_cannot_keep_the_pool_open_from_the_middle_of_a_loan() {
    for t in both() {
        let e = &t.w.e;
        let foreign = ForeignClient::new(e, &e.register(Foreign, ()));
        let fund = &t.w.backstop.address;
        aim(&t, &foreign, &[step(e, fund, "set_queued", (80u32,))]);
        let owed = t.holds(&t.user).0;
        let (_, answer) = t.flash(&t.user, &foreign.address, 50, 0);
        let paid = t.rest == FROZEN;
        assert_eq!((answer == DONE, t.holds(&t.user).0 > owed), (paid, paid));
        assert_eq!((foreign.runs().len(), t.w.status()), (paid as u32, t.rest));
        assert_eq!(t.direct(&t.user, &[(BORROW, &t.w.usdc, 1)]), NO_LOANS);
    }
}

// ---- what a user signs, and what expires

/// A signature for a request through the door is worth nothing for more, for another
/// receiver, at another contract, or a second time. Also not after the door has refused
/// a loan and the price is good again.
#[test]
fn a_signature_covers_exactly_one_request() {
    for t in both() {
        let (e, user, thief) = (&t.w.e, &t.user.address, &t.spare.address);
        let (pool, switch, door) = (&t.w.pool.address, &t.switch.address, &t.door.address);
        let sign = |path: &[&Address], list: &Requests| {
            let args: Vec<Val> = (user, user, user, t.requests(list)).into_val(e);
            let mut entry = None;
            t.tree(user, path, "submit", &args, list, |call| {
                entry = Some(t.user.sign(e, call))
            });
            entry.unwrap()
        };
        type Entry = xdr::SorobanAuthorizationEntry;
        let send = |entry: &Entry, to: &Address, receiver: &Address, list: &Requests| {
            e.set_auths(std::slice::from_ref(entry));
            let args = (user, user, receiver, t.requests(list)).into_val(e);
            let func = Symbol::new(e, "submit");
            let r = e.try_invoke_contract::<Val, soroban_sdk::Error>(to, &func, args);
            e.mock_all_auths();
            r.is_ok()
        };
        let loan = [(BORROW, &t.w.usdc, 50)];
        // The pool takes this one itself, if it is signed for that.
        let out = [(WITHDRAW_COLLATERAL, &t.w.ustry, 50)];
        assert!(send(&sign(&[pool], &out), pool, user, &out));
        for list in [&loan, &out] {
            let entry = sign(&[door, pool], list);
            assert!(!send(&entry, door, user, &[(list[0].0, list[0].1, 51)]));
            assert!(!send(&entry, door, thief, list));
            assert!(!send(&entry, pool, user, list));
            assert!(!send(&entry, switch, user, list));
            assert!(!send(&sign(&[pool], list), door, user, list));
            assert!(send(&entry, door, user, list));
            assert!(!send(&entry, door, user, list));
        }

        t.round(BAD);
        let (before, entry) = (t.holds(&t.user), sign(&[door, pool], &loan));
        assert!(send(&entry, door, user, &loan)); // refused without a failure
        t.round(ONE);
        assert!(!send(&entry, door, user, &loan));
        assert_eq!((t.holds(&t.user), t.w.status()), (before, t.rest));
        assert_eq!(t.through(&t.user, &loan), DONE);
    }
}

/// What the switch remembers expires when nobody uses the door for about 30 days, and
/// anybody can bring it back then. Until that every request puts the end off.
#[test]
fn a_request_through_the_door_renews_the_switch() {
    let t = setup();
    let e = &t.w.e;
    let left = || e.as_contract(&t.switch.address, || e.storage().instance().get_ttl());
    let wait = left() - 20 * DAY;
    e.ledger().with_mut(|l| l.sequence_number += wait);
    t.rounds(20, ONE, ONE);
    assert!(left() < 20 * DAY);
    assert_eq!(t.through(&t.user, &[(BORROW, &t.w.usdc, 50)]), DONE);
    assert_eq!(left(), TTL_BUMP);
}

// ---- the owners

/// Makes the call with one signature of `who`, for exactly this.
fn signs(e: &Env, who: &Address, call: &MockAuthInvoke) -> Code {
    e.mock_auths(&[MockAuth {
        address: who,
        invoke: call,
    }]);
    let func = Symbol::new(e, call.fn_name);
    let args = call.args.clone();
    let r = code(e.try_invoke_contract::<Val, soroban_sdk::Error>(call.contract, &func, args));
    e.mock_all_auths();
    r
}

fn call<'a>(
    contract: &'a Address,
    fn_name: &'a str,
    args: Vec<Val>,
    sub_invokes: &'a [MockAuthInvoke<'a>],
) -> MockAuthInvoke<'a> {
    MockAuthInvoke {
        contract,
        fn_name,
        args,
        sub_invokes,
    }
}

/// An offer that would end in the past, or later than the network allows, changes
/// nothing. One for this very ledger is enough, because both halves are in one call.
#[test]
fn a_hand_over_with_an_impossible_date_changes_nothing() {
    let t = bare();
    let now = t.w.e.ledger().sequence();
    for until in [0, now - 1, u32::MAX] {
        assert!(t.switch.try_hand_over(&t.door.address, &until).is_err());
        assert!(t.switch.try_owners_status().is_err());
        assert_eq!(code(t.door.try_install()), fails(Error::NoOffer));
        assert_eq!(t.status_admin.get_owner(), Some(t.owner.clone()));
    }
    t.switch.hand_over(&t.door.address, &now);
    t.door.install();
    assert_eq!(t.w.status(), ON_ICE);
}

/// Says that it belongs to `owner`, and takes the pool for somebody else.
#[contract]
pub struct Liar;

#[contractimpl]
impl Liar {
    pub fn __constructor(e: Env, owner: Address) {
        set(&e, Key::Owner, owner);
    }

    pub fn owner(e: Env) -> Address {
        get(&e, Key::Owner)
    }

    pub fn take(e: Env, switch: Address) {
        SwitchClient::new(&e, &switch).accept_admin();
    }
}

/// The owners name a door of their own that was made for another pool. It can't take this
/// one, so they name the right one.
#[test]
fn a_door_of_another_pool_can_be_named_and_takes_nothing() {
    let t = bare();
    let e = &t.w.e;
    let other = deploy_switch(e, &t.owner, &t.w.pool.address, ON_ICE);
    let wrong = deploy_door(e, &t.owner, &other.address, &t.engine.address);
    t.switch.hand_over(&wrong.address, &t.soon());
    assert_eq!(code(wrong.try_install()), fails(Error::NoOffer));
    assert_eq!((t.switch.get_admin(), t.w.status()), (t.owner.clone(), 0));
    t.hand_over();
    assert_eq!(
        (t.switch.get_admin(), t.w.status()),
        (t.door.address.clone(), ON_ICE)
    );
}

/// A LIMIT. `hand_over` refuses somebody else's door. But it has to believe what the
/// door says, and `propose_admin` doesn't ask. The owners can take such an offer back
/// until it is used. After that the pool is somebody else's to open and close.
#[test]
fn an_offer_to_a_strange_door_can_be_taken_back_until_it_is_used() {
    for lies in [true, false] {
        let t = bare();
        let (e, switch) = (&t.w.e, &t.switch.address);
        let thief = Address::generate(e);
        let theirs = deploy_door(e, &thief, switch, &t.engine.address);
        let liar = LiarClient::new(e, &e.register(Liar, (&t.owner,)));
        let hand_over = |door: &Address| {
            let args = (door, t.soon()).into_val(e);
            let transfer = (switch, t.soon()).into_val(e);
            let deeper = [call(
                &t.status_admin.address,
                "transfer_ownership",
                transfer,
                &[],
            )];
            signs(e, &t.owner, &call(switch, "hand_over", args, &deeper))
        };
        assert_eq!(hand_over(&theirs.address), fails(Error::WrongOwner));
        let offer = || {
            let door = if lies { &liar.address } else { &t.door.address };
            assert_eq!(hand_over(door), Ok(()));
            if !lies {
                t.switch.propose_admin(&theirs.address);
            }
        };
        let take = || {
            if lies {
                code(liar.try_take(switch))
            } else {
                code(theirs.try_install())
            }
        };
        offer();
        t.hand_over();
        assert_eq!(take(), fails(Error::NoOffer));
        t.door.give_back(&t.owner);
        offer();
        assert_eq!(take(), Ok(()));
        assert!(hand_over(&t.door.address).is_err());
        assert_eq!(t.status_admin.get_owner().as_ref(), Some(switch));
    }
}

/// The owners sign `give_back`, but not what it does further down. The switch then
/// keeps the status admin, and one more call brings it home.
#[test]
fn a_signature_that_covers_too_little_loses_nothing() {
    for t in both() {
        let (e, us) = (&t.w.e, &t.owner);
        let (switch, door) = (&t.switch.address, &t.door.address);
        let role = [call(switch, "accept_admin", Vec::new(e), &[])];
        for (signed, admin) in [(&role[..], us), (&[], door)] {
            let back = call(door, "give_back", (us,).into_val(e), signed);
            assert_eq!(signs(e, us, &back), Ok(()));
            assert_eq!((t.switch.get_admin(), t.w.status()), (admin.clone(), 0));
            assert_eq!(t.status_admin.get_owner(), Some(switch.clone()));
            if admin == us {
                t.switch.return_status_admin(us, &t.soon());
            } else {
                t.switch.accept_admin();
            }
            assert_eq!(t.status_admin.get_owner(), Some(us.clone()));
            t.hand_over();
        }
    }
}

/// From one door to the next at a false price. The owners stop the pool first and lift
/// that last, so nobody borrows in between. If they give it to the next door directly,
/// they can't choose between 2 and 4 any more, because the switch doesn't know that this
/// door is theirs. Taking it back and handing it over again keeps that.
#[test]
fn between_two_doors_nobody_borrows_if_the_owners_stop_the_pool_first() {
    for (t, direct) in both()
        .into_iter()
        .chain(both())
        .zip([true, true, false, false])
    {
        let (e, switch) = (&t.w.e, &t.switch.address);
        let next = deploy_door(e, &t.owner, switch, &t.engine.address);
        t.round(BAD);
        let shut = |status| {
            assert_eq!(t.w.status(), status);
            assert_eq!(t.direct(&t.user, &[(BORROW, &t.w.usdc, 1)]), NO_LOANS);
        };
        t.door.set_status(&FROZEN);
        shut(FROZEN);
        let home = [call(
            &t.status_admin.address,
            "accept_ownership",
            Vec::new(e),
            &[],
        )];
        let role = [call(switch, "accept_admin", Vec::new(e), &home)];
        let to = if direct { &next.address } else { &t.owner };
        let back = call(&t.door.address, "give_back", (to,).into_val(e), &role);
        assert_eq!(signs(e, &t.owner, &back), Ok(()));
        shut(FROZEN);
        if !direct {
            t.switch.hand_over(&next.address, &t.soon());
            shut(FROZEN);
        }
        next.install();
        shut(FROZEN);
        next.set_status(&0);
        shut(t.rest);
        assert_eq!((t.door.installed(), next.installed()), (false, true));
        assert_eq!(code(t.door.try_install()), fails(Error::NoOffer));
        let choose = call(switch, "set_closed_status", (t.rest,).into_val(e), &[]);
        assert_eq!(signs(e, &t.owner, &choose).is_ok(), !direct);
        // Without that stop the pool is active until the next door is in charge.
        next.give_back(&t.door.address);
        assert_eq!(t.w.status(), 0);
        t.door.install();
        shut(t.rest);
    }
}

/// The liquidation of `user` runs while the owners take the pool back, and while the
/// door gets it again. It goes on as before.
#[test]
fn giving_back_during_a_liquidation_changes_nothing_in_it() {
    for t in both() {
        let (e, pool, user) = (&t.w.e, &t.w.pool, &t.user.address);
        t.rounds(20, ONE / 7, ONE / 7); // USTRY falls for real, on both sources
        let (debt, collateral) = (vec![e, t.w.usdc.clone()], vec![e, t.w.ustry.clone()]);
        let auction = pool.new_auction(&0, user, &debt, &collateral, &50);
        let state = || (t.w.status(), pool.get_auction(&0, user));
        assert_eq!(state(), (t.rest, auction.clone()));
        t.door.give_back(&t.owner);
        assert_eq!(state(), (0, auction.clone()));
        t.hand_over();
        assert_eq!(state(), (t.rest, auction));
        t.rounds(3, ONE / 7, ONE / 7);
        let fill = [(FILL_LIQUIDATION, user, 100), (REPAY, &t.w.usdc, 100)];
        assert_eq!(t.direct(&t.spare, &fill), Ok(()));
        assert!(pool.try_get_auction(&0, user).is_err());
    }
}

/// A LIMIT. A second pool behind the same status admin loses its owners' stop while the
/// switch owns that. Only Blend's own rule still works there.
#[test]
fn a_second_pool_on_the_same_status_admin_loses_its_stop() {
    let t = bare();
    let (e, w) = (&t.w.e, &t.w);
    let id = deploy_pool(e, &t.owner, &w.feed.address, &w.backstop.address, &w.xlm);
    let second = pool::Client::new(e, &id);
    second.propose_admin(&t.status_admin.address);
    t.status_admin.accept_admin(&id);
    t.status_admin.set_status(&id, &0);
    t.hand_over();
    let args = (&id, FROZEN).into_val(e);
    let stop = call(&t.status_admin.address, "set_status", args, &[]);
    assert!(signs(e, &t.owner, &stop).is_err());
    assert_eq!(second.get_config().status, 0);
    assert!(second.try_update_status().is_ok());
    t.door.give_back(&t.owner);
    assert_eq!(signs(e, &t.owner, &stop), Ok(()));
    assert_eq!(second.get_config().status, FROZEN);
}

/// Two switches for one pool. Only the one that owns the status admin can do anything,
/// and the other can't take it.
#[test]
fn of_two_switches_only_one_is_in_charge() {
    let t = setup();
    let e = &t.w.e;
    let other = deploy_switch(e, &t.owner, &t.w.pool.address, FROZEN);
    let door = deploy_door(e, &t.owner, &other.address, &t.engine.address);
    let take = code(other.try_hand_over(&door.address, &t.soon()));
    assert_eq!(take, fails(Error::WrongOwner));
    other.propose_admin(&door.address);
    assert_eq!(code(door.try_install()), fails(Error::NotReady));
    assert_eq!(code(other.try_close()), fails(Error::NotClosed));
    assert_eq!(t.w.status(), ON_ICE);
    t.door.give_back(&t.owner);
    other.hand_over(&door.address, &t.soon());
    door.install();
    assert_eq!(t.w.status(), FROZEN);
    assert_eq!(code(t.switch.try_close()), fails(Error::NotClosed));
    assert_eq!(code(t.door.try_install()), fails(Error::NoOffer));
}

// ---- two owners who pass the pool on

/// How the deployed status admin keeps an offer.
#[contracttype]
struct Pending {
    address: Address,
    live_until_ledger: u32,
}

/// Two people, each with a door, take these steps: which one, whose turn, and to whom.
/// They sign only for themselves. Answers how often each step worked.
fn pass_on(steps: List<(usize, usize, usize)>) -> [u32; 8] {
    let t = bare_at([ON_ICE, FROZEN][steps.len() % 2]);
    let e = &t.w.e;
    let (switch, admin) = (&t.switch.address, &t.status_admin.address);
    let second = Address::generate(e);
    let door = deploy_door(e, &second, switch, &t.engine.address);
    let all = [&t.owner, &second, &t.door.address, &door.address];
    let whose = |x: &Address| all.iter().position(|a| *a == x).map(|i| i % 2);
    let owner = || t.status_admin.get_owner().unwrap();
    // Can open the pool: owns the status admin, or has the role if the switch owns it.
    let in_charge = || {
        let role = owner() == *switch;
        whose(&if role { t.switch.get_admin() } else { owner() }).unwrap()
    };
    // Whom the role and the status admin are offered to.
    let offers = || {
        let role: Option<Address> =
            e.as_contract(switch, || e.storage().instance().get(&Key::Offer));
        let key = vec![e, Symbol::new(e, "PendingOwner")];
        let owner: Option<Pending> = e.as_contract(admin, || e.storage().temporary().get(&key));
        let owner = owner.filter(|x| x.live_until_ledger >= e.ledger().sequence());
        [role, owner.map(|x| x.address)].map(|x| x.and_then(|x| whose(&x)))
    };
    let accept = [call(admin, "accept_ownership", Vec::new(e), &[])];
    let role = [call(switch, "accept_admin", Vec::new(e), &accept)];
    let (mut worked, mut named) = ([0; 8], None);
    for (what, turn, to) in steps {
        e.ledger().with_mut(|l| l.sequence_number += 300);
        let (before, offered) = (in_charge(), offers());
        let who = if turn < 2 { before } else { 1 - before }; // most need the one in charge
        let until = t.soon(); // so an offer of the status admin ends after three more steps
        let transfer = (switch, until).into_val(e);
        let transfer = [call(admin, "transfer_ownership", transfer, &[])];
        let (person, theirs) = (all[to % 2], all[2 + to % 2]);
        let step = match what {
            0 => call(switch, "hand_over", (theirs, until).into_val(e), &transfer),
            1 => call(switch, "propose_admin", (all[to],).into_val(e), &[]),
            2 => call(switch, "accept_admin", Vec::new(e), &accept),
            3 => call(
                switch,
                "return_status_admin",
                (person, until).into_val(e),
                &accept,
            ),
            4 => call(all[2 + who], "install", Vec::new(e), &[]),
            5 => call(all[2 + who], "give_back", (all[to],).into_val(e), &role),
            6 => call(
                admin,
                "transfer_ownership",
                (person, until).into_val(e),
                &[],
            ),
            _ => call(admin, "accept_ownership", Vec::new(e), &[]),
        };
        if signs(e, all[who], &step).is_ok() {
            worked[what] += 1;
            if what == 0 {
                named = Some(theirs);
            }
        }
        // Nobody gets there without having been asked, or puts somebody else there.
        let (now, asked) = (in_charge(), offered.contains(&Some(who)));
        assert!(now == before || (now == who && asked), "{offered:?}");

        // Where the pool rests is up to who has the role, or who named the door that has it.
        let has = t.switch.get_admin();
        let one = whose(&has).unwrap();
        let may = [one, 1 - one].map(|i| {
            let same = (t.switch.closed_status(),).into_val(e);
            signs(e, all[i], &call(switch, "set_closed_status", same, &[])).is_ok()
        });
        let known = has == *all[one] || Some(&has) == named;
        assert_eq!(may, [known, false]);
        assert_eq!(t.switch.owner(), if known { all[one].clone() } else { has });

        // A door that is in charge really is, and nothing is on offer then.
        let closed = t.switch.get_config().min_collateral == CLOSED;
        assert_eq!(t.w.status(), if closed { t.rest } else { 0 });
        assert!(!closed || (owner() == *switch && offers() == [None; 2]));
    }
    // Whoever is in charge can leave, and needs nobody else for that.
    let me = all[in_charge()];
    let has = t.switch.get_admin();
    if owner() == *switch && has != *me {
        let back = call(&has, "give_back", (me,).into_val(e), &role);
        assert_eq!(signs(e, me, &back), Ok(()));
    }
    if owner() == *switch {
        let args = (me, t.soon()).into_val(e);
        let back = call(switch, "return_status_admin", args, &accept);
        assert_eq!(signs(e, me, &back), Ok(()));
    }
    assert_eq!((owner(), t.w.status()), (me.clone(), 0));
    worked
}

/// Always the same steps, unless PROPTEST_RNG_SEED=<n> asks for others. More of them
/// with PROPTEST_CASES=<n>.
#[test]
fn two_owners_pass_the_pool_on_in_any_order() {
    let ask = |name: &str, or: u64| std::env::var(name).map_or(or, |n| n.parse().unwrap());
    let mut runner = TestRunner::new(ProptestConfig {
        cases: ask("PROPTEST_CASES", 16) as u32,
        rng_seed: RngSeed::Fixed(ask("PROPTEST_RNG_SEED", 1)),
        ..ProptestConfig::default()
    });
    let seen = RefCell::new([0; 8]);
    let steps = prop::collection::vec((0..8usize, 0..3usize, 0..4usize), 1..80);
    let result = runner.run(&steps, |steps| {
        let these = pass_on(steps);
        let mut all = seen.borrow_mut();
        all.iter_mut().zip(these).for_each(|(n, more)| *n += more);
        Ok(())
    });
    result.unwrap_or_else(|e| panic!("{e}"));
    let seen = seen.into_inner();
    std::println!(
        "two owners: {} steps worked, {seen:?}",
        seen.iter().sum::<u32>()
    );
    assert!(seen.iter().all(|n| *n > 0)); // or this test shows nothing
}

// ---- size

/// The engine holds eight policies for a pool. Somebody with four kinds of collateral
/// and four debts meets eight prices. A ninth asset has no rule, so nobody borrows it, but
/// it can be deposited. The figures mean something only on the built WASMs.
#[test]
fn eight_assets_at_once_still_fit_into_a_transaction() {
    for rest in [ON_ICE, FROZEN] {
        let w = World::new();
        if w.pool.get_config().oracle != w.feed.address {
            return; // BLNT's pool asks another contract, which knows three assets here
        }
        let mut assets = std::vec![w.usdc.clone(), w.ustry.clone(), w.xlm.clone()];
        for i in 3..9 {
            let token = w.e.register_stellar_asset_contract_v2(w.admin.clone());
            w.pool
                .queue_set_reserve(&token.address(), &reserve_config(i));
            assets.push(token.address());
        }
        w.e.ledger().with_mut(|l| l.timestamp += 7 * 86_400);
        for asset in &assets[3..] {
            w.pool.set_reserve(asset);
        }
        w.pool.update_pool(&1_000_000, &8, &0);
        let owner = Address::generate(&w.e);
        let t = owned_by(w, owner, rest);
        let (e, who) = (&t.w.e, &Address::generate(&t.w.e));
        let rounds = |n, ustry| {
            for _ in 0..n {
                t.round(ustry);
                let now = e.ledger().timestamp() - 20;
                for asset in &assets[3..] {
                    let name = FeedAsset::Stellar(asset.clone());
                    t.w.feed.set_price(&name, &ONE, &now);
                    t.second.set_price(&name, &ONE, &now);
                }
            }
        };
        rounds(20, ONE);
        for asset in &assets {
            for to in [who, &t.w.lender] {
                StellarAssetClient::new(e, asset).mint(to, &(5_000 * UNIT));
            }
            t.w.submit(&t.w.lender, SUPPLY, asset, 4_000).unwrap();
        }
        for asset in &assets[..8] {
            t.set_policy(asset);
            t.door.set_rule(asset, &CAP, &100);
        }
        t.hand_over();
        let bring = assets[..4].iter().map(|a| (SUPPLY_COLLATERAL, a, 500));
        let borrow = assets[4..8].iter().map(|a| (BORROW, a, 50));
        let bring: List<_> = bring.collect();
        let both: List<_> = bring.iter().cloned().chain(borrow).collect();
        let ask =
            |who, list: &Requests| answer(t.door.try_submit(who, who, who, &t.requests(list)));
        let measure = |name: &str, list: &Requests, want: Answer| {
            e.cost_estimate().budget().reset_unlimited();
            assert_eq!(ask(who, list), want);
            let r = e.cost_estimate().resources();
            let entries = r.disk_read_entries + r.memory_read_entries + r.write_entries;
            std::println!("rests at {rest}, eight assets, {name}: {entries} entries, {r:?}");
            // Three quarters of mainnet's limits, read on 27 December 2026.
            assert!(r.instructions < 300_000_000 && r.mem_bytes < 31_457_280);
            assert!(entries < 300 && r.disk_read_entries < 150 && r.write_entries < 150);
            assert!(r.disk_read_bytes < 150_000 && r.write_bytes < 99_072);
            assert!(r.contract_events_size_bytes < 12_288);
        };
        measure("done", &both, DONE);
        rounds(1, BAD);
        measure("refused", &both, refused(&t.w.ustry, Why::Abnormal));
        measure("collateral at a bad price", &bring, DONE);
        let (lender, ninth) = (&t.w.lender, &assets[8]);
        let loan = [(BORROW, ninth, 1)];
        assert_eq!(ask(lender, &loan), refused(ninth, Why::NoRule));
        assert_eq!(ask(lender, &[(SUPPLY_COLLATERAL, ninth, 1)]), DONE);
    }
}
