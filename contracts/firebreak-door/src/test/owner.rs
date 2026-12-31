//! What the owner can do, and that nobody else can.

use super::*;
use soroban_sdk::testutils::MockAuth;

/// From here on, exactly `who`'s signature on the door's `fn_name(args)`, and nothing else.
fn sign(t: &T, who: &Address, fn_name: &str, args: Vec<Val>) {
    let invoke = MockAuthInvoke {
        contract: &t.door.address,
        fn_name,
        args,
        sub_invokes: &[],
    };
    t.w.e.mock_auths(&[MockAuth {
        address: who,
        invoke: &invoke,
    }]);
}

/// A stranger's own signature on the call is refused; the owner's, alone, gets in.
fn only_the_owners_signature<A, B, C>(
    t: &T,
    fn_name: &str,
    args: Vec<Val>,
    call: impl Fn() -> Result<Result<A, B>, C>,
) {
    let stranger = Address::generate(&t.w.e);
    sign(t, &stranger, fn_name, args.clone());
    assert!(call().is_err(), "{fn_name} took a stranger's signature");
    sign(t, &t.owner, fn_name, args);
    assert!(matches!(call(), Ok(Ok(_))), "{fn_name} refused the owner");
}

/// A contract with no functions the door knows.
#[contract]
pub struct Nothing;

#[contractimpl]
impl Nothing {
    pub fn nothing(_e: Env) {}
}

/// Straight to the pool, for one USDC.
fn borrow_directly(t: &T) -> Code {
    t.direct(&t.user, &[(BORROW, &t.w.usdc, 1)])
}

#[test]
fn before_installation_the_pool_is_as_it_was() {
    let t = bare();
    let not_yet: Answer = Err(Some(Error::NotInstalled as u32));
    assert_eq!(t.through(&t.user, &[(BORROW, &t.w.usdc, 1)]), not_yet);
    assert_eq!(
        t.flash(&t.user, &t.w.flash_receiver, 1, 0),
        (Ok(()), not_yet)
    );
    assert_eq!((t.min(), borrow_directly(&t)), (NORMAL, Ok(())));
    assert!(!t.door.installed());
    t.door.install();
    assert_eq!((t.min(), t.door.normal()), (CLOSED, NORMAL));
    assert_eq!(borrow_directly(&t), Err(Some(MIN_COLLATERAL)));
}

/// Without the owner's normal number there would be nothing to go back to.
#[test]
fn a_pool_that_is_already_closed_cannot_be_installed() {
    let t = bare();
    let cfg = t.pool.get_config();
    let (rate, positions) = (&cfg.bstop_rate, &cfg.max_positions);
    t.pool.update_pool(rate, positions, &CLOSED);
    assert_eq!(t.door.try_install(), Err(Ok(Error::AlreadyClosed)));
    assert_eq!(t.pool.get_admin(), t.w.admin); // the role didn't move either
}

/// The admin offers the role to the owner instead of the door. The owner signs
/// `install`, and that signature would take the offer. The door would then close
/// a pool that it can't open for anybody.
#[test]
fn install_fails_if_the_role_was_offered_to_the_owner() {
    let t = bare();
    t.pool.propose_admin(&t.owner);
    assert_eq!(t.door.try_install(), Err(Ok(Error::NotInstalled)));
    let nothing_changed = (t.w.admin.clone(), NORMAL, false);
    let now = (t.pool.get_admin(), t.min(), t.door.installed());
    assert_eq!(now, nothing_changed);
    assert_eq!(borrow_directly(&t), Ok(()));
    t.pool.propose_admin(&t.door.address);
    t.door.install();
    let now = (t.pool.get_admin(), t.min(), t.door.installed());
    assert_eq!(now, (t.door.address.clone(), CLOSED, true));
}

