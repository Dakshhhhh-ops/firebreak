//! Loans in boxes, on Blend's real pool code: `cargo test -p firebreak-switch -p
//! firebreak-door --features boxes,worst-price boxes`. The box is always the built file,
//! because the switch knows it by its hash. Its user signs for real.

use super::others::{Foreign, ForeignClient};
use super::*;
use proptest::{prelude::*, test_runner::TestRunner};
use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contractclient, symbol_short,
    testutils::storage::Instance as _,
    token::StellarAssetClient,
    xdr, TryIntoVal,
};
use std::cell::RefCell;
use thin_market_oracle::PriceData;

const CODE: &[u8] = include_bytes!("../../../firebreak-box/firebreak_box.wasm");
const BAD: i128 = ONE * 100;

#[contractclient(name = "BoxClient")]
#[allow(dead_code)] // only its client is used
trait LoanBox {
    fn submit(e: Env, requests: Vec<pool::Request>);
    fn submit_direct(e: Env, requests: Vec<pool::Request>);
    fn claim(e: Env, reserve_token_ids: Vec<u32>) -> i128;
    fn collect(e: Env, token: Address);
}

/// The box's own answers.
const REFUSED: Code = Err(Some(201));
const USE_THE_DOOR: Code = Err(Some(202));
/// The host stopped something below the box, without a contract's code.
const FAILED: Code = Err(None);
/// The door's answer with the feature `worst-price`.
const NOT_COVERED: Code = Err(Some(8));
/// Blend's own: the liquidation goes on.
const IN_AUCTION: Code = Err(Some(1212));
/// The switch's answer, through the door.
const NO_BOX: Answer = Err(Some(BoxError::NoBox as u32));

/// Which of the box's two functions.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Way {
    Through,
    Direct,
}
use Way::*;

mod crowd;
mod review;

/// Nobody signs for a new box.
fn open(t: &T, user: &Address) -> BoxClient<'static> {
    let e = &t.w.e;
    e.deployer().upload_contract_wasm(CODE);
    e.set_auths(&[]);
    let id = t.switch.open_box(user);
    e.mock_all_auths();
    assert_eq!(id, t.switch.box_of(user));
    BoxClient::new(e, &id)
}

fn ask(t: &T, b: &BoxClient, who: &Account, way: Way, list: &Requests) -> Code {
    let was = t.w.status();
    let r = call(t, b, who, way, list);
    if t.door.installed() {
        assert!([was, t.rest].contains(&t.w.status()));
    }
    r
}

fn call(t: &T, b: &BoxClient, who: &Account, way: Way, list: &Requests) -> Code {
    let (e, user) = (&t.w.e, &who.address);
    let requests = t.requests(list);
    let args: Vec<Val> = (&b.address, user, user, &requests).into_val(e);
    let path = [&t.door.address, &t.w.pool.address];
    let (func, path) = match way {
        Through => ("submit", &path[..]),
        Direct => ("submit_direct", &path[1..]),
    };
    t.tree(user, path, "submit", &args, list, |inside| {
        let root = MockAuthInvoke {
            contract: &b.address,
            fn_name: func,
            args: (&requests,).into_val(e),
            sub_invokes: std::slice::from_ref(inside),
        };
        e.set_auths(&[who.sign(e, &root)]);
    });
    let r = match way {
        Through => code(b.try_submit(&requests)),
        Direct => code(b.try_submit_direct(&requests)),
    };
    e.mock_all_auths();
    r
}

/// The position of `id`, and what the pool, `id` and `user` hold of every asset.
fn look(t: &T, id: &Address, user: &Address) -> (pool::Positions, List<i128>) {
    let pool = pool::Client::new(&t.w.e, &t.w.pool.address);
    let held = |who| t.assets().map(|asset| t.w.balance(who, asset));
    let all = [&t.w.pool.address, id, user].map(held);
    (pool.get_positions(id), all.concat())
}

/// `spare` owes 600 USDC in a box, against 1,000 USTRY.
fn loan(t: &T) -> BoxClient<'static> {
    let b = open(t, &t.spare.address);
    let start = [
        (SUPPLY_COLLATERAL, &t.w.ustry, 1_000),
        (BORROW, &t.w.usdc, 600),
    ];
    assert_eq!(ask(t, &b, &t.spare, Through, &start), Ok(()));
    b
}

/// More than anybody owes, and more than they have: Blend takes what there is.
fn leave(t: &T) -> [(u32, &Address, i128); 2] {
    [
        (REPAY, &t.w.usdc, 5_000),
        (WITHDRAW_COLLATERAL, &t.w.ustry, 5_000),
    ]
}

/// The case of docs/DOOR.md. `collateral_still_leaves_at_a_false_price` in limits.rs shows
/// the same request without a box: it works on both ways. The third pool runs the code of
/// Precept's pools.
#[test]
fn collateral_cant_leave_the_box_at_a_false_price() {
    for t in both().into_iter().chain([precept::setup_at(ON_ICE)]) {
        let b = loan(&t);
        let out = [(WITHDRAW_COLLATERAL, &t.w.ustry, 990)];
        let before = look(&t, &b.address, &t.spare.address);
        t.round(BAD);
        assert_eq!(ask(&t, &b, &t.spare, Through, &out), REFUSED);
        assert_eq!(ask(&t, &b, &t.spare, Direct, &out), USE_THE_DOOR);
        // Both sources, until the engine believes them: the worst-price rule in the door.
        t.rounds(10, BAD, BAD);
        assert_eq!(ask(&t, &b, &t.spare, Through, &out), NOT_COVERED);
        assert_eq!(ask(&t, &b, &t.spare, Direct, &out), USE_THE_DOOR);
        t.w.e
            .ledger()
            .with_mut(|l| (l.timestamp, l.sequence_number) = (l.timestamp + 7_200, 9_000));
        assert_ne!(ask(&t, &b, &t.spare, Through, &out), Ok(())); // no price at all
        assert_ne!(ask(&t, &b, &t.spare, Direct, &out), Ok(()));
        assert_eq!(look(&t, &b.address, &t.spare.address), before);
        assert_eq!(ask(&t, &b, &t.spare, Direct, &leave(&t)), Ok(()));
    }
}

/// Blend's own rule can make a pool on ice active again (docs/DOOR.md). The pool then
/// lends to anybody until somebody closes it, but a box still waits for the door.
#[test]
fn a_box_waits_for_the_door_when_blend_lifts_the_ice() {
    let t = setup();
    let b = loan(&t);
    for (queued, status) in [(80, 5), (0, 1)] {
        t.w.backstop.set_queued(&queued);
        assert_eq!(t.w.pool.update_status(), status);
    }
    t.round(BAD);
    let before = look(&t, &b.address, &t.spare.address);
    for list in [
        [(BORROW, &t.w.usdc, 5_000)],
        [(WITHDRAW_COLLATERAL, &t.w.ustry, 990)],
    ] {
        assert_eq!(ask(&t, &b, &t.spare, Direct, &list), USE_THE_DOOR);
        assert_eq!(ask(&t, &b, &t.spare, Through, &list), REFUSED);
    }
    assert_eq!(look(&t, &b.address, &t.spare.address), before);
    assert_eq!(t.direct(&t.user, &[(BORROW, &t.w.usdc, 1)]), Ok(()));
}

