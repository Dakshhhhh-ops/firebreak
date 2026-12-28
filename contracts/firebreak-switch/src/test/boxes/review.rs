//! A review of the loan boxes, by somebody who didn't write them. A test that fails here
//! is a finding.

use super::*;
use firebreak_fixtures::{reserve_config, PoolBackstopData};

const FILL_BAD_DEBT: u32 = 7;
const FILL_INTEREST: u32 = 8;

/// The pool's insurance fund, with a token to pay with. Blend's code decides how much.
#[contract]
pub struct Insurance;

#[contractimpl]
impl Insurance {
    pub fn __constructor(e: Env, token: Address) {
        e.storage().instance().set(&symbol_short!("token"), &token);
    }

    pub fn backstop_token(e: Env) -> Address {
        e.storage().instance().get(&symbol_short!("token")).unwrap()
    }

    pub fn pool_data(e: Env, pool: Address) -> PoolBackstopData {
        firebreak_fixtures::Backstop::pool_data(e, pool)
    }

    pub fn draw(e: Env, pool: Address, amount: i128, to: Address) {
        pool.require_auth();
        let token = TokenClient::new(&e, &Self::backstop_token(e.clone()));
        token.transfer(&e.current_contract_address(), &to, &amount);
    }
}

/// The fund and its token. BLNT's fund is real in these tests, and its first part is XLM.
fn fund(t: &T) -> (Address, Address) {
    let e = &t.w.e;
    let fund: Address = e.as_contract(&t.w.pool.address, || {
        let at = Symbol::new(e, "Backstop");
        e.storage().instance().get(&at).unwrap()
    });
    if firebreak_fixtures::on_blnt() {
        return (fund, t.w.xlm.clone());
    }
    let token = e.register_stellar_asset_contract_v2(t.owner.clone());
    let token = token.address();
    e.register_at(&fund, Insurance, (token.clone(),));
    StellarAssetClient::new(e, &token).mint(&fund, &(1_000 * UNIT));
    (fund, token)
}

/// The purchase of a percentage of an auction of the fund.
fn buy(t: &T, kind: u32, fund: &Address, percent: i128) -> Vec<pool::Request> {
    let request = pool::Request {
        request_type: kind,
        address: fund.clone(),
        amount: percent,
    };
    vec![&t.w.e, request]
}

/// Who takes over a bad debt is paid by the insurance fund. The payment has to end up with
/// the user, at the latest with `collect`.
#[test]
fn the_payment_for_a_bad_debt_reaches_the_user() {
    let left = both().map(|t| {
        let (e, usdc, ustry, xlm) = (&t.w.e, &t.w.usdc, &t.w.ustry, &t.w.xlm);
        let (fund, token) = fund(&t);
        let user = Account::new(e, 3, &[usdc, ustry, xlm, &token], 10_000 * UNIT);
        let b = open(&t, &user.address);
        let own = t.requests(&[(SUPPLY_COLLATERAL, xlm, 500)]);
        b.submit(&own);
        let me = &user.address;
        assert_eq!(answer(t.door.try_submit(me, me, me, &own)), DONE);

        // USTRY really loses 95%, `t.user` is liquidated and half of the debt is left over.
        let low = ONE / 20;
        t.rounds(1, low, low);
        let debt = vec![e, usdc.clone()];
        let lot = vec![e, ustry.clone()];
        t.w.pool.new_auction(&0, &t.user.address, &debt, &lot, &100);
        t.rounds(5, low, low);
        let whole = [
            (FILL_LIQUIDATION, &t.user.address, 100),
            (REPAY, usdc, 60),
            (WITHDRAW_COLLATERAL, ustry, 2_000),
        ];
        assert_eq!(t.direct(&t.spare, &whole), Ok(()));
        t.w.pool
            .new_auction(&1, &fund, &debt, &vec![e, token.clone()], &100);
        e.ledger().with_mut(|l| l.sequence_number += 101);

        // Through the door it needs the box, like a loan.
        let beside = t
            .door
            .try_submit(me, me, me, &buy(&t, FILL_BAD_DEBT, &fund, 100));
        assert_eq!(answer(beside), NO_BOX);
        let had = t.w.balance(&user.address, &token);
        b.submit(&buy(&t, FILL_BAD_DEBT, &fund, 100));
        let p = look(&t, &b.address, &user.address).0;
        assert_eq!(p.liabilities.len(), 1);
        b.collect(&token);
        let to_the_user = t.w.balance(&user.address, &token) - had;
        let left = t.w.balance(&b.address, &token);
        std::println!(
            "bad debt, rest {}: {to_the_user} to the user, {left} in the box",
            t.rest
        );
        assert!(to_the_user + left > 0); // or this shows nothing
        left
    });
    assert_eq!(left, [0; 2]);
}

