//! What Blend's deployed pool code does while `min_collateral` is at its
//! maximum, and that one contract may lower and raise it around one request.
//! Every call by a user carries a real signature.

use super::*;
use soroban_sdk::symbol_short;

/// A flash loan receiver that calls the pool and the door while both run.
#[contract]
pub struct Reentrant;

#[contractimpl]
impl Reentrant {
    pub fn aim(e: Env, pool: Address, door: Address) {
        let k = symbol_short!("aim");
        e.storage().instance().set(&k, &(pool, door));
    }

    pub fn exec_op(e: Env, _caller: Address, _token: Address, _amount: i128, _fee: i128) {
        let k = symbol_short!("aim");
        let (pool, door): (Address, Address) = e.storage().instance().get(&k).unwrap();
        let (me, none) = (e.current_contract_address(), Vec::new(&e));
        let pool = pool::Client::new(&e, &pool).try_submit(&me, &me, &me, &none);
        let door = DoorClient::new(&e, &door).try_submit(&me, &me, &me, &none);
        let refused = (pool.is_err(), door.is_err());
        e.storage().instance().set(&symbol_short!("no"), &refused);
    }

    pub fn refused(e: Env) -> (bool, bool) {
        e.storage().instance().get(&symbol_short!("no")).unwrap()
    }
}

#[test]
fn at_the_maximum_debt_cannot_grow_and_collateral_cannot_leave() {
    let t = setup();
    let w = &t.w;
    let closed: Code = Err(Some(MIN_COLLATERAL));
    assert_eq!(t.min(), CLOSED);
    assert_eq!(t.direct(&t.user, &[(BORROW, &w.usdc, 1)]), closed);
    let out = [(WITHDRAW_COLLATERAL, &w.ustry, 1)];
    assert_eq!(t.direct(&t.user, &out), closed);
    // A first loan, with the collateral brought in the same request.
    let first = [(SUPPLY_COLLATERAL, &w.ustry, 1_000), (BORROW, &w.usdc, 1)];
    assert_eq!(t.direct(&t.spare, &first), closed);
    // Flash loans that leave debt.
    t.approve(&t.user);
    t.approve(&t.spare);
    assert_eq!(t.flash(&t.user, &w.flash_receiver, 50, 0).0, closed);
    assert_eq!(t.flash(&t.user, &w.flash_receiver, 50, 49).0, closed);
    // Without any collateral Blend's health check comes first.
    let nothing_held = t.flash(&t.spare, &w.flash_receiver, 50, 49).0;
    assert_eq!(nothing_held, Err(Some(INVALID_HF)));
    assert_eq!(t.min(), CLOSED);
}

#[test]
fn at_the_maximum_everything_that_ends_without_debt_works() {
    let t = setup();
    let w = &t.w;
    let go = |who, kind, asset, n| t.direct(who, &[(kind, asset, n)]).unwrap();
    go(&t.user, SUPPLY_COLLATERAL, &w.ustry, 5);
    go(&t.user, SUPPLY, &w.xlm, 5);
    go(&t.user, WITHDRAW, &w.xlm, 5); // it was never collateral
    go(&t.user, REPAY, &w.usdc, 40);
    go(&t.spare, SUPPLY_COLLATERAL, &w.ustry, 10);
    go(&t.spare, WITHDRAW_COLLATERAL, &w.ustry, 4);
    // Flash loans repaid in full, straight and through the door.
    t.approve(&t.spare);
    let whole = t.flash(&t.spare, &w.flash_receiver, 500, 501);
    assert_eq!(whole, (Ok(()), DONE));
    let leave = [
        (REPAY, &w.usdc, 100),
        (WITHDRAW_COLLATERAL, &w.ustry, 2_000),
    ];
    t.direct(&t.user, &leave).unwrap();
    assert_eq!(t.holds(&t.user), (0, 0));
    assert_eq!(t.min(), CLOSED);
}