/// Every other request that could take something out, on both ways, at a false price.
#[test]
fn no_request_gets_around_the_box_at_a_false_price() {
    for t in both() {
        let (usdc, ustry, xlm) = (&t.w.usdc, &t.w.ustry, &t.w.xlm);
        let b = loan(&t);
        let out = (WITHDRAW_COLLATERAL, ustry, 900);
        t.round(BAD);
        let before = look(&t, &b.address, &t.spare.address);
        let lists: [&Requests; 9] = [
            &[(REPAY, usdc, 1), out],
            &[out, (REPAY, usdc, 599)],
            &[(SUPPLY_COLLATERAL, xlm, 1), out],
            &[(SUPPLY, xlm, 1), out, (WITHDRAW, xlm, 1)],
            &[out, (SUPPLY, ustry, 900)], // from collateral to a deposit that anybody can take
            &[(WITHDRAW_COLLATERAL, ustry, 1)],
            &[(BORROW, usdc, 1)],
            &[(BORROW, xlm, 1_000)],
            &[(SUPPLY_COLLATERAL, ustry, 1), (BORROW, usdc, 1)],
        ];
        for list in lists {
            for way in [Through, Direct] {
                assert_ne!(ask(&t, &b, &t.spare, way, list), Ok(()), "{way:?} {list:?}");
                assert_eq!(look(&t, &b.address, &t.spare.address), before);
            }
        }
    }
}

/// The user signs whatever the contracts below ask of them. Without the box's consent that
/// is worth nothing, at any price.
#[test]
fn only_the_box_itself_can_move_its_position() {
    for t in both() {
        let b = loan(&t);
        let (e, user, pool) = (&t.w.e, &t.spare.address, &t.w.pool.address);
        let list = [(WITHDRAW_COLLATERAL, &t.w.ustry, 1)];
        let requests = t.requests(&list);
        let args: Vec<Val> = (&b.address, user, user, &requests).into_val(e);
        for price in [ONE, BAD] {
            t.round(price);
            let before = look(&t, &b.address, user);
            for (path, func) in [
                (&[pool][..], "submit"),
                (&[pool][..], "submit_with_allowance"),
                (&[&t.door.address, pool][..], "submit"),
                (&[&t.switch.address, pool][..], "submit"),
            ] {
                t.sign(&t.spare, path, func, &args, &list);
                let func = Symbol::new(e, func);
                let r =
                    e.try_invoke_contract::<Val, soroban_sdk::Error>(path[0], &func, args.clone());
                assert!(r.is_err(), "{path:?}");
            }
            // Somebody else can't use the box, on any way.
            for way in [Through, Direct] {
                assert!(ask(&t, &b, &t.user, way, &leave(&t)).is_err());
            }
            e.set_auths(&[]);
            assert!(b.try_submit_direct(&requests).is_err());
            assert!(b.try_claim(&vec![e, 0]).is_err());
            e.mock_all_auths();
            assert_eq!(look(&t, &b.address, user), before);
        }
    }
}

/// Without a box, or with something that only looks like one, there is no new debt.
#[test]
fn a_loan_without_a_box_is_refused() {
    for t in both() {
        let (e, usdc, ustry) = (&t.w.e, &t.w.usdc, &t.w.ustry);
        let (bring, borrow) = ((SUPPLY_COLLATERAL, ustry, 1_000), (BORROW, usdc, 50));
        let real = open(&t, &t.spare.address);
        assert_eq!(t.through(&t.spare, &[bring, borrow]), NO_BOX);
        assert_eq!(t.through(&t.user, &[borrow]), NO_BOX); // who owes already, too
        assert_eq!(t.direct(&t.user, &[borrow]), NO_LOANS);
        // Without a debt everybody goes on at their own address, and also repays there.
        assert_eq!(t.through(&t.spare, &[bring]), DONE);
        let own = [(SUPPLY_COLLATERAL, ustry, 5), (REPAY, usdc, 5)];
        assert_eq!(t.through(&t.user, &own), DONE);
        assert_eq!(t.through(&t.user, &[(WITHDRAW_COLLATERAL, ustry, 5)]), DONE);
        // A flash loan that nobody repays. One that is repaid leaves nothing.
        t.approve(&t.spare);
        let receiver = &t.w.flash_receiver;
        assert_eq!(t.flash(&t.spare, receiver, 50, 0), (NO_LOANS, NO_BOX));
        assert_eq!(t.flash(&t.spare, receiver, 50, 51), (NO_LOANS, DONE));

        // The same code with the same arguments, but not from the switch.
        let args = (&t.spare.address, &t.w.pool.address, &t.switch.address);
        let copy = BoxClient::new(e, &e.register(CODE, args));
        assert_eq!(
            ask(&t, &copy, &t.spare, Through, &[bring, borrow]),
            NO_BOX.map(|_| ())
        );
        assert_eq!(ask(&t, &copy, &t.spare, Through, &[bring]), Ok(()));
        // A real box, but somebody else pays. Here everybody signs everything.
        let requests = t.requests(&[bring, borrow]);
        let (user, spare) = (&t.user.address, &t.spare.address);
        let r = t.door.try_submit(&real.address, user, user, &requests);
        assert_eq!(answer(r), NO_BOX);
        let r = t.door.try_submit(user, spare, spare, &requests);
        assert_eq!(answer(r), NO_BOX);
        assert_eq!(t.holds(&t.spare).0, 0);
        assert_eq!(ask(&t, &real, &t.spare, Through, &[bring, borrow]), Ok(()));
    }
}

/// Whoever owed something before the switch came still owes it at their own address. A
/// refused price now stops them at the door, but not straight at the pool.
#[test]
fn an_old_debt_is_in_no_box() {
    for t in both() {
        let out = |n| [(WITHDRAW_COLLATERAL, &t.w.ustry, n)];
        assert_eq!(t.through(&t.user, &out(10)), DONE);
        t.round(BAD);
        let bad = refused(&t.w.ustry, Why::Abnormal);
        assert_eq!(t.through(&t.user, &out(10)), bad);
        assert_eq!(t.direct(&t.user, &out(900)), Ok(()));
    }
}

