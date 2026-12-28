//! Every way to a new loan that the pool's own code offers, and every other function
//! it has.

use super::{loans::Shrugs, loans::ShrugsClient, *};

type Way<'a> = (&'a Account, &'a str, List<(u32, &'a Address, i128)>);

/// All three functions that can create debt, each for somebody who owes already and
/// for somebody new who brings collateral, and with a part of it paid back at once.
fn ways(t: &T) -> List<Way<'_>> {
    let (usdc, ustry) = (&t.w.usdc, &t.w.ustry);
    let (loan, back) = ((BORROW, usdc, 10), (REPAY, usdc, 4));
    let bring = (SUPPLY_COLLATERAL, ustry, 100);
    let mut all = List::new();
    for func in ["submit", "submit_with_allowance"] {
        all.push((&t.user, func, std::vec![loan]));
        all.push((&t.user, func, std::vec![loan, back]));
        all.push((&t.spare, func, std::vec![bring, loan]));
    }
    // The loan is the call itself.
    all.push((&t.user, "flash_loan", std::vec![]));
    all.push((&t.user, "flash_loan", std::vec![back]));
    all.push((&t.spare, "flash_loan", std::vec![bring]));
    all
}

/// Straight to the pool, signed for real. Only `submit` takes tokens with the user's
/// signature. The other two use an allowance.
fn ask(t: &T, (who, func, list): &Way) -> Code {
    let (e, user, pool) = (&t.w.e, &who.address, &t.w.pool.address);
    let requests = t.requests(list);
    let args: Vec<Val> = if *func == "flash_loan" {
        let loan = pool::FlashLoan {
            amount: 10 * UNIT,
            asset: t.w.usdc.clone(),
            contract: t.w.flash_receiver.clone(),
        };
        (user, &loan, &requests).into_val(e)
    } else {
        (user, user, user, &requests).into_val(e)
    };
    let signed_for: &Requests = if *func == "submit" { list } else { &[] };
    t.sign(who, &[pool], func, &args, signed_for);
    let r = e.try_invoke_contract::<Val, soroban_sdk::Error>(pool, &Symbol::new(e, func), args);
    e.mock_all_auths();
    code(r)
}

/// Lets the pool take what `ways` pays in.
fn approve(t: &T) {
    let until = t.w.e.ledger().sequence() + 100_000;
    for who in [&t.user, &t.spare] {
        for asset in t.assets() {
            let token = TokenClient::new(&t.w.e, asset);
            token.approve(&who.address, &t.w.pool.address, &CAP, &until);
        }
    }
}

/// Each way works on the open pool, so what refuses it later is the switch.
#[test]
fn every_way_to_a_loan_is_open_without_the_switch() {
    let t = bare();
    approve(&t);
    for way in ways(&t) {
        assert_eq!(ask(&t, &way), Ok(()), "{} {:?}", way.1, way.2);
    }
}

/// Before a loan through the door, after it, and at a false price.
#[test]
fn every_way_to_a_loan_is_closed_at_the_pool() {
    for t in both() {
        approve(&t);
        let debt = || t.w.pool.get_reserve(&t.w.usdc).data.d_supply;
        let straight = || {
            let before = (debt(), t.holds(&t.user), t.holds(&t.spare));
            for way in ways(&t) {
                assert_eq!(ask(&t, &way), NO_LOANS, "{} {:?}", way.1, way.2);
            }
            let after = (debt(), t.holds(&t.user), t.holds(&t.spare));
            assert_eq!((after, t.w.status()), (before, t.rest));
        };
        let loan = [(BORROW, &t.w.usdc, 50)];
        straight();
        assert_eq!(t.through(&t.user, &loan), DONE);
        straight();
        t.round(ONE * 100);
        straight();
        let bad = refused(&t.w.ustry, Why::Abnormal);
        assert_eq!(t.through(&t.user, &loan), bad);
        straight();
    }
}

