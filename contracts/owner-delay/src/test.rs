extern crate std;

use super::*;
use firebreak_door::{Door, DoorClient};
use firebreak_policy::{
    Asset as Name, Policy, PolicyEngine, PolicyEngineClient, RefCfg, RefSource,
};
use soroban_sdk::testutils::{Address as _, Events as _, Ledger, MockAuth, MockAuthInvoke};
use soroban_sdk::xdr::{Limited, Limits, ReadXdr, ScSpecEntry};
use soroban_sdk::{vec, Event as _};

const DELAY: u64 = 300;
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
    asset: Address,
    lock: DoorClient<'static>,
    delay: OwnerDelayClient<'static>,
}

/// A fresh lock v3 owned by the delay contract, with a policy for one asset in its engine.
fn setup() -> T {
    let e = Env::default();
    e.mock_all_auths();
    let (admin, pool, asset) = (
        Address::generate(&e),
        Address::generate(&e),
        Address::generate(&e),
    );
    let engine = e.register(PolicyEngine, (Address::generate(&e), Address::generate(&e)));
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
    PolicyEngineClient::new(&e, &engine).set_policy(&pool, &asset, &policy);
    // The lock's owner is the delay contract, made before it at a known address.
    let delay_id = Address::generate(&e);
    let lock = e.register(Door, (&delay_id, &pool, &engine));
    e.register_at(&delay_id, OwnerDelay, (&admin, &lock, DELAY));
    e.set_auths(&[]); // from here on every signature is real
    T {
        lock: DoorClient::new(&e, &lock),
        delay: OwnerDelayClient::new(&e, &delay_id),
        admin,
        asset,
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
        Call::SetRule(self.asset.clone(), CAP, 100)
    }
    fn wait(&self, seconds: u64) {
        self.e.ledger().with_mut(|l| l.timestamp += seconds);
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
        .signed_queue(&t.admin, &Call::GiveBack(t.admin.clone()))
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
    assert_eq!(
        mine(&t),
        [QueueCall { id, call, runs_at }.to_xdr(&t.e, &t.delay.address)]
    );
    t.wait(DELAY);
    t.delay.run(&id);
    assert_eq!(mine(&t), [RunCall { id }.to_xdr(&t.e, &t.delay.address)]);
    let id = t.signed_queue(&t.admin, &t.set_rule()).unwrap();
    t.e.mock_all_auths();
    t.delay.cancel(&id);
    assert_eq!(mine(&t), [CancelCall { id }.to_xdr(&t.e, &t.delay.address)]);
}

/// No upgrade, no new delay, no new admin, no early path: the deployed code has these functions and no other.
#[test]
fn the_deployed_code_has_no_way_around_the_delay() {
    let code = std::fs::read(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../deployments/wasm/firebreak_owner_delay.wasm"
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
        ["__constructor", "cancel", "get", "next", "queue", "run"]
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
