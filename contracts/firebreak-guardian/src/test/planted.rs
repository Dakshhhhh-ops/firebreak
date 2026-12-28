//! Tests for the mistakes that cargo-mutants planted and that no other test noticed:
//! eval/planted-bugs/README.md

use super::*;
use soroban_sdk::{
    testutils::{
        storage::{Instance as _, Persistent as _},
        Events as _,
    },
    Event as _,
};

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

/// Whatever the DAO does through the guardian is recorded, with the function's name and the pool
/// or status-admin that it was about.
#[test]
fn every_call_of_the_dao_leaves_its_record() {
    let t = setup();
    let (e, this) = (&t.w.e, &t.g.address);
    for (name, call) in dao_calls() {
        assert!(call(&t), "{name}");
        let events = e.events().all().filter_by_contract(this);
        let func = name.trim_start_matches("try_");
        let pool = match func {
            "set_policy_engine" => {
                let engine = Some(t.engine.clone());
                assert_eq!(events, [EngineSet { engine }.to_xdr(e, this)]);
                continue;
            }
            "accept_status_admin" | "return_status_admin" => t.sa.address.clone(),
            _ => t.w.pool.address.clone(),
        };
        let func = Symbol::new(e, func);
        assert_eq!(events, [DaoCall { pool, func }.to_xdr(e, this)], "{name}");
    }
}

/// Ready means both: the DAO listed the pool, and it is the DAO's engine that asks.
#[test]
fn only_a_listed_pool_and_the_set_engine_are_ready() {
    let t = setup();
    let (g, pool) = (&t.g, &t.w.pool.address);
    let other = Address::generate(&t.w.e);
    assert_eq!((g.is_target(pool), g.is_target(&other)), (true, false));
    assert!(g.is_ready(pool, &t.engine));
    assert!(!g.is_ready(pool, &other));
    g.set_target(pool, &false);
    assert!(!g.is_target(pool));
    assert!(!g.is_ready(pool, &t.engine));
}
