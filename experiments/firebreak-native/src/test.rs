use super::*;
use firebreak_fixtures::{
    deploy_feed, deploy_pool, pool, request, reserve_config, World, BORROW, ONE, REPAY,
    SUPPLY_COLLATERAL, UNIT,
};
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    vec,
};
use thin_market_oracle::{Asset as Token, ThinMarketOracleClient};

struct Case {
    w: World,
    reference: ThinMarketOracleClient<'static>,
    adapter: FirebreakNativeClient<'static>,
    pool: pool::Client<'static>,
}

impl Case {
    fn new() -> Self {
        Self::setup(false)
    }

    fn setup(with_xlm: bool) -> Self {
        let w = World::new();
        let e = &w.e;
        let reference = deploy_feed(e, 7);
        let cfg = Config {
            primary: w.feed.address.clone(),
            reference: reference.address.clone(),
            reporter: w.admin.clone(),
            max_age: 600,
            max_gap_bps: 500,
            min_depth_cents: 100_000,
        };
        let id = match firebreak_fixtures::wasm("firebreak_native") {
            Some(bytes) => e.register(bytes.as_slice(), (cfg,)),
            None => e.register(FirebreakNative, (cfg,)),
        };
        let adapter = FirebreakNativeClient::new(e, &id);
        let pool_id = deploy_pool(e, &w.admin, &id, &w.backstop.address, &Address::generate(e));
        let pool = pool::Client::new(e, &pool_id);
        for (i, token) in [&w.usdc, &w.ustry, &w.xlm]
            .into_iter()
            .take(if with_xlm { 3 } else { 2 })
            .enumerate()
        {
            pool.queue_set_reserve(token, &reserve_config(i as u32));
            pool.set_reserve(token);
            reference.set_price(
                &Token::Stellar(token.clone()),
                &UNIT,
                &e.ledger().timestamp(),
            );
            adapter.report(
                token,
                &Depth {
                    cents: 100_000,
                    timestamp: e.ledger().timestamp(),
                },
            );
        }
        pool.set_status(&3);
        assert_eq!(pool.update_status(), 1);
        let case = Self {
            w,
            reference,
            adapter,
            pool,
        };
        assert!(case.submit(&case.w.lender, SUPPLY_COLLATERAL, &case.w.usdc, 10_000));
        assert!(case.submit(&case.w.borrower, SUPPLY_COLLATERAL, &case.w.ustry, 1_000));
        case
    }

    fn submit(&self, who: &Address, kind: u32, token: &Address, amount: i128) -> bool {
        matches!(
            self.pool.try_submit(
                who,
                who,
                who,
                &vec![&self.w.e, request(kind, token, amount)]
            ),
            Ok(Ok(_))
        )
    }

    fn borrow(&self) -> bool {
        self.submit(&self.w.borrower, BORROW, &self.w.usdc, 10)
    }

    fn depth(&self, cents: u64) -> Depth {
        Depth {
            cents,
            timestamp: self.w.e.ledger().timestamp(),
        }
    }
}

#[test]
fn blend_checks_the_price_inside_submit_without_a_watcher() {
    let c = Case::new();
    let w = &c.w;
    assert!(c.borrow());
    w.round(ONE * 2, ONE);
    assert_eq!(c.adapter.assess(&w.ustry), Decision::Disagreement);
    assert!(w.submit(&w.borrower, BORROW, &w.usdc, 10).is_some());
    let before = w.balance(&w.borrower, &w.usdc);
    assert!(!c.borrow());
    assert_eq!(before, w.balance(&w.borrower, &w.usdc));
    assert_eq!(c.pool.get_config().status, 1);
    assert!(c.submit(&w.borrower, REPAY, &w.usdc, 5));
    w.round(ONE, ONE);
    assert!(c.borrow());
}

#[test]
fn thin_depth_blocks_even_with_matching_prices_and_cannot_be_replayed() {
    let c = Case::new();
    let w = &c.w;
    w.round(ONE, ONE);
    c.adapter.report(&w.ustry, &c.depth(99_999));
    assert_eq!(c.adapter.assess(&w.ustry), Decision::ThinMarket);
    assert!(!c.borrow());
    assert!(c.adapter.try_report(&w.ustry, &c.depth(200_000)).is_err());
    w.round(ONE, ONE);
    c.adapter.report(&w.ustry, &c.depth(100_000));
    assert!(c.borrow());
}

#[test]
fn evidence_must_be_fresh_and_complete() {
    let c = Case::new();
    let w = &c.w;
    assert_eq!(c.adapter.assess(&w.xlm), Decision::MissingPrice);
    w.e.ledger().with_mut(|l| l.timestamp += 601);
    assert_eq!(c.adapter.assess(&w.ustry), Decision::StalePrice);
    w.round(ONE, ONE);
    for token in [&w.ustry, &w.xlm] {
        c.reference.set_price(
            &Token::Stellar(token.clone()),
            &UNIT,
            &w.e.ledger().timestamp(),
        );
    }
    assert_eq!(c.adapter.assess(&w.xlm), Decision::MissingDepth);
    assert_eq!(c.adapter.assess(&w.ustry), Decision::StaleDepth);
    assert!(!c.borrow());
}

#[test]
fn a_stranger_cannot_refresh_depth() {
    let c = Case::new();
    c.w.round(ONE, ONE);
    c.w.e.set_auths(&[]);
    assert!(c.adapter.try_report(&c.w.ustry, &c.depth(200_000)).is_err());
}

#[test]
fn boundary_gap_and_future_reports() {
    let c = Case::new();
    let w = &c.w;
    let mut future = c.depth(100_000);
    future.timestamp += 1;
    assert!(c.adapter.try_report(&w.ustry, &future).is_err());
    w.round(ONE * 105 / 100, ONE);
    assert!(c.borrow());
    w.round(ONE * 10501 / 10000, ONE);
    assert!(!c.borrow());
    assert_eq!(c.adapter.assess(&w.ustry), Decision::Disagreement);
}

#[test]
fn unrelated_collateral_can_still_borrow_in_the_same_pool() {
    let c = Case::setup(true);
    let w = &c.w;
    let other = Address::generate(&w.e);
    soroban_sdk::token::StellarAssetClient::new(&w.e, &w.xlm).mint(&other, &(1000 * UNIT));
    assert!(c.submit(&other, SUPPLY_COLLATERAL, &w.xlm, 1000));
    w.round(ONE * 2, ONE);
    assert_eq!(c.adapter.assess(&w.ustry), Decision::Disagreement);
    assert!(!c.borrow());
    let before = w.balance(&other, &w.usdc);
    assert!(c.submit(&other, BORROW, &w.usdc, 10));
    assert_eq!(w.balance(&other, &w.usdc), before + 10 * UNIT);
    assert_eq!(c.pool.get_config().status, 1);
}
