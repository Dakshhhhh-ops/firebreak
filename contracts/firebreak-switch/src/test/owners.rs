//! What the pool's owners do: the hand-over, their own status, and the way out.

use super::*;
use firebreak_fixtures::deploy_pool;
use firebreak_guardian::{Guardian, GuardianClient};
use soroban_sdk::{
    testutils::{Events as _, MockAuth},
    xdr,
};
use std::rc::Rc;

const NOT_INSTALLED: Code = Err(Some(firebreak_door::Error::NotInstalled as u32));
/// Blend's own codes.
const BAD_REQUEST: Code = Err(Some(1200));
const STATUS_NOT_ALLOWED: Code = Err(Some(1204));

/// A classic account that needs 4 of 7 signatures, each of weight 1, like the
/// owner of Fixed v2.1's status admin.
struct Owners {
    address: Address,
    signers: List<Account>,
}

fn id(address: &Address) -> xdr::AccountId {
    match address.into() {
        xdr::ScAddress::Account(id) => id,
        _ => panic!("not an account"),
    }
}

fn call<'a>(
    contract: &'a Address,
    fn_name: &'a str,
    args: Vec<Val>,
    sub_invokes: &'a [MockAuthInvoke<'a>],
) -> MockAuthInvoke<'a> {
    MockAuthInvoke {
        contract,
        fn_name,
        args,
        sub_invokes,
    }
}

fn run(e: &Env, call: &MockAuthInvoke) -> Code {
    let func = Symbol::new(e, call.fn_name);
    let args = call.args.clone();
    code(e.try_invoke_contract::<Val, soroban_sdk::Error>(call.contract, &func, args))
}

impl Owners {
    fn new(e: &Env) -> Self {
        let mut signers: List<_> = (11..18).map(|n| Account::new(e, n, &[], 0)).collect();
        signers.sort_by_key(|s| id(&s.address)); // the order the network asks for
        let keys = signers.iter().map(|s| {
            let xdr::PublicKey::PublicKeyTypeEd25519(key) = id(&s.address).0;
            xdr::Signer {
                key: xdr::SignerKey::Ed25519(key),
                weight: 1,
            }
        });
        let address = Account::new(e, 10, &[], 0).address;
        let account = xdr::AccountEntry {
            account_id: id(&address),
            balance: 1_000_000_000,
            seq_num: xdr::SequenceNumber(1),
            num_sub_entries: 7,
            inflation_dest: None,
            flags: 0,
            home_domain: Default::default(),
            thresholds: xdr::Thresholds([0, 4, 4, 4]), // its own key counts for nothing
            signers: keys.collect::<List<_>>().try_into().unwrap(),
            ext: xdr::AccountEntryExt::V0,
        };
        let key = xdr::LedgerKey::Account(xdr::LedgerKeyAccount {
            account_id: id(&address),
        });
        let entry = xdr::LedgerEntry {
            last_modified_ledger_seq: 0,
            data: xdr::LedgerEntryData::Account(account),
            ext: xdr::LedgerEntryExt::V0,
        };
        e.host()
            .add_ledger_entry(&Rc::new(key), &Rc::new(entry), None)
            .unwrap();
        Owners { address, signers }
    }

    /// The first `n` of the seven sign. They sign the same bytes, so their
    /// signatures fit into one entry.
    fn sign(&self, e: &Env, call: &MockAuthInvoke, n: usize) {
        let mut entries: List<_> = self.signers.iter().map(|s| s.sign(e, call)).collect();
        let mut signatures = List::new();
        for entry in &entries[..n] {
            let xdr::SorobanCredentials::Address(c) = &entry.credentials else {
                unreachable!()
            };
            let xdr::ScVal::Vec(Some(one)) = &c.signature else {
                unreachable!()
            };
            signatures.extend(one.0.iter().cloned());
        }
        let mut entry = entries.swap_remove(0);
        if let xdr::SorobanCredentials::Address(c) = &mut entry.credentials {
            c.address = (&self.address).into();
            c.signature = xdr::ScVal::Vec(Some(xdr::ScVec(signatures.try_into().unwrap())));
        }
        e.set_auths(&[entry]);
    }