#[test]
fn the_door_lowers_forwards_and_raises() {
    let t = setup();
    let w = &t.w;
    let before = t.pool.get_config();
    let held = w.balance(&t.user.address, &w.usdc);
    assert_eq!(t.through(&t.user, &[(BORROW, &w.usdc, 50)]), DONE);
    assert_eq!(w.balance(&t.user.address, &w.usdc), held + 50 * UNIT);
    let out = [(WITHDRAW_COLLATERAL, &w.ustry, 10)];
    assert_eq!(t.through(&t.user, &out), DONE);
    // Every kind a borrower uses, in one list.
    let mixed = [
        (SUPPLY_COLLATERAL, &w.xlm, 20),
        (BORROW, &w.xlm, 5),
        (REPAY, &w.usdc, 10),
        (WITHDRAW_COLLATERAL, &w.ustry, 10),
        (SUPPLY, &w.usdc, 3),
    ];
    assert_eq!(t.through(&t.user, &mixed), DONE);
    assert_eq!(t.flash(&t.user, &w.flash_receiver, 50, 0).1, DONE);
    let after = t.pool.get_config();
    let all = |c: &pool::PoolConfig| (c.min_collateral, c.bstop_rate, c.max_positions, c.status);
    assert_eq!(all(&after), all(&before));
    assert_eq!(t.min(), CLOSED);
}

/// Somebody else may pay in and somebody else may receive, as in Blend. Both the
/// borrower and the payer have to sign.
#[test]
fn borrower_payer_and_receiver_can_differ() {
    let t = setup();
    let (e, w) = (&t.w.e, &t.w);
    let (from, payer) = (&t.user.address, &t.spare.address);
    let to = Address::generate(e);
    let requests = t.requests(&[(SUPPLY_COLLATERAL, &w.xlm, 7), (BORROW, &w.usdc, 3)]);
    let args: Vec<Val> = (from, payer, &to, &requests).into_val(e);
    let transfer = [MockAuthInvoke {
        contract: &w.xlm,
        fn_name: "transfer",
        args: (payer, &t.pool.address, 7 * UNIT).into_val(e),
        sub_invokes: &[],
    }];
    let sign = |who: &Account, transfers| {
        let submit = MockAuthInvoke {
            contract: &t.pool.address,
            fn_name: "submit",
            args: args.clone(),
            sub_invokes: transfers,
        };
        let call = MockAuthInvoke {
            contract: &t.door.address,
            fn_name: "submit",
            args: args.clone(),
            sub_invokes: &[submit],
        };
        who.sign(e, &call)
    };
    for alone in [sign(&t.user, &[]), sign(&t.spare, &transfer)] {
        e.set_auths(&[alone]);
        assert!(t.door.try_submit(from, payer, &to, &requests).is_err());
    }
    e.set_auths(&[sign(&t.user, &[]), sign(&t.spare, &transfer)]);
    assert_eq!(t.door.submit(from, payer, &to, &requests), Outcome::Done);
    assert_eq!(w.balance(&to, &w.usdc), 3 * UNIT);
    assert_eq!(w.balance(payer, &w.xlm), (1_000_000 - 7) * UNIT);
}

/// Worth nothing for another request, outside the door, or a second time.
#[test]
fn a_signature_covers_exactly_one_request() {
    let t = setup();
    let e = &t.w.e;
    let user = &t.user.address;
    let list = [(BORROW, &t.w.usdc, 50)];
    let requests = t.requests(&list);
    let sign = |with_pool: bool| {
        t.signed(&t.user, &list, |submit, args| {
            let inner = [submit];
            let call = MockAuthInvoke {
                contract: &t.door.address,
                fn_name: "submit",
                args,
                sub_invokes: if with_pool { &inner } else { &[] },
            };
            t.user.sign(e, &call)
        })
    };
    // Without the pool's call in it, the signature isn't enough.
    e.set_auths(&[sign(false)]);
    assert!(t.door.try_submit(user, user, user, &requests).is_err());

    let entry = sign(true);
    let with = || e.set_auths(std::slice::from_ref(&entry));
    let more = t.requests(&[(BORROW, &t.w.usdc, 51)]);
    with();
    assert!(t.door.try_submit(user, user, user, &more).is_err());
    with();
    let thief = &t.spare.address;
    assert!(t.door.try_submit(user, user, thief, &requests).is_err());
    with();
    assert!(t.pool.try_submit(user, user, user, &requests).is_err());
    with();
    assert_eq!(t.door.submit(user, user, user, &requests), Outcome::Done);
    with();
    assert!(t.door.try_submit(user, user, user, &requests).is_err()); // replay
    e.set_auths(&[]);
    assert!(t.door.try_submit(user, user, user, &requests).is_err());
    assert_eq!(t.min(), CLOSED);
}

