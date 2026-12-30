//! The lock's worst-price check (`price_range` and `covered`), cut out of its deployed source by
//! the build script. Stellar's lists, its 256-bit numbers, the pool and the feeds are stand-ins.

use core::marker::PhantomData;

/// Most reserves in these proofs. Blend allows 30.
const ASSETS: usize = 2;
/// Most rounds a feed returns here: the policy asks for at most 19 + 1.
const ROUNDS: usize = 20;

#[derive(Clone, Copy, PartialEq)]
struct Address(u8);

/// Stand-in for Stellar's list.
struct Vec<T, const M: usize = ASSETS>([T; M], usize);

impl<T: Copy, const M: usize> Vec<T, M> {
    fn iter(&self) -> impl Iterator<Item = T> + '_ {
        // Indices, not a slice, and no `filter`: its inner loop would be unrolled in every turn.
        (0..self.1.min(M)).map(move |i| self.0[i])
    }
}

/// The feed's answer: a view of its rounds, so the proof copies no long arrays around.
struct Rounds<'a>(&'a [i128; ROUNDS], usize);

impl Rounds<'_> {
    /// The rounds, as Soroban reads them from a list.
    fn try_iter(&self) -> impl Iterator<Item = Result<PriceData, ()>> + '_ {
        (0..self.1.min(ROUNDS)).map(|i| Ok(PriceData { price: self.0[i] }))
    }
}

/// Stand-in for Stellar's map, keyed by the reserve's place in the pool's list.
struct Map<K, V>([Option<V>; ASSETS], PhantomData<K>);

impl<V: Copy> Map<u32, V> {
    fn get(&self, i: u32) -> Option<V> {
        self.0.get(i as usize).copied().flatten()
    }

    fn get_unchecked(&self, i: u32) -> V {
        self.get(i).unwrap()
    }
}

/// Stand-in for Soroban's I256. Sums are exact. A product is any answer that a product could give
/// (see [`any_product`]), so the solver needs no multiplication circuits: Kani can't prove things
/// about 128-bit products of two unknowns in reasonable time.
#[derive(PartialEq, PartialOrd)]
struct I256(i128);

/// The products asked so far, their answers, and the reserve whose worth they are part of.
static mut PRODUCTS: ([(i128, i128, i128, usize); 8], usize) = ([(0, 0, 0, 0); 8], 0);
/// The reserve whose worth `covered` is working out: it asks [`Door::rule`] for it.
static mut RESERVE: usize = 0;

/// A product of `a` and `b`, as far as these proofs need it: zero if a factor is zero, else of the
/// sign of the product; and with one factor the same, at least as large for an other factor at
/// least as large if the shared one is positive, the other way round if it is negative (so the same
/// for the same factors). Every true product is like that. Answers are at most 2^120 either way,
/// so the sums of two of them are exact.
fn any_product(a: i128, b: i128) -> i128 {
    let r: i128 = kani::any_where(|r: &i128| -(1 << 120) <= *r && *r <= 1 << 120);
    kani::assume(r.signum() == a.signum() * b.signum());
    let (seen, n) = unsafe { PRODUCTS };
    // With `same` the shared factor, `now` and `then` the other one now and in the earlier product.
    let follows = |same: i128, now: i128, then: i128, was: i128| {
        let (up, down) = if same > 0 {
            (r >= was, r <= was)
        } else {
            (r <= was, r >= was)
        };
        (now < then || up) && (now > then || down)
    };
    for (i, &(x, y, was, _)) in seen.iter().enumerate() {
        if i < n {
            kani::assume(x != a || a == 0 || follows(a, b, y, was));
            kani::assume(y != b || b == 0 || follows(b, a, x, was));
        }
    }
    assert!(n < seen.len());
    unsafe { PRODUCTS.0[n] = (a, b, r, RESERVE) };
    unsafe { PRODUCTS.1 = n + 1 };
    r
}

impl I256 {
    fn fits(x: Option<i128>) -> Self {
        Self(x.unwrap())
    }
    fn from_i32(_: &Env, x: i32) -> Self {
        Self(x.into())
    }
    fn from_i128(_: &Env, x: i128) -> Self {
        Self(x)
    }
    /// Exact: here only 10^15.
    fn pow(&self, n: u32) -> Self {
        Self::fits(self.0.checked_pow(n))
    }
    fn mul(&self, o: &Self) -> Self {
        Self(any_product(self.0, o.0))
    }
    fn add(&self, o: &Self) -> Self {
        Self::fits(self.0.checked_add(o.0))
    }
}

#[derive(Clone, Copy)]
struct PriceData {
    price: i128,
}

mod pool {
    use super::{Address, Map};

    pub struct Positions {
        pub liabilities: Map<u32, i128>,
        pub collateral: Map<u32, i128>,
    }

