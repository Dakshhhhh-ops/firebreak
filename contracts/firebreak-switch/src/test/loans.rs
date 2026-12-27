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

/// One transaction and one signature: active, the loan, on ice or frozen again.
/// Straight at the pool nobody gets a loan, before or after.
#[test]
fn a_loan_needs_the_door_and_one_signature() {
    for t in both() {
        let loan = (BORROW, &t.w.usdc, 50);
        let straight = || {
            assert_eq!(t.w.status(), t.rest);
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
}

/// A flash loan that nobody repays is a loan.
#[test]
fn a_kept_flash_loan_needs_the_door() {
    for t in both() {
        let receiver = &t.w.flash_receiver;
        for paid in [50, 100] {
            assert_eq!(t.flash(&t.user, receiver, 50, 0), (NO_LOANS, DONE));
            let kept = t.w.balance(receiver, &t.w.usdc);
            assert_eq!((kept, t.w.status()), (paid * UNIT, t.rest));
        }
        assert_eq!(t.flash(&t.user, receiver, 50, 0).0, NO_LOANS);
    }
}

/// A price at a hundred times the true one buys nothing, on either way.
#[test]
fn a_false_price_buys_no_loan() {
    for t in both() {
        t.round(ONE * 100);
        let state = || (t.holds(&t.user), t.w.balance(&t.user.address, &t.w.usdc));
        let before = state();
        let loan = [(BORROW, &t.w.usdc, 5_000)];
        let bad = || refused(&t.w.ustry, Why::Abnormal);
        assert_eq!(t.through(&t.user, &loan), bad());
        assert_eq!(t.direct(&t.user, &loan), NO_LOANS);
        let flash = t.flash(&t.user, &t.w.flash_receiver, 5_000, 0);
        assert_eq!(flash, (NO_LOANS, bad()));
        assert_eq!((state(), t.w.status()), (before, t.rest));
    }
}

/// The pool refuses in the middle, while it is active. Everything is undone, also
/// for a caller that catches the failure and goes on.
#[test]
fn a_failure_in_the_middle_leaves_nothing_open() {
    for t in both() {
        let too_much = [(BORROW, &t.w.usdc, 900)];
        assert_eq!(t.through(&t.user, &too_much), Err(Some(INVALID_HF)));
        assert_eq!(t.w.status(), t.rest);

        let e = &t.w.e;
        let shrugs = ShrugsClient::new(e, &e.register(Shrugs, ()));
        let try_it = |list: &Requests| {
            e.mock_all_auths_allowing_non_root_auth();
            let requests = t.requests(list).to_vals();
            shrugs.try_it(&t.door.address, &t.user.address, &requests)
        };
        for (n, paid) in [(900, false), (50, true)] {
            let paid_out = try_it(&[(BORROW, &t.w.usdc, n)]);
            assert_eq!((paid_out, t.w.status()), (paid, t.rest));
        }
        assert_eq!(t.direct(&t.user, &[(BORROW, &t.w.usdc, 1)]), NO_LOANS);

        // The same at a false price. The door offers the loan to the closed pool and
        // catches the failure itself. The deposit needs no price, but it is more than
        // the user has.
        t.round(ONE * 100);
        let before = t.holds(&t.user);
        let bad = refused(&t.w.ustry, Why::Abnormal);
        for (list, answer) in [
            ([(BORROW, &t.w.usdc, 50)], Some(bad)),
            ([(SUPPLY_COLLATERAL, &t.w.ustry, 2_000_000)], None),
        ] {
            assert_eq!(try_it(&list), answer.is_some());
            assert_eq!(t.through(&t.user, &list).ok(), answer.and_then(Result::ok));
            assert_eq!((t.holds(&t.user), t.w.status()), (before, t.rest));
        }
    }
}

/// The same request as in the door's own test: three reserves, each judged on its
/// feed and a second source. The figures mean something only on the built WASMs.
#[test]
fn the_whole_transaction_fits_with_room_to_spare() {
    for t in both() {
        let w = &t.w;
        let measure = |name: &str, list: &Requests, want: Answer| {
            w.e.cost_estimate().budget().reset_unlimited();
            assert_eq!(t.through(&t.user, list), want);
            let r = w.e.cost_estimate().resources();
            let fee = w.e.cost_estimate().fee().total;
            std::println!("rests at {}, {name}: {r:?}, about {fee} stroops", t.rest);
            // Three quarters of mainnet's limits, read on 27 December 2026.
            let entries = r.disk_read_entries + r.memory_read_entries + r.write_entries;
            assert!(r.instructions < 300_000_000 && r.mem_bytes < 31_457_280);
            assert!(entries < 300 && r.disk_read_entries < 150 && r.write_entries < 150);
            assert!(r.disk_read_bytes < 150_000 && r.write_bytes < 99_072);
            assert!(r.contract_events_size_bytes < 12_288);
        };
        let deposit = (SUPPLY_COLLATERAL, &w.xlm, 20);
        let list = [
            deposit,
            (BORROW, &w.usdc, 1),
            (BORROW, &w.xlm, 1),
            (WITHDRAW_COLLATERAL, &w.ustry, 1),
        ];
        measure("done", &list, DONE);
        t.round(ONE * 2);
        measure("refused", &list, refused(&w.ustry, Why::Abnormal));
        measure("deposit at a bad price", &[deposit], DONE);
    }
}