    /// Makes the call with three signatures, which must fail, and then with four.
    fn make(&self, e: &Env, call: MockAuthInvoke) {
        self.sign(e, &call, 3);
        assert!(run(e, &call).is_err(), "{} with three", call.fn_name);
        self.sign(e, &call, 4);
        assert_eq!(run(e, &call), Ok(()), "{} with four", call.fn_name);
    }
}

/// Two calls in and one call out, with nothing but real signatures. In between, the
/// owners choose with one more where the pool rests.
#[test]
fn four_of_seven_owners_hand_over_and_take_back() {
    let w = World::new();
    let owners = Owners::new(&w.e);
    let t = owned_by(w, owners.address.clone(), ON_ICE);
    let (e, us, until) = (&t.w.e, &t.owner, t.soon());
    let (switch, door) = (&t.switch.address, &t.door.address);
    let status_admin = &t.status_admin.address;
    let none = || Vec::new(e);
    let loan = [(BORROW, &t.w.usdc, 1)];

    let args = (switch, until).into_val(e);
    let transfer = [call(status_admin, "transfer_ownership", args, &[])];
    let args = (door, until).into_val(e);
    owners.make(e, call(switch, "hand_over", args, &transfer));
    assert_eq!((t.w.status(), t.direct(&t.user, &loan)), (0, Ok(())));
    owners.make(e, call(door, "install", none(), &[]));
    assert_eq!(t.direct(&t.user, &loan), NO_LOANS);
    assert_eq!(t.through(&t.user, &loan), DONE);
    let args = (FROZEN,).into_val(e);
    owners.make(e, call(switch, "set_closed_status", args, &[]));
    assert_eq!(t.through(&t.user, &loan), DONE);
    assert_eq!(t.w.status(), FROZEN);

    let ownership = [call(status_admin, "accept_ownership", none(), &[])];
    let role = [call(switch, "accept_admin", none(), &ownership)];
    owners.make(e, call(door, "give_back", (us,).into_val(e), &role));
    assert_eq!(t.status_admin.get_owner(), Some(us.clone()));
    assert_eq!((t.w.status(), t.direct(&t.user, &loan)), (0, Ok(())));
    let args = (&t.w.pool.address, FROZEN).into_val(e);
    owners.make(e, call(status_admin, "set_status", args, &[]));
    assert_eq!(t.w.status(), FROZEN);
}

/// A step that comes too early or from the wrong side fails and changes nothing.
#[test]
fn nothing_is_handed_over_halfway() {
    let t = bare();
    let (e, until) = (&t.w.e, t.soon());
    let as_before = || {
        assert_eq!((t.w.status(), t.door.installed()), (0, false));
        let loan = [(BORROW, &t.w.usdc, 1)];
        assert_eq!(t.direct(&t.user, &loan), Ok(()));
        assert_eq!(t.through(&t.user, &loan).map(|_| ()), NOT_INSTALLED);
    };
    let install = || code(t.door.try_install());
    assert_eq!(install(), fails(Error::NoOffer));
    t.switch.propose_admin(&t.door.address);
    assert_eq!(install(), fails(Error::NotReady));
    as_before();

    // Whoever signs such a call for somebody else's switch or door would lose the pool to
    // them. So it fails, even with every signature.
    let other = Address::generate(e);
    let switch = deploy_switch(e, &other, &t.w.pool.address, ON_ICE);
    let [behind, before] = [&switch.address, &t.switch.address]
        .map(|switch| deploy_door(e, &other, switch, &t.engine.address));
    e.mock_all_auths_allowing_non_root_auth();
    for taken in [
        switch.try_hand_over(&behind.address, &until),
        t.switch.try_hand_over(&before.address, &until),
    ] {
        assert_eq!(code(taken), fails(Error::WrongOwner));
    }
    assert!(t.switch.try_hand_over(&t.owner, &until).is_err()); // no door at all
    e.mock_all_auths();
    assert_eq!(t.status_admin.get_owner(), Some(t.owner.clone()));

    t.switch.hand_over(&t.door.address, &until);
    t.switch.propose_admin(&t.owner); // by mistake, instead of the door
    assert_eq!(install(), NOT_INSTALLED);
    as_before();
    assert_eq!(code(t.switch.try_close()), fails(Error::NotClosed));
    t.switch.propose_admin(&t.door.address);
    assert_eq!((install(), t.w.status()), (Ok(()), ON_ICE));
    let already = Err(Some(firebreak_door::Error::AlreadyClosed as u32));
    assert_eq!((install(), t.w.status()), (already, ON_ICE));
}

