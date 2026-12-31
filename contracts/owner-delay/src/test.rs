extern crate std;

use super::*;
use firebreak_door::{Door, DoorClient};
use firebreak_fixtures::World;
use firebreak_policy::{
    Asset as Name, Mode, Policy, PolicyEngine, PolicyEngineClient, RefCfg, RefSource,
};
use soroban_sdk::testutils::{Address as _, Events as _, Ledger, MockAuth, MockAuthInvoke};
use soroban_sdk::xdr::{Limited, Limits, ReadXdr, ScSpecEntry};
use soroban_sdk::{vec, Event as _};

const DELAY: u64 = 300;
const GRACE: u64 = 600;
const CAP: i128 = 1_000;

/// A price feed that only says how many decimals it has, which is all `set_rule` asks.
#[contract]
struct Feed;

#[contractimpl]
impl Feed {
    pub fn decimals(_e: Env) -> u32 {
        14
    }
}

struct T {
    e: Env,
    admin: Address,
    pool: Address,
    asset: Address,
    policy: Policy,
    lock: DoorClient<'static>,
    engine: PolicyEngineClient<'static>,
    delay: OwnerDelayClient<'static>,
}

/// A fresh lock v3 owned by the delay contract, with a policy for one asset in its engine,
/// whose DAO and guardian are the delay contract too.
fn setup() -> T {
    let e = Env::default();
    e.mock_all_auths();
    let (admin, pool, asset) = (
        Address::generate(&e),
        Address::generate(&e),
        Address::generate(&e),
    );
    // The lock's owner and the engine's DAO is the delay contract, made after them at a known address.
    let delay_id = Address::generate(&e);
    let engine = e.register(PolicyEngine, (&delay_id, &delay_id));
    let second = RefCfg {
        source: RefSource::Sep40(Address::generate(&e), Name::Stellar(asset.clone())),
        max_age: 600,
    };
    let policy = Policy {
        feed: e.register(Feed, ()),
        feed_asset: Name::Stellar(asset.clone()),
        records: 19,
        min_history: 18,
        max_dev_bps: 750,
        max_age: 600,
        refs: vec![&e, second],
        ref_max_dev_bps: 690,
        require_ref: false,
        level: 2,
        min_hold_ledgers: 360,
        normal_rounds: 6,
        band_bps: 750,
    };
    // Fixture only, signed by the mock: the first policy, before the delay contract exists.
    PolicyEngineClient::new(&e, &engine).set_policy(&pool, &asset, &policy);
    let lock = e.register(Door, (&delay_id, &pool, &engine));
    e.register_at(
        &delay_id,
        OwnerDelay,
        (&admin, &lock, &engine, DELAY, GRACE),
    );
    e.set_auths(&[]); // from here on every signature is real
    T {
        lock: DoorClient::new(&e, &lock),
        engine: PolicyEngineClient::new(&e, &engine),
        delay: OwnerDelayClient::new(&e, &delay_id),
        admin,
        pool,
        asset,
        policy,
        e,
    }
}

impl T {
    fn signed_queue(&self, who: &Address, call: &Call) -> Result<u32, ()> {
        let args = (call.clone(),).into_val(&self.e);
        let invoke = MockAuthInvoke {
            contract: &self.delay.address,
            fn_name: "queue",
            args,
            sub_invokes: &[],
        };
        self.delay
            .mock_auths(&[MockAuth {
                address: who,
                invoke: &invoke,
            }])
            .try_queue(call)
            .map(|r| r.unwrap())
            .map_err(|_| ())
    }
    fn set_rule(&self) -> Call {
        call(&self.e, "set_rule", (self.asset.clone(), CAP, 100u32))
    }
    fn wait(&self, seconds: u64) {
        self.e.ledger().with_mut(|l| l.timestamp += seconds);
    }
    /// The engine's set_policy for the asset, with a band of `band_bps`.
    fn set_policy(&self, band_bps: u32) -> Call {
        let policy = Policy {
            band_bps,
            ..self.policy.clone()
        };
        engine_call(
            &self.e,
            "set_policy",
            (self.pool.clone(), self.asset.clone(), policy),
        )
    }
    fn band(&self) -> u32 {
        self.engine
            .policy(&self.pool, &self.asset)
            .unwrap()
            .band_bps
    }
}

fn call(e: &Env, name: &str, args: impl IntoVal<Env, Vec<Val>>) -> Call {
    Call {
        target: Target::Lock,
        name: Symbol::new(e, name),
        args: args.into_val(e),
    }
}

fn engine_call(e: &Env, name: &str, args: impl IntoVal<Env, Vec<Val>>) -> Call {
    Call {
        target: Target::Engine,
        ..call(e, name, args)
    }
}

