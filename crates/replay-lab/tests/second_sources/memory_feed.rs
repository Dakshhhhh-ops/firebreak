//! The price address that remembers (contracts/firebreak-feed), as the built file, on the copy of the
//! main network's price contracts. Feed: Reflector's for Stellar's own exchange, which knows tokens by
//! address and counts in USDC. Second source: RedStone. A new Blend pool takes it as its price feed,
//! and somebody borrows EURC against XLM, so the pool asks it for two prices in one transaction.
use super::*;
use soroban_sdk::vec;

mod feed {
    soroban_sdk::contractimport!(file = "../../deployments/wasm/firebreak_feed.wasm");
}

/// RedStone's names for the two assets.
const ASSETS: [(&str, &str); 2] = [("XLM", "XLM"), ("EURC", "EUROC")];

fn redstone_writes(e: &Env, name: &str, price: i128) {
    let now = e.ledger().timestamp() * 1000;
    let price = U256::from_u128(e, price as u128 / 1_000_000);
    let entry: Map<Symbol, Val> = map![
        e,
        (Symbol::new(e, "package_timestamp"), now.into_val(e)),
        (Symbol::new(e, "price"), price.into_val(e)),
        (Symbol::new(e, "write_timestamp"), now.into_val(e)),
    ];
    let set = || {
        e.storage()
            .persistent()
            .set(&Text::from_str(e, name), &entry)
    };
    e.as_contract(&Address::from_str(e, STORE), set);
}

#[test]
fn a_loan_on_two_assets_through_the_memory_feed_fits_into_a_transaction() {
    let e = mainnet(&json("contracts.json"));
    let policies = json("policies.json");
    let admin = Address::generate(&e);
    e.deployer().upload_contract_wasm(engine::WASM);
    let reflector = Address::from_str(&e, FEBRUARY.oracle);
    let redstone = &policies["XLM"]["policy"]["refs"][REDSTONE]["source"]["Sep40"][0];
    let redstone = Address::from_str(&e, redstone.as_str().unwrap());

    let mut tokens = SVec::new(&e);
    for (asset, _) in ASSETS {
        let at = Address::from_str(&e, policies[asset]["token"].as_str().unwrap());
        let token = e.register_at(&at, TOKEN, ());
        let name = Text::from_str(&e, asset);
        let args = vec![
            &e,
            admin.into_val(&e),
            7u32.into_val(&e),
            name.into_val(&e),
            name.into_val(&e),
        ];
        e.invoke_contract::<()>(&token, &Symbol::new(&e, "initialize"), args);
        tokens.push_back(token);
    }
    let (xlm, eurc) = (tokens.get_unchecked(0), tokens.get_unchecked(1));
    let ours = e.register(feed::WASM, (&reflector, &redstone, &tokens));
    let ours = feed::Client::new(&e, &ours);
    let real = Feed::new(&e, &reflector);
    // RedStone's EURC price is hours old in the copy (docs/ANY-APP.md), so both get a fresh one at
    // Reflector's own price.
    for ((_, name), token) in ASSETS.iter().zip(tokens.iter()) {
        let price = real.lastprice(&Name::Stellar(token.clone())).unwrap().price;
        redstone_writes(&e, name, price);
        let p = ours
            .lastprice(&feed::Asset::Stellar(token.clone()))
            .unwrap();
        assert_eq!(p.price, price);
    }

    let (blnd, backstop) = (Address::generate(&e), e.register(Backstop, ()));
    let id = deploy_pool(&e, &admin, &ours.address, &backstop, &blnd);
    let pool = pool::Client::new(&e, &id);
    for (i, token) in tokens.iter().enumerate() {
        pool.queue_set_reserve(&token, &reserve_config(i as u32));
        pool.set_reserve(&token);
    }
    pool.set_status(&3);
    assert_eq!(pool.update_status(), 1);
    let [lender, who] = std::array::from_fn(|_| Address::generate(&e));
    StellarAssetClient::new(&e, &eurc).mint(&lender, &DEPOSIT);
    StellarAssetClient::new(&e, &xlm).mint(&who, &(10_000 * UNIT));
    let ask = |kind: u32, token: &Address, amount: i128| {
        vec![
            &e,
            pool::Request {
                address: token.clone(),
                amount,
                request_type: kind,
            },
        ]
    };
    pool.submit(
        &lender,
        &lender,
        &lender,
        &ask(SUPPLY_COLLATERAL, &eurc, DEPOSIT),
    );
    pool.submit(
        &who,
        &who,
        &who,
        &ask(SUPPLY_COLLATERAL, &xlm, 10_000 * UNIT),
    );
    pool.submit(&who, &who, &who, &ask(BORROW, &eurc, 10 * UNIT));
    assert_eq!(TokenClient::new(&e, &eurc).balance(&who), 10 * UNIT);

    let r = e.cost_estimate().resources();
    let entries = r.disk_read_entries + r.memory_read_entries + r.write_entries;
    println!(
        "two-asset loan through the memory feed on the real feeds: {entries} ledger entries, {r:?}"
    );
    // Half of mainnet's limits, as in `the_dearest_loan_fits_into_a_transaction`.
    assert!(r.instructions < 200_000_000 && r.mem_bytes < 20_971_520);
    assert!(entries < 200 && r.disk_read_entries < 100 && r.write_entries < 100);
}
