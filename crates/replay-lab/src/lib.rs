//! Replays the attacker's recorded requests against the deployed Blend v2 pool WASM and the
//! deployed YieldBlox price adapter WASM, with the recorded Reflector rounds.
//!
//! What is real and what is not is listed in `NOTES`, which goes into the output file.
use firebreak_backfill::{data, frozen_policy, load};
use firebreak_fixtures::{
    deploy_feed, deploy_pool, pool, Backstop, Request, BORROW, REPAY, SUPPLY_COLLATERAL, UNIT,
};
use firebreak_guardian::{Guardian, GuardianClient};
use firebreak_policy::{Asset, Mode, Policy, PolicyEngine, PolicyEngineClient};
use serde_json::{json, Value};
use soroban_sdk::{
    testutils::{Address as _, EnvTestConfig, Ledger},
    token::StellarAssetClient,
    vec, Address, Env, Vec as SVec,
};
use thin_market_oracle::Asset as FeedAsset;

#[allow(clippy::too_many_arguments)] // generated
pub mod adapter {
    soroban_sdk::contractimport!(file = "../../fixtures/yieldblox-2026-02/oracle_aggregator.wasm");
}

/// Ledger 61340315 closed: the feed's first round at 106.74.
pub const FIRST_BAD: u64 = 1_771_719_322;
/// Ledger 61340367 closed: the round the pool's adapter accepted.
pub const ACCEPTED: u64 = 1_771_719_627;
/// The replay runs over the recorded rounds from 20 Feb 16:00 to 22 Feb 01:15 UTC.
const FROM: u64 = 1_771_603_200;
const TO: u64 = 1_771_722_900;
const XLM: usize = 7;
const USTRY: usize = 13;

pub const NOTES: [(&str, &str); 3] = [
    ("real", "Blend v2 pool WASM and YieldBlox's price adapter WASM, both as deployed on mainnet. Every Reflector round for USTRY and XLM. Each of the attacker's 12 pool requests since 20 Feb 17:02 UTC: asset, amount, ledger and order. The adapter's settings (10% check on USTRY, none on XLM, 15 min max age). The XLM and USDC reserve settings, unchanged on-chain since before the incident."),
    ("reconstructed", "Pool liquidity: one lender with 100M XLM and 2M USDC, enough for the recorded borrows. USTRY collateral factor 0.90: it was changed after the incident, and the attacker's own 20 Feb borrow needed at least 0.88. Other USTRY reserve settings are today's. Token and contract addresses. The backstop is a stand-in that reports a healthy backstop. Earlier interest is not modelled. The feed contract is a stand-in that stores the recorded prices."),
    ("assumed", "The attacker keeps the same timing, order and amounts whatever Firebreak does. A trigger in the same second as a borrow counts as too late. The trigger transaction itself succeeds at the chosen second."),
];

pub struct Step {
    pub ts: u64,
    pub ledger: u32,
    pub kind: &'static str,
    pub detail: Value,
    pub ok: bool,
    pub status: u32,
}

pub struct Run {
    pub steps: Vec<Step>,
    /// Second at which the freeze landed.
    pub frozen_at: Option<u64>,
}

struct Recorded {
    ts: u64,
    ledger: u32,
    kind: u32,
    asset: String,
    amount: i128,
    tx: String,
}

fn requests() -> Vec<Recorded> {
    let v: Vec<Value> = serde_json::from_str(include_str!(
        "../../../fixtures/yieldblox-2026-02/requests.json"
    ))
    .unwrap();
    v.iter()
        .map(|r| Recorded {
            ts: r["ts"].as_u64().unwrap(),
            ledger: r["ledger"].as_u64().unwrap() as u32,
            kind: r["request_type"].as_u64().unwrap() as u32,
            asset: r["asset"].as_str().unwrap().into(),
            amount: r["amount"].as_str().unwrap().parse().unwrap(),
            tx: r["tx"].as_str().unwrap().into(),
        })
        .collect()
}