#[test]
fn a_change_runs_only_after_the_delay() {
    let t = setup();
    let id = t.signed_queue(&t.admin, &t.set_rule()).unwrap();
    assert_eq!(
        t.delay.get(&id).unwrap().runs_at,
        t.e.ledger().timestamp() + DELAY
    );
    assert_eq!(t.delay.try_run(&id), Err(Ok(Error::TooEarly)));
    t.wait(DELAY - 1);
    assert_eq!(t.delay.try_run(&id), Err(Ok(Error::TooEarly)));
    assert!(t.lock.rule(&t.asset).is_none());
    t.wait(1);
    t.delay.run(&id); // nobody signs: the lock takes its owner's own call as authorized
    assert_eq!(t.lock.rule(&t.asset).unwrap().cap, CAP);
    assert!(t.delay.get(&id).is_none());
    assert_eq!(t.delay.next(), id + 1);
    assert_eq!(t.delay.try_run(&id), Err(Ok(Error::NotQueued))); // once only
}

#[test]
fn give_back_waits_too() {
    let t = setup();
    let id = t
        .signed_queue(&t.admin, &call(&t.e, "give_back", (t.admin.clone(),)))
        .unwrap();
    assert_eq!(t.delay.try_run(&id), Err(Ok(Error::TooEarly)));
    t.wait(DELAY);
    // The lock is in no pool here, so give_back itself fails at the pool: it was called.
    assert!(t.delay.try_run(&id).is_err());
    assert!(t.delay.get(&id).is_some()); // and the failed run left it queued
}

#[test]
fn the_admin_cannot_call_the_lock_directly() {
    let t = setup();
    assert_eq!(t.lock.owner(), t.delay.address);
    let (asset, cap, gap) = (t.asset.clone(), CAP, 100u32);
    let args = (asset.clone(), cap, gap).into_val(&t.e);
    let invoke = MockAuthInvoke {
        contract: &t.lock.address,
        fn_name: "set_rule",
        args,
        sub_invokes: &[],
    };
    let auth = [MockAuth {
        address: &t.admin,
        invoke: &invoke,
    }];
    assert!(t
        .lock
        .mock_auths(&auth)
        .try_set_rule(&asset, &cap, &gap)
        .is_err());
    assert!(t.lock.try_give_back(&t.admin).is_err());
    assert!(t.lock.rule(&t.asset).is_none());
    // The same call with every signature allowed passes: the admin's was the one missing.
    t.e.mock_all_auths();
    t.lock.set_rule(&asset, &cap, &gap);
}

#[test]
fn only_the_admin_queues_and_cancels() {
    let t = setup();
    let other = Address::generate(&t.e);
    assert!(t.signed_queue(&other, &t.set_rule()).is_err());
    let id = t.signed_queue(&t.admin, &t.set_rule()).unwrap();
    assert!(t.delay.try_cancel(&id).is_err()); // unsigned
    let cancel = |who: &Address| {
        let invoke = MockAuthInvoke {
            contract: &t.delay.address,
            fn_name: "cancel",
            args: (id,).into_val(&t.e),
            sub_invokes: &[],
        };
        t.delay
            .mock_auths(&[MockAuth {
                address: who,
                invoke: &invoke,
            }])
            .try_cancel(&id)
    };
    assert!(cancel(&other).is_err());
    assert_eq!(cancel(&t.admin), Ok(Ok(())));
    t.wait(DELAY);
    assert_eq!(t.delay.try_run(&id), Err(Ok(Error::NotQueued)));
    assert!(t.lock.rule(&t.asset).is_none());
}

#[test]
fn queue_cancel_and_run_each_leave_an_event() {
    let t = setup();
    let mine = |t: &T| t.e.events().all().filter_by_contract(&t.delay.address);
    let call = t.set_rule();
    let id = t.signed_queue(&t.admin, &call).unwrap();
    let runs_at = t.e.ledger().timestamp() + DELAY;
    let expires_at = runs_at + GRACE;
    let queued = QueueCall {
        id,
        call,
        runs_at,
        expires_at,
    };
    assert_eq!(mine(&t), [queued.to_xdr(&t.e, &t.delay.address)]);
    t.wait(DELAY);
    t.delay.run(&id);
    assert_eq!(mine(&t), [RunCall { id }.to_xdr(&t.e, &t.delay.address)]);
    let id = t.signed_queue(&t.admin, &t.set_rule()).unwrap();
    t.e.mock_all_auths();
    t.delay.cancel(&id);
    assert_eq!(mine(&t), [CancelCall { id }.to_xdr(&t.e, &t.delay.address)]);
}

#[test]
#[should_panic(expected = "Error(Contract, #8)")]
fn a_delay_of_0_is_refused() {
    let e = Env::default();
    let (admin, lock) = (Address::generate(&e), Address::generate(&e));
    e.register(OwnerDelay, (&admin, &lock, &lock, 0u64, GRACE));
}