/// How to change doors. One below the largest number is as closed as the largest,
/// and the next door accepts it.
#[test]
fn between_two_doors_the_pool_stays_closed() {
    let t = setup();
    let (e, cfg) = (&t.w.e, t.pool.get_config());
    let loan = [(BORROW, &t.w.usdc, 1)];
    let out = [(WITHDRAW_COLLATERAL, &t.w.ustry, 1)];
    // Status 2 is not enough: it stops loans, but not collateral that leaves.
    t.door.set_status(&2);
    t.door.give_back(&t.owner);
    assert_eq!(t.direct(&t.user, &loan), Err(Some(1206)));
    assert_eq!(t.direct(&t.user, &out), Ok(()));
    t.pool.propose_admin(&t.door.address);
    t.door.install();
    t.door.set_status(&0);

    let next = deploy_door(e, &t.owner, &t.pool.address, &t.engine.address);
    for asset in t.assets() {
        next.set_rule(asset, &CAP, &100);
    }
    let nobody = |step: &str| {
        for ask in [&loan, &out] {
            let answer = t.direct(&t.user, ask);
            assert_eq!(answer, Err(Some(MIN_COLLATERAL)), "{step}");
        }
    };
    let number = |door: &DoorClient, min| {
        door.update_pool(&cfg.bstop_rate, &cfg.max_positions, &min);
    };
    number(&t.door, CLOSED - 1);
    nobody("still the old door");
    t.door.give_back(&next.address);
    nobody("offered to the next door");
    next.install();
    nobody("installed");
    assert_eq!((t.min(), next.normal()), (CLOSED, CLOSED - 1));
    number(&next, NORMAL);
    nobody("the real number is back");
    assert_eq!((t.min(), next.normal()), (CLOSED, NORMAL));
    let t = T { door: next, ..t };
    assert_eq!(t.pool.get_admin(), t.door.address);
    assert_eq!(t.through(&t.user, &[(BORROW, &t.w.usdc, 1)]), DONE);
}

/// The pool shows the maximum all the time. The owner's new number counts inside.
#[test]
fn the_owner_changes_the_normal_number_without_opening() {
    let t = setup();
    let normal = NORMAL * 120; // 600 dollars
    t.door.update_pool(&2_000_000, &6, &normal);
    let cfg = t.pool.get_config();
    let shown = (cfg.bstop_rate, cfg.max_positions, cfg.min_collateral);
    assert_eq!(shown, (2_000_000, 6, CLOSED));
    assert_eq!(t.door.normal(), normal);
    // 1,000 USTRY count for 750 dollars, 700 of them for 525.
    assert_eq!(t.through(&t.user, &[(BORROW, &t.w.usdc, 1)]), DONE);
    let out = [(WITHDRAW_COLLATERAL, &t.w.ustry, 300)];
    assert_eq!(t.through(&t.user, &out), Err(Some(MIN_COLLATERAL)));
    // Blend refuses a negative number, and then nothing is stored.
    assert!(t.door.try_update_pool(&2_000_000, &6, &-1).is_err());
    assert_eq!((t.door.normal(), t.min()), (normal, CLOSED));
}

#[test]
fn the_other_admin_functions_leave_the_door_closed() {
    let t = setup();
    let (door, pool, xlm) = (&t.door, &t.pool, &t.w.xlm);
    door.set_status(&2);
    assert_eq!((t.w.status(), t.min()), (2, CLOSED));
    let frozen = t.through(&t.user, &[(BORROW, &t.w.usdc, 1)]);
    assert_eq!(frozen, Err(Some(1206))); // the pool's status counts as ever
    door.set_status(&0);
    let mut config = pool.get_reserve(xlm).config;
    config.c_factor = 5_000_000;
    door.queue_set_reserve(xlm, &config);
    door.cancel_set_reserve(xlm);
    door.queue_set_reserve(xlm, &config);
    t.w.e.ledger().with_mut(|l| l.timestamp += 7 * 86_400);
    pool.set_reserve(xlm);
    assert_eq!(pool.get_reserve(xlm).config.c_factor, 5_000_000);
    let emissions = pool::ReserveEmissionMetadata {
        res_index: 0,
        res_type: 1,
        share: 10_000_000,
    };
    door.set_emissions_config(&vec![&t.w.e, emissions]);
    assert_eq!(t.min(), CLOSED);
}