/// From the first loan to the last repayment, and the way out in every kind of trouble.
#[test]
fn an_honest_loan_from_the_first_day_to_the_last() {
    for trouble in 0..6 {
        for t in both() {
            let (usdc, ustry) = (&t.w.usdc, &t.w.ustry);
            let user = &t.spare.address;
            let start = [usdc, ustry].map(|asset| t.w.balance(user, asset));
            let b = loan(&t);
            let good = |way, kind, asset, n| {
                assert_eq!(ask(&t, &b, &t.spare, way, &[(kind, asset, n)]), Ok(()));
            };
            good(Through, SUPPLY_COLLATERAL, ustry, 100);
            let straight = ask(&t, &b, &t.spare, Direct, &[(SUPPLY_COLLATERAL, ustry, 1)]);
            assert_eq!(straight.is_ok(), t.rest == ON_ICE); // as without a box
            good(Direct, REPAY, usdc, 100);
            good(Through, REPAY, usdc, 50);
            good(Through, WITHDRAW_COLLATERAL, ustry, 200);
            good(Through, BORROW, usdc, 50);
            good(Through, SUPPLY, ustry, 7); // a deposit that is no collateral
            match trouble {
                0 => {}
                1 => t.round(BAD),
                2 => t.rounds(1, BAD, BAD),
                3 => t.round(ONE / 7),
                4 => t.w.e.ledger().with_mut(|l| {
                    l.timestamp += 30 * 86_400; // no price for a month
                    l.sequence_number += 1_000;
                }),
                _ => t.w.backstop.set_queued(&80), // Blend won't open the pool, or put it on ice
            }
            good(Direct, REPAY, usdc, 10);
            good(Direct, WITHDRAW, ustry, 7);
            if trouble < 5 {
                good(Through, REPAY, usdc, 10);
                good(Through, SUPPLY_COLLATERAL, ustry, 10);
            }
            for way in if trouble < 5 {
                &[Direct, Through][..]
            } else {
                &[Direct]
            } {
                if *way == Through {
                    // Again in the same box, with a deposit of collateral and no debt.
                    good(Through, SUPPLY_COLLATERAL, ustry, 10);
                    good(Through, WITHDRAW_COLLATERAL, ustry, 5_000);
                } else {
                    assert_eq!(ask(&t, &b, &t.spare, *way, &leave(&t)), Ok(()));
                }
            }
            let (p, held) = look(&t, &b.address, user);
            assert_eq!((p.liabilities.len(), p.collateral.len()), (0, 0));
            assert_eq!(p.supply.len(), 0);
            assert_eq!(held[3..6], [0; 3]); // nothing stays in the box
            let end = [usdc, ustry].map(|asset| t.w.balance(user, asset));
            assert!(start[1] - end[1] < 10, "{start:?} {end:?}"); // rounding
            assert!(start[0] >= end[0] && start[0] - end[0] < 5 * UNIT); // interest
        }
    }
}

/// The owners take the lock off at a false price: the box is then like any address at any
/// Blend pool. A new lock lends to its own boxes, and lets everybody out of the old ones.
#[test]
fn a_box_outlives_its_lock() {
    for t in both() {
        let (usdc, ustry) = (&t.w.usdc, &t.w.ustry);
        let b = loan(&t);
        t.round(BAD);
        t.door.give_back(&t.owner);
        assert_eq!(ask(&t, &b, &t.spare, Through, &leave(&t)), FAILED);
        assert_eq!(
            ask(&t, &b, &t.spare, Direct, &[(WITHDRAW_COLLATERAL, ustry, 1)]),
            Ok(())
        );
        assert_eq!(ask(&t, &b, &t.spare, Direct, &[(BORROW, usdc, 1)]), Ok(()));

        let switch = deploy_switch(&t.w.e, &t.owner, &t.w.pool.address, t.rest);
        let door = deploy_door(&t.w.e, &t.owner, &switch.address, &t.engine.address);
        let t = T { switch, door, ..t };
        let ustry = &t.w.ustry;
        for asset in t.assets() {
            t.set_policy(asset);
            t.door.set_rule(asset, &CAP, &100);
        }
        t.hand_over();
        assert_ne!(t.switch.box_of(&t.spare.address), b.address);
        t.rounds(20, ONE, ONE);
        let requests = t.requests(&[(BORROW, &t.w.usdc, 1)]);
        let user = &t.spare.address;
        let r = t.door.try_submit(&b.address, user, user, &requests); // everybody signs
        assert_eq!(answer(r), NO_BOX);
        let part = [(WITHDRAW_COLLATERAL, ustry, 1)];
        assert_eq!(ask(&t, &b, &t.spare, Direct, &part), Ok(()));
        assert_eq!(ask(&t, &b, &t.spare, Direct, &leave(&t)), Ok(()));
        let p = look(&t, &b.address, user).0;
        assert_eq!((p.liabilities.len(), p.collateral.len()), (0, 0));
    }
}

/// The next door at the same switch serves the same boxes.
#[test]
fn a_box_finds_the_next_door() {
    for t in both() {
        let b = loan(&t);
        let next = deploy_door(&t.w.e, &t.owner, &t.switch.address, &t.engine.address);
        for asset in t.assets() {
            next.set_rule(asset, &CAP, &100);
        }
        t.door.give_back(&next.address);
        next.install();
        let t = T { door: next, ..t };
        let one = [(WITHDRAW_COLLATERAL, &t.w.ustry, 1)];
        assert_eq!(ask(&t, &b, &t.spare, Through, &one), Ok(()));
        t.round(BAD);
        assert_eq!(ask(&t, &b, &t.spare, Through, &one), REFUSED);
        assert_eq!(ask(&t, &b, &t.spare, Direct, &one), USE_THE_DOOR);
    }
}

/// Starts a liquidation of all that is in the box, and lets it run for 200 ledgers.
fn liquidate(t: &T, b: &BoxClient) {
    let e = &t.w.e;
    let (debt, collateral) = (vec![e, t.w.usdc.clone()], vec![e, t.w.ustry.clone()]);
    t.w.pool
        .new_auction(&0, &b.address, &debt, &collateral, &100);
    e.ledger().with_mut(|l| l.sequence_number += 201);
}

/// Liquidators work as before, straight at the pool. Through the door they need a box if
/// they keep the debt.
///
/// A LIMIT. Debt that somebody takes over in a liquidation is not in a box any more, so
/// its collateral can leave as today.
#[test]
fn a_box_is_liquidated_like_everybody() {
    for t in both() {
        let e = &t.w.e;
        let b = loan(&t);
        t.rounds(20, ONE / 7, ONE / 7); // USTRY falls for real, on both sources
        liquidate(&t, &b);
        let fill = |percent| (FILL_LIQUIDATION, &b.address, percent);
        let own = (SUPPLY_COLLATERAL, &t.w.xlm, 5_000);
        let tokens = [&t.w.usdc, &t.w.ustry, &t.w.xlm];
        let other = Account::new(e, 3, &tokens, 1_000_000 * UNIT);
        assert_eq!(t.through(&other, &[own]), DONE);
        assert_eq!(t.through(&other, &[fill(20)]), NO_BOX);
        let theirs = open(&t, &t.user.address);
        assert_eq!(ask(&t, &theirs, &t.user, Through, &[own]), Ok(()));
        assert_eq!(ask(&t, &theirs, &t.user, Direct, &[fill(20)]), USE_THE_DOOR);
        assert_eq!(ask(&t, &theirs, &t.user, Through, &[fill(20)]), Ok(()));
        assert_eq!(t.direct(&other, &[fill(100)]), Ok(()));
        let p = look(&t, &b.address, &t.spare.address).0;
        assert_eq!((p.liabilities.len(), p.collateral.len()), (0, 0));

        t.round(BAD);
        let out = [(WITHDRAW_COLLATERAL, &t.w.ustry, 100)];
        assert_eq!(ask(&t, &theirs, &t.user, Direct, &out), USE_THE_DOOR);
        assert!(t.holds(&other).0 > 0);
        assert_eq!(t.direct(&other, &out), Ok(()));
    }
}