#[test]
#[should_panic(expected = "Error(Contract, #10)")]
fn a_grace_of_0_is_refused() {
    let e = Env::default();
    let (admin, lock) = (Address::generate(&e), Address::generate(&e));
    e.register(OwnerDelay, (&admin, &lock, &lock, DELAY, 0u64));
}

#[test]
fn a_call_runs_only_inside_its_window() {
    let t = setup();
    let first = t.signed_queue(&t.admin, &t.set_rule()).unwrap();
    let second = t.signed_queue(&t.admin, &t.set_policy(745)).unwrap();
    let q = t.delay.get(&first).unwrap();
    assert_eq!(q.expires_at, q.runs_at + GRACE);
    // The last second of the window still runs.
    t.wait(DELAY + GRACE);
    t.delay.run(&first);
    assert_eq!(t.lock.rule(&t.asset).unwrap().cap, CAP);
    // One second later the other call, queued at the same time, is stale.
    t.wait(1);
    assert_eq!(t.delay.try_run(&second), Err(Ok(Error::Expired)));
    assert_eq!(t.band(), 750);
    t.wait(30 * 86_400);
    assert_eq!(t.delay.try_run(&second), Err(Ok(Error::Expired)));
    // It can only be cancelled, by the admin.
    let invoke = MockAuthInvoke {
        contract: &t.delay.address,
        fn_name: "cancel",
        args: (second,).into_val(&t.e),
        sub_invokes: &[],
    };
    let auth = [MockAuth {
        address: &t.admin,
        invoke: &invoke,
    }];
    assert_eq!(t.delay.mock_auths(&auth).try_cancel(&second), Ok(Ok(())));
    assert_eq!(t.delay.try_run(&second), Err(Ok(Error::NotQueued)));
}

#[test]
fn a_stale_give_back_is_refused() {
    let t = setup();
    let id = t
        .signed_queue(&t.admin, &call(&t.e, "give_back", (t.admin.clone(),)))
        .unwrap();
    t.wait(DELAY + GRACE + 1);
    assert_eq!(t.delay.try_run(&id), Err(Ok(Error::Expired)));
    assert!(t.delay.get(&id).is_some());
}

#[test]
fn engine_set_policy_runs_only_after_the_delay() {
    let t = setup();
    assert_eq!(t.band(), 750);
    let id = t.signed_queue(&t.admin, &t.set_policy(745)).unwrap();
    assert_eq!(t.delay.try_run(&id), Err(Ok(Error::TooEarly)));
    t.wait(DELAY - 1);
    assert_eq!(t.delay.try_run(&id), Err(Ok(Error::TooEarly)));
    assert_eq!(t.band(), 750);
    t.wait(1);
    t.delay.run(&id); // nobody signs: the engine takes its DAO's own call as authorized
    assert_eq!(t.band(), 745);
    // The engine's other DAO calls go the same way.
    let (pool, asset) = (t.pool.clone(), t.asset.clone());
    let id = t
        .signed_queue(
            &t.admin,
            &engine_call(
                &t.e,
                "set_mode",
                (pool.clone(), asset.clone(), Mode::Shadow),
            ),
        )
        .unwrap();
    t.wait(DELAY);
    t.delay.run(&id);
    let resolve = engine_call(&t.e, "resolve", (pool.clone(), asset.clone()));
    let id = t.signed_queue(&t.admin, &resolve).unwrap();
    t.wait(DELAY);
    assert!(t.delay.try_run(&id).is_err()); // no open incident: the engine was called, and refused
    let id = t
        .signed_queue(&t.admin, &engine_call(&t.e, "remove_policy", (pool, asset)))
        .unwrap();
    t.wait(DELAY);
    t.delay.run(&id);
    assert!(t.engine.policy(&t.pool, &t.asset).is_none());
}

#[test]
fn the_admin_cannot_call_the_engine_directly() {
    let t = setup();
    assert_eq!(t.engine.dao(), t.delay.address);
    assert_eq!(t.engine.guardian(), t.delay.address);
    let policy = Policy {
        band_bps: 745,
        ..t.policy.clone()
    };
    let (pool, asset) = (t.pool.clone(), t.asset.clone());
    let invoke = MockAuthInvoke {
        contract: &t.engine.address,
        fn_name: "set_policy",
        args: (pool.clone(), asset.clone(), policy.clone()).into_val(&t.e),
        sub_invokes: &[],
    };
    let auth = [MockAuth {
        address: &t.admin,
        invoke: &invoke,
    }];
    assert!(t
        .engine
        .mock_auths(&auth)
        .try_set_policy(&pool, &asset, &policy)
        .is_err());
    assert!(t.engine.try_set_policy(&pool, &asset, &policy).is_err()); // unsigned
    assert!(t.engine.try_remove_policy(&pool, &asset).is_err());
    assert_eq!(t.band(), 750);
}