    #[derive(Clone, Copy)]
    pub struct ReserveData {
        pub b_rate: i128,
        pub d_rate: i128,
    }

    #[derive(Clone, Copy)]
    pub struct ReserveConfig {
        pub c_factor: u32,
        pub l_factor: u32,
        pub decimals: u32,
    }

    #[derive(Clone, Copy)]
    pub struct Reserve {
        pub data: ReserveData,
        pub config: ReserveConfig,
    }

    pub struct Client(pub [Reserve; super::ASSETS]);

    impl Client {
        pub fn get_reserve(&self, a: &Address) -> Reserve {
            self.0[a.0 as usize]
        }
    }
}

mod engine {
    use super::{Address, Env, ROUNDS};

    #[derive(Clone, Copy)]
    pub struct Policy {
        pub feed: Address,
        pub feed_asset: Address,
        pub records: u32,
    }

    pub struct Client<'a>(pub &'a Env<'a>);

    impl Client<'_> {
        pub fn new<'a>(e: &'a Env<'a>, _: &Address) -> Client<'a> {
            Client(e)
        }
        #[allow(clippy::type_complexity)]
        pub fn try_policy(
            &self,
            _: &Address,
            _: &Address,
        ) -> Result<Result<Option<Policy>, ()>, ()> {
            Ok(Ok(Some(self.0.policy)))
        }
    }

    /// What the feed holds, newest first, and how many rounds it was asked for.
    pub struct Rounds {
        pub prices: [i128; ROUNDS],
        pub held: usize,
        pub asked: core::cell::Cell<u32>,
    }
}

/// Stand-in for the network: the policy, the feed's rounds, and every asset's feed decimals.
#[derive(Clone, Copy)]
struct Env<'a> {
    policy: engine::Policy,
    rounds: &'a engine::Rounds,
}

struct RoundsClient<'a>(&'a engine::Rounds);

impl RoundsClient<'_> {
    fn new<'a>(e: &Env<'a>, _: &Address) -> RoundsClient<'a> {
        RoundsClient(e.rounds)
    }

    /// A SEP-40 feed: at most `records` of its rounds, newest first.
    #[allow(clippy::type_complexity)]
    fn try_prices(&self, _: &Address, records: &u32) -> Result<Result<Option<Rounds<'_>>, ()>, ()> {
        self.0.asked.set(*records);
        let n = self.0.held.min(*records as usize);
        Ok(Ok((n > 0).then_some(Rounds(&self.0.prices, n))))
    }
}

struct Rule {
    feed_decimals: u32,
}

/// The decimals of the judged feeds: Reflector's 14.
const FEED_DECIMALS: u32 = 14;
/// The decimals of the tokens: Stellar's 7.
const TOKEN_DECIMALS: u32 = 7;

struct Door;

impl Door {
    fn engine(_: Env) -> Address {
        Address(0)
    }
    fn rule(_: Env, a: Address) -> Option<Rule> {
        unsafe { RESERVE = a.0 as usize };
        Some(Rule {
            feed_decimals: FEED_DECIMALS,
        })
    }
}

include!(concat!(env!("OUT_DIR"), "/worst.rs"));

fn rounds(held: usize) -> engine::Rounds {
    engine::Rounds {
        prices: kani::any(),
        held,
        asked: core::cell::Cell::new(0),
    }
}

