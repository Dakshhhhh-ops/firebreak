extern crate std;

use super::*;
use mock_sep40_reference::{Asset as RefAsset, MockSep40Reference, MockSep40ReferenceClient};
use proptest::prelude::*;
use soroban_sdk::{
    contract, contractimpl, symbol_short,
    testutils::{Address as _, Ledger},
    vec, Env,
};
use thin_market_oracle::{Asset as FeedAsset, ThinMarketOracle, ThinMarketOracleClient};

// TODO(backfill): placeholder thresholds for tests only. Real N / X /
// min-history are picked by the replay agent's Jan–Jun 2026 backfill, never
// tuned on the 22 Feb incident itself.
const N: u32 = 12;
const X_BPS: u32 = 1_000;
const MIN_HIST: u32 = 6;
const RES: u64 = 300;
const FEED_DEC: u32 = 14;
const ONE: i128 = 100_000_000_000_000; // 1.0 at 14 decimals

// ---- mock guardian (until firebreak-guardian's policy_freeze compiles) ----

#[contract]
pub struct MockGuardian;

#[contractimpl]
impl MockGuardian {
    pub fn set_oracle(e: Env, oracle: Address) {
        e.storage().instance().set(&symbol_short!("oracle"), &oracle);
    }
    /// Same rule as the real guardian: only the configured policy oracle,
    /// as direct invoker, may call.
    pub fn policy_freeze(e: Env, pool: Address) {
        let oracle: Address = e.storage().instance().get(&symbol_short!("oracle")).unwrap();
        oracle.require_auth();
        let mut v: soroban_sdk::Vec<Address> = Self::frozen(e.clone());
        v.push_back(pool);
        e.storage().instance().set(&symbol_short!("frozen"), &v);
    }
    pub fn frozen(e: Env) -> soroban_sdk::Vec<Address> {
        e.storage()
            .instance()
            .get(&symbol_short!("frozen"))
            .unwrap_or(soroban_sdk::Vec::new(&e))
    }
}

#[contract]
pub struct MockChainlink;

#[contractimpl]
impl MockChainlink {
    pub fn set(e: Env, answer: i128, timestamp: u64) {
        e.storage().instance().set(&symbol_short!("r"), &(answer, timestamp));
    }
    pub fn latest_round(e: Env, _data_id: BytesN<32>, decimals: u32) -> Round {
        assert_eq!(decimals, CHAINLINK_DECIMALS);
        let (a, t): (i128, u64) = e.storage().instance().get(&symbol_short!("r")).unwrap();
        Round {
            answer: I256::from_i128(&e, a),
            round_id: 1,
            timestamp: t,
        }
    }
}

#[contract]
pub struct BrokenRef;

#[contractimpl]
impl BrokenRef {
    pub fn lastprice(_e: Env, _asset: RefAsset) -> Option<PriceData> {
        panic!("broken reference")
    }
}

// ---- harness ----------------------------------------------------------------

struct T {
    e: Env,
    oracle: PolicyOracleClient<'static>,
    feed: ThinMarketOracleClient<'static>,
    guardian: MockGuardianClient<'static>,
    pool: Address,
    token: Address,
    ts: u64,
}

impl T {
    fn new() -> Self {
        let e = Env::default();
        e.mock_all_auths();
        let admin = Address::generate(&e);
        let base = FeedAsset::Other(Symbol::new(&e, "USDC"));
        let feed_id = e.register(ThinMarketOracle, (admin.clone(), base, FEED_DEC, RES as u32));
        let g_id = e.register(MockGuardian, ());
        let o_id = e.register(PolicyOracle, (admin, g_id.clone()));
        let guardian = MockGuardianClient::new(&e, &g_id);
        guardian.set_oracle(&o_id);
        let pool = Address::generate(&e);
        let oracle = PolicyOracleClient::new(&e, &o_id);
        oracle.set_pool(&pool, &cfg(&feed_id));
        let t = T {
            feed: ThinMarketOracleClient::new(&e, &feed_id),
            guardian,
            oracle,
            pool,
            token: Address::generate(&e),
            ts: 1_771_700_000, // 2026-02-21, multiple of 300
            e,
        };
        t.e.ledger().set_timestamp(t.ts);
        t
    }
    fn asset(&self) -> Asset {
        Asset::Stellar(self.token.clone())
    }
    /// Appends one record per period and moves the ledger 10 s past it.
    fn push(&mut self, price: i128) {
        self.ts += RES;
        self.feed
            .set_price(&FeedAsset::Stellar(self.token.clone()), &price, &self.ts);
        self.e.ledger().set_timestamp(self.ts + 10);
    }
    fn check(&self) -> CheckResult {
        self.oracle.check(&self.pool, &self.asset())
    }
    fn add_ref(&self, dec: u32, price: i128) -> Address {
        let id = self.e.register(
            MockSep40Reference,
            (Address::generate(&self.e), RefAsset::Other(Symbol::new(&self.e, "USD")), dec),
        );
        let ra = RefAsset::Stellar(self.token.clone());
        MockSep40ReferenceClient::new(&self.e, &id).set_price(&ra, &price, &self.ts);
        let refs = vec![
            &self.e,
            RefCfg {
                source: RefSource::Sep40(id.clone(), self.asset()),
                max_age: 3_600,
            },
        ];
        self.oracle.set_refs(&self.pool, &self.asset(), &refs);
        id
    }
}