#[test]
fn a_stranger_cannot_queue_for_the_engine() {
    let t = setup();
    let other = Address::generate(&t.e);
    assert!(t.signed_queue(&other, &t.set_policy(745)).is_err());
    assert!(t.delay.try_queue(&t.set_policy(745)).is_err()); // unsigned
    assert_eq!(t.delay.next(), 0);
}

#[test]
fn only_the_engine_s_dao_functions_can_be_queued_for_it() {
    let t = setup();
    t.e.mock_all_auths();
    let no = Err(Ok(Error::NotAnOwnerCall));
    let (pool, asset) = (t.pool.clone(), t.asset.clone());
    for name in [
        "trigger", "recover", "check", "set_rule", "install", "upgrade",
    ] {
        let c = engine_call(&t.e, name, (pool.clone(), asset.clone()));
        assert_eq!(t.delay.try_queue(&c), no, "{name}");
    }
    let c = engine_call(&t.e, "set_policy", (pool.clone(), asset.clone()));
    assert_eq!(t.delay.try_queue(&c), no);
    // The engine's functions are not the lock's, nor the lock's the engine's.
    let mut on_lock = t.set_policy(745);
    on_lock.target = Target::Lock;
    assert_eq!(t.delay.try_queue(&on_lock), no);
    let mut on_engine = t.set_rule();
    on_engine.target = Target::Engine;
    assert_eq!(t.delay.try_queue(&on_engine), no);
    assert_eq!(t.delay.next(), 0);
    assert_eq!(t.delay.queue(&t.set_policy(745)), 0);
}

#[test]
fn only_the_lock_s_owner_functions_can_be_queued() {
    let t = setup();
    t.e.mock_all_auths();
    let no = Err(Ok(Error::NotAnOwnerCall));
    for name in ["submit", "upgrade", "set_admin", "rule"] {
        assert_eq!(t.delay.try_queue(&call(&t.e, name, ())), no, "{name}");
    }
    // An owner function with the wrong number of arguments is refused too.
    assert_eq!(
        t.delay.try_queue(&call(&t.e, "set_status", (4u32, 4u32))),
        no
    );
    assert_eq!(t.delay.try_queue(&call(&t.e, "install", (1u32,))), no);
    assert_eq!(t.delay.next(), 0);
    let id = t.delay.queue(&call(&t.e, "set_require_all_refs", (true,)));
    assert_eq!(id, 0);
}

fn set_admin(e: &Env, to: &Address) -> Call {
    Call {
        target: Target::Delay,
        ..call(e, "set_admin", (to.clone(),))
    }
}

/// The owner delay's admin, read from its storage.
fn admin_of(d: &OwnerDelayClient) -> Address {
    d.env.as_contract(&d.address, || admin(&d.env).unwrap())
}

/// `cancel(id)` signed by `who` and nobody else.
fn cancel_as(d: &OwnerDelayClient, who: &Address, id: u32) -> bool {
    let invoke = MockAuthInvoke {
        contract: &d.address,
        fn_name: "cancel",
        args: (id,).into_val(&d.env),
        sub_invokes: &[],
    };
    d.mock_auths(&[MockAuth {
        address: who,
        invoke: &invoke,
    }])
    .try_cancel(&id)
    .is_ok()
}

/// `queue(c)` signed by `who` and nobody else.
fn queue_as(d: &OwnerDelayClient, who: &Address, c: &Call) -> Result<u32, ()> {
    let invoke = MockAuthInvoke {
        contract: &d.address,
        fn_name: "queue",
        args: (c.clone(),).into_val(&d.env),
        sub_invokes: &[],
    };
    d.mock_auths(&[MockAuth {
        address: who,
        invoke: &invoke,
    }])
    .try_queue(c)
    .map(|r| r.unwrap())
    .map_err(|_| ())
}

#[test]
fn set_admin_runs_only_after_the_delay() {
    let t = setup();
    let to = Address::generate(&t.e);
    let id = t.signed_queue(&t.admin, &set_admin(&t.e, &to)).unwrap();
    assert_eq!(t.delay.try_run(&id), Err(Ok(Error::TooEarly)));
    t.wait(DELAY - 1);
    assert_eq!(t.delay.try_run(&id), Err(Ok(Error::TooEarly)));
    assert_eq!(admin_of(&t.delay), t.admin);
    t.wait(1);
    t.delay.run(&id); // nobody signs
    let mine = t.e.events().all().filter_by_contract(&t.delay.address);
    let changed = SetAdmin {
        id,
        admin: to.clone(),
        was: t.admin.clone(),
    };
    assert_eq!(
        mine,
        [
            changed.to_xdr(&t.e, &t.delay.address),
            RunCall { id }.to_xdr(&t.e, &t.delay.address)
        ]
    );
    assert_eq!(admin_of(&t.delay), to);
    assert_eq!(t.delay.try_run(&id), Err(Ok(Error::NotQueued))); // once only
}