/// The range is the lowest and the highest real price of the rounds the policy judges, the newest
/// one included. A price that isn't above zero is no price; with none there is no range.
macro_rules! harness {
    ($name:ident, $body:ident($($arg:expr),*), $unwind:literal $(, $solver:ident)?) => {
        #[kani::proof]
        $(#[kani::solver($solver)])?
        #[kani::stub(kani::mem::cbmc::same_allocation, crate::inside_the_list)]
        #[kani::unwind($unwind)]
        fn $name() {
            $body($($arg),*)
        }
    };
}

harness!(the_range_is_the_lowest_and_highest_price, range(), 21);

fn range() {
    let held = kani::any_where(|n: &usize| *n <= ROUNDS);
    let feed = rounds(held);
    // `price_range` only compares prices, with each other and with zero. So 0 and 1 to 20 give
    // every order that 20 real prices and "no price" can come in, and that covers all prices.
    for p in feed.prices {
        kani::assume((0..=ROUNDS as i128).contains(&p));
    }
    let records = kani::any_where(|r: &u32| *r <= 19);
    let policy = engine::Policy {
        feed: Address(1),
        feed_asset: Address(2),
        records,
    };
    let e = Env {
        policy,
        rounds: &feed,
    };
    let range = price_range(&e, &Address(3), &Address(4));
    assert!(feed.asked.get() == records + 1);
    let used = held.min(records as usize + 1);
    kani::cover!(held == 20 && records == 19 && matches!(range, Some((l, h)) if l < h));
    assert!(used > 0 || range.is_none());
    // Any one of the rounds used: so the statement holds for each of them.
    let j = kani::any_where(|j: &usize| *j < used);
    let price = feed.prices[j];
    match range {
        Some((low, high)) => {
            assert!(0 < low && low <= high);
            assert!(price <= 0 || (low <= price && price <= high));
            // And both are prices of those rounds, so the range is no wider than it must be.
            let seen = |x| (0..used).any(|i| feed.prices[i] == x);
            assert!(seen(low) && seen(high));
        }
        None => assert!(price <= 0),
    }
}

fn any_amounts(most: i128) -> Map<u32, i128> {
    let m = Map(kani::any(), PhantomData);
    for x in m.0.iter().flatten() {
        kani::assume(0 <= *x && *x <= most);
    }
    m
}

/// If the collateral covers the debt at the worst prices of the ranges, it covers it at every
/// mix of prices inside them, one price for each asset. So when at some mix of prices from the
/// last rounds the debt isn't covered, `covered` says no and the lock refuses the loan.
harness!(covered_any_cvc5, covered_any(false, 1 << 40), 9, cvc5);
harness!(covered_any_bw, covered_any(false, 1 << 40), 9, bitwuzla);
harness!(covered_any_sat, covered_any(false, 1 << 40), 9);
harness!(covered_fixed_sat, covered_any(true, 1 << 40), 9);
harness!(covered_fixed_bw, covered_any(true, 1 << 40), 9, bitwuzla);

/// With `fixed`, every reserve has the same rates and factors (1.1 and 1.2, 0.9 and 0.95) and
/// only the amounts and prices are free.
fn covered_any(fixed: bool, most: i128) {
    let n = kani::any_where(|n: &usize| *n <= ASSETS);
    let reserves = Vec([Address(0), Address(1)], n);
    let reserve = |_| {
        let r = if fixed {
            pool::Reserve {
                data: pool::ReserveData {
                    b_rate: RATE / 10 * 11,
                    d_rate: RATE / 10 * 12,
                },
                config: pool::ReserveConfig {
                    c_factor: 9_000_000,
                    l_factor: 9_500_000,
                    decimals: TOKEN_DECIMALS,
                },
            }
        } else {
            pool::Reserve {
                data: pool::ReserveData {
                    b_rate: kani::any(),
                    d_rate: kani::any(),
                },
                config: pool::ReserveConfig {
                    c_factor: kani::any(),
                    l_factor: kani::any(),
                    decimals: TOKEN_DECIMALS,
                },
            }
        };
        // Blend's rates start at 1 (12 decimals) and only grow; here up to 10. Factors are 0 to 1.
        kani::assume(RATE <= r.data.b_rate && r.data.b_rate <= 10 * RATE);
        kani::assume(RATE <= r.data.d_rate && r.data.d_rate <= 10 * RATE);
        kani::assume(r.config.c_factor <= 10_000_000);
        kani::assume(0 < r.config.l_factor && r.config.l_factor <= 10_000_000);
        r
    };
    let c = pool::Client([0, 1].map(reserve));
    let p = pool::Positions {
        liabilities: any_amounts(most),
        collateral: any_amounts(most),
    };
    let feed = rounds(0);
    let e = Env {
        policy: engine::Policy {
            feed: Address(0),
            feed_asset: Address(0),
            records: 0,
        },
        rounds: &feed,
    };
    // Prices up to 2^60, about 11,500 with 14 decimals, and a mix of prices inside each range.
    let mut ranges = Map([None; ASSETS], PhantomData);
    let mut mix = [0; ASSETS];
    for (i, price) in mix.iter_mut().enumerate() {
        let (low, high): (i128, i128) = kani::any();
        *price = kani::any();
        kani::assume(0 < low && low <= *price && *price <= high && high <= 1 << 60);
        ranges.0[i] = Some((low, high));
    }
    let worst = covered(&e, &c, &reserves, &p, &ranges);
    // What `covered` would sum up with one price per asset, from its own worth of each asset (the
    // first factor of the products it asked) and its own scale (the second factor of the next one).
    // Calling it a second time instead would make the solver prove that the two runs work out the
    // same worths, which takes it hours.
    let (asked, n_asked) = unsafe { PRODUCTS };
    let mut at_mix = 0;
    for k in 0..ASSETS {
        if 2 * k + 1 < n_asked {
            let ((net, _, _, i), (_, unit, _, _)) = (asked[2 * k], asked[2 * k + 1]);
            at_mix += any_product(any_product(net, mix[i]), unit);
        }
    }
    kani::cover!(
        worst && n == 2 && p.liabilities.get(1) > Some(0) && p.collateral.get(0) > Some(0)
    );
    kani::cover!(!worst && n == 2);
    assert!(!worst || at_mix >= 0);
}
