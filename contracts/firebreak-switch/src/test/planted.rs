//! Tests for the mistakes that cargo-mutants planted and that no other test noticed:
//! eval/planted-bugs/README.md

use super::*;
use soroban_sdk::testutils::storage::Instance as _;

/// Every request puts the end off to 30 days from now, as soon as less than 29 are left.
#[test]
fn every_request_renews_the_switch_in_time() {
    let t = setup();
    let e = &t.w.e;
    let left = || e.as_contract(&t.switch.address, || e.storage().instance().get_ttl());
    let day = 86_400 / 5;
    for (until, after) in [(29 * day - 1, 30 * day), (29 * day + 1, 29 * day + 1)] {
        let ledgers = left() - until;
        e.ledger().with_mut(|l| l.sequence_number += ledgers);
        assert_eq!(left(), until);
        assert_eq!(t.through(&t.user, &[(BORROW, &t.w.usdc, 1)]), DONE);
        assert_eq!(left(), after);
    }
}