fn cfg(feed: &Address) -> PoolCfg {
    PoolCfg {
        feed: feed.clone(),
        records: N,
        min_history: MIN_HIST,
        max_dev_bps: X_BPS,
        max_age: 900,
        ref_max_dev_bps: X_BPS,
    }
}

/// Deterministic +-`amp_bps` noise around `center` (no RNG crate needed).
fn noisy(center: i128, amp_bps: i128, i: u64) -> i128 {
    let s = (i.wrapping_mul(2_654_435_761) % 2_001) as i128 - 1_000; // -1000..=1000
    center + center * amp_bps * s / 10_000_000
}

// ---- pure math ------------------------------------------------------------------

proptest! {
    #[test]
    fn median_matches_sorted_middle(mut xs in proptest::collection::vec(1i128..i128::MAX / 4, 1..20)) {
        let mut sorted = xs.clone();
        sorted.sort();
        let m = math::median(&mut xs).unwrap();
        let n = sorted.len();
        if n % 2 == 1 {
            prop_assert_eq!(m, sorted[n / 2]);
        } else {
            prop_assert!(sorted[n / 2 - 1] <= m && m <= sorted[n / 2]);
        }
    }

    #[test]
    fn deviation_zero_on_equal_and_scale_free(a in 1i128..1_000_000_000_000_000, b in 1i128..1_000_000_000_000_000, k in 1i128..1_000) {
        prop_assert_eq!(math::deviation_bps(a, a), Some(0));
        prop_assert_eq!(math::deviation_bps(a * k, b * k), math::deviation_bps(a, b));
    }

    #[test]
    fn deviation_never_panics(a in any::<i128>(), b in any::<i128>()) {
        let _ = math::deviation_bps(a, b);
    }

    #[test]
    fn rescale_roundtrip(p in 1i128..1_000_000_000_000_000_000, d in 0u32..18, k in 0u32..18) {
        let up = math::rescale(p, d, d + k).unwrap();
        prop_assert_eq!(math::rescale(up, d + k, d), Some(p));
        prop_assert_eq!(math::deviation_bps_mixed(p, d, up, d + k), Some(0));
    }

}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(32))]

    /// Griefing: noise within +-3% around a level never moves the price more
    /// than ~6.2% from the window median, so X = 10% never trips.
    #[test]
    fn normal_volatility_never_trips(seed in any::<u64>()) {
        let mut t = T::new();
        for i in 0..30u64 {
            t.push(noisy(ONE / 10, 300, seed.wrapping_add(i)));
            let r = t.check();
            prop_assert!(!r.tripped, "tripped at {}: {:?}", i, r);
        }
    }
}

#[test]
fn median_even_and_overflow_safe() {
    assert_eq!(math::median(&mut [4, 1, 3, 2]), Some(2)); // floor((2+3)/2)
    assert_eq!(math::median(&mut [i128::MAX - 1, i128::MAX]), Some(i128::MAX - 1));
    assert_eq!(math::median(&mut []), None);
    assert_eq!(math::deviation_bps(i128::MAX, 1), None); // overflow -> None, not panic
    assert_eq!(math::deviation_bps(0, 1), None);
    assert_eq!(math::rescale(1, 0, 39), None);
}

// ---- contract behaviour ------------------------------------------------------------

