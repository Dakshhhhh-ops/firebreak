//! The feed alone, and a real Blend v2 pool (vendor/blend-v2/pool.wasm) that takes it as its feed.
//! The engine is always the deployed file. `FIREBREAK_WASM_DIR` puts in this feed's built file.
extern crate std;

use super::*;
use firebreak_check::{engine, ENGINE};
use firebreak_fixtures::{
    deploy_feed, deploy_pool, pool, request, reserve_config, wasm, Backstop, BORROW, ONE,
    ROUND_LEDGERS, ROUND_SECS, SUPPLY_COLLATERAL, UNIT,
};
use soroban_sdk::{
    testutils::{Address as _, EnvTestConfig, Ledger as _},
    token::StellarAssetClient,
    vec,
};
use thin_market_oracle::{Asset as Name, ThinMarketOracleClient};

/// Three tokens, two sources, this feed, and a pool on it: USDC lent against USTRY and XLM.
struct T {
    e: Env,
    feed: ThinMarketOracleClient<'static>,
    second: ThinMarketOracleClient<'static>,
    ours: FirebreakFeedClient<'static>,
    pool: pool::Client<'static>,
    usdc: Address,
    ustry: Address,
    xlm: Address,
}

fn setup() -> T {
    let e = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    e.mock_all_auths();
    e.cost_estimate().budget().reset_unlimited();
    e.ledger().with_mut(|l| {
        l.timestamp = 1_771_700_100;
        l.sequence_number = 1_000;
        l.min_persistent_entry_ttl = 1_000_000;
        l.max_entry_ttl = 3_110_400;
    });
    assert_eq!(
        e.deployer().upload_contract_wasm(engine::WASM).to_array(),
        ENGINE
    );
    let admin = Address::generate(&e);
    let token = || {
        e.register_stellar_asset_contract_v2(admin.clone())
            .address()
    };
    let (usdc, ustry, xlm, blnd) = (token(), token(), token(), token());
    let (feed, second) = (deploy_feed(&e, 14), deploy_feed(&e, 14));
    let t = T {
        feed,
        second,
        ours: FirebreakFeedClient::new(&e, &Address::generate(&e)),
        pool: pool::Client::new(&e, &Address::generate(&e)),
        usdc,
        ustry,
        xlm,
        e,
    };
    // 20 rounds first: the rule wants 18 earlier prices.
    for _ in 0..20 {
        t.round(ONE, ONE);
    }
    let args = (
        &t.feed.address,
        &t.second.address,
        vec![&t.e, t.usdc.clone(), t.ustry.clone(), t.xlm.clone()],
    );
    let ours = match wasm("firebreak_feed") {
        Some(code) => t.e.register(code.as_slice(), args),
        None => t.e.register(FirebreakFeed, args),
    };
    let backstop = t.e.register(Backstop, ());
    let pool = deploy_pool(&t.e, &admin, &ours, &backstop, &blnd);
    let t = T {
        ours: FirebreakFeedClient::new(&t.e, &ours),
        pool: pool::Client::new(&t.e, &pool),
        ..t
    };
    for (i, asset) in [&t.usdc, &t.ustry, &t.xlm].into_iter().enumerate() {
        t.pool.queue_set_reserve(asset, &reserve_config(i as u32));
        t.pool.set_reserve(asset);
    }
    t.pool.set_status(&3);
    assert_eq!(t.pool.update_status(), 1);
    let lender = t.somebody();
    assert!(t.submit(&lender, SUPPLY_COLLATERAL, &t.usdc, 5_000_000));
    t
}

impl T {
    /// One round on both sources. USDC stays at 1, the second source shows `second` for both others.
    fn round_two(&self, price: i128, second: i128) {
        self.e.ledger().with_mut(|l| {
            l.timestamp += ROUND_SECS;
            l.sequence_number += ROUND_LEDGERS;
        });
        let ts = self.e.ledger().timestamp() - 20;
        for (asset, p, q) in [
            (&self.usdc, ONE, ONE),
            (&self.ustry, price, second),
            (&self.xlm, price, second),
        ] {
            self.feed.set_price(&Name::Stellar(asset.clone()), &p, &ts);
            self.second
                .set_price(&Name::Stellar(asset.clone()), &q, &ts);
        }
    }

    /// Both sources agree.
    fn round(&self, price: i128, _same: i128) {
        self.round_two(price, price);
    }

    fn somebody(&self) -> Address {
        let who = Address::generate(&self.e);
        for token in [&self.usdc, &self.ustry, &self.xlm] {
            StellarAssetClient::new(&self.e, token).mint(&who, &(10_000_000 * UNIT));
        }
        who
    }

    fn submit(&self, who: &Address, kind: u32, asset: &Address, tokens: i128) -> bool {
        let r = self
            .pool
            .try_submit(who, who, who, &vec![&self.e, request(kind, asset, tokens)]);
        matches!(r, Ok(Ok(_)))
    }

    /// Somebody new leaves 1,000 USTRY and 1,000 XLM and borrows `tokens` USDC. True if paid.
    fn loan(&self, tokens: i128) -> bool {
        let who = self.somebody();
        assert!(self.submit(&who, SUPPLY_COLLATERAL, &self.ustry, 1_000));
        assert!(self.submit(&who, SUPPLY_COLLATERAL, &self.xlm, 1_000));
        self.submit(&who, BORROW, &self.usdc, tokens)
    }