/// A false low price starts a liquidation. The user ends it at that same price, by paying
/// back or adding collateral in the same request.
#[test]
fn the_user_can_end_a_liquidation_of_the_box() {
    for t in both() {
        for (kind, asset, n) in [
            (REPAY, &t.w.usdc, 550),
            (SUPPLY_COLLATERAL, &t.w.ustry, 9_000),
        ] {
            t.rounds(20, ONE, ONE);
            let b = if t.switch.box_of(&t.spare.address).exists() {
                BoxClient::new(&t.w.e, &t.switch.box_of(&t.spare.address))
            } else {
                loan(&t)
            };
            t.round(ONE / 7);
            liquidate(&t, &b);
            let bring = (kind, asset, n);
            let cancel = (DELETE_AUCTION, &b.address, 0);
            assert_eq!(ask(&t, &b, &t.spare, Direct, &[bring, cancel]), NO_LOANS);
            assert_eq!(ask(&t, &b, &t.spare, Through, &[bring]), IN_AUCTION);
            let out = (WITHDRAW_COLLATERAL, &t.w.ustry, 1);
            assert_eq!(
                ask(&t, &b, &t.spare, Through, &[bring, cancel, out]),
                REFUSED
            );
            assert_eq!(ask(&t, &b, &t.spare, Through, &[bring, cancel]), Ok(()));
            assert!(t.w.pool.try_get_auction(&0, &b.address).is_err());
            // Back to where it was, for the second way.
            t.rounds(20, ONE, ONE);
            if kind == REPAY {
                let again = [(BORROW, &t.w.usdc, 550)];
                assert_eq!(ask(&t, &b, &t.spare, Through, &again), Ok(()));
            }
        }
    }
}

/// Stands where the insurance fund is, hands out rewards and sells bad debt.
#[contract]
pub struct Fund;

#[contractimpl]
impl Fund {
    pub fn __constructor(e: Env, token: Address) {
        e.storage().instance().set(&symbol_short!("token"), &token);
    }

    pub fn backstop_token(e: Env) -> Address {
        e.storage().instance().get(&symbol_short!("token")).unwrap()
    }

    pub fn donate(_e: Env, from: Address, _pool: Address, _amount: i128) {
        from.require_auth();
    }

    pub fn draw(e: Env, pool: Address, amount: i128, to: Address) {
        pool.require_auth();
        let token = TokenClient::new(&e, &Self::backstop_token(e.clone()));
        token.transfer(&e.current_contract_address(), &to, &amount);
    }

    pub fn gulp_emissions(_e: Env, _pool: Address) -> i128 {
        700_000 * UNIT
    }

    pub fn pool_data(e: Env, pool: Address) -> firebreak_fixtures::PoolBackstopData {
        firebreak_fixtures::Backstop::pool_data(e, pool)
    }
}

/// The pool's rewards go to the user, at any price, also on what they owe. The user signs
/// for the box alone.
#[test]
fn rewards_reach_the_user() {
    for rest in [ON_ICE, FROZEN] {
        let w = World::new();
        let e = w.e.clone();
        let share = |res_index, res_type| firebreak_fixtures::pool::ReserveEmissionMetadata {
            res_index,
            res_type,
            share: 5_000_000,
        };
        // Debt in USDC, and collateral in USTRY.
        w.pool
            .set_emissions_config(&vec![&e, share(0, 0), share(1, 1)]);
        let owner = Address::generate(&e);
        let t = owned_by(w, owner, rest);
        t.hand_over();
        let b = loan(&t);
        // BLNT's pool runs with its real fund here, which has no rewards to give yet.
        let reward = (!firebreak_fixtures::on_blnt()).then(|| {
            let (pool, fund) = (&t.w.pool, &t.w.backstop.address);
            let reward: Address = e.as_contract(&pool.address, || {
                let at = Symbol::new(&e, "BLNDTkn");
                e.storage().instance().get(&at).unwrap()
            });
            e.register_at(fund, Fund, (reward.clone(),));
            StellarAssetClient::new(&e, &reward).mint(fund, &(700_000 * UNIT));
            let until = e.ledger().sequence() + 100_000;
            let token = TokenClient::new(&e, &reward);
            token.approve(fund, &pool.address, &(700_000 * UNIT), &until);
            pool.gulp_emissions();
            let tokens = [&t.w.usdc, &t.w.ustry, &t.w.xlm, &reward];
            Account::new(&e, 2, &tokens, 0); // `spare` may hold them now
            reward
        });
        t.round(BAD);
        let ids = vec![&e, 0u32, 3];
        let call = MockAuthInvoke {
            contract: &b.address,
            fn_name: "claim",
            args: (&ids,).into_val(&e),
            sub_invokes: &[],
        };
        let before = look(&t, &b.address, &t.spare.address).0;
        e.set_auths(&[t.spare.sign(&e, &call)]);
        let got = b.claim(&ids);
        e.mock_all_auths();
        assert_eq!(got > 0, reward.is_some());
        if let Some(reward) = reward {
            assert_eq!(t.w.balance(&t.spare.address, &reward), got);
            assert_eq!(t.w.balance(&b.address, &reward), 0);
        }
        assert_eq!(look(&t, &b.address, &t.spare.address).0, before);
    }
}

/// Puts [`Fund`] where Blend's insurance fund is, with enough of `token` to pay with.
fn stand_in(t: &T, token: &Address) {
    let (e, fund) = (&t.w.e, &t.w.backstop.address);
    e.register_at(fund, Fund, (token.clone(),));
    StellarAssetClient::new(e, token).mint(fund, &(1_000_000 * UNIT));
}

/// The pool earns `n` USDC of interest for its fund: the coins, and the entry in its books.
fn earn(t: &T, n: i128) {
    let (e, usdc, pool) = (&t.w.e, &t.w.usdc, &t.w.pool.address);
    StellarAssetClient::new(e, usdc).mint(pool, &(n * UNIT));
    e.as_contract(pool, || {
        let key = (Symbol::new(e, "ResData"), usdc.clone());
        let mut data: pool::ReserveData = e.storage().persistent().get(&key).unwrap();
        data.backstop_credit += n * UNIT;
        e.storage().persistent().set(&key, &data);
    });
}

/// `who` signs, with their own key, that `b` hands them all of `token`, and `inside`.
fn collect(b: &BoxClient, who: &Account, token: &Address, inside: &[MockAuthInvoke]) -> Code {
    let e = &b.env;
    let call = MockAuthInvoke {
        contract: &b.address,
        fn_name: "collect",
        args: (token,).into_val(e),
        sub_invokes: inside,
    };
    e.set_auths(&[who.sign(e, &call)]);
    let r = code(b.try_collect(token));
    e.mock_all_auths();
    r
}