/// After a set_admin has run, on a real pool with the lock installed: the old admin can no longer queue, cancel or freeze; the new one can.
#[test]
fn after_set_admin_only_the_new_admin_queues_cancels_and_freezes() {
    let t = installed();
    let (e, d) = (&t.w.e, &t.delay);
    let to = Address::generate(e);
    let waiting = t.signed_queue(call(e, "set_require_all_refs", (true,))); // queued by the old admin, before the change
    t.after_the_delay(set_admin(e, &to));
    assert_eq!(admin_of(d), to);
    let lift = call(e, "set_status", (0u32,));
    // The old admin.
    assert!(queue_as(d, &t.admin, &lift).is_err());
    assert!(queue_as(d, &t.admin, &set_admin(e, &t.admin)).is_err());
    assert!(!cancel_as(d, &t.admin, waiting));
    assert!(t.freeze_as(&t.admin, 4).is_err());
    assert_eq!(t.w.status(), 1);
    // The new admin.
    let id = queue_as(d, &to, &lift).unwrap();
    assert!(cancel_as(d, &to, id));
    assert!(cancel_as(d, &to, waiting));
    assert!(d.get(&waiting).is_none());
    assert_eq!(t.freeze_as(&to, 4), Ok(Ok(())));
    assert_eq!(t.w.status(), 4);
}

#[test]
fn a_stranger_cannot_queue_set_admin() {
    let t = setup();
    let other = Address::generate(&t.e);
    assert!(t.signed_queue(&other, &set_admin(&t.e, &other)).is_err());
    assert!(t.delay.try_queue(&set_admin(&t.e, &other)).is_err()); // unsigned
    assert_eq!(t.delay.next(), 0);
    assert_eq!(admin_of(&t.delay), t.admin);
}

#[test]
fn a_set_admin_expires_after_its_grace() {
    let t = setup();
    let to = Address::generate(&t.e);
    let id = t.signed_queue(&t.admin, &set_admin(&t.e, &to)).unwrap();
    t.wait(DELAY + GRACE + 1);
    assert_eq!(t.delay.try_run(&id), Err(Ok(Error::Expired)));
    assert_eq!(admin_of(&t.delay), t.admin);
}

#[test]
fn a_cancelled_set_admin_never_runs() {
    let t = setup();
    let to = Address::generate(&t.e);
    let id = t.signed_queue(&t.admin, &set_admin(&t.e, &to)).unwrap();
    assert!(!cancel_as(&t.delay, &to, id)); // not by the admin to be
    assert!(cancel_as(&t.delay, &t.admin, id));
    t.wait(DELAY);
    assert_eq!(t.delay.try_run(&id), Err(Ok(Error::NotQueued)));
    assert_eq!(admin_of(&t.delay), t.admin);
}

#[test]
fn only_set_admin_with_one_address_can_be_queued_for_the_delay() {
    let t = setup();
    t.e.mock_all_auths();
    let no = Err(Ok(Error::NotAnOwnerCall));
    let to = Address::generate(&t.e);
    for name in ["set_delay", "set_grace", "set_lock", "upgrade", "set_rule"] {
        let c = Call {
            target: Target::Delay,
            ..call(&t.e, name, (to.clone(),))
        };
        assert_eq!(t.delay.try_queue(&c), no, "{name}");
    }
    let two = Call {
        target: Target::Delay,
        ..call(&t.e, "set_admin", (to.clone(), to.clone()))
    };
    assert_eq!(t.delay.try_queue(&two), no);
    let none = Call {
        target: Target::Delay,
        ..call(&t.e, "set_admin", ())
    };
    assert_eq!(t.delay.try_queue(&none), no);
    let not_an_address = Call {
        target: Target::Delay,
        ..call(&t.e, "set_admin", (7u32,))
    };
    assert_eq!(
        t.delay.try_queue(&not_an_address),
        Err(Ok(Error::NotAnAddress))
    );
    // set_admin is the delay's own, not the lock's nor the engine's.
    let mut on_lock = set_admin(&t.e, &to);
    on_lock.target = Target::Lock;
    assert_eq!(t.delay.try_queue(&on_lock), no);
    on_lock.target = Target::Engine;
    assert_eq!(t.delay.try_queue(&on_lock), no);
    assert_eq!(t.delay.next(), 0);
    assert_eq!(t.delay.queue(&set_admin(&t.e, &to)), 0);
}

/// A real Blend v2 pool, from its deployed code, with a fresh lock v3 installed whose owner is the delay contract.
struct P {
    w: World,
    admin: Address,
    lock: DoorClient<'static>,
    delay: OwnerDelayClient<'static>,
}

