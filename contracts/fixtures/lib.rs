//! Native test harness around the real Blend v2 pool WASM.
//!
//! Real: the pool contract, its accounting, its status rules, the pool-status-admin
//! contract, the Stellar asset contracts. Stand-ins: the price feed, the flash loan receiver, and the
//! backstop, which only reports the numbers a test gives it.

use soroban_sdk::{
    contract, contractimpl, contracttype, symbol_short,
    testutils::{Address as _, EnvTestConfig, Ledger},
    token::{StellarAssetClient, TokenClient},
    vec, Address, Env, String, Symbol,
};
use thin_market_oracle::{Asset, ThinMarketOracle, ThinMarketOracleClient};

#[allow(clippy::too_many_arguments)] // generated
pub mod pool {
    soroban_sdk::contractimport!(file = "../../vendor/blend-v2/pool.wasm");
}
pub use pool::Request;

pub mod status_admin {
    soroban_sdk::contractimport!(file = "../../vendor/pool-status-admin/pool_status_admin.wasm");
}

/// One token, 7 decimals.
pub const UNIT: i128 = 10_000_000;
/// 1.00 at the feed's 14 decimals.
pub const ONE: i128 = 100_000_000_000_000;
/// Seconds between feed rounds, and ledgers in one round.
pub const ROUND_SECS: u64 = 300;
pub const ROUND_LEDGERS: u32 = 60;

pub const WITHDRAW: u32 = 1;
pub const SUPPLY_COLLATERAL: u32 = 2;
pub const WITHDRAW_COLLATERAL: u32 = 3;
pub const BORROW: u32 = 4;
pub const REPAY: u32 = 5;

/// Same shape as the deployed backstop's `PoolBackstopData`.
#[contracttype]
#[derive(Clone)]
pub struct PoolBackstopData {
    pub blnd: i128,
    pub q4w_pct: i128,
    pub shares: i128,
    pub token_spot_price: i128,
    pub tokens: i128,
    pub usdc: i128,
}

#[contract]
pub struct Backstop;

#[contractimpl]
impl Backstop {
    /// Share of the backstop queued for withdrawal, in percent.
    pub fn set_queued(e: Env, percent: u32) {
        e.storage().instance().set(&symbol_short!("q4w"), &percent);
    }

    pub fn pool_data(e: Env, _pool: Address) -> PoolBackstopData {
        let percent: u32 = e
            .storage()
            .instance()
            .get(&symbol_short!("q4w"))
            .unwrap_or(0);
        PoolBackstopData {
            blnd: 1_000_000 * UNIT,
            q4w_pct: percent as i128 * UNIT / 100,
            shares: 1_000_000 * UNIT,
            token_spot_price: UNIT,
            tokens: 1_000_000 * UNIT,
            usdc: 1_000_000 * UNIT,
        }
    }
}

/// Keeps what it is lent.
#[contract]
pub struct FlashReceiver;

#[contractimpl]
impl FlashReceiver {
    pub fn exec_op(_e: Env, _caller: Address, _token: Address, _amount: i128, _fee: i128) {}
}

/// A pool at status 1 with a USDC lender and a borrower whose collateral is
/// `ustry`. Twenty normal rounds are on the feed. Auth is mocked.
pub struct World {
    pub e: Env,
    pub admin: Address,
    pub pool: pool::Client<'static>,
    pub feed: ThinMarketOracleClient<'static>,
    pub backstop: BackstopClient<'static>,
    pub usdc: Address,
    pub ustry: Address,
    pub xlm: Address,
    pub lender: Address,
    pub borrower: Address,
    pub flash_receiver: Address,
}

impl Default for World {
    fn default() -> Self {
        Self::new()
    }
}

impl World {
    pub fn new() -> Self {
        // A snapshot file per test adds up to tens of megabytes.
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
        let admin = Address::generate(&e);
        let token = || {
            e.register_stellar_asset_contract_v2(admin.clone())
                .address()
        };
        let (usdc, ustry, xlm, blnd) = (token(), token(), token(), token());
        let feed = deploy_feed(&e, 14);
        let backstop = BackstopClient::new(&e, &e.register(Backstop, ()));
        let pool_id = deploy_pool(&e, &admin, &feed.address, &backstop.address, &blnd);
        let w = World {
            pool: pool::Client::new(&e, &pool_id),
            lender: Address::generate(&e),
            borrower: Address::generate(&e),
            flash_receiver: e.register(FlashReceiver, ()),
            e,
            admin,
            feed,
            backstop,
            usdc,
            ustry,
            xlm,
        };
        for (i, asset) in [&w.usdc, &w.ustry, &w.xlm].into_iter().enumerate() {
            w.pool.queue_set_reserve(asset, &reserve_config(i as u32));
            w.pool.set_reserve(asset);
            for user in [&w.lender, &w.borrower] {
                StellarAssetClient::new(&w.e, asset).mint(user, &(10_000_000 * UNIT));
            }
        }
        w.pool.set_status(&3);
        assert_eq!(w.pool.update_status(), 1);
        for _ in 0..20 {
            w.round(ONE, ONE);
        }
        w.submit(&w.lender, SUPPLY_COLLATERAL, &w.usdc, 5_000_000)
            .unwrap();
        w.submit(&w.borrower, SUPPLY_COLLATERAL, &w.ustry, 1_000)
            .unwrap();
        w
    }

