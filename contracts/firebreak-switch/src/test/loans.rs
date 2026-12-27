//! New loans: closed at the pool, open through the door, and only at a good price.

use super::*;

/// Lets a call through the door fail, and goes on.
#[contract]
pub struct Shrugs;

#[contractimpl]
impl Shrugs {
    pub fn try_it(e: Env, door: Address, from: Address, requests: Vec<Val>) -> bool {
        let args: Vec<Val> = (&from, &from, &from, requests).into_val(&e);
        let func = soroban_sdk::Symbol::new(&e, "submit");
        e.try_invoke_contract::<Val, soroban_sdk::Error>(&door, &func, args)
            .is_ok()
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
    for paid in [50, 100] {
        assert_eq!(t.flash(&t.user, 50), (NO_LOANS, DONE));
        let kept = t.w.balance(&t.w.flash_receiver, &t.w.usdc);
        assert_eq!((kept, t.w.status()), (paid * UNIT, ON_ICE));
    }
    assert_eq!(t.flash(&t.user, 50).0, NO_LOANS);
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
    assert_eq!(t.flash(&t.user, 5_000), (NO_LOANS, bad()));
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
        let requests = t.requests(&[(BORROW, &t.w.usdc, n)]).into_val(e);
        shrugs.try_it(&t.door.address, &t.user.address, &requests)
    };
    for (n, paid) in [(900, false), (50, true)] {
        assert_eq!((try_it(n), t.w.status()), (paid, ON_ICE));
    }
    assert_eq!(t.direct(&t.user, &[(BORROW, &t.w.usdc, 1)]), NO_LOANS);
}