/// The pool's own reason reaches the caller, and the number is closed again.
#[test]
fn a_request_the_pool_refuses_changes_nothing() {
    let t = setup();
    let w = &t.w;
    let ask = |kind, asset, n| t.through(&t.user, &[(kind, asset, n)]);
    let unhealthy = Err(Some(INVALID_HF));
    assert_eq!(ask(BORROW, &w.usdc, 900), unhealthy);
    assert_eq!(ask(WITHDRAW_COLLATERAL, &w.ustry, 990), unhealthy);
    assert_eq!(ask(77, &w.usdc, 1), Err(Some(1200))); // no such request
    assert!(ask(REPAY, &w.usdc, 5_000_000).is_err()); // more than the user has
    assert_eq!(t.min(), CLOSED);
    // The owner's normal number counts while the door is open: five dollars.
    let small = [(SUPPLY_COLLATERAL, &w.ustry, 4), (BORROW, &w.usdc, 1)];
    assert_eq!(t.through(&t.spare, &small), Err(Some(MIN_COLLATERAL)));
    assert_eq!(t.min(), CLOSED);
}

#[test]
fn a_flash_loan_receiver_cannot_call_back() {
    let t = setup();
    let id = t.w.e.register(Reentrant, ());
    let receiver = ReentrantClient::new(&t.w.e, &id);
    receiver.aim(&t.pool.address, &t.door.address);
    assert_eq!(t.flash(&t.user, &id, 50, 0).1, DONE);
    assert_eq!(receiver.refused(), (true, true));
    assert_eq!(t.min(), CLOSED);
}

/// USTRY falls to a seventh, on both sources and for good. A stranger starts
/// the liquidation of `user` at the pool, as on any Blend pool.
fn liquidation(t: &T) {
    let w = &t.w;
    t.rounds(20, ONE / 7, ONE / 7);
    let (debt, collateral) = (vec![&w.e, w.usdc.clone()], vec![&w.e, w.ustry.clone()]);
    t.pool
        .new_auction(&0, &t.user.address, &debt, &collateral, &50);
    let own = [(SUPPLY_COLLATERAL, &w.xlm, 5_000)];
    t.direct(&t.spare, &own).unwrap();
    w.e.ledger().with_mut(|l| l.sequence_number += 201);
}

/// Even a ceiling of zero doesn't touch it, at the pool or at the door. Somebody
/// with an older loan needs the door, and then only what they keep counts.
#[test]
fn a_liquidator_who_repays_at_once_is_not_held_up() {
    let t = setup();
    let (usdc, ustry) = (&t.w.usdc, &t.w.ustry);
    let indebted = Account::new(&t.w.e, 3, &t.assets(), 1_000 * UNIT);
    let loan = [(SUPPLY_COLLATERAL, &t.w.xlm, 500), (BORROW, usdc, 70)];
    assert_eq!(t.through(&indebted, &loan), DONE);
    liquidation(&t);
    for asset in t.assets() {
        t.door.set_rule(asset, &0, &100);
    }
    let used = || t.assets().map(|asset| t.door.used(asset));
    let before = used();

    let fill = |percent| (FILL_LIQUIDATION, &t.user.address, percent);
    let whole = |percent| {
        let out = (WITHDRAW_COLLATERAL, ustry, 2_000);
        [fill(percent), (REPAY, usdc, 100), out]
    };
    t.direct(&t.spare, &whole(30)).unwrap();
    assert_eq!(t.through(&t.spare, &whole(50)), DONE);
    assert_eq!(t.holds(&t.spare).0, 0);

    let owed = t.owes(&indebted);
    let list = [fill(100), (REPAY, usdc, 20)];
    assert_eq!(t.direct(&indebted, &list), Err(Some(MIN_COLLATERAL)));
    assert_eq!(t.through(&indebted, &[fill(100)]), over_ceiling());
    assert_eq!(t.through(&indebted, &list), DONE);
    assert!(t.owes(&indebted) <= owed);
    assert_eq!((used(), t.min()), (before, CLOSED));
}