    /// Publishes one feed round for all three assets and moves the ledger with it.
    pub fn round(&self, ustry: i128, xlm: i128) {
        self.e.ledger().with_mut(|l| {
            l.timestamp += ROUND_SECS;
            l.sequence_number += ROUND_LEDGERS;
        });
        // The round is a few seconds old when anyone reads it, as on mainnet.
        let ts = self.e.ledger().timestamp() - 20;
        for (asset, price) in [(&self.usdc, ONE), (&self.ustry, ustry), (&self.xlm, xlm)] {
            self.feed
                .set_price(&Asset::Stellar(asset.clone()), &price, &ts);
        }
    }

    /// One pool request, in whole tokens. `None` if the pool refused it.
    pub fn submit(&self, user: &Address, kind: u32, asset: &Address, tokens: i128) -> Option<()> {
        let requests = vec![&self.e, request(kind, asset, tokens)];
        let r = self.pool.try_submit(user, user, user, &requests);
        matches!(r, Ok(Ok(_))).then_some(())
    }

    /// Borrows through a flash loan and leaves the debt open.
    pub fn flash_borrow(&self, user: &Address, asset: &Address, tokens: i128) -> Option<()> {
        let loan = pool::FlashLoan {
            amount: tokens * UNIT,
            asset: asset.clone(),
            contract: self.flash_receiver.clone(),
        };
        let r = self.pool.try_flash_loan(user, &loan, &vec![&self.e]);
        matches!(r, Ok(Ok(_))).then_some(())
    }

    /// Makes `status_admin` the pool's admin for good, as on mainnet's Fixed v2.1.
    pub fn move_behind(&self, status_admin: &status_admin::Client) {
        self.pool.propose_admin(&status_admin.address);
        status_admin.accept_admin(&self.pool.address);
    }

    pub fn status(&self) -> u32 {
        self.pool.get_config().status
    }

    pub fn balance(&self, who: &Address, asset: &Address) -> i128 {
        TokenClient::new(&self.e, asset).balance(who)
    }
}

/// A pool in setup (status 6), with a 10% take rate and at most 4 positions.
pub fn deploy_pool(
    e: &Env,
    admin: &Address,
    oracle: &Address,
    backstop: &Address,
    blnd: &Address,
) -> Address {
    // The constructor asks for the admin's auth from inside the deployment.
    e.mock_all_auths_allowing_non_root_auth();
    let name = String::from_str(e, "Test");
    let args = (
        admin,
        name,
        oracle,
        1_000_000u32,
        4u32,
        0i128,
        backstop,
        blnd,
    );
    let id = e.register(pool::WASM, args);
    e.mock_all_auths();
    id
}

pub fn deploy_status_admin(e: &Env, owner: &Address) -> status_admin::Client<'static> {
    status_admin::Client::new(e, &e.register(status_admin::WASM, (owner,)))
}

/// A built contract from `FIREBREAK_WASM_DIR`. `None` means: use the native code.
pub fn wasm(name: &str) -> Option<Vec<u8>> {
    let dir = std::env::var("FIREBREAK_WASM_DIR").ok()?;
    Some(std::fs::read(format!("{dir}/{name}.wasm")).unwrap())
}

/// A feed that names assets by token address, priced in USD.
pub fn deploy_feed(e: &Env, decimals: u32) -> ThinMarketOracleClient<'static> {
    let base = Asset::Other(Symbol::new(e, "USD"));
    let args = (Address::generate(e), base, decimals, ROUND_SECS as u32);
    let id = match wasm("thin_market_oracle") {
        Some(code) => e.register(code.as_slice(), args),
        None => e.register(ThinMarketOracle, args),
    };
    ThinMarketOracleClient::new(e, &id)
}

pub fn request(kind: u32, asset: &Address, tokens: i128) -> Request {
    Request {
        address: asset.clone(),
        amount: tokens * UNIT,
        request_type: kind,
    }
}

/// Collateral factor 75%, liability factor 90%.
pub fn reserve_config(index: u32) -> pool::ReserveConfig {
    pool::ReserveConfig {
        c_factor: 7_500_000,
        decimals: 7,
        enabled: true,
        index,
        l_factor: 9_000_000,
        max_util: 9_500_000,
        r_base: 100_000,
        r_one: 500_000,
        r_two: 5_000_000,
        r_three: 15_000_000,
        reactivity: 20,
        supply_cap: 100_000_000 * UNIT,
        util: 8_000_000,
    }
}