#[allow(clippy::too_many_arguments)] // one row of on-chain settings
fn reserve(
    index: u32,
    c: u32,
    l: u32,
    max_util: u32,
    util: u32,
    r_base: u32,
    r_one: u32,
    r_two: u32,
    cap: i128,
) -> pool::ReserveConfig {
    pool::ReserveConfig {
        index,
        c_factor: c,
        l_factor: l,
        max_util,
        util,
        r_base,
        r_one,
        r_two,
        decimals: 7,
        enabled: true,
        r_three: 50_000_000,
        reactivity: 20,
        supply_cap: cap,
    }
}

/// `trigger_at`: the second a stranger's `trigger` lands. `None` = a pool without Firebreak.
pub fn run(trigger_at: Option<u64>) -> Run {
    let mut rounds = load(&data("calibration.csv.gz"));
    rounds.extend(
        load(&data("holdout.csv.gz"))
            .into_iter()
            .take_while(|r| r.close <= TO),
    );
    rounds.retain(|r| r.close >= FROM && r.close <= TO);
    run_on(&rounds, trigger_at)
}

fn env() -> Env {
    let e = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    e.mock_all_auths();
    e.cost_estimate().budget().reset_unlimited();
    e.ledger().with_mut(|l| {
        l.min_persistent_entry_ttl = 1_000_000;
        l.min_temp_entry_ttl = 1_000_000;
        l.max_entry_ttl = 3_110_400;
    });
    e
}

/// YieldBlox's pool as the replay builds it: Blend's pool code behind the deployed price
/// adapter, which reads `feed`, with the settings in `NOTES` and a lender. Returns the
/// adapter, the pool and the attacker, who holds a billion of each token.
fn yieldblox<'a>(
    e: &'a Env,
    admin: &Address,
    feed: &Address,
    [xlm, usdc, ustry, blnd]: [&Address; 4],
) -> (adapter::Client<'a>, pool::Client<'a>, Address) {
    let base = adapter::Asset::Stellar(usdc.clone());
    let oracle_id = e.register(adapter::WASM, (admin.clone(), base, 7u32, 900u64));
    let oracle = adapter::Client::new(e, &oracle_id);
    oracle.add_oracle(feed);
    for (asset, max_dev) in [(ustry, 10u32), (xlm, 0)] {
        let a = adapter::Asset::Stellar(asset.clone());
        oracle.add_asset(&a, feed, &a, &max_dev);
    }

    let backstop = e.register(Backstop, ());
    let p = pool::Client::new(e, &deploy_pool(e, admin, &oracle_id, &backstop, blnd));
    p.update_pool(&1_000_000, &6, &50_000_000);
    let (lender, attacker) = (Address::generate(e), Address::generate(e));
    for (asset, cfg) in [
        (
            xlm,
            reserve(
                0,
                7_500_000,
                7_500_000,
                7_000_000,
                5_000_000,
                100_000,
                400_000,
                3_000_000,
                10_000_000_000_000_000,
            ),
        ),
        (
            usdc,
            reserve(
                1,
                9_500_000,
                9_500_000,
                9_500_000,
                8_000_000,
                300_000,
                400_000,
                1_200_000,
                2_000_000_000_000_000,
            ),
        ),
        (
            ustry,
            reserve(
                2,
                9_000_000,
                9_000_000,
                8_000_000,
                5_000_000,
                100_000,
                200_000,
                1_000_000,
                2_500_000_000_000,
            ),
        ),
    ] {
        p.queue_set_reserve(asset, &cfg);
        p.set_reserve(asset);
        for user in [&lender, &attacker] {
            StellarAssetClient::new(e, asset).mint(user, &(1_000_000_000 * UNIT));
        }
    }
    p.set_status(&3);
    assert_eq!(p.update_status(), 1);
    assert!(submit(
        e,
        &p,
        &lender,
        SUPPLY_COLLATERAL,
        xlm,
        100_000_000 * UNIT
    ));
    assert!(submit(
        e,
        &p,
        &lender,
        SUPPLY_COLLATERAL,
        usdc,
        2_000_000 * UNIT
    ));
    (oracle, p, attacker)
}

/// One request, as `user`. Whether the pool took it.
fn submit(
    e: &Env,
    p: &pool::Client,
    user: &Address,
    kind: u32,
    asset: &Address,
    amount: i128,
) -> bool {
    let r = Request {
        address: asset.clone(),
        amount,
        request_type: kind,
    };
    matches!(p.try_submit(user, user, user, &vec![e, r]), Ok(Ok(_)))
}

