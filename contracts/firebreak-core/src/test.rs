extern crate std;

use super::*;
use proptest::prelude::*;
use soroban_sdk::{testutils::Address as _, vec, Env};

#[test]
fn severity_map() {
    assert_eq!(severity(0), Some(0));
    assert_eq!(severity(1), Some(0));
    assert_eq!(severity(2), Some(1));
    assert_eq!(severity(3), Some(1));
    assert_eq!(severity(4), Some(2));
    assert_eq!(severity(5), Some(2));
    assert_eq!(severity(6), Some(2));
    assert_eq!(severity(7), None);
}

#[test]
fn lane_table() {
    // 2 from {0,1,3}; the protective 3 -> 2 is allowed (both v2 pools sat at 3).
    for c in [0, 1, 3] {
        assert!(lane_allows(c, 2), "{c}->2");
    }
    for c in [2, 4, 5, 6, 7] {
        assert!(!lane_allows(c, 2), "{c}->2");
    }
    for c in [0, 1, 2, 3, 5, 6] {
        assert!(lane_allows(c, 4), "{c}->4");
    }
    assert!(!lane_allows(4, 4));
    assert!(!lane_allows(9, 4));
    for c in 0..8 {
        for t in [0, 1, 3, 5, 6] {
            assert!(!lane_allows(c, t));
        }
    }
}

#[test]
fn levels() {
    assert_eq!(check_level(2), Ok(()));
    assert_eq!(check_level(4), Ok(()));
    assert_eq!(check_level(3), Err(Error::UnstableLevel));
    for l in [0, 1, 5, 6, 99] {
        assert_eq!(check_level(l), Err(Error::LevelNotAllowed));
    }
}

#[test]
fn cooldown() {
    assert!(cooldown_elapsed(None, 0, 100));
    assert!(!cooldown_elapsed(Some(10), 109, 100));
    assert!(cooldown_elapsed(Some(10), 110, 100));
    assert!(!cooldown_elapsed(Some(u32::MAX - 1), u32::MAX - 1, 100));
}

#[test]
fn tally() {
    let env = Env::default();
    let (a, b) = (Address::generate(&env), Address::generate(&env));
    let t = tally_vote(&env, None, &a, 100, 10).unwrap();
    assert_eq!(t.voters.len(), 1);
    assert_eq!(
        tally_vote(&env, Some(t.clone()), &a, 101, 10),
        Err(Error::DuplicateVote)
    );
    let t2 = tally_vote(&env, Some(t.clone()), &b, 110, 10).unwrap();
    assert_eq!(t2.voters.len(), 2);
    // Outside the window the old votes are dropped.
    let t3 = tally_vote(&env, Some(t), &b, 111, 10).unwrap();
    assert_eq!(t3.opened, 111);
    assert_eq!(t3.voters, vec![&env, b]);
}

#[test]
fn quorum_set() {
    let env = Env::default();
    let (a, b) = (Address::generate(&env), Address::generate(&env));
    assert!(check_quorum_set(&vec![&env, a.clone(), b.clone()], 2).is_ok());
    assert!(check_quorum_set(&vec![&env, a.clone(), b.clone()], 0).is_err());
    assert!(check_quorum_set(&vec![&env, a.clone(), b.clone()], 3).is_err());
    assert!(check_quorum_set(&vec![&env, a.clone(), a], 1).is_err());
}

proptest! {
    /// The lane never produces status 0, 1 or 3 and never lowers severity.
    #[test]
    fn lane_never_lowers_or_sets_unstable(current in 0u32..16, target in 0u32..16) {
        if lane_allows(current, target) {
            prop_assert!(target == LEVEL_ON_ICE || target == LEVEL_FROZEN);
            prop_assert!(severity(target).unwrap() >= severity(current).unwrap());
            prop_assert!(current != target);
        }
    }

    /// Any sequence of lane moves from any start keeps severity non-decreasing.
    #[test]
    fn lane_sequences_monotonic(start in 0u32..7, targets in proptest::collection::vec(0u32..8, 0..20)) {
        let mut s = start;
        for t in targets {
            if lane_allows(s, t) {
                prop_assert!(severity(t) >= severity(s));
                s = t;
            }
        }
        prop_assert!(severity(s) >= severity(start));
    }
}
