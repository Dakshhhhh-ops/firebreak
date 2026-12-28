//! The price check for any app, in a token sale. The engine is always the deployed file.
//! `FIREBREAK_WASM_DIR` puts in the sale's built file.
extern crate std;

use super::*;
use firebreak_check::{engine, Refusal};
use firebreak_fixtures::{deploy_feed, wasm, ONE, ROUND_LEDGERS, ROUND_SECS, UNIT};
use proptest::prelude::*;
use soroban_sdk::{
    testutils::{Address as _, EnvTestConfig, Ledger as _},
    token::StellarAssetClient,
    Env,
};
use thin_market_oracle::{Asset as Name, ThinMarketOracleClient};

/// The rounds in the window: the newest and 19 before it.
const WINDOW: u32 = 20;

struct T {
    e: Env,
    feed: ThinMarketOracleClient<'static>,
    second: ThinMarketOracleClient<'static>,
    sale: SampleSaleClient<'static>,
    seller: Address,
    buyer: Address,
}

/// A token costs 2, the money is worth 1, and both sources have shown that for 20 rounds.
fn setup() -> T {
    let e = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    e.mock_all_auths();
    e.cost_estimate().budget().reset_unlimited();
    e.ledger().with_mut(|l| {
        l.timestamp = 1_771_700_100;
        l.sequence_number = 1_000;
        l.min_persistent_entry_ttl = 100_000;
        l.max_entry_ttl = 3_110_400;
    });
    e.deployer().upload_contract_wasm(engine::WASM);
    let token = || {
        let admin = Address::generate(&e);
        e.register_stellar_asset_contract_v2(admin).address()
    };
    let (sold, money) = (token(), token());
    let (feed, second) = (deploy_feed(&e, 14), deploy_feed(&e, 14));
    let (seller, buyer) = (Address::generate(&e), Address::generate(&e));
    let args = (
        &seller,
        &sold,
        &money,
        2 * ONE,
        &feed.address,
        &second.address,
    );
    let id = match wasm("sample_sale") {
        Some(code) => e.register(code.as_slice(), args),
        None => e.register(SampleSale, args),
    };
    StellarAssetClient::new(&e, &sold).mint(&id, &(1_000_000 * UNIT));
    StellarAssetClient::new(&e, &money).mint(&buyer, &(1_000_000 * UNIT));
    let t = T {
        feed,
        second,
        sale: SampleSaleClient::new(&e, &id),
        seller,
        buyer,
        e,
    };
    t.rounds(WINDOW, ONE, ONE);
    t
}

impl T {
    fn rounds(&self, n: u32, price: i128, second: i128) {
        for _ in 0..n {
            self.e.ledger().with_mut(|l| {
                l.timestamp += ROUND_SECS;
                l.sequence_number += ROUND_LEDGERS;
            });
            let name = Name::Stellar(self.sale.setup().money);
            let now = self.e.ledger().timestamp();
            self.feed.set_price(&name, &price, &now);
            self.second.set_price(&name, &second, &now);
        }
    }

    /// The tokens bought, or the number of the error.
    fn buy(&self, amount: i128, least: i128) -> Result<i128, u32> {
        match self.sale.try_buy(&self.buyer, &amount, &least) {
            Ok(bought) => Ok(bought.unwrap()),
            Err(Ok(e)) => Err(e.get_code()),
            Err(Err(e)) => panic!("no error of a contract: {e:?}"),
        }
    }

    /// What the seller got, what the buyer has of the token, and what is left for sale.
    fn books(&self) -> (i128, i128, i128) {
        let s = self.sale.setup();
        let token = TokenClient::new(&self.e, &s.token);
        (
            TokenClient::new(&self.e, &s.money).balance(&self.seller),
            token.balance(&self.buyer),
            token.balance(&self.sale.address),
        )
    }
}