/// Every other function in the pool's file that changes something, called by somebody
/// without a role. None makes a debt, moves a token or opens the pool.
#[test]
fn no_other_function_lends_or_opens_the_pool() {
    for t in both() {
        let (e, pool) = (&t.w.e, &t.w.pool.address);
        let (me, user) = (&t.spare.address, &t.user.address);
        let (usdc, ustry) = (&t.w.usdc, &t.w.ustry);
        let state = || {
            let tokens = t.assets().map(|asset| {
                let data = t.w.pool.get_reserve(asset).data;
                (data.d_supply, data.b_supply, t.w.balance(pool, asset))
            });
            let holds = (t.holds(&t.user), t.holds(&t.spare));
            (tokens, holds, t.w.pool.get_admin(), t.w.status())
        };
        let config = t.w.pool.get_reserve(usdc).config;
        let (debt, collateral) = (vec![e, usdc.clone()], vec![e, ustry.clone()]);
        let liquidate = (0u32, user, &debt, &collateral, 50u32);
        let calls: [(&str, Vec<Val>); 19] = [
            ("accept_admin", ().into_val(e)),
            ("bad_debt", (user,).into_val(e)),
            ("cancel_set_reserve", (usdc,).into_val(e)),
            ("claim", (me, vec![e, 0u32, 3], me).into_val(e)),
            ("del_auction", (0u32, user).into_val(e)),
            ("gulp", (usdc,).into_val(e)),
            ("gulp_emissions", ().into_val(e)),
            ("new_auction", liquidate.into_val(e)),
            ("propose_admin", (me,).into_val(e)),
            ("queue_set_reserve", (usdc, config).into_val(e)),
            ("set_emissions_config", (Vec::<Val>::new(e),).into_val(e)),
            ("set_reserve", (usdc,).into_val(e)),
            ("set_status", (0u32,).into_val(e)),
            ("update_pool", (0u32, 4u32, 0i128).into_val(e)),
            ("update_status", ().into_val(e)),
            // Only the pool code of BLNT V3 has these, a fork of Blend v2.
            ("clawback", (ustry, user, UNIT).into_val(e)),
            ("force_withdrawal", (user, ustry).into_val(e)),
            ("new_forced_exit_auction", (user,).into_val(e)),
            ("reconcile_loss", (usdc,).into_val(e)),
        ];
        let before = state();
        for (func, args) in calls {
            t.sign(&t.spare, &[pool], func, &args, &[]);
            let func = Symbol::new(e, func);
            let said = code(e.try_invoke_contract::<Val, soroban_sdk::Error>(pool, &func, args));
            e.mock_all_auths();
            std::println!("at {}, {func:?}: {said:?}", t.rest);
            assert_eq!(state(), before, "{func:?}");
        }
    }
}

/// A contract that asks at a false price, or for too much, and goes on afterwards
/// finds nothing open: no money moved and the pool is closed.
#[test]
fn a_caller_that_goes_on_after_a_refusal_finds_nothing_open() {
    for t in both() {
        let e = &t.w.e;
        let shrugs = ShrugsClient::new(e, &e.register(Shrugs, ()));
        let state = || {
            let usdc = t.w.balance(&t.user.address, &t.w.usdc);
            (t.holds(&t.user), usdc, t.w.status())
        };
        let ask_for = |tokens| {
            let requests = t.requests(&[(BORROW, &t.w.usdc, tokens)]).to_vals();
            e.mock_all_auths_allowing_non_root_auth();
            let went = shrugs.try_it(&t.door.address, &t.user.address, &requests);
            e.mock_all_auths();
            went
        };
        let before = state();
        assert!(!ask_for(900)); // too much for the collateral: the call fails
        assert_eq!(state(), before);
        t.round(ONE * 100);
        assert!(ask_for(900)); // at a false price it is refused without a failure
        assert_eq!(state(), before);
        assert_eq!(before.2, t.rest);
    }
}

/// The pool BLNT Fixed reads the feed through a contract that gives no price for one
/// round after a jump. Whoever holds that asset gets no loan then, with the door or
/// without. They can still bring something in, and whoever pays everything back can
/// leave.
#[test]
fn a_round_without_a_price_holds_nobody() {
    let open = bare();
    let rests = both();
    for t in [&open, &rests[0], &rests[1]] {
        let (e, usdc, ustry) = (&t.w.e, &t.w.usdc, &t.w.ustry);
        if t.w.pool.get_config().oracle == t.w.feed.address {
            return; // this pool reads the feed itself
        }
        e.ledger().with_mut(|l| l.timestamp += 300);
        let now = t.w.feed.last_timestamp() + 300;
        for asset in t.assets() {
            let price = if asset == ustry { ONE * 100 } else { ONE };
            let name = FeedAsset::Stellar(asset.clone());
            t.w.feed.set_price(&name, &price, &now);
        }
        let loan = [(BORROW, usdc, 1)];
        assert!(t.direct(&t.user, &loan).is_err());
        let bring = [(SUPPLY_COLLATERAL, ustry, 5), (REPAY, usdc, 5)];
        if t.door.installed() {
            assert_eq!(t.through(&t.user, &loan), refused(ustry, Why::Abnormal));
            assert_eq!(t.through(&t.user, &bring), DONE);
        } else {
            assert_eq!(t.direct(&t.user, &bring), Ok(()));
        }
        let leave = [(REPAY, usdc, 100), (WITHDRAW_COLLATERAL, ustry, 2_000)];
        assert_eq!(t.direct(&t.user, &leave), Ok(()));
        assert_eq!(t.holds(&t.user), (0, 0));
    }
}