/// One call by the owners, and no request gets past it. Frozen, the pool takes no
/// deposits either, at any price. It also stays when the door leaves and comes back.
#[test]
fn a_stop_by_the_owners_holds() {
    for t in both() {
        let loan = [(BORROW, &t.w.usdc, 1)];
        for stop in [ON_ICE, FROZEN] {
            let held = |status| {
                assert_eq!((t.w.status(), t.switch.owners_status()), (status, stop));
                assert_eq!(t.direct(&t.user, &loan), NO_LOANS);
            };
            let closed = stop.max(t.rest);
            t.door.set_status(&stop);
            held(closed);
            assert_eq!(t.through(&t.user, &loan), STOPPED);
            for price in [ONE * 100, ONE] {
                t.round(price);
                for kind in [SUPPLY, SUPPLY_COLLATERAL] {
                    let deposit = t.through(&t.user, &[(kind, &t.w.xlm, 1)]);
                    assert_eq!(deposit, if stop == FROZEN { STOPPED } else { DONE });
                }
                assert_eq!(t.through(&t.user, &[(REPAY, &t.w.usdc, 1)]), DONE);
            }
            t.switch.close();
            held(closed);
            t.door.give_back(&t.owner);
            held(stop);
            t.hand_over();
            held(closed);
            t.door.set_status(&0);
            assert_eq!(t.w.status(), t.rest);
            assert_eq!(t.through(&t.user, &loan), DONE);
        }
    }
}

/// On ice or frozen while the door is closed: the owners can change it at any time.
/// It applies at once, and the pool has no other status in between.
#[test]
fn the_owners_choose_where_the_pool_rests() {
    let t = setup();
    let (e, pool) = (&t.w.e, &t.w.pool.address);
    let loan = [(BORROW, &t.w.usdc, 1)];
    let choose = |status: u32| code(t.switch.try_set_closed_status(&status));
    for level in [FROZEN, FROZEN, ON_ICE, FROZEN] {
        assert_eq!(choose(level), Ok(()));
        // Every status that Blend set in this call.
        let events = e.events().all().filter_by_contract(pool);
        let set = events.events().iter().map(|event| {
            let xdr::ContractEventBody::V0(body) = &event.body;
            body.data.clone()
        });
        assert_eq!(set.collect::<List<_>>(), [xdr::ScVal::U32(level)]);
        assert_eq!((t.w.status(), t.switch.closed_status()), (level, level));
        assert_eq!(t.direct(&t.user, &loan), NO_LOANS);
        assert_eq!(t.through(&t.user, &loan), DONE);
        assert_eq!(t.w.status(), level);
    }
    for other in [0, 1, 3, 5, SETUP, u32::MAX] {
        assert_eq!(choose(other), fails(Error::TwoOrFour));
    }
    // Blend may not allow 2 now. Then nothing changes.
    t.w.backstop.set_queued(&80);
    assert_eq!(choose(ON_ICE), STATUS_NOT_ALLOWED);
    assert_eq!((t.w.status(), t.switch.closed_status()), (FROZEN, FROZEN));
    t.w.backstop.set_queued(&0);
    // 4 is always allowed. So if the pool can't be put on ice again after a request, and
    // the door is stuck, one call by the owners helps.
    assert_eq!(choose(ON_ICE), Ok(()));
    t.w.backstop.set_queued(&80);
    let repay = [(REPAY, &t.w.usdc, 1)];
    assert_eq!(t.through(&t.user, &repay), Err(Some(1204)));
    assert_eq!(choose(FROZEN), Ok(()));
    assert_eq!(t.through(&t.user, &repay), DONE);
    t.w.backstop.set_queued(&0);
    // It doesn't lift a stop by the owners, and without the door it waits for one.
    t.door.set_status(&FROZEN);
    assert_eq!((choose(ON_ICE), t.w.status()), (Ok(()), FROZEN));
    t.door.set_status(&0);
    assert_eq!(t.w.status(), ON_ICE);
    t.door.give_back(&t.owner);
    assert_eq!((choose(FROZEN), t.w.status()), (Ok(()), 0));
    t.hand_over();
    assert_eq!(t.w.status(), FROZEN);

    let stranger = Address::generate(e);
    let args = (ON_ICE,).into_val(e);
    let invoke = call(&t.switch.address, "set_closed_status", args, &[]);
    e.mock_auths(&[MockAuth {
        address: &stranger,
        invoke: &invoke,
    }]);
    assert!(run(e, &invoke).is_err());
}

