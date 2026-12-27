//! New loans: closed at the pool, open through the door, and only at a good price.

use super::*;
use soroban_sdk::symbol_short;

/// Lets a call through the door fail, and goes on.
#[contract]
pub struct Shrugs;

#[contractimpl]
impl Shrugs {
    pub fn try_it(e: Env, door: Address, from: Address, requests: Vec<Val>) -> bool {
        let args: Vec<Val> = (&from, &from, &from, requests).into_val(&e);
        let func = symbol_short!("submit");
        e.try_invoke_contract::<Val, soroban_sdk::Error>(&door, &func, args)
            .is_ok()
    }
}

/// A flash loan receiver that makes calls of its own while it is paid.
#[contract]
pub struct Reentrant;

#[contractimpl]
impl Reentrant {
    pub fn aim(e: Env, calls: Vec<(Address, Symbol, Vec<Val>)>) {
        e.storage().instance().set(&symbol_short!("calls"), &calls);
    }

    pub fn exec_op(e: Env, _caller: Address, _token: Address, _amount: i128, _fee: i128) {
        let calls = e.storage().instance().get(&symbol_short!("calls"));
        let calls: Vec<(Address, Symbol, Vec<Val>)> = calls.unwrap();
        let worked = calls.iter().filter(|(contract, func, args)| {
            e.try_invoke_contract::<Val, soroban_sdk::Error>(contract, func, args.clone())
                .is_ok()
        });
        let worked = worked.count() as u32;
        e.storage()
            .instance()
            .set(&symbol_short!("worked"), &worked);
    }

    pub fn worked(e: Env) -> u32 {
        e.storage()
            .instance()
            .get(&symbol_short!("worked"))
            .unwrap()
    }
}

/// One transaction and one signature: active, the loan, on ice again. Straight at
/// the pool nobody gets a loan, before or after.
#[test]
fn a_loan_needs_the_door_and_one_signature() {
    let t = setup();
    let loan = (BORROW, &t.w.usdc, 50);
    let straight = || {
        assert_eq!(t.w.status(), ON_ICE);
        assert_eq!(t.direct(&t.user, &[loan]), NO_LOANS);
        let bring = (SUPPLY_COLLATERAL, &t.w.ustry, 100);
        assert_eq!(t.direct(&t.spare, &[bring, loan]), NO_LOANS);
    };
    straight();
    let held = t.w.balance(&t.user.address, &t.w.usdc);
    assert_eq!(t.through(&t.user, &[loan]), DONE);
    let now = t.w.balance(&t.user.address, &t.w.usdc);
    assert_eq!(now, held + 50 * UNIT);
    straight();
    // A first loan, with the collateral in the same request.
    let bring = (SUPPLY_COLLATERAL, &t.w.ustry, 1_000);
    assert_eq!(t.through(&t.spare, &[bring, loan]), DONE);
    straight();
}

/// A flash loan that nobody repays is a loan.
#[test]
fn a_kept_flash_loan_needs_the_door() {
    let t = setup();
    let receiver = &t.w.flash_receiver;
    for paid in [50, 100] {
        assert_eq!(t.flash(&t.user, receiver, 50, 0), (NO_LOANS, DONE));
        let kept = t.w.balance(receiver, &t.w.usdc);
        assert_eq!((kept, t.w.status()), (paid * UNIT, ON_ICE));
    }
    assert_eq!(t.flash(&t.user, receiver, 50, 0).0, NO_LOANS);
}

/// A price at a hundred times the true one buys nothing, on either way.
#[test]
fn a_false_price_buys_no_loan() {
    let t = setup();
    t.round(ONE * 100);
    let state = || (t.holds(&t.user), t.w.balance(&t.user.address, &t.w.usdc));
    let before = state();
    let loan = [(BORROW, &t.w.usdc, 5_000)];
    let bad = || refused(&t.w.ustry, Why::Abnormal);
    assert_eq!(t.through(&t.user, &loan), bad());
    assert_eq!(t.direct(&t.user, &loan), NO_LOANS);
    let flash = t.flash(&t.user, &t.w.flash_receiver, 5_000, 0);
    assert_eq!(flash, (NO_LOANS, bad()));
    assert_eq!((state(), t.w.status()), (before, ON_ICE));
}

/// The pool refuses in the middle, while it is active. Everything is undone, also
/// for a caller that catches the failure and goes on.
#[test]
fn a_failure_in_the_middle_leaves_nothing_open() {
    let t = setup();
    let too_much = [(BORROW, &t.w.usdc, 900)];
    assert_eq!(t.through(&t.user, &too_much), Err(Some(INVALID_HF)));
    assert_eq!(t.w.status(), ON_ICE);

    let e = &t.w.e;
    let shrugs = ShrugsClient::new(e, &e.register(Shrugs, ()));
    e.mock_all_auths_allowing_non_root_auth();
    let try_it = |n| {
        let requests = t.requests(&[(BORROW, &t.w.usdc, n)]).to_vals();
        shrugs.try_it(&t.door.address, &t.user.address, &requests)
    };
    for (n, paid) in [(900, false), (50, true)] {
        assert_eq!((try_it(n), t.w.status()), (paid, ON_ICE));
    }
    assert_eq!(t.direct(&t.user, &[(BORROW, &t.w.usdc, 1)]), NO_LOANS);
}

/// Whoever is paid while the pool is active can't use it for a call of their own.
#[test]
fn a_flash_loan_receiver_cannot_call_back() {
    let t = setup();
    let e = &t.w.e;
    let receiver = ReentrantClient::new(e, &e.register(Reentrant, ()));
    let me = &receiver.address;
    let submit = symbol_short!("submit");
    let nothing: Vec<Val> = (me, me, me, Vec::<Val>::new(e)).into_val(e);
    let close = (
        t.switch.address.clone(),
        symbol_short!("close"),
        Vec::new(e),
    );
    receiver.aim(&vec![
        e,
        (t.w.pool.address.clone(), submit.clone(), nothing.clone()),
        (t.door.address.clone(), submit, nothing),
        close,
    ]);
    e.mock_all_auths_allowing_non_root_auth();
    receiver.exec_op(me, &t.w.usdc, &0, &0);
    assert_eq!(receiver.worked(), 3); // at any other time
    assert_eq!(t.flash(&t.user, me, 50, 0), (NO_LOANS, DONE));
    assert_eq!((receiver.worked(), t.w.status()), (0, ON_ICE));
}

/// The same request as in the door's own test: three reserves, each judged on its
/// feed and a second source. The figures mean something only on the built WASMs.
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