#[test]
fn a_liquidator_who_keeps_the_debt_needs_the_door() {
    let t = setup();
    liquidation(&t);
    let fill = (FILL_LIQUIDATION, &t.user.address, 50);
    let out = (WITHDRAW_COLLATERAL, &t.w.ustry, 1);
    let loan = (BORROW, &t.w.usdc, 1);
    let closed: Code = Err(Some(MIN_COLLATERAL));
    assert_eq!(t.direct(&t.spare, &[fill]), closed);
    assert_eq!(t.direct(&t.spare, &[fill, out]), closed);
    // Collateral or a loan may not hide behind the fill.
    let mixed: Answer = Err(Some(Error::FillAlone as u32));
    assert_eq!(t.through(&t.spare, &[fill, out]), mixed);
    assert_eq!(t.through(&t.spare, &[loan, fill]), mixed);
    let flash = pool::FlashLoan {
        amount: UNIT,
        asset: t.w.usdc.clone(),
        contract: t.w.flash_receiver.clone(),
    };
    let list = t.requests(&[fill]);
    let flash = t.door.try_flash_loan(&t.spare.address, &flash, &list);
    assert_eq!(answer(flash), mixed);
    assert_eq!(t.through(&t.spare, &[fill]), DONE);
    // Half of the auction, which is half of the 100 USDC. It counts like a loan.
    let used = t.door.used(&t.w.usdc);
    assert_eq!((used, used / UNIT), (t.owes(&t.spare), 25));
    assert_eq!(t.through(&t.spare, &[out]), DONE);
    assert_eq!(t.door.used(&t.w.ustry), UNIT);
    assert_eq!(t.min(), CLOSED);
}

/// USTRY falls 20% in one round, for real and on both sources. `user` owes 600
/// USDC, which counts as 600 / 90% = 667 dollars, against 1,000 USTRY, which now
/// count as 1,000 x 0.80 x 75% = 600.
#[cfg(feature = "worst-price")]
#[test]
fn in_a_crash_a_liquidator_who_keeps_the_debt_gets_through() {
    let t = setup();
    let w = &t.w;
    let (usdc, ustry) = (&w.usdc, &w.ustry);
    assert_eq!(t.through(&t.user, &[(BORROW, usdc, 500)]), DONE);
    t.direct(&t.spare, &[(SUPPLY_COLLATERAL, &w.xlm, 5_000)])
        .unwrap();
    let low = ONE * 80 / 100;
    t.rounds(1, low, low);
    let (debt, collateral) = (vec![&w.e, usdc.clone()], vec![&w.e, ustry.clone()]);
    t.pool
        .new_auction(&0, &t.user.address, &debt, &collateral, &60);
    t.rounds(3, low, low); // the lot grows; after 15 minutes it is worth filling

    // The true price looks abnormal, but a liquidator who keeps the debt gets through:
    // what they take over is still covered at the worst of the last prices.
    let fill = (FILL_LIQUIDATION, &t.user.address, 100);
    assert_eq!(t.direct(&t.spare, &[fill]), Err(Some(MIN_COLLATERAL)));
    assert_eq!(t.through(&t.spare, &[fill]), DONE);
    let p = t.pool.get_positions(&t.spare.address);
    assert!(!p.liabilities.is_empty() && p.collateral.len() >= 2);
    assert_eq!(t.min(), CLOSED);
    // A flash loan that keeps debt is no fill, even with no other request in its list.
    t.approve(&t.spare);
    assert_eq!(
        t.flash(&t.spare, &w.flash_receiver, 1, 0).1,
        refused(ustry, Why::Abnormal)
    );
    // Debt alongside the fill still needs a normal price.
    assert_eq!(
        t.through(&t.spare, &[(BORROW, usdc, 1)]),
        refused(ustry, Why::Abnormal)
    );

    // Whoever wants more debt waits until the new price is the normal one.
    let mut rounds = 4;
    while t.through(&t.user, &[(BORROW, usdc, 1)]) != DONE {
        t.rounds(1, low, low);
        rounds += 1;
    }
    assert_eq!(rounds, 11); // 50 minutes after the first

    // With `require_ref` the second source alone decides, and it agrees at once.
    t.set_policy(ustry, &w.feed.address, true);
    t.rounds(1, low * 80 / 100, low * 80 / 100);
    let start = [(SUPPLY_COLLATERAL, ustry, 100), (BORROW, usdc, 10)];
    assert_eq!(t.through(&t.spare, &start), DONE);
}

