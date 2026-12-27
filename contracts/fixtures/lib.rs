//! Native test harness around the real Blend v2 pool WASM.
//!
//! Real: the pool contract, its accounting, its status rules, the pool-status-admin
//! contract, the Stellar asset contracts. Stand-ins: the price feed, the flash loan receiver, and the
//! backstop, which only reports the numbers a test gives it.
//!
//! `FIREBREAK_POOL=blnt-v3` runs the same tests on the deployed code of mainnet's
//! BLNT Fixed instead, a pool of BLNT V3, which is a fork of Blend v2 with the same
//! calls and types. Real there as well: its status admin, its backstop with the two
//! token pools that value it, and the price contract between the pool and the feed.
//! `FIREBREAK_POOL=blnt-v3-feed` leaves that price contract out: the pool reads the
//! feed itself, as in the tests on Blend.
//!
//! [`World::precept`] is the same on the deployed code of Precept's pools, another fork
//! of Blend v2, with the stand-ins of the tests on Blend.

use soroban_sdk::{
    contract, contractimpl, contracttype, symbol_short,
    testutils::{Address as _, EnvTestConfig, Ledger},
    token::{StellarAssetClient, TokenClient},
    vec, Address, Env, IntoVal, Map, String, Symbol, Val,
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

const BLNT_POOL: &[u8] = include_bytes!("../../vendor/blnt-v3/pool.wasm");
const BLNT_STATUS_ADMIN: &[u8] = include_bytes!("../../vendor/blnt-v3/pool_status_admin.wasm");
const PRECEPT_POOL: &[u8] = include_bytes!("../../vendor/precept/pool.wasm");

/// Whether the tests run on BLNT V3's pool instead of Blend's.
pub fn on_blnt() -> bool {
    match std::env::var("FIREBREAK_POOL").as_deref() {
        Err(_) => false,
        Ok("blnt-v3" | "blnt-v3-feed") => true,
        Ok(other) => panic!("FIREBREAK_POOL={other}: only blnt-v3 and blnt-v3-feed are known"),
    }
}

/// Whether the pool reads the feed through BLNT Fixed's price contract.
pub fn has_price_contract() -> bool {
    on_blnt() && std::env::var("FIREBREAK_POOL").as_deref() == Ok("blnt-v3")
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

/// What stands around BLNT Fixed. The factory is a stand-in that only says how the
/// backstop is made up, and [`blnt::Insurer`] is everybody who insures the pool.
pub mod blnt {
    use super::UNIT;
    use soroban_sdk::{
        contract, contractimpl, contracttype, symbol_short, testutils::Address as _,
        token::StellarAssetClient, vec, Address, Env, Symbol, Vec,
    };

    #[allow(clippy::too_many_arguments)] // generated
    pub mod backstop {
        soroban_sdk::contractimport!(file = "../../vendor/blnt-v3/backstop.wasm");
    }
    mod token_pool {
        soroban_sdk::contractimport!(file = "../../vendor/blnt-v3/comet.wasm");
    }
    pub mod prices {
        soroban_sdk::contractimport!(file = "../../vendor/blnt-v3/oracle_aggregator.wasm");
    }
    use backstop::{BackstopAsset, BackstopTier, PoolBackstopData};

    #[contracttype]
    #[derive(Clone)]
    pub struct BackstopTierConfig {
        pub asset: BackstopAsset,
        pub take_rate_weight: u32,
    }

    #[contracttype]
    #[derive(Clone)]
    pub struct PoolBackstopConfig {
        pub access_controller: Option<Address>,
        pub tiers: Vec<BackstopTierConfig>,
    }

    #[contract]
    pub struct Factory;

    #[contractimpl]
    impl Factory {
        pub fn is_pool(_e: Env, _pool: Address) -> bool {
            true
        }

        /// Three parts, as on mainnet. The first two are shares of the token pools
        /// there. Here they are XLM, which the backstop values by the same two pools.
        pub fn backstop_config(e: Env, _pool: Address) -> PoolBackstopConfig {
            let part = |asset| BackstopTierConfig {
                asset,
                take_rate_weight: 1,
            };
            let xlm = part(BackstopAsset::Xlm);
            PoolBackstopConfig {
                access_controller: None,
                tiers: vec![&e, xlm.clone(), xlm, part(BackstopAsset::Usdc)],
            }
        }
    }

    const PARTS: [BackstopTier; 3] = [
        BackstopTier::FirstLoss,
        BackstopTier::SecondLoss,
        BackstopTier::ThirdLoss,
    ];

    #[contract]
    pub struct Insurer;

    #[contractimpl]
    impl Insurer {
        pub fn insure(e: Env, backstop: Address, pool: Address) {
            let me = e.current_contract_address();
            for part in PARTS {
                let backstop = backstop::Client::new(&e, &backstop);
                backstop.deposit(&part, &me, &pool, &(1_000 * UNIT));
            }
            let at = symbol_short!("backstop");
            e.storage().instance().set(&at, &(backstop, pool));
        }

        /// As in the stand-in: so many percent want to leave, all others stay.
        pub fn set_queued(e: Env, percent: u32) {
            let me = e.current_contract_address();
            let (backstop, pool) = Self::insured(&e);
            for part in PARTS {
                let held = backstop.user_balance(&part, &pool, &me);
                let queued: i128 = held.q4w.iter().map(|q| q.amount).sum();
                if queued > 0 {
                    backstop.dequeue_withdrawal(&part, &me, &pool, &queued);
                }
                let leave = (held.shares + queued) * percent as i128 / 100;
                if leave > 0 {
                    backstop.queue_withdrawal(&part, &me, &pool, &leave);
                }
            }
        }

        /// For tests that take this contract for the backstop of a second pool.
        pub fn pool_data(e: Env, pool: Address) -> PoolBackstopData {
            Self::insured(&e).0.pool_data(&pool)
        }
    }

    impl Insurer {
        fn insured(e: &Env) -> (backstop::Client<'_>, Address) {
            let at = symbol_short!("backstop");
            let (backstop, pool): (Address, Address) = e.storage().instance().get(&at).unwrap();
            (backstop::Client::new(e, &backstop), pool)
        }
    }

    /// The price contract over `feed`, and the backstop.
    pub fn deploy(e: &Env, admin: &Address, feed: &Address, tokens: [&Address; 3]) -> [Address; 2] {
        let [blnt, usdc, xlm] = tokens;
        // Both ask for auth from inside a call.
        e.mock_all_auths_allowing_non_root_auth();
        let usd = prices::Asset::Other(Symbol::new(e, "USD"));
        let price_contract = e.register(prices::WASM, (admin, usd, 7u32, 900u64));
        prices::Client::new(e, &price_contract).add_oracle(feed);
        let token_pool = |other: &Address| {
            let id = e.register(token_pool::WASM, ());
            for token in [blnt, other] {
                StellarAssetClient::new(e, token).mint(admin, &(1_000 * UNIT));
            }
            token_pool::Client::new(e, &id).init(
                admin,
                &vec![e, blnt.clone(), other.clone()],
                &vec![e, 8_000_000, 2_000_000],
                &vec![e, 1_000 * UNIT, 25 * UNIT],
                &30_000,
            );
            id
        };
        let args = (
            token_pool(usdc),
            token_pool(xlm),
            Address::generate(e), // sends out new BLNT, which no test waits for
            blnt,
            usdc,
            xlm,
            e.register(Factory, ()),
            Vec::<(Address, i128)>::new(e),
        );
        let backstop = e.register(backstop::WASM, args);
        e.mock_all_auths();
        [price_contract, backstop]
    }

    /// Somebody insures the pool.
    pub fn insure(e: &Env, backstop: &Address, pool: &Address, tokens: [&Address; 2]) -> Address {
        let insurer = e.register(Insurer, ());
        for token in tokens {
            StellarAssetClient::new(e, token).mint(&insurer, &(2_000 * UNIT));
        }
        e.mock_all_auths_allowing_non_root_auth();
        InsurerClient::new(e, &insurer).insure(backstop, pool);
        e.mock_all_auths();
        insurer
    }

    /// The limits of mainnet's price contract: for one round it withholds a price that
    /// jumped by more than so many percent. It lists only what the feed has a price for.
    pub fn list(e: &Env, price_contract: &Address, feed: &Address, assets: &[(&Address, u32)]) {
        for &(asset, percent) in assets {
            let asset = prices::Asset::Stellar(asset.clone());
            prices::Client::new(e, price_contract).add_asset(&asset, feed, &asset, &percent);
        }
    }

    /// Whether the price contract has no price for one of these assets, which it lists.
    pub fn withholds(e: &Env, price_contract: &Address, assets: [&Address; 3]) -> bool {
        let prices = prices::Client::new(e, price_contract);
        assets.into_iter().any(|asset| {
            let answer = prices.try_lastprice(&prices::Asset::Stellar(asset.clone()));
            matches!(answer, Ok(Ok(None)))
        })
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
        Self::on(false)
    }

    /// The same on the code of Precept's pools, whatever `FIREBREAK_POOL` says.
    pub fn precept() -> Self {
        Self::on(true)
    }

    fn on(precept: bool) -> Self {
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
        // Precept's pool takes no price with other than 7 decimals.
        let feed = deploy_feed(&e, if precept { 7 } else { 14 });
        let (pool_id, backstop) = if precept {
            let backstop = e.register(Backstop, ());
            let pool_id = deploy_precept_pool(&e, &admin, &feed.address, &backstop, &blnd);
            (pool_id, backstop)
        } else if on_blnt() {
            let [prices, backstop] = blnt::deploy(&e, &admin, &feed.address, [&blnd, &usdc, &xlm]);
            let oracle = [&feed.address, &prices][has_price_contract() as usize];
            let pool_id = deploy_pool(&e, &admin, oracle, &backstop, &blnd);
            let insurer = blnt::insure(&e, &backstop, &pool_id, [&usdc, &xlm]);
            (pool_id, insurer)
        } else {
            let backstop = e.register(Backstop, ());
            let pool_id = deploy_pool(&e, &admin, &feed.address, &backstop, &blnd);
            (pool_id, backstop)
        };
        let backstop = BackstopClient::new(&e, &backstop);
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
            if precept {
                queue_precept_reserve(&w.e, &w.pool.address, asset, i as u32);
            } else {
                w.pool.queue_set_reserve(asset, &reserve_config(i as u32));
            }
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
        if has_price_contract() && !precept {
            let assets = [(&w.usdc, 20), (&w.ustry, 20), (&w.xlm, 60)];
            blnt::list(&w.e, &w.pool.get_config().oracle, &w.feed.address, &assets);
        }
        w.submit(&w.lender, SUPPLY_COLLATERAL, &w.usdc, 5_000_000)
            .unwrap();
        w.submit(&w.borrower, SUPPLY_COLLATERAL, &w.ustry, 1_000)
            .unwrap();
        w
    }

    /// Publishes one feed round for all three assets and moves the ledger with it.
    /// After a jump, BLNT Fixed's price contract has no price until a second round shows
    /// the same, so there it publishes that one, too.
    pub fn round(&self, ustry: i128, xlm: i128) {
        self.one_round(ustry, xlm);
        let assets = [&self.usdc, &self.ustry, &self.xlm];
        if has_price_contract() && blnt::withholds(&self.e, &self.pool.get_config().oracle, assets)
        {
            self.one_round(ustry, xlm);
        }
    }

    pub fn one_round(&self, ustry: i128, xlm: i128) {
        self.e.ledger().with_mut(|l| {
            l.timestamp += ROUND_SECS;
            l.sequence_number += ROUND_LEDGERS;
        });
        // The round is a few seconds old when anyone reads it, as on mainnet.
        let ts = self.e.ledger().timestamp() - 20;
        let unit = 10i128.pow(14 - self.feed.decimals());
        for (asset, price) in [(&self.usdc, ONE), (&self.ustry, ustry), (&self.xlm, xlm)] {
            self.feed
                .set_price(&Asset::Stellar(asset.clone()), &(price / unit), &ts);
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
    let (rate, positions, min) = (1_000_000u32, 4u32, 0i128);
    let id = if on_blnt() {
        // The hook that may forbid somebody to borrow. BLNT Fixed has none.
        let hook: Option<Address> = None;
        let args = (
            admin, name, oracle, rate, positions, min, backstop, blnd, hook,
        );
        e.register(BLNT_POOL, args)
    } else {
        let args = (admin, name, oracle, rate, positions, min, backstop, blnd);
        e.register(pool::WASM, args)
    };
    e.mock_all_auths();
    id
}

/// The same on Precept's code, whose pools pay nothing to their insurance fund.
pub fn deploy_precept_pool(
    e: &Env,
    admin: &Address,
    oracle: &Address,
    backstop: &Address,
    blnd: &Address,
) -> Address {
    e.mock_all_auths_allowing_non_root_auth();
    let name = String::from_str(e, "Test");
    let args = (admin, name, oracle, 0u32, 4u32, 0i128, backstop, blnd);
    let id = e.register(PRECEPT_POOL, args);
    e.mock_all_auths();
    id
}

/// Precept's settings of a reserve have one field more than Blend's: the smallest
/// collateral that somebody may keep there.
fn queue_precept_reserve(e: &Env, pool: &Address, asset: &Address, index: u32) {
    let config: Val = reserve_config(index).into_val(e);
    let mut config: Map<Symbol, Val> = config.into_val(e);
    config.set(Symbol::new(e, "min_position"), 0i128.into_val(e));
    let args = (asset, config).into_val(e);
    e.invoke_contract::<()>(pool, &Symbol::new(e, "queue_set_reserve"), args);
}

pub fn deploy_status_admin(e: &Env, owner: &Address) -> status_admin::Client<'static> {
    let code = if on_blnt() {
        BLNT_STATUS_ADMIN
    } else {
        status_admin::WASM
    };
    status_admin::Client::new(e, &e.register(code, (owner,)))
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