/// The lock installed through queue, delay and run, with real signatures: only the pool's admin's offer and the queue are signed.
fn installed() -> P {
    let t = offered();
    let id = t.queue_install();
    t.w.e.ledger().with_mut(|l| l.timestamp += DELAY);
    t.w.e.set_auths(&[]); // no signature at all: the delay contract is the lock's caller, so the lock's owner
    t.delay.run(&id);
    assert_eq!(
        (t.w.pool.get_admin(), t.w.status()),
        (t.lock.address.clone(), 1)
    );
    assert!(t.lock.installed());
    t
}

/// A real Blend v2 pool whose admin offers its role to a fresh lock v3 owned by the delay contract.
/// From here on every signature is real.
fn offered() -> P {
    let w = World::new();
    let e = &w.e;
    let (admin, delay_id) = (Address::generate(e), Address::generate(e));
    let engine = Address::generate(e); // install and freeze never ask the engine
    let lock = e.register(Door, (&delay_id, &w.pool.address, &engine));
    e.register_at(
        &delay_id,
        OwnerDelay,
        (&admin, &lock, &engine, DELAY, GRACE),
    );
    e.set_auths(&[]);
    let invoke = MockAuthInvoke {
        contract: &w.pool.address,
        fn_name: "propose_admin",
        args: (lock.clone(),).into_val(e),
        sub_invokes: &[],
    };
    w.pool
        .mock_auths(&[MockAuth {
            address: &w.admin,
            invoke: &invoke,
        }])
        .propose_admin(&lock);
    P {
        delay: OwnerDelayClient::new(e, &delay_id),
        lock: DoorClient::new(e, &lock),
        admin,
        w,
    }
}

impl P {
    /// The admin's queued install, signed by the admin and nobody else.
    fn queue_install(&self) -> u32 {
        self.signed_queue(call(&self.w.e, "install", ()))
    }
    /// `c` queued with the admin's signature and nobody else's.
    fn signed_queue(&self, c: Call) -> u32 {
        let invoke = MockAuthInvoke {
            contract: &self.delay.address,
            fn_name: "queue",
            args: (c.clone(),).into_val(&self.w.e),
            sub_invokes: &[],
        };
        self.delay
            .mock_auths(&[MockAuth {
                address: &self.admin,
                invoke: &invoke,
            }])
            .queue(&c)
    }
    /// `freeze(s)` signed by `who` and nobody else.
    fn freeze_as(
        &self,
        who: &Address,
        s: u32,
    ) -> Result<Result<(), soroban_sdk::ConversionError>, Result<Error, soroban_sdk::InvokeError>>
    {
        let invoke = MockAuthInvoke {
            contract: &self.delay.address,
            fn_name: "freeze",
            args: (s,).into_val(&self.w.e),
            sub_invokes: &[],
        };
        self.delay
            .mock_auths(&[MockAuth {
                address: who,
                invoke: &invoke,
            }])
            .try_freeze(&s)
    }
    /// Queues `c` with the admin's signature, checks that it cannot run before the delay, waits and runs it unsigned.
    fn after_the_delay(&self, c: Call) {
        let id = self.signed_queue(c);
        self.w.e.set_auths(&[]);
        assert_eq!(self.delay.try_run(&id), Err(Ok(Error::TooEarly)));
        self.w.e.ledger().with_mut(|l| l.timestamp += DELAY - 1);
        assert_eq!(self.delay.try_run(&id), Err(Ok(Error::TooEarly)));
        self.w.e.ledger().with_mut(|l| l.timestamp += 1);
        self.delay.run(&id);
    }
}

#[test]
fn install_waits_the_delay_too() {
    let t = offered();
    let (e, admin) = (&t.w.e, t.w.admin.clone());
    // Nobody can install the lock straight away: not without the owner's signature, and the owner is the delay contract.
    assert!(t.lock.try_install().is_err());
    let id = t.queue_install();
    assert_eq!(t.delay.try_run(&id), Err(Ok(Error::TooEarly)));
    e.ledger().with_mut(|l| l.timestamp += DELAY - 1);
    assert_eq!(t.delay.try_run(&id), Err(Ok(Error::TooEarly)));
    assert_eq!(t.w.pool.get_admin(), admin);
    assert!(!t.lock.installed());
    e.ledger().with_mut(|l| l.timestamp += 1);
    t.delay.run(&id);
    assert_eq!(t.w.pool.get_admin(), t.lock.address);
    assert!(t.lock.installed());
}