/// USTRY falls 20% in one round, for real and on both sources. `user` owes 600
/// USDC, which counts as 600 / 90% = 667 dollars, against 1,000 USTRY, which now
/// count as 1,000 x 0.80 x 75% = 600.
/// The earlier lock, without the worst-price rule: there it refuses a liquidator who keeps the debt.
#[cfg(not(feature = "worst-price"))]
#[test]
fn in_a_crash_liquidators_work_while_the_door_refuses() {
    let t = setup();
    let w = &t.w;
    let (usdc, ustry) = (&w.usdc, &w.ustry);
    assert_eq!(t.through(&t.user, &[(BORROW, usdc, 500)]), DONE);
    t.direct(&t.spare, &[(SUPPLY_COLLATERAL, &w.xlm, 5_000)])
        .unwrap();
    let low = ONE * 80 / 100;
    t.rounds(1, low, low);
    let (debt, collateral) = (vec![&w.e, usdc.clone()], vec![&w.e, ustry.clone()]);
    t.pool
        .new_auction(&0, &t.user.address, &debt, &collateral, &60);
    t.rounds(3, low, low); // the lot grows; after 15 minutes it is worth filling

    let fill = (FILL_LIQUIDATION, &t.user.address, 100);
    let no = refused(ustry, Why::Abnormal);
    assert_eq!(t.through(&t.spare, &[fill]), no);
    assert_eq!(t.direct(&t.spare, &[fill]), Err(Some(MIN_COLLATERAL)));
    let money = |token| TokenClient::new(&w.e, token).balance(&t.spare.address);
    let (paid, got) = (money(usdc), money(ustry));
    let whole = [
        fill,
        (REPAY, usdc, 400),
        (WITHDRAW_COLLATERAL, ustry, 1_000),
    ];
    t.direct(&t.spare, &whole).unwrap();
    let (paid, got) = ((paid - money(usdc)) / UNIT, (money(ustry) - got) / UNIT);
    std::println!("{paid} USDC paid for {got} USTRY at 0.80");
    assert!(paid == 360 && got * 80 / 100 > paid);

    // Whoever wants more debt waits until the new price is the normal one.
    let mut rounds = 4;
    while t.through(&t.user, &[(BORROW, usdc, 1)]) != DONE {
        t.rounds(1, low, low);
        rounds += 1;
    }
    assert_eq!(rounds, 11); // 50 minutes after the first

    // With `require_ref` the second source alone decides, and it agrees at once.
    t.set_policy(ustry, &w.feed.address, true);
    t.rounds(1, low * 80 / 100, low * 80 / 100);
    let start = [(SUPPLY_COLLATERAL, ustry, 100), (BORROW, usdc, 10)];
    assert_eq!(t.through(&t.spare, &start), DONE);
}