pub fn run_on(rounds: &[firebreak_backfill::Row], trigger_at: Option<u64>) -> Run {
    let e = env();
    let at = |ts: u64, ledger: u32| {
        e.ledger().with_mut(|l| {
            l.timestamp = ts;
            l.sequence_number = ledger;
        })
    };
    at(rounds[0].close, rounds[0].ledger);

    let admin = Address::generate(&e);
    let token = || {
        e.register_stellar_asset_contract_v2(admin.clone())
            .address()
    };
    let (xlm, usdc, ustry, blnd) = (token(), token(), token(), token());
    let feed = deploy_feed(&e, 14);
    let publish = |r: &firebreak_backfill::Row| {
        at(r.close, r.ledger);
        for (asset, i) in [(&xlm, XLM), (&ustry, USTRY)] {
            if let Some(price) = r.prices[i] {
                feed.set_price(&FeedAsset::Stellar(asset.clone()), &price, &r.ts);
            }
        }
    };
    let warm = rounds
        .iter()
        .take_while(|r| r.close < requests()[0].ts)
        .count();
    rounds[..warm].iter().for_each(publish);

    let (oracle, p, attacker) = yieldblox(&e, &admin, &feed.address, [&xlm, &usdc, &ustry, &blnd]);
    let submit = |user: &Address, kind: u32, asset: &Address, amount: i128| {
        submit(&e, &p, user, kind, asset, amount)
    };

    // Firebreak, wired as docs/handoff/contracts.md says, with the committed thresholds.
    let engine = trigger_at.map(|_| {
        let dao = Address::generate(&e);
        let g = GuardianClient::new(&e, &e.register(Guardian, (dao.clone(), None::<Address>)));
        let engine =
            PolicyEngineClient::new(&e, &e.register(PolicyEngine, (dao, g.address.clone())));
        g.set_policy_engine(&Some(engine.address.clone()));
        p.propose_admin(&g.address);
        g.accept_pool_admin(&p.address);
        g.set_target(&p.address, &true);
        let f = frozen_policy();
        engine.set_policy(
            &p.address,
            &ustry,
            &Policy {
                feed: feed.address.clone(),
                feed_asset: Asset::Stellar(ustry.clone()),
                records: f.cfg.records,
                min_history: f.cfg.min_history,
                max_dev_bps: f.cfg.max_dev_bps,
                max_age: f.cfg.max_age,
                refs: SVec::new(&e),
                ref_max_dev_bps: f.cfg.ref_max_dev_bps,
                require_ref: f.cfg.require_ref,
                level: 2,
                min_hold_ledgers: f.min_hold_ledgers,
                normal_rounds: f.rec.normal_rounds,
                band_bps: f.rec.band_bps,
            },
        );
        engine.set_mode(&p.address, &ustry, &Mode::Active);
        engine
    });

    enum Ev<'a> {
        Round(&'a firebreak_backfill::Row),
        Request(Recorded),
        Trigger,
    }
    let mut events: Vec<(u64, u8, Ev)> = rounds[warm..]
        .iter()
        .map(|r| (r.close, 0, Ev::Round(r)))
        .collect();
    events.extend(requests().into_iter().map(|r| (r.ts, 1, Ev::Request(r))));
    events.extend(trigger_at.map(|t| (t, 2, Ev::Trigger)));
    events.sort_by_key(|e| (e.0, e.1));

    let mut out = Run {
        steps: Vec::new(),
        frozen_at: None,
    };
    let mut ledger = rounds[warm].ledger;
    for (ts, _, ev) in events {
        let (kind, detail, ok) = match ev {
            Ev::Round(r) => {
                ledger = r.ledger;
                publish(r);
                let price = |a: &Address| {
                    oracle
                        .lastprice(&adapter::Asset::Stellar(a.clone()))
                        .map(|p| p.price as f64 / 1e7)
                };
                let recovered = out.frozen_at.is_some() && p.get_config().status == 2 && {
                    let engine = engine.as_ref().unwrap();
                    engine.try_recover(&p.address, &ustry).is_ok()
                };
                // Two WASM calls a round add up, so the quiet day before is not priced.
                let shown = ts >= FIRST_BAD - 1_800;
                let price = |a: &Address| if shown { price(a) } else { None };
                let feed_price = r.prices[USTRY].map(|p| p as f64 / 1e14);
                let detail = json!({ "ustry_feed": feed_price, "ustry_pool": price(&ustry), "xlm_pool": price(&xlm), "recovered": recovered, "priced": shown });
                ("round", detail, true)
            }
            Ev::Request(r) => {
                ledger = r.ledger;
                at(ts, ledger);
                let asset = match r.asset.as_str() {
                    "XLM" => &xlm,
                    "USDC" => &usdc,
                    _ => &ustry,
                };
                let ok = submit(&attacker, r.kind, asset, r.amount);
                let price = if r.asset == "USDC" {
                    Some(1.0)
                } else {
                    oracle
                        .lastprice(&adapter::Asset::Stellar(asset.clone()))
                        .map(|p| p.price as f64 / 1e7)
                };
                let kind = match r.kind {
                    BORROW => "borrow",
                    REPAY => "repay",
                    _ => "supply_collateral",
                };
                let amount = r.amount as f64 / UNIT as f64;
                (
                    kind,
                    json!({ "asset": r.asset, "amount": amount, "usd": price.map(|p| p * amount), "tx": r.tx }),
                    ok,
                )
            }
            Ev::Trigger => {
                at(ts, ledger);
                let r = engine.as_ref().unwrap().try_trigger(&p.address, &ustry);
                let ok = matches!(r, Ok(Ok(_)));
                if ok {
                    out.frozen_at = Some(ts);
                }
                let detail = match r {
                    Ok(Ok(i)) => {
                        json!({ "price": i.price as f64 / 1e14, "baseline": i.baseline as f64 / 1e14, "dev_bps": i.dev_bps })
                    }
                    _ => json!({ "refused": "not tripped" }),
                };
                ("trigger", detail, ok)
            }
        };
        out.steps.push(Step {
            ts,
            ledger,
            kind,
            detail,
            ok,
            status: p.get_config().status,
        });
    }
    out
}