/// One call, one signature: the owner gets the role and the old number back.
#[test]
fn give_back_returns_everything_in_one_call() {
    let t = setup();
    let e = &t.w.e;
    let (door, pool) = (&t.door.address, &t.pool.address);
    let owner = Account::new(e, 9, &[], 0);
    let door2 = deploy_door(e, &owner.address, pool, &t.engine.address);
    let mine = door2.address.clone();
    t.door.give_back(&mine); // from one door to the next: this one stays on offer
    assert_eq!((t.pool.get_admin(), t.min()), (door.clone(), NORMAL));
    door2.install();
    assert_eq!((t.pool.get_admin(), t.min()), (mine.clone(), CLOSED));

    let accept = MockAuthInvoke {
        contract: pool,
        fn_name: "accept_admin",
        args: ().into_val(e),
        sub_invokes: &[],
    };
    e.set_auths(&[owner.sign(
        e,
        &MockAuthInvoke {
            contract: &mine,
            fn_name: "give_back",
            args: (&owner.address,).into_val(e),
            sub_invokes: &[accept],
        },
    )]);
    door2.give_back(&owner.address);
    let back = (owner.address.clone(), NORMAL);
    assert_eq!((t.pool.get_admin(), t.min()), back);
    assert!(!door2.installed());
    assert_eq!(borrow_directly(&t), Ok(()));
    // Nothing left to give: the owner's signature no longer reaches the pool through it.
    let again = MockAuthInvoke {
        contract: &mine,
        fn_name: "give_back",
        args: (&t.owner,).into_val(e),
        sub_invokes: &[],
    };
    e.set_auths(&[owner.sign(e, &again)]);
    assert!(door2.try_give_back(&t.owner).is_err());
}

/// It works without feeds, without the engine and with every price bad.
#[test]
fn give_back_needs_nothing_but_the_owner() {
    let t = setup();
    t.round(ONE * 100);
    t.w.e.ledger().with_mut(|l| l.timestamp += 90 * 86_400);
    for id in [&t.engine.address, &t.w.feed.address, &t.second.address] {
        t.w.e.register_at(id, Nothing, ());
    }
    let asked = t.through(&t.user, &[(BORROW, &t.w.usdc, 1)]);
    assert_eq!(asked, refused(&t.w.usdc, Why::EngineFailed));
    let e = &t.w.e;
    let accept = MockAuthInvoke {
        contract: &t.pool.address,
        fn_name: "accept_admin",
        args: ().into_val(e),
        sub_invokes: &[],
    };
    e.mock_auths(&[MockAuth {
        address: &t.owner,
        invoke: &MockAuthInvoke {
            contract: &t.door.address,
            fn_name: "give_back",
            args: (&t.owner,).into_val(e),
            sub_invokes: &[accept],
        },
    }]);
    t.door.give_back(&t.owner);
    assert_eq!((t.pool.get_admin(), t.min()), (t.owner.clone(), NORMAL));
}

/// If the new admin doesn't sign, the number is back at once and the role waits.
#[test]
fn give_back_works_without_the_new_admins_signature() {
    let t = setup();
    let e = &t.w.e;
    let to = Address::generate(e);
    e.mock_auths(&[MockAuth {
        address: &t.owner,
        invoke: &MockAuthInvoke {
            contract: &t.door.address,
            fn_name: "give_back",
            args: (&to,).into_val(e),
            sub_invokes: &[],
        },
    }]);
    t.door.give_back(&to);
    assert_eq!(
        (t.pool.get_admin(), t.min()),
        (t.door.address.clone(), NORMAL)
    );
    assert_eq!(borrow_directly(&t), Ok(()));
    let off: Answer = Err(Some(Error::NotInstalled as u32));
    assert_eq!(t.through(&t.user, &[(BORROW, &t.w.usdc, 1)]), off);
    // The owner's lane still works and doesn't close anything now.
    sign(
        &t,
        &t.owner,
        "update_pool",
        (1_000_000u32, 4u32, 7 * ONE).into_val(e),
    );
    t.door.update_pool(&1_000_000, &4, &(7 * ONE));
    assert_eq!(t.min(), 7 * ONE);
    let accept = MockAuthInvoke {
        contract: &t.pool.address,
        fn_name: "accept_admin",
        args: ().into_val(e),
        sub_invokes: &[],
    };
    t.pool
        .mock_auths(&[MockAuth {
            address: &to,
            invoke: &accept,
        }])
        .accept_admin();
    assert_eq!((t.pool.get_admin(), t.min()), (to, 7 * ONE));
}