/// give_back on a lock that is really in, with no mock for any call of the lock or the pool: after the delay the role is on offer to `to`, who takes it.
#[test]
fn give_back_runs_after_the_delay_on_an_installed_lock() {
    let t = installed();
    let (e, pool) = (&t.w.e, &t.w.pool);
    let to = Address::generate(e);
    let id = t.signed_queue(call(e, "give_back", (to.clone(),)));
    assert_eq!(t.delay.try_run(&id), Err(Ok(Error::TooEarly)));
    e.ledger().with_mut(|l| l.timestamp += DELAY);
    t.delay.run(&id);
    assert!(!t.lock.installed());
    assert_eq!(pool.get_admin(), t.lock.address); // on offer to `to` until `to` signs
    assert_eq!(pool.get_config().min_collateral, t.lock.normal());
    let invoke = MockAuthInvoke {
        contract: &pool.address,
        fn_name: "accept_admin",
        args: ().into_val(e),
        sub_invokes: &[],
    };
    pool.mock_auths(&[MockAuth {
        address: &to,
        invoke: &invoke,
    }])
    .accept_admin();
    assert_eq!(pool.get_admin(), to);
}

#[test]
fn freeze_runs_at_once() {
    let t = installed();
    let e = &t.w.e;
    // Only the admin: with no signature, or with anyone else's, freeze is refused.
    assert!(t.delay.try_freeze(&4).is_err());
    assert!(t.freeze_as(&Address::generate(e), 4).is_err());
    assert!(t.freeze_as(&t.w.admin, 4).is_err()); // the pool's admin is not the delay's admin
    assert_eq!(t.w.status(), 1);
    assert_eq!(t.freeze_as(&t.admin, 2), Ok(Ok(())));
    assert_eq!(t.w.status(), 2);
    assert_eq!(t.freeze_as(&t.admin, 4), Ok(Ok(())));
    let mine = e.events().all().filter_by_contract(&t.delay.address);
    let event = Freeze {
        pool_status: 4,
        was: 2,
    };
    assert_eq!(mine, [event.to_xdr(e, &t.delay.address)]);
    assert_eq!(t.w.status(), 4);
}

#[test]
fn freeze_never_lowers_the_status() {
    let t = installed();
    let no = Err(Ok(Error::NotStricter));
    // From active (1): only 2 and 4, never a status that stops nothing or that update_status lifts.
    for s in [0u32, 1, 3, 5, 6, 7] {
        assert_eq!(t.freeze_as(&t.admin, s), no, "{s}");
    }
    assert_eq!(t.freeze_as(&t.admin, 4), Ok(Ok(())));
    for s in [0u32, 1, 2, 3, 4, 5, 6] {
        assert_eq!(t.freeze_as(&t.admin, s), no, "{s}");
    }
    assert_eq!(t.w.status(), 4);
}

#[test]
fn lifting_a_freeze_waits_the_delay() {
    let t = installed();
    let (e, lift) = (&t.w.e, call(&t.w.e, "set_status", (0u32,)));
    assert_eq!(t.freeze_as(&t.admin, 4), Ok(Ok(())));
    // Nobody but the admin can queue the lift: not unsigned, not the pool's admin, not a stranger.
    e.set_auths(&[]);
    assert!(t.delay.try_queue(&lift).is_err());
    for who in [t.w.admin.clone(), Address::generate(e)] {
        let invoke = MockAuthInvoke {
            contract: &t.delay.address,
            fn_name: "queue",
            args: (lift.clone(),).into_val(e),
            sub_invokes: &[],
        };
        let refused = t
            .delay
            .mock_auths(&[MockAuth {
                address: &who,
                invoke: &invoke,
            }])
            .try_queue(&lift);
        assert!(refused.is_err());
    }
    assert_eq!(t.delay.next(), 1); // only the install was ever queued
    assert_eq!(t.w.status(), 4);
    t.after_the_delay(lift);
    assert_eq!(t.w.status(), 0);
}

