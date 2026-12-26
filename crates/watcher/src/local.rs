//! Two independent Watch state machines against the same local Blend v2 WASM.
//! Only transport and signing are replaced. A real policy and guardian arbitrate calls.
use crate::{
    bot::{Chain, Target, Watch},
    rpc::Sent,
};
use anyhow::{ensure, Result};
use firebreak_fixtures::{World, BORROW, ONE, ROUND_LEDGERS};
use firebreak_guardian::{Guardian, GuardianClient};
use firebreak_policy::{Asset, Mode, Policy, PolicyEngine, PolicyEngineClient};
use serde_json::{json, Value};
use soroban_sdk::{testutils::Address as _, Address};
use std::time::Instant;

struct Operator<'a> {
    world: &'a World,
    engine: &'a PolicyEngineClient<'static>,
    online: bool,
}

impl Chain for Operator<'_> {
    fn check(&mut self, t: &Target) -> Result<(u32, Result<Value, String>)> {
        ensure!(self.online, "operator offline");
        let w = self.world;
        assert_eq!(w.pool.address.to_string().to_string(), t.pool);
        assert_eq!(w.ustry.to_string().to_string(), t.asset);
        let check = self.engine.check(&w.pool.address, &w.ustry);
        Ok((
            w.e.ledger().sequence(),
            Ok(json!({"tripped":check.tripped})),
        ))
    }
    fn call(&mut self, _: &Target, action: &str) -> Result<Result<Sent, String>> {
        ensure!(self.online, "operator offline");
        let w = self.world;
        w.e.set_auths(&[]);
        let result = match action {
            "trigger" => self.engine.try_trigger(&w.pool.address, &w.ustry),
            "recover" => self.engine.try_recover(&w.pool.address, &w.ustry),
            _ => panic!("unexpected call"),
        };
        w.e.mock_all_auths();
        Ok(match result {
            Ok(i) => {
                i.unwrap();
                Ok(Sent {
                    tx: "local".into(),
                    status: "SUCCESS".into(),
                    ledger: w.e.ledger().sequence(),
                    closed_at: w.e.ledger().timestamp(),
                })
            }
            Err(e) => Err(format!("Error(Contract, #{})", e.unwrap() as u32)),
        })
    }
}

#[test]
fn local_blend_failover_and_latency() {
    let w = World::new();
    let e = &w.e;
    let dao = Address::generate(e);
    let g = GuardianClient::new(e, &e.register(Guardian, (dao.clone(), None::<Address>)));
    let p = PolicyEngineClient::new(e, &e.register(PolicyEngine, (dao, g.address.clone())));
    let pool = &w.pool.address;
    g.set_policy_engine(&Some(p.address.clone()));
    g.set_target(pool, &true);
    w.pool.propose_admin(&g.address);
    g.accept_pool_admin(pool);
    p.set_policy(
        pool,
        &w.ustry,
        &Policy {
            feed: w.feed.address.clone(),
            feed_asset: Asset::Stellar(w.ustry.clone()),
            records: 19,
            min_history: 9,
            max_dev_bps: 750,
            max_age: 600,
            refs: soroban_sdk::Vec::new(e),
            ref_max_dev_bps: 750,
            require_ref: false,
            level: 2,
            min_hold_ledgers: 6 * ROUND_LEDGERS,
            normal_rounds: 6,
            band_bps: 750,
        },
    );
    p.set_mode(pool, &w.ustry, &Mode::Active);
    let pair = Target {
        pool: pool.to_string().to_string(),
        asset: w.ustry.to_string().to_string(),
    };
    let mut first = Watch::new(pair.clone());
    let mut second = Watch::new(pair);
    let mut a = Operator {
        world: &w,
        engine: &p,
        online: true,
    };
    let mut b = Operator {
        world: &w,
        engine: &p,
        online: true,
    };
    let mut trips = vec![];
    let mut restores = vec![];
    for i in 1..=20 {
        w.round(ONE * 2, ONE);
        let (down, failed, up, working) = if i % 2 == 1 {
            (&mut a, &mut first, &mut b, &mut second)
        } else {
            (&mut b, &mut second, &mut a, &mut first)
        };
        down.online = false;
        assert!(failed.step(down).is_err());
        let start = Instant::now();
        let event = working.step(up).unwrap().unwrap();
        trips.push(start.elapsed().as_micros());
        assert_eq!(event.function, "trigger");
        assert!(event.result.is_ok());
        assert_eq!(w.status(), 2);
        assert!(w.submit(&w.borrower, BORROW, &w.usdc, 1).is_none());
        down.online = true;
        assert!(failed.step(down).unwrap().is_none());
        assert_eq!(p.incident_count(), i);
        for _ in 0..5 {
            w.round(ONE, ONE);
        }
        assert!(working.step(up).unwrap().is_none());
        assert_eq!(w.status(), 2);
        w.round(ONE, ONE);
        let start = Instant::now();
        let event = failed.step(down).unwrap().unwrap();
        restores.push(start.elapsed().as_micros());
        assert_eq!(event.function, "recover");
        assert!(event.result.is_ok());
        assert!(working.step(up).unwrap().is_none());
        assert_eq!(w.status(), 1);
        assert!(w.submit(&w.borrower, BORROW, &w.usdc, 1).is_some());
    }
    trips.sort_unstable();
    restores.sort_unstable();
    println!(
        "{}",
        json!({"event":"local_failover","cycles":trips.len(),"trigger_p50_us":trips[9],
        "trigger_p95_us":trips[18],"recover_p50_us":restores[9],"recover_p95_us":restores[18],
        "profile":if cfg!(debug_assertions) {"debug"} else {"optimized"}})
    );
}
