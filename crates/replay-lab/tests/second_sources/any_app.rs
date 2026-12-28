//! The price check for any app, docs/ANY-APP.md, on the same copy of the main network's price contracts.
//! The two sample vaults are the built file that is on testnet. Their feed is Reflector's for Stellar's own
//! exchange, which knows a token by its address and counts in USDC. The second source is RedStone.
use super::*;
use soroban_sdk::vec;

mod vault {
    soroban_sdk::contractimport!(file = "../../deployments/wasm/sample_vault.wasm");
}

const FEED: &str = FEBRUARY.oracle;
/// The vault's own answer if the security is worth too little, and the refusals of the check.
const NOT_COVERED: u32 = 2;
const ABNORMAL: u32 = 7302;
const NO_SECOND_SOURCE: u32 = 7304;
const SECURITY: i128 = 10_000 * UNIT;

/// Two vaults that lend USDC against `asset` and differ only in the check.
struct Vaults {
    e: Env,
    token: Address,
    usdc: Address,
    feed: Feed<'static>,
    /// Where the asset stands on the feed, and RedStone's name for it.
    place: usize,
    name: &'static str,
    /// The feed's newest price in the copy.
    real: i128,
    checked: vault::Client<'static>,
    plain: vault::Client<'static>,
}

impl Vaults {
    fn new(asset: &str, name: &'static str) -> Vaults {
        let e = mainnet(&json("contracts.json"));
        let policies = json("policies.json");
        let admin = Address::generate(&e);
        let token = stand_in(&e, &policies[asset], asset, &admin);
        let usdc = stand_in(&e, &policies["USDC"], "USDC", &admin);
        let feed = Feed::new(&e, &Address::from_str(&e, FEED));
        let second = &policies[asset]["policy"]["refs"][REDSTONE]["source"]["Sep40"][0];
        let second = Address::from_str(&e, second.as_str().unwrap());
        e.deployer().upload_contract_wasm(engine::WASM);
        let [checked, plain] = [true, false].map(|checked| {
            let args = (&token, &usdc, &feed.address, &second, checked);
            let id = e.register(vault::WASM, args);
            StellarAssetClient::new(&e, &usdc).mint(&id, &DEPOSIT);
            vault::Client::new(&e, &id)
        });
        let me = Name::Stellar(token.clone());
        let listed: SVec<Name> =
            e.invoke_contract(&feed.address, &Symbol::new(&e, "assets"), vec![&e]);
        let place = listed.iter().position(|a| a == me).unwrap();
        let real = feed.lastprice(&me).unwrap().price;
        Vaults {
            e,
            token,
            usdc,
            feed,
            place,
            name,
            real,
            checked,
            plain,
        }
    }

    /// The feed's next round, 20 seconds before anybody reads it.
    fn next(&self, price: i128) {
        let me = Name::Stellar(self.token.clone());
        let ts = self.feed.lastprice(&me).unwrap().timestamp + ROUND;
        self.e.ledger().with_mut(|l| l.timestamp = ts + 20);
        set_price(&self.e, &self.feed.address, ts, &[(self.place, price)]);
        let newest = self.feed.lastprice(&me).unwrap();
        assert_eq!((newest.price, newest.timestamp), (price, ts));
    }

    fn redstone(&self, price: i128) {
        redstone_writes(&self.e, self.name, price);
    }

    /// Somebody new asks for so many percent of what the vault lends on the security at the real price.
    /// 0, or the error of the refusal.
    fn asks(&self, vault: &vault::Client, percent: i128) -> u32 {
        let who = Address::generate(&self.e);
        StellarAssetClient::new(&self.e, &self.token).mint(&who, &SECURITY);
        let amount = SECURITY * self.real / (2 * 10i128.pow(14)) * percent / 100;
        let answer = match vault.try_borrow(&who, &SECURITY, &amount) {
            Ok(done) => done.map(|()| 0).unwrap(),
            Err(error) => error.unwrap().get_code(),
        };
        let paid = TokenClient::new(&self.e, &self.usdc).balance(&who);
        assert_eq!(paid, if answer == 0 { amount } else { 0 });
        answer
    }
}