#[test]
fn yieldblox_shaped_100x_print_trips() {
    // Shape only: ~12 normal 5-minute records, then a print ~100x above the
    // prior window (the DK27ss PoC shape at 00:15/00:20). Not the real prices;
    // the replay agent runs the decoded L315/L367 values.
    let mut t = T::new();
    for i in 0..12 {
        t.push(noisy(ONE / 10, 100, i));
    }
    t.push(ONE * 10); // ~100x
    let r = t.check();
    assert!(r.tripped);
    assert_eq!(r.reason, Reason::Deviation);
    assert!(r.dev_bps > 980_000, "{r:?}");
    // second poisoned record (00:20): median still from the normal window
    t.push(ONE * 10);
    let r = t.check();
    assert!(r.tripped, "{r:?}");
}

#[test]
fn trip_calls_guardian_as_direct_invoker() {
    let mut t = T::new();
    for i in 0..12 {
        t.push(noisy(ONE / 10, 100, i));
    }
    // no mocked auths from here: the guardian's oracle.require_auth() must be
    // satisfied by direct-invoker auth alone
    t.e.set_auths(&[]);
    assert_eq!(
        t.oracle.try_permissionless_trip(&t.pool, &t.asset()),
        Err(Ok(Error::NotTripped))
    );
    assert_eq!(t.guardian.frozen().len(), 0);

    t.e.mock_all_auths();
    t.push(ONE * 10);
    t.e.set_auths(&[]);
    let r = t.oracle.permissionless_trip(&t.pool, &t.asset());
    assert!(r.tripped);
    assert_eq!(t.guardian.frozen(), vec![&t.e, t.pool.clone()]);
}

#[test]
fn guardian_rejects_anyone_but_the_oracle() {
    let t = T::new();
    t.e.set_auths(&[]);
    assert!(t.guardian.try_policy_freeze(&t.pool).is_err());
}

#[test]
fn stale_feed_never_trips() {
    let mut t = T::new();
    for i in 0..12 {
        t.push(noisy(ONE / 10, 100, i));
    }
    t.push(ONE * 10);
    t.e.ledger().set_timestamp(t.ts + 901); // max_age 900
    let r = t.check();
    assert_eq!(r.reason, Reason::Stale);
    assert!(!r.tripped);
}

#[test]
fn stale_reference_is_ignored() {
    let mut t = T::new();
    t.push(ONE / 10);
    t.add_ref(7, 1); // reference wildly off, written now ...
    for _ in 0..12 {
        t.push(ONE / 10); // ... then 3,610 s pass (> its max_age 3,600)
    }
    let r = t.check();
    assert_eq!(r.refs_used, 0);
    assert!(!r.tripped, "{r:?}");
}

#[test]
fn min_history_guard() {
    let mut t = T::new();
    for _ in 0..3 {
        t.push(ONE / 10);
    }
    t.push(ONE * 10); // 100x, but only 3 prior records < MIN_HIST
    let r = t.check();
    assert_eq!(r.reason, Reason::ShortHistory);
    assert_eq!(r.history, 3);
    assert!(!r.tripped);
}

#[test]
fn feed_gap_drops_old_records() {
    let mut t = T::new();
    for _ in 0..12 {
        t.push(ONE / 10);
    }
    t.ts += RES * 20; // feed silent for 100 minutes
    t.push(ONE * 10);
    let r = t.check();
    assert_eq!(r.reason, Reason::ShortHistory);
    assert_eq!(r.history, 0);
}

#[test]
fn decimals_mismatch_is_rescaled() {
    let mut t = T::new();
    for _ in 0..12 {
        t.push(ONE / 10); // 0.1 at 14 decimals
    }
    // reference says 0.1 at 7 decimals: agrees
    t.add_ref(7, 1_000_000);
    let r = t.check();
    assert_eq!(r.refs_used, 1);
    assert_eq!(r.ref_dev_bps, 0);
    assert!(!r.tripped);
    // reference says 0.001 at 7 decimals: feed is 100x off -> divergence
    t.add_ref(7, 10_000);
    let r = t.check();
    assert_eq!(r.reason, Reason::RefDivergence);
    assert!(r.tripped);
}

#[test]
fn chainlink_adapter_reads_18_decimals() {
    let mut t = T::new();
    for _ in 0..12 {
        t.push(ONE / 10);
    }
    let cl = t.e.register(MockChainlink, ());
    MockChainlinkClient::new(&t.e, &cl).set(&100_000_000_000_000_000, &t.ts); // 0.1 at 18
    let refs = vec![
        &t.e,
        RefCfg {
            source: RefSource::Chainlink(cl, BytesN::from_array(&t.e, &[7; 32])),
            max_age: 3_600,
        },
    ];
    t.oracle.set_refs(&t.pool, &t.asset(), &refs);
    let r = t.check();
    assert_eq!((r.refs_used, r.ref_dev_bps, r.tripped), (1, 0, false));
}