#[test]
#[should_panic(expected = "#105")]
fn a_switch_never_rests_open() {
    let t = bare();
    deploy_switch(&t.w.e, &t.owner, &t.w.pool.address, 0);
}

/// Owners who leave the status to Blend's own rule can go on doing that.
#[test]
fn blends_own_rule_decides_if_the_owners_want_that() {
    for t in both() {
        let loan = [(BORROW, &t.w.usdc, 1)];
        t.door.set_status(&LEVEL_UNSTABLE);
        assert_eq!(t.w.status(), t.rest);
        assert_eq!(t.through(&t.user, &loan), DONE);
        t.w.backstop.set_queued(&40); // enough for Blend to stop loans
        assert_eq!(t.through(&t.user, &loan), STOPPED);
        t.door.give_back(&t.owner);
        assert_eq!(t.w.status(), LEVEL_UNSTABLE);
        t.w.backstop.set_queued(&0);
        assert_eq!((t.w.pool.update_status(), t.w.status()), (1, 1));
        // The next hand-over sees that no admin set this status.
        t.switch.hand_over(&t.door.address, &t.soon());
        assert_eq!(t.switch.owners_status(), LEVEL_UNSTABLE);
    }
}

/// A pool in setup doesn't open for a loan. Its owners open it with a call of their own.
#[test]
fn a_pool_that_was_never_opened_stays_shut() {
    let t = bare();
    let (e, w) = (&t.w.e, &t.w);
    let id = deploy_pool(e, &t.owner, &w.feed.address, &w.backstop.address, &w.xlm);
    let pool = pool::Client::new(e, &id);
    let status_admin = deploy_status_admin(e, &t.owner);
    pool.propose_admin(&status_admin.address);
    status_admin.accept_admin(&id);
    let switch = deploy_switch(e, &t.owner, &id, ON_ICE);
    switch.hand_over(&t.door.address, &t.soon());
    let cfg = pool.get_config();
    assert_eq!((cfg.status, switch.owners_status()), (SETUP, FROZEN));
    // What a door does before and after a loan.
    for min in [CLOSED, cfg.min_collateral] {
        switch.update_pool(&cfg.bstop_rate, &cfg.max_positions, &min);
        assert_eq!(pool.get_config().status, FROZEN);
    }
    switch.set_status(&0);
    assert_eq!(pool.get_config().status, 0);
}

/// What a status admin can't do fails with a clear code, and changes nothing.
#[test]
fn everything_but_the_status_is_refused() {
    let t = setup();
    let (e, door, xlm) = (&t.w.e, &t.door, &t.w.xlm);
    let pool = pool::Client::new(e, &t.w.pool.address);
    let cfg = pool.get_config();
    let (rate, most, min) = (cfg.bstop_rate, cfg.max_positions, cfg.min_collateral);
    let update = |rate, most, min| code(door.try_update_pool(&rate, &most, &min));
    let no = fails(Error::StatusOnly);
    assert_eq!(update(rate + 1, most, min), no);
    assert_eq!(update(rate, most + 1, min), no);
    assert_eq!(update(rate, most, min + 1), no);
    assert_eq!(update(rate, most, min), Ok(())); // as it is already
    let config = pool.get_reserve(xlm).config;
    assert_eq!(code(door.try_queue_set_reserve(xlm, &config)), no);
    assert_eq!(code(door.try_cancel_set_reserve(xlm)), no);
    assert_eq!(code(door.try_set_emissions_config(&Vec::new(e))), no);
    assert_eq!(code(door.try_set_status(&1)), BAD_REQUEST); // Blend's own check
    assert_eq!((t.w.status(), t.switch.owners_status()), (ON_ICE, 0));
    assert_eq!((door.normal(), door.installed()), (min, true));
}