/// The liquidator holds only XLM. What the auction brings is judged as well.
#[test]
fn a_fill_is_judged_by_what_it_brings() {
    let t = setup();
    liquidation(&t);
    t.round(ONE / 7); // the second source is back at one dollar
    let fill = [(FILL_LIQUIDATION, &t.user.address, 50)];
    let answer = t.through(&t.spare, &fill);
    assert_eq!(answer, refused(&t.w.ustry, Why::Abnormal));
    assert_eq!(t.holds(&t.spare).0, 0);
}

/// One false low price starts a liquidation, on this pool as on any. The victim can
/// cancel it through the door as soon as the pool's own price is normal again. See
/// attacks.rs for what they can do before that.
#[test]
fn a_false_liquidation_can_be_cancelled() {
    let t = setup();
    let w = &t.w;
    t.round(ONE / 7);
    let (debt, collateral) = (vec![&w.e, w.usdc.clone()], vec![&w.e, w.ustry.clone()]);
    t.pool
        .new_auction(&0, &t.user.address, &debt, &collateral, &50);
    let cancel = [(DELETE_AUCTION, &t.user.address, 0)];
    assert_eq!(t.through(&t.user, &cancel), Err(Some(INVALID_HF))); // the pool's answer
    t.round(ONE);
    assert_eq!(t.direct(&t.user, &cancel), Err(Some(MIN_COLLATERAL)));
    assert_eq!(t.through(&t.user, &cancel), DONE);
    assert!(t.pool.try_get_auction(&0, &t.user.address).is_err());
}

/// Blend's third way in obeys the same check, so allowances open nothing.
#[test]
fn submit_with_allowance_is_closed_too() {
    let t = setup();
    let user = &t.user.address;
    t.approve(&t.user);
    let ask = |kind, asset| -> Code {
        let list = t.requests(&[(kind, asset, 1)]);
        let r = t.pool.try_submit_with_allowance(user, user, user, &list);
        r.map(|_| ()).map_err(|r| number(r.ok()))
    };
    assert_eq!(ask(BORROW, &t.w.usdc), Err(Some(MIN_COLLATERAL)));
    let out = ask(WITHDRAW_COLLATERAL, &t.w.ustry);
    assert_eq!(out, Err(Some(MIN_COLLATERAL)));
    assert_eq!(ask(REPAY, &t.w.usdc), Ok(()));
}

/// Three reserves, each judged on its feed and a second source. The figures mean
/// something only on the built WASMs.
#[test]
fn the_whole_transaction_fits_with_room_to_spare() {
    let t = setup();
    let w = &t.w;
    let list = [
        (SUPPLY_COLLATERAL, &w.xlm, 20),
        (BORROW, &w.usdc, 1),
        (BORROW, &w.xlm, 1),
        (WITHDRAW_COLLATERAL, &w.ustry, 1),
    ];
    let measure = |name: &str, want: Answer| {
        w.e.cost_estimate().budget().reset_unlimited();
        assert_eq!(t.through(&t.user, &list), want);
        let r = w.e.cost_estimate().resources();
        let fee = w.e.cost_estimate().fee().total;
        std::println!("{name}: {r:?}, about {fee} stroops");
        // Three quarters of mainnet's limits, read on 27 December 2026.
        let entries = r.disk_read_entries + r.memory_read_entries + r.write_entries;
        assert!(r.instructions < 300_000_000 && r.mem_bytes < 31_457_280);
        assert!(entries < 300 && r.disk_read_entries < 150 && r.write_entries < 150);
        assert!(r.disk_read_bytes < 150_000 && r.write_bytes < 99_072);
        assert!(r.contract_events_size_bytes < 12_288);
    };
    measure("done", DONE);
    t.round(ONE * 2);
    measure("refused", refused(&w.ustry, Why::Abnormal));
}