/// The three borrows of 22 Feb.
pub fn attack_borrows(r: &Run) -> Vec<&Step> {
    r.steps
        .iter()
        .filter(|s| s.kind == "borrow" && s.ts > FIRST_BAD)
        .collect()
}

#[cfg(test)]
mod test {
    use super::*;

    fn allowed(trigger_at: Option<u64>) -> Vec<bool> {
        attack_borrows(&run(trigger_at))
            .iter()
            .map(|s| s.ok)
            .collect()
    }

    #[test]
    fn without_firebreak_every_recorded_request_goes_through() {
        let r = run(None);
        for s in r.steps.iter().filter(|s| s.kind != "round") {
            assert!(s.ok, "{} at {}", s.kind, s.ledger);
        }
        // The adapter refuses the first bad round and accepts the second.
        let at = |ledger| {
            r.steps
                .iter()
                .find(|s| s.ledger == ledger && s.kind == "round")
                .unwrap()
        };
        assert!(at(61_340_315).detail["ustry_pool"].is_null());
        assert!(at(61_340_367).detail["ustry_pool"].as_f64().unwrap() > 106.0);
    }

    #[test]
    fn the_response_time_decides_which_borrows_are_blocked() {
        let cases = [
            (FIRST_BAD, [false, false, false]),
            (FIRST_BAD + 327, [false, false, false]),
            (FIRST_BAD + 328, [true, false, false]), // a tie is too late
            (ACCEPTED + 101, [true, false, false]),
            (ACCEPTED + 102, [true, true, false]),
            (ACCEPTED + 240, [true, true, true]),
        ];
        std::thread::scope(|s| {
            for (at, want) in cases {
                s.spawn(move || assert_eq!(allowed(Some(at)), want, "trigger at {at}"));
            }
        });
    }

