//! The door's `forward`, cut out of its deployed source by the build script. Everything it asks
//! the host, the pool, the engine and the feeds gives any answer here; only the pool's number,
//! `min_collateral`, is remembered.

use core::cell::Cell;
use core::marker::PhantomData;

/// Most reserves, and most requests in one list, in this proof.
const MOST: usize = 3;

#[derive(Clone, Copy, PartialEq)]
struct Address(u8);

/// Stand-in for Stellar's list.
struct Vec<T>([T; MOST], usize);

impl<T: Copy> Vec<T> {
    fn iter(&self) -> impl Iterator<Item = T> + '_ {
        (0..MOST)
            .filter(move |i| *i < self.1)
            .map(move |i| self.0[i])
    }

    fn len(&self) -> u32 {
        self.1 as u32
    }
}

/// Stand-in for Stellar's map. Only whether it is empty matters here.
struct Map<K, V>(bool, PhantomData<(K, V)>);

impl<K, V> Map<K, V> {
    fn new(_: &Env) -> Self {
        Self(true, PhantomData)
    }

    fn set(&mut self, _: K, _: V) {
        self.0 = false;
    }

    fn is_empty(&self) -> bool {
        self.0
    }
}

/// What the network and the stand-ins remember.
struct World {
    installed: bool,
    normal: i128,
    reserves: usize,
    /// The pool's `min_collateral`.
    min: Cell<i128>,
    /// Calls to the pool while its number was not [`CLOSED`].
    lowered: Cell<u32>,
    /// Such a call went through, left the user in debt, and something of it counts.
    lowered_debt: Cell<bool>,
    /// What `covered` answered, if it was asked.
    covered: Cell<Option<bool>>,
}

#[derive(Clone, Copy)]
struct Env<'a>(&'a World);

impl Env<'_> {
    fn storage(&self) -> &Self {
        self
    }
    fn instance(&self) -> &Self {
        self
    }
    fn extend_ttl(&self, _: u32, _: u32) {}
}

mod pool {
    use super::{Address, Map, Vec, World, MOST, RATE};

    #[derive(Clone, Copy)]
    pub struct Request {
        pub request_type: u32,
    }

    pub struct Positions {
        pub liabilities: Map<u32, i128>,
        /// What `counted` gives for each reserve, against the positions before.
        pub counted: [(i128, i128); MOST],
    }

    pub struct PoolConfig {
        pub oracle: Address,
        pub bstop_rate: u32,
        pub max_positions: u32,
    }

    pub struct ReserveData {
        pub b_rate: i128,
        pub d_rate: i128,
    }

    pub struct Reserve {
        pub data: ReserveData,
    }

    pub struct Client<'a> {
        pub address: Address,
        pub w: &'a World,
    }

    impl Client<'_> {
        pub fn get_config(&self) -> PoolConfig {
            PoolConfig {
                oracle: Address(7),
                bstop_rate: kani::any(),
                max_positions: kani::any(),
            }
        }
        pub fn get_reserve_list(&self) -> Vec<Address> {
            Vec([Address(0), Address(1), Address(2)], self.w.reserves)
        }
        pub fn get_positions(&self, _: &Address) -> Positions {
            Positions::any()
        }
        pub fn get_reserve(&self, _: &Address) -> Reserve {
            Reserve {
                data: ReserveData {
                    b_rate: RATE,
                    d_rate: RATE,
                },
            }
        }
        pub fn update_pool(&self, _: &u32, _: &u32, min: &i128) {
            self.w.min.set(*min);
        }
    }

    impl Positions {
        pub fn any() -> Self {
            let counted: [(i128, i128); MOST] = kani::any();
            for (debt, taken) in counted {
                kani::assume((0..=1 << 40).contains(&debt) && (0..=1 << 40).contains(&taken));
            }
            Positions {
                liabilities: Map(kani::any(), core::marker::PhantomData),
                counted,
            }
        }
    }
}

struct ConversionError;
struct InvokeError;
struct SorobanError;

type PoolResult =
    Result<Result<pool::Positions, ConversionError>, Result<SorobanError, InvokeError>>;

#[derive(Clone, Copy)]
enum Why {
    Abnormal,
    CannotJudge,
}

enum Outcome {
    Done,
    #[allow(dead_code)]
    Refused(Address, Why),
}

enum Error {
    NotInstalled,
    PoolFailed,
    Unjudged,
    FillAlone,
}

enum WorstPrice {
    NotCovered,
}

/// Soroban undoes a call that fails, the pool's number included, so the proof needs nothing from
/// such a path.
macro_rules! panic_with_error {
    ($e:expr, $code:expr) => {{
        let _ = ($e, $code);
        kani::assume(false);
        unreachable!()
    }};
}