/// Installing again ends the offer. Otherwise `to` could take a closed pool later.
#[test]
fn installing_again_withdraws_an_open_offer() {
    let t = setup();
    let e = &t.w.e;
    let to = Address::generate(e);
    e.mock_auths(&[MockAuth {
        address: &t.owner,
        invoke: &MockAuthInvoke {
            contract: &t.door.address,
            fn_name: "give_back",
            args: (&to,).into_val(e),
            sub_invokes: &[],
        },
    }]);
    t.door.give_back(&to);
    sign(&t, &t.owner, "install", ().into_val(e));
    t.door.install();
    assert_eq!((t.min(), t.door.normal()), (CLOSED, NORMAL));
    let accept = MockAuthInvoke {
        contract: &t.pool.address,
        fn_name: "accept_admin",
        args: ().into_val(e),
        sub_invokes: &[],
    };
    let door_signs = [MockAuth {
        address: &t.door.address,
        invoke: &accept,
    }];
    t.pool.mock_auths(&door_signs).accept_admin(); // the offer is now the door's own
    assert_eq!(t.pool.get_admin(), t.door.address);
    e.mock_all_auths(); // the borrower's own signature for the loan below; no owner call follows
    assert_eq!(t.through(&t.user, &[(BORROW, &t.w.usdc, 1)]), DONE);
}

#[test]
fn a_rule_needs_a_policy_with_a_second_source() {
    let t = bare();
    let xlm = &t.w.xlm;
    let try_rule = |cap: i128, gap: u32| match t.door.try_set_rule(xlm, &cap, &gap) {
        Ok(r) => r.map_err(|_| None),
        Err(r) => Err(r.ok()),
    };
    let invalid = Err(Some(Error::InvalidRule));
    assert_eq!(try_rule(CAP, 100), invalid);
    t.set_policy(xlm, &t.w.feed.address, false);
    assert_eq!(try_rule(-1, 100), invalid);
    assert_eq!(try_rule(CAP, 10_000), invalid);
    assert_eq!(try_rule(CAP, 9_999), Ok(()));
    let mut policy = t.engine.policy(&t.pool.address, xlm).unwrap();
    policy.refs = Vec::new(&t.w.e);
    t.engine.set_policy(&t.pool.address, xlm, &policy);
    assert_eq!(try_rule(CAP, 100), invalid);
}

/// Every owner function, called by a stranger.
#[test]
fn only_the_owner_gets_in() {
    let t = setup();
    let (e, door) = (&t.w.e, &t.door);
    let stranger = Address::generate(e);
    let emissions = Vec::<pool::ReserveEmissionMetadata>::new(e);
    e.set_auths(&[]);
    assert!(door.try_install().is_err());
    assert!(door.try_give_back(&stranger).is_err());
    assert!(door.try_set_rule(&t.w.xlm, &CAP, &100).is_err());
    assert!(door.try_update_pool(&1_000_000, &4, &0).is_err());
    assert!(door.try_set_status(&0).is_err());
    let config = t.pool.get_reserve(&t.w.xlm).config;
    assert!(door.try_queue_set_reserve(&t.w.xlm, &config).is_err());
    assert!(door.try_cancel_set_reserve(&t.w.xlm).is_err());
    assert!(door.try_set_emissions_config(&emissions).is_err());
    // And the same with somebody's valid signature that isn't the owner's.
    assert_eq!(door.owner(), t.owner);
    only_the_owners_signature(&t, "set_status", (2u32,).into_val(e), || {
        door.try_set_status(&2)
    });
    assert_eq!((t.w.status(), t.min(), door.normal()), (2, CLOSED, NORMAL));
}

