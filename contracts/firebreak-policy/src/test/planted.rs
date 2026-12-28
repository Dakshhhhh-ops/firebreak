//! Tests for the mistakes that cargo-mutants planted and that no other test noticed:
//! eval/planted-bugs/README.md

use super::*;
use soroban_sdk::testutils::storage::{Instance as _, Persistent as _};

const DAY_LEDGERS: u32 = 86_400 / 5;

/// What is used gets 30 days from now, as soon as less than 29 are left: the engine's own entry
/// and a policy's.
#[test]
fn whatever_is_used_is_renewed_in_time() {
    let t = setup();
    let e = &t.w.e;
    let policy = Key::Policy(t.pool.clone(), t.w.ustry.clone());
    let own = || e.as_contract(&t.p.address, || e.storage().instance().get_ttl());
    let entry = || e.as_contract(&t.p.address, || e.storage().persistent().get_ttl(&policy));
    let pass = |ledgers: u32| e.ledger().with_mut(|l| l.sequence_number += ledgers);

    for (until, after) in [
        (29 * DAY_LEDGERS - 1, 30 * DAY_LEDGERS),
        (29 * DAY_LEDGERS + 1, 29 * DAY_LEDGERS + 1),
    ] {
        pass(entry() - until);
        assert_eq!(entry(), until);
        assert!(t.p.policy(&t.pool, &t.w.ustry).is_some());
        assert_eq!(entry(), after);

        // Both ends fall on other days, so the engine's entry is brought to 30 days first.
        t.p.set_mode(&t.pool, &t.w.ustry, &Mode::Shadow);
        pass(own() - until);
        t.p.set_mode(&t.pool, &t.w.ustry, &Mode::Shadow);
        assert_eq!(own(), after);
        t.p.set_policy(&t.pool, &t.w.ustry, &t.policy(&t.w.ustry));
    }
}

/// Setting Shadow again leaves an incident alone that was opened in Shadow.
#[test]
fn shadow_set_twice_keeps_its_open_incident() {
    let t = setup();
    let ustry = &t.w.ustry;
    t.rounds(1, BAD);
    let i = t.trigger(ustry).unwrap();
    t.p.set_mode(&t.pool, ustry, &Mode::Shadow);
    assert_eq!(t.p.open_incident(&t.pool, ustry), Some(i));
}