    fn price(&self, asset: &Address) -> Option<i128> {
        self.ours
            .lastprice(&Asset::Stellar(asset.clone()))
            .map(|p| p.price)
    }
}

#[test]
fn an_honest_price_passes_and_the_pool_lends_on_two_assets() {
    let t = setup();
    assert_eq!(t.price(&t.xlm), Some(ONE));
    assert_eq!(t.ours.decimals(), 14);
    // 2,000 of security, worth 2,000 x 0.75 x 0.9 = 1,350 to the pool.
    assert!(!t.loan(1_400));
    // A loan with two assets as security, both priced through this feed.
    let who = t.somebody();
    assert!(t.submit(&who, SUPPLY_COLLATERAL, &t.ustry, 1_000));
    assert!(t.submit(&who, SUPPLY_COLLATERAL, &t.xlm, 1_000));
    assert!(t.submit(&who, BORROW, &t.usdc, 1_300));
    let r = t.e.cost_estimate().resources();
    let entries = r.disk_read_entries + r.memory_read_entries + r.write_entries;
    std::println!(
        "two-asset loan: {} instructions, {} bytes memory, {} entries ({} disk reads), fee {:?}",
        r.instructions,
        r.mem_bytes,
        entries,
        r.disk_read_entries,
        t.e.cost_estimate().fee()
    );
    // Half of mainnet's limits, as in the lock's own tests.
    assert!(r.instructions < 200_000_000 && r.mem_bytes < 20_971_520);
    assert!(entries < 300 && r.disk_read_entries < 150 && r.write_entries < 150);
}

#[test]
fn a_sudden_lie_in_all_sources_gets_no_price() {
    let t = setup();
    // Both sources say the security is worth three times as much, at once. The check sees a
    // real jump, the range of the window doesn't.
    t.round(3 * ONE, 3 * ONE);
    assert_eq!(t.price(&t.xlm), None);
    assert!(!t.loan(1));
    // USDC itself still has a price.
    assert_eq!(t.price(&t.usdc), Some(ONE));
}

#[test]
fn one_lying_source_gets_no_price() {
    let t = setup();
    t.round_two(3 * ONE, ONE);
    assert_eq!(t.price(&t.xlm), None);
    assert!(!t.loan(1));
}

/// The cost of the idea: a true fall of 20% silences the feed for the window, and the pool
/// then can't lend, release security or liquidate anybody.
#[test]
fn a_real_move_over_15_percent_silences_it_for_20_rounds() {
    let t = setup();
    let who = t.somebody();
    assert!(t.submit(&who, SUPPLY_COLLATERAL, &t.ustry, 1_000));
    assert!(t.submit(&who, SUPPLY_COLLATERAL, &t.xlm, 1_000));
    assert!(t.submit(&who, BORROW, &t.usdc, 1_000));
    // Down 4% a round on both sources: the check takes each step, the range grows.
    let mut price = ONE;
    let mut silent = 0;
    for _ in 0..5 {
        price = price * 96 / 100;
        t.round(price, price);
        if t.price(&t.xlm).is_none() {
            silent += 1;
        }
    }
    assert!(price * 115 < ONE * 100);
    assert!(silent > 0);
    assert_eq!(t.price(&t.xlm), None);
    // Nobody borrows, and nobody takes security out.
    assert!(!t.loan(1));
    let out = vec![
        &t.e,
        request(firebreak_fixtures::WITHDRAW_COLLATERAL, &t.xlm, 1),
    ];
    assert!(t.pool.try_submit(&who, &who, &who, &out).is_err());
    // It speaks again once the window holds no price more than 15% away.
    let mut rounds = 0;
    while t.price(&t.xlm).is_none() {
        t.round(price, price);
        rounds += 1;
        assert!(rounds <= 20);
    }
    std::println!("silent for {rounds} more rounds after the fall");
    assert_eq!(t.price(&t.xlm), Some(price));
}

/// The limit: both sources climb 2% a round for 15 rounds, 34% in all, and the feed always
/// answers until the range is over 15%. Then it is silent, and once the window has moved on, the
/// false price passes.
#[test]
fn a_slow_lie_passes() {
    let t = setup();
    let mut price = ONE;
    for _ in 0..7 {
        price = price * 102 / 100;
        t.round(price, price);
        assert_eq!(t.price(&t.xlm), Some(price));
    }
    // 14.9% up and still a price: the pool lends on it.
    assert!(price * 100 < ONE * 115);
    assert!(t.loan(1_500));
    // Hold the false price for a full window: it passes again, for good.
    for _ in 0..20 {
        t.round(price, price);
    }
    assert_eq!(t.price(&t.xlm), Some(price));
}

#[test]
fn an_asset_without_a_rule_or_by_name_gets_no_price() {
    let t = setup();
    let other = Address::generate(&t.e);
    assert!(t.ours.lastprice(&Asset::Stellar(other)).is_none());
    assert!(t
        .ours
        .lastprice(&Asset::Other(Symbol::new(&t.e, "XLM")))
        .is_none());
}

#[test]
fn the_time_is_the_feeds_own() {
    let t = setup();
    let p = t.ours.lastprice(&Asset::Stellar(t.xlm.clone())).unwrap();
    assert_eq!(p.timestamp, t.e.ledger().timestamp() - 20);
}