/// Blend pays the buyer of a bad debt, or of the pool's interest, at the address that holds
/// the position. That is the box, and it hands the tokens to its user and to nobody else.
#[test]
fn what_lands_in_the_box_reaches_the_user() {
    for t in both() {
        let (e, user) = (&t.w.e, &t.spare.address);
        let (usdc, ustry, xlm) = (&t.w.usdc, &t.w.ustry, &t.w.xlm);
        let pool = pool::Client::new(e, &t.w.pool.address);
        let fund = &ways::fund(&t);
        if *fund == t.w.backstop.address {
            stand_in(&t, xlm); // BLNT's pool has its real fund here
        }
        let b = open(&t, user);
        let own = [(SUPPLY_COLLATERAL, xlm, 500)];
        assert_eq!(ask(&t, &b, &t.spare, Through, &own), Ok(()));
        let sell = |kind, whose: &Address, bid: &Address, lot: &Address, ledgers| {
            let (bid, lot) = (vec![e, bid.clone()], vec![e, lot.clone()]);
            pool.new_auction(&kind, whose, &bid, &lot, &100);
            e.ledger().with_mut(|l| l.sequence_number += ledgers);
        };
        let in_the_box = |token: &Address| t.w.balance(&b.address, token);
        let hand_out = |token: &Address| {
            let (n, had) = (in_the_box(token), t.w.balance(user, token));
            assert!(n > 0);
            let position = pool.get_positions(&b.address);
            assert!(collect(&b, &t.user, token, &[]).is_err()); // somebody else
            assert_eq!((in_the_box(token), t.w.balance(user, token)), (n, had));
            assert_eq!(collect(&b, &t.spare, token, &[]), Ok(()));
            assert_eq!((in_the_box(token), t.w.balance(user, token)), (0, had + n));
            assert_eq!(pool.get_positions(&b.address), position);
        };

        // USTRY falls for real. What nobody pays back becomes a debt of the fund.
        t.rounds(20, ONE / 20, ONE / 20);
        sell(0, &t.user.address, usdc, ustry, 301);
        let whole = [
            (FILL_LIQUIDATION, &t.user.address, 100),
            (REPAY, usdc, 100),
            (WITHDRAW_COLLATERAL, ustry, 2_000),
        ];
        let other = Account::new(e, 3, &[usdc, ustry, xlm], 1_000 * UNIT);
        assert_eq!(t.direct(&other, &whole), Ok(()));
        sell(1, fund, usdc, xlm, 101);
        let buy = [(FILL_LIQUIDATION + 1, fund, 40)];
        assert_eq!(ask(&t, &b, &t.spare, Direct, &buy), USE_THE_DOOR);
        assert_eq!(ask(&t, &b, &t.spare, Through, &buy), Ok(()));
        t.round(BAD);
        hand_out(xlm);
        assert_eq!(pool.get_positions(&b.address).liabilities.len(), 1);

        // The pool's interest. The box pays the fund nothing, so it waits until it is free.
        t.rounds(20, ONE, ONE);
        earn(&t, 1_000);
        let (bid, lot) = (vec![e, xlm.clone()], vec![e, usdc.clone()]);
        let sold = pool.new_auction(&2, fund, &bid, &lot, &100).lot;
        let sold = sold.get(usdc.clone()).unwrap();
        assert!(sold > 200 * UNIT);
        e.ledger().with_mut(|l| l.sequence_number += 301);
        let buy = [(FILL_LIQUIDATION + 2, fund, 100)];
        assert!(ask(&t, &b, &t.spare, Through, &buy).is_err());
        e.ledger().with_mut(|l| l.sequence_number += 100);
        assert_eq!(ask(&t, &b, &t.spare, Through, &buy), Ok(()));
        assert_eq!(in_the_box(usdc), sold);
        hand_out(usdc);

        // And what somebody sends.
        TokenClient::new(e, ustry).transfer(&t.user.address, &b.address, &(7 * UNIT));
        hand_out(ustry);
    }
}

/// `collect` calls whatever the user names. A made-up token gets nothing from the box: it
/// tries to take the collateral at the pool, and what the box really holds.
#[test]
fn a_made_up_token_gets_nothing_from_the_box() {
    for t in both() {
        let (e, user, ustry) = (&t.w.e, &t.spare.address, &t.w.ustry);
        let (b, pool) = (loan(&t), &t.w.pool.address);
        TokenClient::new(e, ustry).transfer(&t.user.address, &b.address, &UNIT);
        t.round(BAD);
        let sly = SlyClient::new(e, &e.register(Sly, ()));
        let requests = t.requests(&[(WITHDRAW_COLLATERAL, ustry, 990)]);
        let take: Vec<Val> = (&b.address, user, user, &requests).into_val(e);
        let steal = |from| -> Vec<Val> { (from, &t.user.address, UNIT).into_val(e) };
        let list = [
            (pool, "submit", take, 0),
            (ustry, "transfer", steal(&b.address), 0),
            (ustry, "transfer", steal(user), UNIT), // the user's own, as at any address
        ];
        for (at, func, args, lost) in list {
            let (p, mut held) = look(&t, &b.address, user);
            sly.aim(at, &Symbol::new(e, func), &args);
            let inside = MockAuthInvoke {
                contract: at,
                fn_name: func,
                args,
                sub_invokes: &[],
            };
            // The user signs that too, and the made-up token goes on when it fails.
            held[7] -= lost; // USTRY at the user's address
            assert_eq!(collect(&b, &t.spare, &sly.address, &[inside]), Ok(()));
            assert_eq!(look(&t, &b.address, user), (p, held));
        }
    }
}

/// Two people never meet in a box, and nobody can open one that isn't its user's.
#[test]
fn everybody_has_one_box_of_their_own() {
    let t = setup();
    let b = loan(&t);
    let other = open(&t, &t.user.address);
    assert_ne!(b.address, other.address);
    assert!(t.switch.try_open_box(&t.spare.address).is_err()); // there is one already
    let before = look(&t, &b.address, &t.spare.address).0;
    let start = [
        (SUPPLY_COLLATERAL, &t.w.ustry, 100),
        (BORROW, &t.w.usdc, 50),
    ];
    assert_eq!(ask(&t, &other, &t.user, Through, &start), Ok(()));
    assert_eq!(ask(&t, &other, &t.user, Direct, &leave(&t)), Ok(()));
    assert_eq!(look(&t, &b.address, &t.spare.address).0, before);
    // Used every 30 days it never expires, and after that anybody can bring it back.
    let e = &t.w.e;
    let left = || e.as_contract(&b.address, || e.storage().instance().get_ttl());
    let wait = left() - 20 * DAY;
    e.ledger().with_mut(|l| l.sequence_number += wait);
    let pay = [(REPAY, &t.w.usdc, 1)];
    assert_eq!(ask(&t, &b, &t.spare, Direct, &pay), Ok(()));
    assert_eq!(left(), TTL_BUMP);
}

/// What `who`, a contract, allows deeper down: these calls inside each other, with the
/// same arguments, and the transfers inside the last one.
fn allows(
    t: &T,
    path: &[&Address],
    args: &Vec<Val>,
    pays: &[(&Address, i128)],
    who: &Address,
) -> Vec<InvokerContractAuthEntry> {
    let e = &t.w.e;
    let entry = |contract: &Address, func: &str, args: Vec<Val>, sub_invocations| {
        let context = ContractContext {
            contract: contract.clone(),
            fn_name: Symbol::new(e, func),
            args,
        };
        InvokerContractAuthEntry::Contract(SubContractInvocation {
            context,
            sub_invocations,
        })
    };
    let mut inside = Vec::new(e);
    for (token, n) in pays {
        let args = (who, &t.w.pool.address, n * UNIT).into_val(e);
        inside.push_back(entry(token, "transfer", args, Vec::new(e)));
    }
    for contract in path.iter().rev() {
        inside = vec![e, entry(contract, "submit", args.clone(), inside)];
    }
    inside
}