// One test per owner call: a stranger's signature fails, the owner's alone passes.

#[test]
fn install_takes_only_the_owners_signature() {
    let t = bare();
    let e = &t.w.e;
    only_the_owners_signature(&t, "install", ().into_val(e), || t.door.try_install());
    assert!(t.door.installed());
}

#[test]
fn give_back_takes_only_the_owners_signature() {
    let t = setup();
    let e = &t.w.e;
    let to = Address::generate(e);
    only_the_owners_signature(&t, "give_back", (&to,).into_val(e), || {
        t.door.try_give_back(&to)
    });
    assert_eq!((t.min(), t.door.installed()), (NORMAL, false));
}

#[test]
fn set_rule_takes_only_the_owners_signature() {
    let t = setup();
    let (e, xlm) = (&t.w.e, &t.w.xlm);
    let args = (xlm, CAP / 2, 200u32).into_val(e);
    only_the_owners_signature(&t, "set_rule", args, || {
        t.door.try_set_rule(xlm, &(CAP / 2), &200)
    });
    let rule = t.door.rule(xlm).unwrap();
    assert_eq!((rule.cap, rule.max_gap_bps), (CAP / 2, 200));
}

#[test]
fn update_pool_takes_only_the_owners_signature() {
    let t = setup();
    let e = &t.w.e;
    let normal = 7 * NORMAL;
    let args = (1_000_000u32, 4u32, normal).into_val(e);
    only_the_owners_signature(&t, "update_pool", args, || {
        t.door.try_update_pool(&1_000_000, &4, &normal)
    });
    assert_eq!((t.door.normal(), t.min()), (normal, CLOSED));
}

#[test]
fn set_status_takes_only_the_owners_signature() {
    let t = setup();
    let e = &t.w.e;
    only_the_owners_signature(&t, "set_status", (2u32,).into_val(e), || {
        t.door.try_set_status(&2)
    });
    assert_eq!(t.w.status(), 2);
}

#[test]
fn queue_set_reserve_takes_only_the_owners_signature() {
    let t = setup();
    let (e, xlm) = (&t.w.e, &t.w.xlm);
    let mut config = t.pool.get_reserve(xlm).config;
    config.c_factor = 5_000_000;
    only_the_owners_signature(&t, "queue_set_reserve", (xlm, &config).into_val(e), || {
        t.door.try_queue_set_reserve(xlm, &config)
    });
}

#[test]
fn cancel_set_reserve_takes_only_the_owners_signature() {
    let t = setup();
    let (e, xlm) = (&t.w.e, &t.w.xlm);
    let config = t.pool.get_reserve(xlm).config;
    t.door.queue_set_reserve(xlm, &config); // setup, still under mock_all_auths
    only_the_owners_signature(&t, "cancel_set_reserve", (xlm,).into_val(e), || {
        t.door.try_cancel_set_reserve(xlm)
    });
}

#[test]
fn set_emissions_config_takes_only_the_owners_signature() {
    let t = setup();
    let e = &t.w.e;
    let emissions = vec![
        e,
        pool::ReserveEmissionMetadata {
            res_index: 0,
            res_type: 1,
            share: 10_000_000,
        },
    ];
    only_the_owners_signature(
        &t,
        "set_emissions_config",
        (&emissions,).into_val(e),
        || t.door.try_set_emissions_config(&emissions),
    );
}

#[cfg(feature = "worst-price")]
#[test]
fn set_require_all_refs_takes_only_the_owners_signature() {
    let t = setup();
    let e = &t.w.e;
    only_the_owners_signature(&t, "set_require_all_refs", (true,).into_val(e), || {
        t.door.try_set_require_all_refs(&true)
    });
    assert!(t.door.require_all_refs());
}