#[test]
fn broken_reference_is_skipped_not_fatal() {
    let mut t = T::new();
    for _ in 0..12 {
        t.push(ONE / 10);
    }
    let bad = t.e.register(BrokenRef, ());
    let refs = vec![
        &t.e,
        RefCfg {
            source: RefSource::Sep40(bad, t.asset()),
            max_age: 3_600,
        },
    ];
    t.oracle.set_refs(&t.pool, &t.asset(), &refs);
    t.push(ONE * 10);
    let r = t.check();
    assert_eq!(r.refs_used, 0);
    assert!(r.tripped); // history deviation still works
}

/// Documents SPEC 10.2 "slow manipulation": +1% per record compounds to >2.5x
/// and never trips, because the median moves with the price.
#[test]
fn slow_drift_is_not_caught() {
    let mut t = T::new();
    let start = ONE / 10;
    let mut p = start;
    for _ in 0..100 {
        p += p / 100;
        t.push(p);
        assert!(!t.check().tripped);
    }
    assert!(p > start * 5 / 2);
}

/// Documents SPEC 10.2 "poisoned source": a feed wrong by 100x from the first
/// record agrees with its own history. Only an independent reference catches it.
#[test]
fn poisoned_source_without_reference_is_not_caught() {
    let mut t = T::new();
    for i in 0..13 {
        t.push(noisy(ONE * 10, 100, i)); // true price 0.1; feed says ~10
    }
    let r = t.check();
    assert_eq!(r.refs_used, 0);
    assert!(!r.tripped, "{r:?}");
    // with an independent reference at the true price it trips
    t.add_ref(7, 1_000_000);
    let r = t.check();
    assert_eq!(r.reason, Reason::RefDivergence);
    assert!(r.tripped);
}

/// Documents SPEC 10.2 "griefing during a real crash": a genuine -50% move
/// trips too. The guardian's level 2 (borrows only), expiry and cooldown
/// limit the damage; this contract cannot tell the two apart.
#[test]
fn real_crash_also_trips() {
    let mut t = T::new();
    for _ in 0..12 {
        t.push(ONE / 10);
    }
    t.push(ONE / 20);
    assert!(t.check().tripped);
}

#[test]
fn one_broken_reference_cannot_grief() {
    let mut t = T::new();
    for _ in 0..12 {
        t.push(ONE / 10);
    }
    let good = t.e.register(
        MockSep40Reference,
        (Address::generate(&t.e), RefAsset::Other(Symbol::new(&t.e, "USD")), 7u32),
    );
    let bad = t.e.register(
        MockSep40Reference,
        (Address::generate(&t.e), RefAsset::Other(Symbol::new(&t.e, "USD")), 7u32),
    );
    let ra = RefAsset::Stellar(t.token.clone());
    MockSep40ReferenceClient::new(&t.e, &good).set_price(&ra, &1_000_000, &t.ts);
    MockSep40ReferenceClient::new(&t.e, &bad).set_price(&ra, &1, &t.ts);
    let mk = |a: &Address| RefCfg {
        source: RefSource::Sep40(a.clone(), t.asset()),
        max_age: 3_600,
    };
    t.oracle
        .set_refs(&t.pool, &t.asset(), &vec![&t.e, mk(&good), mk(&bad)]);
    let r = t.check();
    assert_eq!(r.refs_used, 2);
    assert!(!r.tripped, "{r:?}");
}

#[test]
fn config_validation_and_auth() {
    let t = T::new();
    let feed = t.feed.address.clone();
    let mut c = cfg(&feed);
    c.records = MAX_RECORDS + 1;
    assert_eq!(t.oracle.try_set_pool(&t.pool, &c), Err(Ok(Error::InvalidConfig)));
    let mut c = cfg(&feed);
    c.min_history = N + 1;
    assert_eq!(t.oracle.try_set_pool(&t.pool, &c), Err(Ok(Error::InvalidConfig)));
    let unknown = Address::generate(&t.e);
    assert_eq!(
        t.oracle.try_check(&unknown, &t.asset()),
        Err(Ok(Error::NotConfigured))
    );
    t.e.set_auths(&[]);
    assert!(t.oracle.try_set_pool(&t.pool, &cfg(&feed)).is_err());
}

#[test]
fn no_price_is_not_a_trip() {
    let t = T::new();
    let r = t.check();
    assert_eq!(r.reason, Reason::NoPrice);
    assert!(!r.tripped);
}