/// While the door is in charge nobody else commands the switch: not its owners, and not
/// somebody who signs for all that the pool itself would ask.
#[test]
fn only_the_door_gets_in() {
    let t = setup();
    let (e, us, until) = (&t.w.e, &t.owner, t.soon());
    let (switch, user) = (&t.switch.address, &t.user.address);
    let stranger = Address::generate(e);
    let cfg = t.w.pool.get_config();
    let open = (cfg.bstop_rate, cfg.max_positions, cfg.min_collateral);
    let loan = pool::FlashLoan {
        amount: UNIT,
        asset: t.w.usdc.clone(),
        contract: t.w.flash_receiver.clone(),
    };
    let list = t.requests(&[(SUPPLY, &t.w.xlm, 1)]);
    let calls: [(&str, Vec<Val>); 7] = [
        ("submit", (user, user, user, &list).into_val(e)),
        ("set_status", (0u32,).into_val(e)),
        ("update_pool", open.into_val(e)),
        ("flash_loan", (user, &loan, &list).into_val(e)),
        ("hand_over", (&t.door.address, until).into_val(e)),
        ("propose_admin", (us,).into_val(e)),
        ("return_status_admin", (us, until).into_val(e)),
    ];
    t.approve(&t.user);
    let xlm = TokenClient::new(e, &t.w.xlm);
    xlm.approve(user, &t.w.pool.address, &CAP, &until);
    for (func, args) in calls {
        let invoke = call(switch, func, args.clone(), &[]);
        let refused = || assert_eq!(run(e, &invoke), Err(None), "{func}"); // a signature is missing
        for who in [us, &stranger] {
            e.mock_auths(&[MockAuth {
                address: who,
                invoke: &invoke,
            }]);
            refused();
        }
        // The user signs all that the pool itself asks for.
        let paid = [(SUPPLY, &t.w.xlm, 1)];
        let paid: &Requests = if func == "submit" { &paid } else { &[] };
        t.sign(&t.user, &[&t.w.pool.address], func, &args, paid);
        refused();
        // The call itself is fine. A door hands nothing over, though: it isn't its own owner.
        e.mock_all_auths_allowing_non_root_auth();
        let fine = match func {
            "hand_over" => fails(Error::WrongOwner),
            _ => Ok(()),
        };
        assert_eq!(run(e, &invoke), fine, "{func}");
    }
}

/// If a new owner doesn't sign, the ownership waits for them. Installing the door
/// ends that offer: otherwise they could take a pool that the door has closed.
#[test]
fn the_status_admin_waits_for_a_new_owner_who_has_not_signed() {
    let t = bare();
    let (e, until) = (&t.w.e, t.soon());
    let to = Address::generate(e);
    let owner = || t.status_admin.get_owner().unwrap();
    let args = (&to, until).into_val(e);
    let offer = call(&t.switch.address, "return_status_admin", args, &[]);
    t.switch.hand_over(&t.door.address, &until);
    e.mock_auths(&[MockAuth {
        address: &t.owner,
        invoke: &offer,
    }]);
    assert_eq!(
        (run(e, &offer), owner()),
        (Ok(()), t.switch.address.clone())
    );
    e.mock_all_auths();
    t.door.install();
    t.status_admin.accept_ownership(); // the offer is now the switch's own
    assert_eq!(owner(), t.switch.address);
    // A successor who hasn't signed `give_back` takes the role with one call and
    // the status admin with the next.
    t.door.give_back(&to);
    assert_eq!(t.switch.get_admin(), t.door.address);
    t.switch.accept_admin();
    assert_eq!(
        (t.switch.get_admin(), owner()),
        (to.clone(), t.switch.address.clone())
    );
    assert_eq!(run(e, &offer), Ok(()));
    assert_eq!(owner(), to);
}