/// The insurance fund that the pool asks. In some tests another contract stands before it.
pub fn fund(t: &T) -> Address {
    t.w.e.as_contract(&t.w.pool.address, || {
        let s = t.w.e.storage().instance();
        s.get(&Symbol::new(&t.w.e, "Backstop")).unwrap()
    })
}

/// What is left of a loan whose collateral is gone becomes a debt of the pool's insurance
/// fund, which sells it. A buyer needs no door for that, as little as a liquidator, and no
/// new money leaves the pool. Through the door the debt counts like a loan.
///
/// The pool BLNT Fixed has code of its own for this, and a real fund in these tests.
#[test]
fn a_debt_that_the_fund_sells_is_no_new_loan() {
    for t in both() {
        let (e, user) = (&t.w.e, &t.user.address);
        let (usdc, ustry, xlm) = (&t.w.usdc, &t.w.ustry, &t.w.xlm);
        let pool = pool::Client::new(e, &t.w.pool.address);
        let fund = fund(&t);
        if fund == t.w.backstop.address {
            return; // a stand-in, which sells nothing
        }
        t.rounds(20, ONE / 20, ONE / 20); // USTRY falls for real, on both sources
        let debt = vec![e, usdc.clone()];
        pool.new_auction(&0, user, &debt, &vec![e, ustry.clone()], &100);
        e.ledger().with_mut(|l| l.sequence_number += 301); // now it asks for half of the debt
        let whole = [
            (FILL_LIQUIDATION, user, 100),
            (REPAY, usdc, 100),
            (WITHDRAW_COLLATERAL, ustry, 2_000),
        ];
        assert_eq!(t.direct(&t.spare, &whole), Ok(()));
        assert_eq!(t.holds(&t.user), (0, 0));
        pool.new_auction(&1, &fund, &debt, &vec![e, xlm.clone()], &100);
        e.ledger().with_mut(|l| l.sequence_number += 101);

        let own = [(SUPPLY_COLLATERAL, xlm, 500)];
        assert_eq!(t.through(&t.spare, &own), DONE);
        let owed = || pool.get_reserve(usdc).data.d_supply;
        let before = owed();
        let buy = |percent| {
            let bad_debt = pool::Request {
                request_type: FILL_LIQUIDATION + 1,
                address: fund.clone(),
                amount: percent,
            };
            vec![e, bad_debt]
        };
        let who = &t.spare.address;
        assert_eq!(answer(t.door.try_submit(who, who, who, &buy(40))), DONE);
        let counted = t.door.used(usdc);
        assert!(counted > 15 * UNIT);
        assert!(pool.try_submit(who, who, who, &buy(100)).is_ok());
        assert!(t.holds(&t.spare).0 > 2 * counted);
        assert_eq!((owed(), t.door.used(usdc)), (before, counted));
        assert_eq!(t.w.status(), t.rest);
    }
}

/// The pool asks its insurance fund before each change of its status, and the fund of BLNT
/// Fixed first asks two exchange pools. While no answer comes, nothing gets through the
/// door. Debts can still be paid straight at the pool, and the owners get everything back.
#[test]
fn the_way_out_needs_no_answer_from_the_fund() {
    for t in both() {
        let (loan, repay) = ((BORROW, &t.w.usdc, 1), (REPAY, &t.w.usdc, 1));
        t.w.e.register_at(&fund(&t), Shrugs, ()); // it doesn't know that question
        assert!(t.through(&t.user, &[loan]).is_err());
        assert!(t.through(&t.user, &[repay]).is_err());
        assert_eq!(t.direct(&t.user, &[repay]), Ok(()));
        assert_eq!(t.w.status(), t.rest);
        t.door.give_back(&t.owner);
        assert_eq!(t.status_admin.get_owner(), Some(t.owner.clone()));
        assert_eq!((t.w.status(), t.door.installed()), (t.rest, false));
    }
}