/// The fund's sale of the pool's interest costs nothing after 400 ledgers. What is sold has
/// to end up with the user, also straight from the box.
#[test]
fn the_interest_that_a_box_buys_reaches_the_user() {
    if firebreak_fixtures::on_blnt() {
        return; // its real fund wants more than this for a sale
    }
    let left = [ON_ICE, FROZEN].map(|rest| {
        let t = bare_at(rest);
        let (e, usdc, xlm) = (&t.w.e, &t.w.usdc, &t.w.xlm);
        let (fund, token) = fund(&t);
        let big = [(SUPPLY_COLLATERAL, xlm, 900_000), (BORROW, usdc, 400_000)];
        assert_eq!(t.direct(&t.spare, &big), Ok(()));
        t.hand_over();
        e.ledger().with_mut(|l| l.timestamp += 365 * 86_400);
        t.rounds(20, ONE, ONE);
        t.w.pool
            .new_auction(&2, &fund, &vec![e, token], &vec![e, usdc.clone()], &100);
        e.ledger().with_mut(|l| l.sequence_number += 402);

        let b = open(&t, &t.user.address);
        let had = t.w.balance(&t.user.address, usdc);
        b.submit_direct(&buy(&t, FILL_INTEREST, &fund, 100));
        b.collect(usdc);
        let to_the_user = t.w.balance(&t.user.address, usdc) - had;
        let left = t.w.balance(&b.address, usdc);
        std::println!("interest, rest {rest}: {to_the_user} to the user, {left} in the box");
        assert!(to_the_user + left > 0); // or this shows nothing
        left
    });
    assert_eq!(left, [0; 2]);
}

/// While the lock is open for a good loan, a token in the same request makes calls of its
/// own, and here everybody signs everything. Nothing but the request itself happens.
#[test]
fn a_token_inside_an_open_call_moves_nothing_else() {
    for rest in [ON_ICE, FROZEN] {
        let w = World::new();
        let e = w.e.clone();
        let sly = ForeignClient::new(&e, &e.register(Foreign, ()));
        let token = &sly.address;
        w.pool.queue_set_reserve(token, &reserve_config(3));
        e.ledger().with_mut(|l| l.timestamp += 8 * 86_400);
        w.pool.set_reserve(token);
        sly.aim(&Vec::new(&e));
        let owner = Address::generate(&e);
        let t = owned_by(w, owner, rest);
        t.rounds(20, ONE, ONE);
        t.hand_over();
        let b = loan(&t);

        let (user, spare) = (&t.user.address, &t.spare.address);
        let borrow = t.requests(&[(BORROW, &t.w.usdc, 10)]);
        let out = t.requests(&[(WITHDRAW_COLLATERAL, &t.w.ustry, 10)]);
        let mut calls = Vec::new(&e);
        let mut add = |on: &Address, func: &str, args: Vec<Val>| {
            calls.push_back((on.clone(), Symbol::new(&e, func), args, Vec::new(&e)));
        };
        for (from, who) in [(&b.address, spare), (user, user)] {
            for list in [&borrow, &out] {
                for on in [&t.w.pool.address, &t.door.address, &t.switch.address] {
                    add(on, "submit", (from, who, who, list).into_val(&e));
                }
            }
        }
        for list in [&borrow, &out] {
            add(&b.address, "submit", (list,).into_val(&e));
            add(&b.address, "submit_direct", (list,).into_val(&e));
        }
        add(&t.switch.address, "open_box", (user,).into_val(&e));
        add(&t.switch.address, "close", Vec::new(&e));
        add(&t.w.pool.address, "update_status", Vec::new(&e));
        sly.aim(&calls);

        let owes = |who: &Address| {
            let p = look(&t, who, who).0;
            (p.liabilities.get(0).unwrap_or(0), p.collateral.get(1))
        };
        let (theirs, ours) = (owes(user), owes(&b.address));
        let list = [(SUPPLY, token, 1), (BORROW, &t.w.usdc, 10)];
        e.mock_all_auths_allowing_non_root_auth();
        b.submit(&t.requests(&list));
        let runs = sly.runs();
        assert!(!runs.is_empty() && runs.iter().all(|worked| worked == 0));
        assert_eq!(owes(user), theirs);
        let now = owes(&b.address);
        assert!(now.0 > ours.0 && now.0 - ours.0 <= 10 * UNIT && now.1 == ours.1);
        assert_eq!(t.w.status(), rest);

        // Afterwards some of the same calls work, so they were aimed right. All of them in
        // one transaction are too much for the network, which doesn't matter here.
        e.cost_estimate().disable_resource_limits();
        sly.go();
        let last = sly.runs().last().unwrap();
        std::println!("rest {rest}: {last} calls work outside");
        assert!(last > 0);
        e.mock_all_auths();
    }
}