/// Whoever takes over from the owners is the owner. The former ones keep no say, on none
/// of the three ways to the successor's own door. A successor who doesn't start with
/// `hand_over` has less of a say as well: the switch doesn't know whose that door is.
#[test]
fn a_former_owner_has_no_say_left() {
    for way in ["hand_over", "propose_admin", "from door to door"] {
        let t = setup();
        let (e, switch) = (&t.w.e, &t.switch);
        let next = Address::generate(e);
        let door = deploy_door(e, &next, &switch.address, &t.engine.address);
        let may = |who: &Address| {
            [FROZEN, ON_ICE].map(|status| {
                let args = (status,).into_val(e);
                let invoke = call(&switch.address, "set_closed_status", args, &[]);
                e.mock_auths(&[MockAuth {
                    address: who,
                    invoke: &invoke,
                }]);
                let r = run(e, &invoke);
                e.mock_all_auths();
                r.is_ok()
            })
        };
        let both = || [&t.owner, &next].map(may);
        assert_eq!(both(), [[true; 2], [false; 2]]);
        if way == "from door to door" {
            t.door.give_back(&door.address);
        } else {
            t.door.give_back(&next);
            switch.accept_admin();
            assert_eq!(switch.owner(), next);
            assert_eq!(both(), [[false; 2], [true; 2]]);
            if way == "hand_over" {
                switch.hand_over(&door.address, &t.soon());
            } else {
                switch.propose_admin(&door.address);
            }
        }
        door.install();
        let knows = way == "hand_over";
        let owner = if knows { &next } else { &door.address };
        assert_eq!((&switch.owner(), t.w.status()), (owner, ON_ICE));
        assert_eq!(both(), [[false; 2], [knows; 2]], "{way}");
        assert_eq!(code(t.door.try_install()), fails(Error::NoOffer));
        door.give_back(&next);
        if !knows {
            switch.return_status_admin(&next, &t.soon());
        }
        assert_eq!(t.status_admin.get_owner(), Some(next));
    }
}

/// Blend refuses status 0 while many of those who insure the pool want to leave,
/// and later status 2 as well. The way out works all the same. The pool then stays
/// on ice or frozen until its owners may open it.
#[test]
fn the_way_out_does_not_depend_on_the_insurance() {
    for t in both() {
        let loan = [(BORROW, &t.w.usdc, 1)];
        let deposit = [(SUPPLY, &t.w.xlm, 1)];
        t.w.backstop.set_queued(&55);
        assert_eq!(t.through(&t.user, &loan), STOPPED);
        assert_eq!(t.through(&t.user, &deposit), DONE);
        assert_eq!(t.through(&t.user, &[(REPAY, &t.w.usdc, 1)]), DONE);
        t.door.give_back(&t.owner);
        assert_eq!(t.w.status(), ON_ICE); // also if it rested frozen
        t.w.backstop.set_queued(&0);
        t.status_admin.set_status(&t.w.pool.address, &0);
        t.hand_over();
        t.w.backstop.set_queued(&80);
        // Blend no longer lets the pool be put on ice, so nothing gets through a door
        // that would have to. Straight at the pool everybody can still pay back.
        let repay = [(REPAY, &t.w.usdc, 1)];
        let closes = t.rest == FROZEN;
        let answer = if closes { DONE } else { Err(Some(1204)) };
        assert_eq!(t.through(&t.user, &repay), answer);
        assert_eq!(t.direct(&t.user, &repay), Ok(()));
        t.door.give_back(&t.owner);
        assert_eq!(t.status_admin.get_owner(), Some(t.owner.clone()));
        assert_eq!(t.w.status(), t.rest);
        t.w.backstop.set_queued(&0);
        t.status_admin.set_status(&t.w.pool.address, &0);
        assert_eq!(t.direct(&t.user, &loan), Ok(()));
    }
}

/// Closing on ice needs Blend's consent, so the way in may have to wait. Whoever
/// stops halfway can turn back.
#[test]
fn whoever_stops_halfway_can_turn_back() {
    let t = bare();
    t.w.backstop.set_queued(&80);
    t.switch.hand_over(&t.door.address, &t.soon());
    assert_eq!(code(t.door.try_install()), STATUS_NOT_ALLOWED);
    t.switch.return_status_admin(&t.owner, &t.soon());
    assert_eq!(t.status_admin.get_owner(), Some(t.owner.clone()));
    assert_eq!((t.door.installed(), t.w.status()), (false, 0));
}

/// Both need to own the status admin. So a pool has the emergency stop or the door.
#[test]
fn the_emergency_stop_and_the_door_exclude_each_other() {
    let t = setup();
    let e = &t.w.e;
    let stop = e.register(Guardian, (&t.owner, None::<Address>));
    let accept = GuardianClient::new(e, &stop).try_accept_status_admin(&t.status_admin.address);
    let wrong_owner = Err(Some(firebreak_guardian::Error::WrongOwner as u32));
    assert_eq!(code(accept), wrong_owner);
    let offer = (&stop, t.soon()).into_val(e);
    let offer = call(&t.status_admin.address, "transfer_ownership", offer, &[]);
    e.mock_auths(&[MockAuth {
        address: &t.owner,
        invoke: &offer,
    }]);
    assert!(run(e, &offer).is_err()); // it isn't the owners' to give any more
}