/// A team's treasury or a wallet contract has a box like everybody.
#[test]
fn a_contract_can_be_the_user() {
    for t in both() {
        let (e, usdc, ustry) = (&t.w.e, &t.w.usdc, &t.w.ustry);
        let team = ForeignClient::new(e, &e.register(Foreign, ()));
        let me = &team.address;
        for asset in [usdc, ustry] {
            StellarAssetClient::new(e, asset).mint(me, &(10_000 * UNIT));
        }
        let b = open(&t, me);
        let (door, pool) = (&t.door.address, &t.w.pool.address);
        let go = |way, list: &Requests, pays: &[(&Address, i128)]| {
            let requests = t.requests(list);
            let args: Vec<Val> = (&b.address, me, me, &requests).into_val(e);
            let (func, path) = match way {
                Through => ("submit", &[door, pool][..]),
                Direct => ("submit_direct", &[pool][..]),
            };
            let deeper = allows(&t, path, &args, pays, me);
            let call = (
                b.address.clone(),
                Symbol::new(e, func),
                (&requests,).into_val(e),
                deeper,
            );
            team.aim(&vec![e, call]);
            e.set_auths(&[]);
            team.go();
            e.mock_all_auths();
            team.runs() == vec![e, 1]
        };
        let start = [(SUPPLY_COLLATERAL, ustry, 1_000), (BORROW, usdc, 600)];
        assert!(go(Through, &start, &[(ustry, 1_000)]));
        assert_eq!(t.w.balance(me, usdc), 10_600 * UNIT);
        t.round(BAD);
        let before = look(&t, &b.address, me);
        let out = [(WITHDRAW_COLLATERAL, ustry, 990)];
        assert!(!go(Through, &out, &[]) && !go(Direct, &out, &[]));
        assert_eq!(look(&t, &b.address, me), before);
        assert!(go(Direct, &leave(&t), &[(usdc, 5_000)]));
        let p = look(&t, &b.address, me).0;
        assert_eq!((p.liabilities.len(), p.collateral.len()), (0, 0));
    }
}

/// A second price source, or a token, that makes one call whenever somebody asks it for a
/// price or a transfer.
#[contract]
pub struct Sly;

#[contractimpl]
impl Sly {
    pub fn aim(e: Env, to: Address, func: Symbol, args: Vec<Val>) {
        let at = symbol_short!("aim");
        e.storage().instance().set(&at, &(to, func, args));
    }

    pub fn set_price(_e: Env, _asset: FeedAsset, _price: i128, _timestamp: u64) {}

    pub fn decimals(_e: Env) -> u32 {
        14
    }

    pub fn balance(_e: Env, _id: Address) -> i128 {
        1
    }

    pub fn transfer(e: Env, _from: Address, _to: Address, _amount: i128) {
        strike(&e);
    }

    pub fn lastprice(e: Env, _asset: FeedAsset) -> Option<PriceData> {
        strike(&e);
        let timestamp = e.ledger().timestamp();
        Some(PriceData {
            price: ONE,
            timestamp,
        })
    }
}

fn strike(e: &Env) {
    let aim: Option<(Address, Symbol, Vec<Val>)> =
        e.storage().instance().get(&symbol_short!("aim"));
    if let Some((to, func, args)) = aim {
        let _ = e.try_invoke_contract::<Val, soroban_sdk::Error>(&to, &func, args);
    }
}

/// While the door asks for prices, the box's consent is there for anybody further down. A
/// price source uses it to send the user's own request to the pool before the price is
/// judged. The door says "refused", and the box undoes everything. The first half shows
/// that the trick works where there is no box.
#[test]
fn nobody_can_use_the_boxs_consent_before_the_door_does() {
    for t in both() {
        let e = &t.w.e;
        let b = loan(&t);
        let sly = SlyClient::new(e, &e.register(Sly, ()));
        let second = ThinMarketOracleClient::new(e, &sly.address);
        let t = T { second, ..t };
        let (e, ustry) = (&t.w.e, &t.w.ustry);
        for asset in t.assets() {
            t.set_policy(asset);
        }
        t.round(BAD);
        let out = [(WITHDRAW_COLLATERAL, ustry, 800)];
        let requests = t.requests(&out);
        let aim = |from: &Address, user: &Address| {
            let args = (from, user, user, &requests).into_val(e);
            sly.aim(&t.w.pool.address, &symbol_short!("submit"), &args);
        };
        let held = t.holds(&t.user).1;
        aim(&t.user.address, &t.user.address);
        assert_eq!(t.through(&t.user, &out), refused(ustry, Why::Abnormal));
        assert!(t.holds(&t.user).1 < held);

        let before = look(&t, &b.address, &t.spare.address);
        aim(&b.address, &t.spare.address);
        assert_eq!(ask(&t, &b, &t.spare, Through, &out), REFUSED);
        assert_eq!(look(&t, &b.address, &t.spare.address), before);
        t.rounds(20, ONE, ONE); // and at a good price the door finds the consent gone
        assert_eq!(
            ask(&t, &b, &t.spare, Through, &[(BORROW, &t.w.usdc, 1)]),
            Ok(())
        );
        let small = [(WITHDRAW_COLLATERAL, ustry, 1)];
        let args = (
            &b.address,
            &t.spare.address,
            &t.spare.address,
            &t.requests(&small),
        );
        let submit = symbol_short!("submit");
        sly.aim(&t.w.pool.address, &submit, &args.into_val(e));
        let before = look(&t, &b.address, &t.spare.address);
        assert_eq!(ask(&t, &b, &t.spare, Through, &small), FAILED);
        assert_eq!(look(&t, &b.address, &t.spare.address), before);
    }
}