#[allow(dead_code)]
struct Refused {
    from: Address,
    asset: Address,
    why: Why,
}

impl Refused {
    fn publish(&self, _: &Env) {}
}

struct FeedClient;

impl FeedClient {
    fn new(_: &Env, _: &Address) -> Self {
        FeedClient
    }
}

struct Door;

impl Door {
    fn installed(e: Env) -> bool {
        e.0.installed
    }
    fn normal(e: Env) -> i128 {
        e.0.normal
    }
}

fn pool_client<'a>(e: &Env<'a>) -> pool::Client<'a> {
    pool::Client {
        address: Address(8),
        w: e.0,
    }
}

fn touched(
    _: &pool::Client,
    _: &Vec<Address>,
    _: &pool::Positions,
    _: &Vec<pool::Request>,
    _: Option<&Address>,
) -> u32 {
    kani::any()
}

fn held_bits(_: &pool::Positions) -> u32 {
    kani::any()
}

fn any_why() -> Why {
    if kani::any() {
        Why::Abnormal
    } else {
        Why::CannotJudge
    }
}

fn judge(_: &Env, _: &Address, _: &FeedClient, _: &Address) -> Result<(), Why> {
    if kani::any() {
        Ok(())
    } else {
        Err(any_why())
    }
}

fn confirmed(_: &Env, _: &Address, _: &Address) -> bool {
    kani::any()
}

fn price_range(_: &Env, _: &Address, _: &Address) -> Option<(i128, i128)> {
    kani::any()
}

fn still_owed(_: &Map<u32, i128>, _: &Map<u32, i128>) -> i128 {
    kani::any()
}

fn counted(_: &pool::Positions, after: &pool::Positions, _: i128, i: u32) -> (i128, i128) {
    after.counted[i as usize]
}

fn count(_: &Env, _: Address, _: i128) -> Result<(), Error> {
    if kani::any() {
        Ok(())
    } else {
        Err(Error::Unjudged)
    }
}

fn covered(
    e: &Env,
    _: &pool::Client,
    _: &Vec<Address>,
    _: &pool::Positions,
    _: &Map<u32, (i128, i128)>,
) -> bool {
    let yes = kani::any();
    e.0.covered.set(Some(yes));
    yes
}

include!(concat!(env!("OUT_DIR"), "/forward.rs"));

/// Any answer from the pool, and a note of what the pool's number was at the time.
fn call(c: &pool::Client) -> PoolResult {
    let w = c.w;
    let positions = pool::Positions::any();
    let lowered = w.min.get() != CLOSED;
    if lowered {
        w.lowered.set(w.lowered.get() + 1);
        assert!(w.min.get() == w.normal);
    }
    match kani::any::<u8>() {
        0 => Ok(Err(ConversionError)),
        1 => Err(Ok(SorobanError)),
        2 => Err(Err(InvokeError)),
        _ => {
            let counts = (0..MOST).any(|i| i < w.reserves && positions.counted[i] != (0, 0));
            w.lowered_debt
                .set(lowered && counts && !positions.liabilities.is_empty());
            Ok(Ok(positions))
        }
    }
}

/// The door starts closed (`install` closes it) and every request it lets through ends with it
/// closed again, so by induction it is closed between any two calls. The pool sees the owner's
/// number in at most one call. And when that call leaves a debt and anything counts against a
/// ceiling, the request ends well only if `covered` said yes.
#[kani::proof]
#[kani::stub(kani::mem::cbmc::same_allocation, crate::inside_the_list)]
#[kani::unwind(5)]
fn the_door_is_closed_after_every_request() {
    let w = World {
        installed: kani::any(),
        normal: kani::any(),
        reserves: kani::any_where(|n: &usize| *n <= MOST),
        min: Cell::new(CLOSED),
        lowered: Cell::new(0),
        lowered_debt: Cell::new(false),
        covered: Cell::new(None),
    };
    let e = Env(&w);
    let kinds: [u32; MOST] = kani::any();
    let requests = Vec(
        kinds.map(|request_type| pool::Request { request_type }),
        kani::any_where(|n: &usize| *n <= MOST),
    );
    let flash = Address(9);
    let loan = if kani::any() { Some(&flash) } else { None };
    let result = forward(&e, &Address(10), &requests, loan, call);

    if let Ok(outcome) = &result {
        assert!(w.min.get() == CLOSED);
        if w.lowered_debt.get() {
            kani::cover!(matches!(outcome, Outcome::Done));
            assert!(w.covered.get() == Some(true));
        }
        kani::cover!(matches!(outcome, Outcome::Refused(..)));
    }
    assert!(w.lowered.get() <= 1);
}