/// Every owner call of the lock but `set_rule` (tested above, on a lock with a policy engine) through queue, delay and run.
#[test]
fn every_owner_call_waits_the_delay_and_then_runs() {
    let t = installed();
    let (e, pool, xlm) = (&t.w.e, &t.w.pool, &t.w.xlm);
    let cfg = pool.get_config();
    let normal = t.lock.normal() * 2;
    let args = (cfg.bstop_rate, cfg.max_positions, normal);
    t.after_the_delay(call(e, "update_pool", args));
    assert_eq!(t.lock.normal(), normal);

    assert!(!t.lock.require_all_refs());
    t.after_the_delay(call(e, "set_require_all_refs", (true,)));
    assert!(t.lock.require_all_refs());

    let week = 7 * 86_400;
    let mut config = pool.get_reserve(xlm).config;
    config.c_factor = 5_000_000;
    t.after_the_delay(call(e, "queue_set_reserve", (xlm.clone(), config.clone())));
    e.ledger().with_mut(|l| l.timestamp += week);
    pool.set_reserve(xlm);
    assert_eq!(pool.get_reserve(xlm).config.c_factor, 5_000_000);

    config.c_factor = 4_000_000;
    t.after_the_delay(call(e, "queue_set_reserve", (xlm.clone(), config)));
    t.after_the_delay(call(e, "cancel_set_reserve", (xlm.clone(),)));
    e.ledger().with_mut(|l| l.timestamp += week);
    assert!(pool.try_set_reserve(xlm).is_err()); // nothing left queued
    assert_eq!(pool.get_reserve(xlm).config.c_factor, 5_000_000);

    let emissions = firebreak_door::pool::ReserveEmissionMetadata {
        res_index: 0,
        res_type: 1,
        share: 10_000_000,
    };
    t.after_the_delay(call(e, "set_emissions_config", (vec![e, emissions],)));

    t.after_the_delay(call(e, "set_status", (2u32,)));
    assert_eq!(t.w.status(), 2);

    let to = Address::generate(e);
    t.after_the_delay(call(e, "give_back", (to.clone(),)));
    assert!(!t.lock.installed());
    // The role is on offer to `to`, who takes it with its own signature.
    let invoke = MockAuthInvoke {
        contract: &pool.address,
        fn_name: "accept_admin",
        args: ().into_val(e),
        sub_invokes: &[],
    };
    pool.mock_auths(&[MockAuth {
        address: &to,
        invoke: &invoke,
    }])
    .accept_admin();
    assert_eq!(pool.get_admin(), to);
}

/// From each status that stops something, freeze with one that stops no more is refused, and the status stays.
#[test]
fn freeze_never_loosens_from_any_status() {
    let t = installed();
    // Fixture only: the owner's signature is mocked to set each starting status, then turned off.
    let to_status = |s: u32| {
        t.w.e.mock_all_auths();
        match s {
            5 => {
                t.lock.set_status(&3);
                t.w.backstop.set_queued(&60); // the pool's own update_status sets 5
                assert_eq!(t.w.pool.update_status(), 5);
                t.w.backstop.set_queued(&0);
            }
            _ => t.lock.set_status(&s),
        }
        t.w.e.set_auths(&[]);
    };
    for was in [3u32, 2, 5, 4] {
        to_status(0);
        to_status(was);
        for s in 0..=7u32 {
            if stricter(s, was) {
                continue;
            }
            assert_eq!(
                t.freeze_as(&t.admin, s),
                Err(Ok(Error::NotStricter)),
                "{was} to {s}"
            );
            assert_eq!(t.w.status(), was);
        }
    }
    // And all pairs, by the rule itself: freeze sets only 2 or 4, and only above the status now.
    for was in 0..=7u32 {
        for to in 0..=7u32 {
            let up = tightness(to)
                .zip(tightness(was))
                .is_some_and(|(a, b)| a > b);
            assert_eq!(
                stricter(to, was),
                matches!(to, 2 | 4) && up,
                "{was} to {to}"
            );
        }
    }
    assert!(stricter(2, 3) && stricter(4, 5) && stricter(4, 2) && !stricter(2, 5));
}

/// No upgrade, no new delay, no setter, no early path: the deployed code has these functions and no other.
/// A new admin comes only through `queue` and `run`.
#[test]
fn the_deployed_code_has_no_way_around_the_delay() {
    let code = std::fs::read(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../deployments/wasm/firebreak_owner_delay_v4.wasm"
    ))
    .unwrap();
    let mut fns: std::vec::Vec<std::string::String> = specs(&code)
        .into_iter()
        .filter_map(|s| match s {
            ScSpecEntry::FunctionV0(f) => Some(f.name.to_utf8_string().unwrap()),
            _ => None,
        })
        .collect();
    fns.sort();
    assert_eq!(
        fns,
        [
            "__constructor",
            "cancel",
            "freeze",
            "get",
            "next",
            "queue",
            "run"
        ]
    );
}

/// The entries of the wasm's `contractspecv0` section.
fn specs(code: &[u8]) -> std::vec::Vec<ScSpecEntry> {
    let leb = |at: &mut usize| {
        let (mut n, mut shift) = (0usize, 0);
        loop {
            let b = code[*at];
            *at += 1;
            n |= ((b & 0x7f) as usize) << shift;
            shift += 7;
            if b < 0x80 {
                return n;
            }
        }
    };
    let mut at = 8; // magic and version
    while at < code.len() {
        let id = code[at];
        at += 1;
        let size = leb(&mut at);
        let end = at + size;
        if id == 0 {
            let len = leb(&mut at);
            if &code[at..at + len] == b"contractspecv0" {
                let mut r = Limited::new(&code[at + len..end], Limits::none());
                return ScSpecEntry::read_xdr_iter(&mut r)
                    .map(|x| x.unwrap())
                    .collect();
            }
        }
        at = end;
    }
    panic!("no contract spec");
}