/// A user whose account is a contract runs its own code when it is asked to sign. Whatever
/// it signs apart from each other, nothing leaves the box.
#[test]
fn an_account_with_its_own_code_gets_nothing_out() {
    for t in both() {
        let (e, pool, ustry) = (&t.w.e, &t.w.pool.address, &t.w.ustry);
        let sly = ForeignClient::new(e, &e.register(Foreign, ()));
        let me = &sly.address;
        StellarAssetClient::new(e, ustry).mint(me, &(1_000 * UNIT));
        sly.aim(&Vec::new(e));
        let b = open(&t, me);
        let start = [(SUPPLY_COLLATERAL, ustry, 1_000), (BORROW, &t.w.usdc, 600)];
        b.submit(&t.requests(&start));
        t.round(BAD);
        let before = look(&t, &b.address, me);

        let requests = t.requests(&[(WITHDRAW_COLLATERAL, ustry, 990)]);
        let args: Vec<Val> = (&b.address, me, me, &requests).into_val(e);
        let submit = symbol_short!("submit");
        let own: Vec<Val> = (&requests,).into_val(e);
        let direct = Symbol::new(e, "submit_direct");
        sly.aim(&vec![
            e,
            (pool.clone(), submit.clone(), args.clone(), Vec::new(e)),
            (b.address.clone(), direct, own.clone(), Vec::new(e)),
        ]);
        let mut nonce = 0;
        let mut entry = |contract: &Address, args: &Vec<Val>, sub_invokes: &[MockAuthInvoke]| {
            nonce += 1;
            let call = MockAuthInvoke {
                contract,
                fn_name: "submit",
                args: args.clone(),
                sub_invokes,
            };
            xdr::SorobanAuthorizationEntry {
                credentials: xdr::SorobanCredentials::Address(xdr::SorobanAddressCredentials {
                    address: me.into(),
                    nonce,
                    signature_expiration_ledger: e.ledger().sequence() + 100,
                    signature: xdr::ScVal::Void,
                }),
                root_invocation: (&call).into(),
            }
        };
        let at_the_pool = MockAuthInvoke {
            contract: pool,
            fn_name: "submit",
            args: args.clone(),
            sub_invokes: &[],
        };
        let at_the_door = MockAuthInvoke {
            contract: &t.door.address,
            fn_name: "submit",
            args: args.clone(),
            sub_invokes: std::slice::from_ref(&at_the_pool),
        };
        let apart = [
            entry(&b.address, &own, &[]),
            entry(&t.door.address, &args, &[]),
            entry(pool, &args, &[]),
        ];
        let halves = [
            entry(&b.address, &own, &[]),
            entry(&t.door.address, &args, std::slice::from_ref(&at_the_pool)),
        ];
        let whole = [entry(&b.address, &own, std::slice::from_ref(&at_the_door))];
        for signed in [&apart[..], &halves[..], &whole[..]] {
            e.set_auths(signed);
            assert!(b.try_submit(&requests).is_err());
            // The account calls the box itself, and signs only what comes after.
            e.set_auths(&signed[signed.len() - 1..]);
            sly.go();
            e.mock_all_auths();
            assert_eq!(look(&t, &b.address, me), before);
        }
    }
}

/// The request of `the_whole_transaction_fits_with_room_to_spare` in loans.rs, from a box.
/// The figures mean something only on the built files.
#[test]
fn a_call_from_a_box_fits_into_a_transaction() {
    for t in both() {
        let w = &t.w;
        let b = loan(&t);
        let measure = |name: &str, way, list: &Requests, want: Code| {
            w.e.cost_estimate().budget().reset_unlimited();
            assert_eq!(call(&t, &b, &t.spare, way, list), want, "{name}");
            let r = w.e.cost_estimate().resources();
            let fee = w.e.cost_estimate().fee().total;
            std::println!("box at {}, {name}: {r:?}, about {fee} stroops", t.rest);
            // Three quarters of mainnet's limits, read on 27 December 2026.
            let entries = r.disk_read_entries + r.memory_read_entries + r.write_entries;
            assert!(r.instructions < 300_000_000 && r.mem_bytes < 31_457_280);
            assert!(entries < 300 && r.disk_read_entries < 150 && r.write_entries < 150);
            assert!(r.disk_read_bytes < 150_000 && r.write_bytes < 99_072);
            assert!(r.contract_events_size_bytes < 12_288);
        };
        w.e.cost_estimate().budget().reset_unlimited();
        t.switch.open_box(&t.user.address);
        let (r, fee) = (w.e.cost_estimate().resources(), w.e.cost_estimate().fee());
        std::println!("a new box: {r:?}, about {} stroops", fee.total);
        let bring = (SUPPLY_COLLATERAL, &w.xlm, 20);
        let list = [
            bring,
            (BORROW, &w.usdc, 1),
            (BORROW, &w.xlm, 1),
            (WITHDRAW_COLLATERAL, &w.ustry, 1),
        ];
        measure("done", Through, &list, Ok(()));
        let pay = [(REPAY, &w.usdc, 1)];
        measure("repaid through the door", Through, &pay, Ok(()));
        measure("repaid straight", Direct, &pay, Ok(()));
        t.round(ONE * 2);
        measure("refused", Through, &list, REFUSED);
    }
}

/// The deployed switch, which lends without a box, below the same door.
fn without_boxes() -> T {
    const DEPLOYED: &[u8] = include_bytes!("../../../../deployments/wasm/firebreak_switch.wasm");
    let mut t = bare();
    let e = &t.w.e.clone();
    let id = e.register(DEPLOYED, (&t.owner, &t.w.pool.address, t.rest));
    t.switch = SwitchClient::new(e, &id);
    t.door = deploy_door(e, &t.owner, &id, &t.engine.address);
    for asset in t.assets() {
        t.set_policy(asset);
        t.door.set_rule(asset, &CAP, &100);
    }
    t.hand_over();
    t
}

/// Bytes of memory for one request about three assets: at the pool alone, through the lock
/// without a box, and from a box. First on the test's ledger, which charges every call for
/// all entries that it touched since it began, and which touched `others` more, then on a new
/// one with the same entries: the network charges only for what the call itself touches.
/// Each feed keeps `prices` of each asset.
fn memory(prices: u32, others: u32) -> [[i64; 2]; 3] {
    let worlds = [(bare(), false), (without_boxes(), false), (setup(), true)];
    worlds.map(|(t, boxed)| {
        let (w, e) = (&t.w, &t.w.e);
        e.cost_estimate().disable_resource_limits();
        let b = boxed.then(|| open(&t, &t.spare.address));
        let done = |list: &Requests| match &b {
            Some(b) => assert_eq!(call(&t, b, &t.spare, Through, list), Ok(())),
            None if t.door.installed() => assert_eq!(t.through(&t.spare, list), DONE),
            None => assert_eq!(t.direct(&t.spare, list), Ok(())),
        };
        let lent = [(SUPPLY, &w.xlm, 2_000)];
        assert_eq!(t.direct(&t.user, &lent), Ok(()));
        done(&[
            (SUPPLY_COLLATERAL, &w.ustry, 1_000),
            (SUPPLY_COLLATERAL, &w.xlm, 13),
            (SUPPLY, &w.ustry, 26),
        ]);
        done(&[(BORROW, &w.usdc, 350), (BORROW, &w.ustry, 25)]);
        t.rounds(64, ONE, ONE);
        for (feed, asset) in [&w.feed, &t.second]
            .iter()
            .flat_map(|f| t.assets().map(|a| (f, a)))
        {
            e.as_contract(&feed.address, || {
                let key = (Symbol::new(e, "Hist"), FeedAsset::Stellar(asset.clone()));
                let all: Vec<PriceData> = e.storage().persistent().get(&key).unwrap();
                assert_eq!(all.len(), 64);
                e.storage().persistent().set(&key, &all.slice(..prices));
            });
        }
        for _ in 0..others {
            StellarAssetClient::new(e, &w.usdc).mint(&Address::generate(e), &1);
        }
        let list = [
            (WITHDRAW_COLLATERAL, &w.ustry, 26),
            (BORROW, &w.xlm, 75),
            (WITHDRAW_COLLATERAL, &w.xlm, 25),
        ];
        let (me, requests) = (&t.spare.address, t.requests(&list));
        let all: Vec<Val> = (me, me, me, &requests).into_val(e);
        let (at, args): (&Address, Vec<Val>) = match &b {
            Some(b) => (&b.address, (&requests,).into_val(e)),
            None if t.door.installed() => (&t.door.address, all),
            None => (&w.pool.address, all),
        };
        // Entries hold no native code: not the source's, and not the test's backstop on Blend.
        let files = wasm("firebreak_door").is_some() && firebreak_fixtures::on_blnt();
        let fresh = if files {
            on_a_new_ledger(e, at, &args)
        } else {
            0
        };
        e.cost_estimate().budget().reset_unlimited();
        done(&list);
        [e.cost_estimate().resources().mem_bytes, fresh]
    })
}