#[test]
fn at_the_real_prices_an_honest_loan_goes_through() {
    let v = Vaults::new("XLM", "XLM");
    for (what, vault) in [("newest price", &v.plain), ("asks the check", &v.checked)] {
        assert_eq!(v.asks(vault, 110), NOT_COVERED);
        assert_eq!(v.asks(vault, 90), 0);

        // What a loan costs somebody who has one already.
        let who = Address::generate(&v.e);
        StellarAssetClient::new(&v.e, &v.token).mint(&who, &SECURITY);
        vault.borrow(&who, &SECURITY, &UNIT);
        vault.borrow(&who, &0, &UNIT);
        let (r, fee) = (v.e.cost_estimate().resources(), v.e.cost_estimate().fee());
        println!("one loan, {what}: {r:?}, {fee:?}");
        // Half of mainnet's limits, as in `the_dearest_loan_fits_into_a_transaction`.
        assert!(r.instructions < 200_000_000 && r.mem_bytes < 20_971_520);
    }
}

/// A fifth more or less, from one round to the next.
#[test]
fn one_false_source_is_refused() {
    for percent in [81, 119] {
        let v = Vaults::new("XLM", "XLM");
        let wrong = v.real * percent / 100;
        v.next(wrong);
        assert_eq!(v.asks(&v.checked, 90), ABNORMAL, "Reflector {percent}%");
        // The vault that takes the newest price lends too much at the high one.
        assert_eq!(v.asks(&v.plain, 110) == 0, percent == 119);

        // With the right price back, a high one does no more harm. A low one stays the lowest that
        // Reflector hands out for 20 more rounds, 100 minutes. Until then an honest loan near the limit
        // is refused, because 81 is less than 90, and a smaller one isn't.
        let mut right = 1;
        v.next(v.real);
        while v.asks(&v.checked, 90) != 0 {
            assert_eq!(v.asks(&v.checked, 90), NOT_COVERED);
            assert_eq!(v.asks(&v.checked, 70), 0);
            v.next(v.real);
            v.redstone(v.real);
            right += 1;
        }
        assert_eq!(right, if percent == 81 { 21 } else { 1 });

        v.redstone(wrong);
        assert_eq!(v.asks(&v.checked, 70), ABNORMAL, "RedStone {percent}%");
    }
}

/// Then the check itself sees nothing wrong, and only the lowest price of the window holds the loan.
#[test]
fn two_false_sources_are_held_until_the_window_is_full() {
    let v = Vaults::new("XLM", "XLM");
    let wrong = v.real * 119 / 100;
    let mut round = 0;
    loop {
        round += 1;
        v.next(wrong);
        v.redstone(wrong);
        assert_eq!(v.asks(&v.plain, 110), 0);
        assert_eq!(v.asks(&v.checked, 90), 0);
        match v.asks(&v.checked, 110) {
            0 => break,
            error => assert_eq!(error, NOT_COVERED, "round {round}"),
        }
    }
    println!("two sources lie: the vault with the check pays too much from round {round} on");
    assert_eq!(round, 21); // what the page says about a Reflector feed
}

/// RedStone writes EURC's price when it moved by 0.1%, or after 12 hours. The rule takes none that is
/// older than ten minutes. XLM's comes about every ten minutes, and sometimes that is too late as well.
#[test]
fn a_second_source_that_writes_seldom_is_a_refusal() {
    let v = Vaults::new("EURC", "EUROC");
    assert_eq!(v.asks(&v.plain, 90), 0);
    assert_eq!(v.asks(&v.checked, 90), NO_SECOND_SOURCE);
    v.redstone(v.real);
    assert_eq!(v.asks(&v.checked, 90), 0);

    let v = Vaults::new("XLM", "XLM");
    for _ in 0..3 {
        assert_eq!(v.asks(&v.checked, 90), 0);
        v.next(v.real);
        if v.asks(&v.checked, 90) != 0 {
            break;
        }
    }
    assert_eq!(v.asks(&v.checked, 90), NO_SECOND_SOURCE);
    v.redstone(v.real);
    assert_eq!(v.asks(&v.checked, 90), 0);
}