#[test]
fn the_money_buys_what_it_is_worth() {
    let t = setup();
    assert_eq!(t.buy(10 * UNIT, 5 * UNIT), Ok(5 * UNIT));
    assert_eq!(t.books(), (10 * UNIT, 5 * UNIT, 999_995 * UNIT));
    // Rounded down, and never to nothing.
    assert_eq!(t.buy(3, 0), Ok(1));
    assert_eq!(t.buy(1, 0), Err(Error::TooFew as u32));
    assert_eq!(t.buy(10 * UNIT, 5 * UNIT + 1), Err(Error::TooFew as u32));
    for amount in [0, -1] {
        assert_eq!(t.buy(amount, 0), Err(Error::BadAmount as u32));
    }
}

#[test]
fn one_lying_source_stops_the_sale() {
    let t = setup();
    t.rounds(1, 100 * ONE, ONE);
    assert_eq!(t.buy(10 * UNIT, 0), Err(Refusal::Abnormal as u32));
    assert_eq!(t.books(), (0, 0, 1_000_000 * UNIT));
}

/// The known limit is the same as in the vault: the 20th false round gets through.
#[test]
fn two_lying_sources_buy_nothing_extra_until_the_window_is_full() {
    let t = setup();
    for _ in 1..WINDOW {
        t.rounds(1, 100 * ONE, 100 * ONE);
        assert_eq!(t.buy(10 * UNIT, 0), Ok(5 * UNIT));
    }
    t.rounds(1, 100 * ONE, 100 * ONE);
    assert_eq!(t.buy(10 * UNIT, 0), Ok(500 * UNIT));
}

/// What honest people pay for it: after a real rise their money counts at the old price.
#[test]
fn after_a_rise_the_old_price_counts_for_95_minutes() {
    let t = setup();
    t.rounds(WINDOW - 1, 2 * ONE, 2 * ONE);
    assert_eq!(t.buy(10 * UNIT, 0), Ok(5 * UNIT));
    t.rounds(1, 2 * ONE, 2 * ONE);
    assert_eq!(t.buy(10 * UNIT, 0), Ok(10 * UNIT));
}

#[test]
fn a_silent_source_stops_the_sale() {
    let t = setup();
    t.e.ledger().with_mut(|l| l.timestamp += 601);
    assert_eq!(t.buy(10 * UNIT, 0), Err(Refusal::CannotJudge as u32));
}

#[test]
#[should_panic(expected = "Error(Auth, InvalidAction)")]
fn nobody_buys_with_the_money_of_others() {
    let t = setup();
    t.e.set_auths(&[]);
    t.sale.buy(&t.buyer, &UNIT, &0);
}

#[test]
#[should_panic]
fn a_sale_needs_a_price() {
    let t = setup();
    let s = t.sale.setup();
    let feeds = (&t.feed.address, &t.second.address);
    t.e.register(
        SampleSale,
        (&s.seller, &s.token, &s.money, 0i128, feeds.0, feeds.1),
    );
}

/// More with PROPTEST_CASES=<n>.
fn cases() -> u32 {
    std::env::var("PROPTEST_CASES").map_or(48, |n| n.parse().unwrap())
}

proptest! {
    #![proptest_config(ProptestConfig { cases: cases(), failure_persistence: None, ..ProptestConfig::default() })]

    /// Both sources show any prices they like. Whatever is bought costs at least its price,
    /// counted at every single price of the last 20.
    #[test]
    fn nobody_buys_below_the_price_at_any_round_of_the_window(
        steps in prop::collection::vec((prop_oneof![4 => 95..106i128, 1 => 1..10_000i128], 1..1_000_000_000i128), 1..40),
    ) {
        let t = setup();
        let mut shown = std::vec![ONE; WINDOW as usize];
        let (mut paid, mut got) = (0, 0);
        for (percent, amount) in steps {
            let price = ONE / 100 * percent;
            t.rounds(1, price, price);
            shown.push(price);
            let worst = *shown[shown.len() - WINDOW as usize..].iter().min().unwrap();
            let want = amount * worst / (2 * ONE);
            let answer = t.buy(amount, 0);
            if want == 0 {
                prop_assert_eq!(answer, Err(Error::TooFew as u32));
            } else {
                prop_assert_eq!(answer, Ok(want));
                (paid, got) = (paid + amount, got + want);
            }
            prop_assert_eq!(t.books(), (paid, got, 1_000_000 * UNIT - got));
        }
    }
}