/// The same `submit` on an empty test ledger in front of the entries of this one.
fn on_a_new_ledger(e: &Env, at: &Address, args: &Vec<Val>) -> i64 {
    let mut new = Env::from_ledger_snapshot(e.to_ledger_snapshot());
    new.set_config(soroban_sdk::testutils::EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    new.mock_all_auths();
    new.cost_estimate().budget().reset_unlimited();
    let at: Address = xdr::ScAddress::from(at).try_into_val(&new).unwrap();
    let args: xdr::ScVal = args.into();
    let args: Vec<Val> = args.try_into_val(&new).unwrap();
    new.invoke_contract::<Val>(&at, &Symbol::new(&new, "submit"), args);
    new.cost_estimate().resources().mem_bytes
}

/// The request that went over the network's 41,943,040 bytes in the crowd, on BLNT's code.
/// The figures mean something only on the built files.
#[test]
fn what_the_memory_goes_to() {
    for (prices, others) in [(20, 0), (40, 0), (64, 0), (64, 1_100)] {
        let used = memory(prices, others);
        for (i, ledger) in ["this ledger", "a new one"].iter().enumerate() {
            let [pool, lock, boxed] = used.map(|u| u[i]);
            let own = boxed - lock;
            std::println!(
                "memory, {prices} prices, {others} more, {ledger}: pool {pool}, lock {lock}, box {boxed}, the box itself {own}"
            );
        }
    }
}

#[derive(Clone, Debug)]
enum Op {
    /// `list` picks request kinds, assets (0 to 2) and whole tokens.
    Ask(bool, List<(u32, usize, i128)>),
    /// Rounds with USTRY at these percentages of its price, feed and second source.
    Rounds(u32, i128, i128),
    Wait(u64),
}

fn ops() -> impl Strategy<Value = Op> {
    let kind = prop::sample::select(std::vec![0, 1, 2, 2, 3, 3, 3, 4, 4, 5, 5]);
    let list = prop::collection::vec((kind, 0..3usize, 1..500i128), 1..4);
    let percent = || prop::sample::select(std::vec![14, 95, 100, 100, 100, 103, 200, 10_000]);
    prop_oneof![
        12 => (any::<bool>(), list).prop_map(|(door, list)| Op::Ask(door, list)),
        3 => (1..12u32, percent(), percent()).prop_map(|(n, a, b)| Op::Rounds(n, a, b)),
        3 => (1..12u32).prop_map(|n| Op::Rounds(n, 100, 100)),
        1 => (1..5_000u64).prop_map(Op::Wait),
    ]
}

/// Straight from the box to the pool nothing that covers a debt leaves and no debt comes,
/// at any price. Through the door only at a good one. And in the end the user gets
/// everything out without the door, whatever the price is. More with PROPTEST_CASES=<n>.
#[test]
fn random_calls_take_nothing_that_covers_a_debt() {
    let cases = std::env::var("PROPTEST_CASES").map_or(48, |n| n.parse().unwrap());
    let seen = RefCell::new([0; 4]);
    let mut runner = TestRunner::new(ProptestConfig {
        cases,
        ..ProptestConfig::default()
    });
    let rest = prop::sample::select(std::vec![ON_ICE, FROZEN]);
    let calls = prop::collection::vec(ops(), 1..30);
    let result = runner.run(&(rest, calls), |(rest, ops)| {
        let t = setup_at(rest);
        let (e, b) = (&t.w.e, open(&t, &t.spare.address));
        let position = || look(&t, &b.address, &t.spare.address).0;
        for op in ops {
            let (door, list) = match op {
                Op::Ask(door, list) => (door, list),
                Op::Rounds(n, a, b) => {
                    t.rounds(n, ONE * a / 100, ONE * b / 100);
                    continue;
                }
                Op::Wait(secs) => {
                    e.ledger().with_mut(|l| l.timestamp += secs);
                    continue;
                }
            };
            let before = position();
            // The judge's own opinion of USTRY, kept apart from the contract's.
            let ustry = t.engine.check(&t.switch.address, &t.w.ustry);
            let normal = ustry.reason == 0 && ustry.refs_used == 1;
            let kinds: List<_> = list.iter().map(|(kind, _, _)| *kind).collect();
            let list: List<_> = list
                .iter()
                .map(|(kind, asset, n)| (*kind, t.assets()[*asset], *n))
                .collect();
            let way = if door { Through } else { Direct };
            let r = ask(&t, &b, &t.spare, way, &list);
            let after = position();
            if r.is_err() {
                prop_assert_eq!(&after, &before);
            }
            // What only brings something is never refused for a price or sent elsewhere.
            // The door itself asks for a price before a deposit leaves, the box doesn't.
            let brings = kinds.iter().all(|kind| [0, 2, 5].contains(kind));
            let harmless = kinds.iter().all(|kind| [0, 1, 2, 5].contains(kind));
            prop_assert!(!(brings && r == REFUSED || harmless && r == USE_THE_DOOR));
            seen.borrow_mut()[if r.is_ok() { way as usize } else { 2 }] += 1;
            let touches = [&before, &after]
                .iter()
                .any(|p| p.collateral.contains_key(1) || p.liabilities.contains_key(1));
            if after.liabilities.is_empty() || door && (normal || !touches) {
                continue;
            }
            for i in 0..3 {
                let of = |m: &soroban_sdk::Map<u32, i128>| m.get(i).unwrap_or(0);
                prop_assert!(
                    of(&after.liabilities) <= of(&before.liabilities),
                    "{kinds:?}"
                );
                prop_assert!(of(&after.collateral) >= of(&before.collateral), "{kinds:?}");
            }
        }
        let p = position();
        let mut all = List::new();
        let kinds = [
            (REPAY, p.liabilities),
            (WITHDRAW_COLLATERAL, p.collateral),
            (WITHDRAW, p.supply),
        ];
        for (kind, held) in kinds {
            all.extend(
                held.keys()
                    .iter()
                    .map(|i| (kind, t.assets()[i as usize], 20_000)),
            );
        }
        if !all.is_empty() {
            prop_assert_eq!(ask(&t, &b, &t.spare, Direct, &all), Ok(()));
            seen.borrow_mut()[3] += 1;
        }
        let p = position();
        prop_assert!(p.liabilities.is_empty() && p.collateral.is_empty() && p.supply.is_empty());
        Ok(())
    });
    result.unwrap_or_else(|e| panic!("{e}"));
    let [door, direct, failed, left] = seen.into_inner();
    std::println!("{door} through the door, {direct} straight, {failed} failed, {left} left");
    assert!(door > 0 && direct > 0 && failed > 0 && left > 0); // or this shows nothing
}