    /// The bulk comparison uses a Rust port of the adapter's rule. It must agree with the deployed
    /// WASM after silences of any length, with stale prices, and on small and large moves.
    #[test]
    fn the_port_of_blends_rule_matches_the_adapter_wasm() {
        let e = env();
        let (admin, asset, other) = (
            Address::generate(&e),
            Address::generate(&e),
            Address::generate(&e),
        );
        let feed = deploy_feed(&e, 14);
        let base = adapter::Asset::Stellar(Address::generate(&e));
        let oracle =
            adapter::Client::new(&e, &e.register(adapter::WASM, (admin, base, 7u32, 900u64)));
        oracle.add_oracle(&feed.address);
        let named = adapter::Asset::Stellar(asset.clone());
        let mut seen: Vec<firebreak_core::Round> = Vec::new();
        let mut n = 100;
        for (case, silent) in [0, 0, 1, 2, 3, 5, 12, 30]
            .into_iter()
            .cycle()
            .take(48)
            .enumerate()
        {
            n += 1 + silent;
            let last = seen.first().map_or(1_000_000, |r| r.price);
            let price = last * [100, 100, 111, 91, 109, 89, 10_000][case % 7] / 100;
            // Then up to four rounds that carry only another asset, so the price ages.
            for age in 0..5 {
                let ts = (n + age) * 300;
                e.ledger().with_mut(|l| l.timestamp = ts + 25);
                feed.set_price(&FeedAsset::Stellar(other.clone()), &1, &ts);
                if age == 0 {
                    feed.set_price(&FeedAsset::Stellar(asset.clone()), &price, &ts);
                    seen.insert(0, firebreak_core::Round { price, ts });
                }
                if seen.len() == 1 {
                    continue; // the adapter refuses to list an asset it can't price yet
                }
                if seen.len() == 2 && age == 0 {
                    oracle.add_asset(&named, &feed.address, &named, &10);
                }
                let port = firebreak_backfill::blend::accepted(ts + 25, &seen);
                let wasm = oracle.lastprice(&named);
                assert_eq!(
                    port.map(|r| r.ts).ok(),
                    wasm.map(|p| p.timestamp),
                    "case {case}, silent {silent}, age {age}"
                );
            }
            n += 4;
        }
    }

    /// docs/DOOR-ATTACKS.md, "The same false price, again and again", at the YieldBlox pool's
    /// own setup, without Firebreak: Blend's pool code and the deployed adapter, as `run` builds
    /// them. After honest rounds the February lie, a hundred times the price, comes every
    /// round. After each round, 100 USTRY ask for 1,000 USDC, which only the false price covers.
    /// The adapter refuses a jump of more than 10% from the price before it, so the second false
    /// round in a row is the first one it takes.
    #[test]
    fn the_same_false_price_n_times_in_a_row_at_the_yieldblox_pool() {
        use firebreak_fixtures::{ONE, ROUND_SECS};
        let e = env();
        let admin = Address::generate(&e);
        let token = || {
            e.register_stellar_asset_contract_v2(admin.clone())
                .address()
        };
        let (xlm, usdc, ustry, blnd) = (token(), token(), token(), token());
        let feed = deploy_feed(&e, 14);
        let round = |n: u64, price: i128| {
            let ts = 1_000_000 + n * ROUND_SECS;
            e.ledger().with_mut(|l| {
                l.timestamp = ts + 25;
                l.sequence_number = 1_000 + n as u32 * 60;
            });
            feed.set_price(&FeedAsset::Stellar(ustry.clone()), &price, &ts);
            feed.set_price(&FeedAsset::Stellar(xlm.clone()), &(ONE / 6), &ts);
        };
        let honest = 24;
        (1..=honest).for_each(|n| round(n, ONE));
        let (_, p, attacker) = yieldblox(&e, &admin, &feed.address, [&xlm, &usdc, &ustry, &blnd]);
        let ask = |kind, asset: &Address, n: i128| submit(&e, &p, &attacker, kind, asset, n * UNIT);
        assert!(ask(SUPPLY_COLLATERAL, &ustry, 100));
        assert!(!ask(BORROW, &usdc, 1_000), "the true price covers it");
        let paid = (1..=60)
            .find(|n| {
                round(honest + n, ONE * 100);
                ask(BORROW, &usdc, 1_000)
            })
            .unwrap();
        std::println!(
            "the YieldBlox pool's setup: the same false price paid at round {paid} in a row"
        );
        assert_eq!(paid, 2);
    }
}