/// The user is a contract whose own code runs whenever it has to sign. At a good price,
/// with the lock open, it tries to borrow at its own address too.
#[test]
fn an_account_with_its_own_code_gets_no_loan_beside_the_box() {
    for t in both() {
        let (e, usdc, ustry, pool) = (&t.w.e, &t.w.usdc, &t.w.ustry, &t.w.pool.address);
        let sly = ForeignClient::new(e, &e.register(Foreign, ()));
        let me = &sly.address;
        StellarAssetClient::new(e, ustry).mint(me, &(3_000 * UNIT));
        sly.aim(&Vec::new(e));
        let b = open(&t, me);
        let bring = t.requests(&[(SUPPLY_COLLATERAL, ustry, 1_000)]);
        assert_eq!(answer(t.door.try_submit(me, me, me, &bring)), DONE);
        b.submit(&bring);

        let submit = symbol_short!("submit");
        let beside = t.requests(&[(BORROW, usdc, 5)]);
        let args: Vec<Val> = (me, me, me, &beside).into_val(e);
        let call = |on: &Address| (on.clone(), submit.clone(), args.clone(), Vec::new(e));
        sly.aim(&vec![e, call(pool), call(&t.door.address)]);

        let requests = t.requests(&[(BORROW, usdc, 10)]);
        let args: Vec<Val> = (&b.address, me, me, &requests).into_val(e);
        let own: Vec<Val> = (&requests,).into_val(e);
        let node = |contract, args: &Vec<Val>, inside| MockAuthInvoke {
            contract,
            fn_name: "submit",
            args: args.clone(),
            sub_invokes: inside,
        };
        let nonce = std::cell::Cell::new(0);
        let entry = |call: &MockAuthInvoke| {
            nonce.set(nonce.get() + 1);
            xdr::SorobanAuthorizationEntry {
                credentials: xdr::SorobanCredentials::Address(xdr::SorobanAddressCredentials {
                    address: me.into(),
                    nonce: nonce.get(),
                    signature_expiration_ledger: e.ledger().sequence() + 100,
                    signature: xdr::ScVal::Void,
                }),
                root_invocation: call.into(),
            }
        };
        let at_the_pool = [node(pool, &args, &[])];
        let at_the_door = [node(&t.door.address, &args, &at_the_pool)];
        let whole = [node(&b.address, &own, &at_the_door)];
        let halves = [node(&b.address, &own, &[]), at_the_door[0].clone()];
        let apart = [
            node(&b.address, &own, &[]),
            node(&t.door.address, &args, &[]),
            at_the_pool[0].clone(),
        ];
        for signed in [&whole[..], &halves[..], &apart[..]] {
            let entries: List<_> = signed.iter().map(&entry).collect();
            e.set_auths(&entries);
            let r = b.try_submit(&requests).is_ok();
            e.mock_all_auths();
            std::println!("rest {}, {} signatures: {r}", t.rest, signed.len());
            assert!(r || signed.len() > 1); // the honest way works
            assert_eq!(look(&t, me, me).0.liabilities.len(), 0);
            assert_eq!(t.w.status(), t.rest);
        }
        assert!(!sly.runs().is_empty() && sly.runs().iter().all(|worked| worked == 0));
        assert_eq!(look(&t, &b.address, me).0.liabilities.len(), 1);
    }
}
