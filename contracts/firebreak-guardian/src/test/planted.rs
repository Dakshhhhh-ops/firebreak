//! Tests for the mistakes that cargo-mutants planted and that no other test noticed:
//! eval/planted-bugs/README.md

use super::*;
use soroban_sdk::testutils::storage::{Instance as _, Persistent as _};

/// A freeze gives the guardian's own entry and the pool's 30 days from now, as soon as less than
/// 29 are left. The pool is on ice already, so nothing else is written.
#[test]
fn a_freeze_renews_what_it_uses_in_time() {
    let t = setup();
    t.freeze(LEVEL_ON_ICE).unwrap();
    let e = &t.w.e;
    let target = Key::Target(t.w.pool.address.clone());
    let left = || {
        e.as_contract(&t.g.address, || {
            let s = e.storage();
            [s.instance().get_ttl(), s.persistent().get_ttl(&target)]
        })
    };
    let day = 86_400 / 5;
    for (until, after) in [(29 * day - 1, 30 * day), (29 * day + 1, 29 * day + 1)] {
        let ledgers = left()[0] - until;
        e.ledger().with_mut(|l| l.sequence_number += ledgers);
        assert_eq!(left(), [until; 2]);
        t.freeze(LEVEL_ON_ICE).unwrap();
        assert_eq!(left(), [after; 2]);
    }
}
