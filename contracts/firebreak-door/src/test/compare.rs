//! Ten simulated users, the pool's owner and the prices act at random, on Blend's pool with
//! the door in charge and in `reference.rs` at the same time. After every step both must
//! have given the same answer, and everybody must own the same, to the last unit.
//!
//! The prices are recorded ones from mainnet, with false ones mixed in. `cargo test` runs a
//! small part. The long runs: .github/workflows/model-runs.yml and docs/MODEL.md

use super::{
    reference::{
        crash_if, down, median, min_history, rescale, up, Answer as Says, Ask, At, Auction, Call,
        Door as DoorBook, Position, Res, Reserve, Rule as RuleBook, Source, Terms,
        World as Reference, ASSETS, BAD_DEBT, BORROW, CANCEL, CLOSED, DOOR, EVERYBODY, FEED,
        FILL_ALONE, FILL_LIQUIDATION, FUND, FUND_TOKEN, LIQUIDATION, MAX_AGE, MAX_DEV_BPS,
        NOT_COVERED, NOT_INSTALLED, ONE12, ONE7, ORACLE, OVER_CEILING, OWNER, PLEDGE, POOL,
        RECEIVER, RECORDS, REF_MAX_DEV_BPS, REPAY, RESOLUTION, SECOND, SUPPLY, TAKE_BACK, USERS,
        WITHDRAW,
    },
    *,
};
use firebreak_fixtures::{deploy_pool, FlashReceiver, PoolBackstopData};
use proptest::{
    prelude::*,
    sample::{select, Index},
    test_runner::{RngSeed, TestRunner},
};
use soroban_sdk::{
    symbol_short,
    testutils::{EnvTestConfig, Events as _},
    token::StellarAssetClient,
    Event as _,
};
use std::{cell::RefCell, collections::BTreeMap, fmt::Debug, format, string::String};

// ---- stand-ins

/// A price source that says exactly what the test wants, also nonsense or nothing at all.
#[contract]
pub struct Quotes;

fn quotes(e: &Env) -> (u32, Map<Asset, Vec<PriceData>>) {
    let kept = e.storage().instance().get(&symbol_short!("all"));
    let (up, decimals, book): (bool, u32, _) = kept.unwrap();
    assert!(up);
    (decimals, book)
}

#[contractimpl]
impl Quotes {
    pub fn set(e: Env, up: bool, decimals: u32, book: Map<Asset, Vec<PriceData>>) {
        let all = (up, decimals, book);
        e.storage().instance().set(&symbol_short!("all"), &all);
    }

    pub fn decimals(e: Env) -> u32 {
        quotes(&e).0
    }

    pub fn resolution(e: Env) -> u32 {
        quotes(&e);
        RESOLUTION as u32
    }

    pub fn prices(e: Env, asset: Asset, records: u32) -> Option<Vec<PriceData>> {
        let all = quotes(&e).1.get(asset).filter(|all| !all.is_empty())?;
        Some(all.slice(..records.min(all.len())))
    }

    pub fn lastprice(e: Env, asset: Asset) -> Option<PriceData> {
        Self::prices(e, asset, 1)?.first()
    }
}

/// The pool's insurance fund. Each token it holds stands for one BLND and one USDC.
#[contract]
pub struct Fund;

#[contractimpl]
impl Fund {
    pub fn __constructor(e: Env, token: Address) {
        e.storage().instance().set(&symbol_short!("token"), &token);
        Self::set_queued(e, 0);
    }

    /// The part that people want back, 7 decimals.
    pub fn set_queued(e: Env, part: i128) {
        e.storage().instance().set(&symbol_short!("queued"), &part);
    }

    pub fn backstop_token(e: Env) -> Address {
        e.storage().instance().get(&symbol_short!("token")).unwrap()
    }

    pub fn pool_data(e: Env, _pool: Address) -> PoolBackstopData {
        let token = TokenClient::new(&e, &Self::backstop_token(e.clone()));
        let tokens = token.balance(&e.current_contract_address());
        let queued = e.storage().instance().get(&symbol_short!("queued"));
        PoolBackstopData {
            blnd: tokens,
            q4w_pct: queued.unwrap(),
            shares: tokens,
            token_spot_price: UNIT,
            tokens,
            usdc: tokens,
        }
    }

    pub fn draw(e: Env, pool: Address, amount: i128, to: Address) {
        pool.require_auth();
        let token = TokenClient::new(&e, &Self::backstop_token(e.clone()));
        token.transfer(&e.current_contract_address(), &to, &amount);
    }

    pub fn donate(e: Env, from: Address, _pool: Address, amount: i128) {
        from.require_auth();
        let token = TokenClient::new(&e, &Self::backstop_token(e.clone()));
        token.transfer(&from, e.current_contract_address(), &amount);
    }
}

// ---- recorded prices

/// One round of Reflector's feed: when it was written, its own time, and the price of each
/// asset in dollars with 14 decimals. 0 stands for none.
struct Round {
    ledger: u32,
    close: u64,
    ts: u64,
    prices: List<i128>,
}

/// 36 hours around the attack of 22 February 2026, for yUSDC, USTRY and XLM. With
/// FIREBREAK_PRICES=<file> any other rounds in the format of crates/backfill/data.
fn recorded() -> List<Round> {
    let text = match std::env::var("FIREBREAK_PRICES") {
        Ok(path) => std::fs::read_to_string(path).unwrap(),
        Err(_) => String::from(include_str!("real-prices.csv")),
    };
    let mut last: List<i128> = List::new();
    let read = |line: &str| {
        let mut cells = line.split(',');
        let mut number = || cells.next().unwrap().parse::<u64>().unwrap();
        let (ledger, lag, ts) = (number() as u32, number(), number());
        let prices = cells.enumerate().map(|(i, cell)| {
            if last.len() == i {
                last.push(0);
            }
            match cell {
                "" => return 0,
                "=" => {}
                price => last[i] = price.parse().unwrap(),
            }
            last[i]
        });
        Round {
            prices: prices.collect(),
            close: ts + lag,
            ledger,
            ts,
        }
    };
    text.lines().map(read).collect()
}

// ---- what can happen

/// How many tokens a request is about.
#[derive(Clone, Copy, Debug)]
enum Size {
    /// Thousandths of what there is: in the wallet, in the pool, owed, or allowed by the
    /// collateral.
    Part(i128),
    /// The most that passes, says the reference, and a unit or two more or less.
    Edge(i128),
    Exactly(i128),
}

/// One request. An `asset` of 3 is a token the pool doesn't know. For an auction it picks one.
#[derive(Clone, Debug)]
struct Want {
    kind: u32,
    asset: usize,
    size: Size,
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Way {
    Door,
    Pool,
    /// The pool's `submit_with_allowance`.
    Allowance,
}

/// Simulated user 0 to 9, 10 for the fund, 11 for the pool itself.
fn account(n: usize) -> At {
    match n {
        10 => FUND,
        11 => POOL,
        user => USERS + user,
    }
}

#[derive(Clone, Debug)]
struct Who {
    from: usize,
    /// Somebody else who pays, and somebody else who gets the money.
    payer: Option<usize>,
    to: Option<usize>,
    signed: bool,
}

#[derive(Clone, Debug)]
enum What {
    /// The price in thousandths of the real one.
    Times(i128),
    Exactly(i128),
    /// As far off as the rule for this source allows, or a hundredth of a percent more, and
    /// a unit more or less. `true` is upwards.
    Edge(bool, i128, i128),
    /// The feed's price is as far from its median as the rule allows, and the other sources say
    /// the same. Direction, more and units as above.
    Move(bool, i128, i128),
    /// The feed says a number that is too large for the contracts' arithmetic, and the second
    /// source says nothing.
    Huge,
    /// The newest price once more, with its old time.
    Again,
    /// The price's time is so many seconds after the moment it is published.
    Time(i64),
    /// No new price in this round.
    Silent,
    /// Two neighbours in the list of prices change places.
    Swapped(usize),
    /// The source answers nothing at all.
    Down,
}

/// A moment that a rule depends on.
#[derive(Clone, Copy, Debug)]
enum Moment {
    /// A new clock hour begins.
    Hour,
    /// The judged feed's newest price of an asset is ten minutes old.
    Old(usize),
    /// The pool's newest price of an asset is a day old.
    DayOld(usize),
    /// An auction has run for so many ledgers.
    Ledgers(i64),
}

/// Something false in one round, or in all rounds of a step if `held`.
#[derive(Clone, Debug)]
struct Lie {
    /// The sources that lie, as bits.
    sources: usize,
    /// 3 stands for all assets.
    asset: usize,
    what: What,
    held: bool,
}

#[derive(Clone, Debug)]
enum Step {
    /// `submit` with one to three requests.
    Ask(Who, Way, List<Want>),
    /// `flash_loan`, with up to two requests.
    Flash(Who, Way, Want, List<Want>),
    /// Takes over a percentage of an open auction. Then 1 pays back all debts, 2 also takes all
    /// collateral, 3 takes a little of it, 4 borrows a little, 5 does so as a flash loan.
    Fill(Who, Way, usize, Size, u32),
    /// Somebody whose loan is being liquidated pledges, pays back, or both, and ends it.
    Rescue(Way, usize, List<Want>, bool),
    /// Starts to sell somebody's debts: all of them or one. `true` looks for a percentage
    /// that Blend accepts.
    Liquidate(usize, u32, bool, usize),
    /// An asset's price falls to a twentieth until a rich user has taken all collateral from
    /// somebody who had pledged it. Then the fund has the debt, and sells it.
    Ruin(usize, usize),
    /// An asset gets a fifth cheaper, and somebody takes over a part of the loan of somebody
    /// who is short now, through the door. The last number as at `Fill`.
    TakeOver(Who, usize, Size, u32),
    /// Starts to sell the fund's debts (1) or its interest (2). 0 and 1 are wrong ways to ask.
    Sell(u32, u32),
    /// Clears away an old auction.
    Clear(u32, usize),
    BadDebt(usize),
    /// After somebody sent the pool so much for nothing.
    Gulp(usize, i128),
    UpdateStatus,
    /// The percentage of the fund that people want back.
    Queued(i128),
    /// What the fund holds, in thousands.
    FundHolds(i128),
    /// New prices, one every five minutes.
    Prices(u32, Option<Lie>),
    /// No new prices for so many seconds, or until a moment and a second or ledger off.
    Wait(u64),
    Until(Moment, i64),
    /// An asset's true price changes to so many thousandths, on every source.
    Jump(usize, i128),
    /// A source is off by so many hundredths of a percent from now on.
    Off(usize, usize, i128),
    /// The owner's orders, signed or not.
    Owner(Order, bool),
}

#[derive(Clone, Debug)]
enum Order {
    /// A ceiling in thousandths of the deposits, and the largest gap.
    Rule(usize, i128, u32),
    /// `None` takes the policy away, else `require_ref`.
    Policy(usize, Option<bool>),
    /// A policy without a second source.
    OneSource(usize),
    /// Take rate, positions and least collateral (in dollars up to 1,000), at the door or by
    /// the pool's admin at the pool.
    Pool(u32, u32, i128, bool),
    Status(u32, bool),
    /// To whom, and whether they sign too.
    GiveBack(At, bool),
    /// The pool's admin offers the role.
    Offer(At),
    Accept,
    /// If the door doesn't have the role, it is offered to the door first, or by mistake to
    /// somebody else.
    Install(At),
    /// Another contract, without a `check`, stands where the policy engine was, or the engine
    /// is back.
    Engine(bool),
}

#[derive(Clone, Debug)]
struct Case {
    start: Index,
    assets: [Index; ASSETS],
    /// Of the pool's source, the judged feed and the second source.
    decimals: [u32; 3],
    /// With the most deposits in thousands of dollars.
    terms: [Terms; ASSETS],
    /// Thousandths: what the rich lend, and what everybody borrows of the most they could.
    /// Little lent and much borrowed leaves the pool nearly empty.
    lent: i128,
    borrowed: i128,
    /// Has no rule at first.
    without: Option<usize>,
    steps: List<Step>,
}

fn sizes() -> impl Strategy<Value = Size> {
    let odd = [-1, 0, 1, 2, 3, 10, 1 << 64, (1 << 64) + 50, i128::MAX];
    prop_oneof![
        12 => (1..=1_000i128).prop_map(Size::Part),
        6 => Just(Size::Part(1_000)),
        1 => (1_001..3_000i128).prop_map(Size::Part),
        8 => (-2..=2i128).prop_map(Size::Edge),
        1 => select(odd.to_vec()).prop_map(Size::Exactly),
    ]
}

fn assets() -> impl Strategy<Value = usize> {
    prop_oneof![100 => 0..ASSETS, 1 => Just(ASSETS)]
}

fn wants() -> impl Strategy<Value = Want> {
    // Mostly what people do. Now and then an auction, or a kind that doesn't exist.
    let usual = select(std::vec![0, 0, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5]);
    let kinds = prop_oneof![30 => usual, 1 => 6..=10u32];
    let want = (kinds, assets(), sizes());
    want.prop_map(|(kind, asset, size)| Want { kind, asset, size })
}

fn whos() -> impl Strategy<Value = Who> {
    let other = || prop::option::weighted(0.06, 0..12usize);
    let who = (0..10usize, other(), other(), prop::bool::weighted(0.97));
    who.prop_map(|(from, payer, to, signed)| Who {
        from,
        payer,
        to,
        signed,
    })
}

fn ways() -> impl Strategy<Value = Way> {
    prop_oneof![7 => Just(Way::Door), 3 => Just(Way::Pool), 1 => Just(Way::Allowance)]
}

fn lies() -> impl Strategy<Value = Lie> {
    let times = [
        1, 100, 500, 900, 925, 930, 935, 1_070, 1_075, 1_080, 2_000, 100_000,
    ];
    let times_off = [
        -3_600i64,
        -601,
        -600,
        -599,
        59,
        60,
        61,
        300,
        3_599,
        1_000_000_000,
    ];
    let what = prop_oneof![
        5 => select(times.to_vec()).prop_map(What::Times),
        3 => (900..=1_100i128).prop_map(What::Times),
        1 => select(std::vec![-1, 0, 1]).prop_map(What::Exactly),
        5 => (any::<bool>(), 0..=1i128, -1..=1i128)
            .prop_map(|(up, more, units)| What::Edge(up, more, units)),
        2 => select(times_off.to_vec()).prop_map(What::Time),
        2 => Just(What::Silent),
        1 => (0..4usize).prop_map(What::Swapped),
        1 => Just(What::Down),
    ];
    let sources = prop_oneof![1..8usize, select(std::vec![1, 2, 4])];
    let any_lie = (sources, 0..=ASSETS, what, any::<bool>());
    // The second source alone gives no fresh price.
    let silent = prop_oneof![
        Just(What::Down),
        Just(What::Time(-601)),
        Just(What::Exactly(0)),
    ];
    let no_second = (Just(4), 0..=ASSETS, silent, Just(true));
    let moves = (any::<bool>(), 0..=1i128, -1..=1i128);
    let moves = moves.prop_map(|(up, more, units)| What::Move(up, more, units));
    let moves = (Just(7), 0..=ASSETS, moves, Just(false));
    let huge = (Just(7), 0..=ASSETS, Just(What::Huge), Just(false));
    let lie = prop_oneof![10 => any_lie, 2 => no_second, 5 => moves, 2 => huge];
    lie.prop_map(|(sources, asset, what, held)| Lie {
        sources,
        asset,
        what,
        held,
    })
}

fn orders() -> impl Strategy<Value = Order> {
    let dollars = select(std::vec![0, 5, 5, 5, 50, 1_000]);
    let odd = select(std::vec![-1, CLOSED - 1, CLOSED]);
    let least = prop_oneof![12 => dollars, 1 => odd];
    let to = || select(std::vec![OWNER, OWNER, DOOR, USERS]);
    let part = select(std::vec![-1, 0, 1, 10, 30, 100, 300, 1_000, 100_000]);
    let gap = select(std::vec![0, 1, 50, 100, 100, 100, 100, 500, 9_999, 10_000]);
    let policy = prop_oneof![1 => Just(None), 3 => Just(Some(false)), 4 => Just(Some(true))];
    let rate = select(std::vec![
        0, 1_000_000, 1_000_000, 2_000_000, 9_999_999, 10_000_000
    ]);
    let positions = select(std::vec![1, 2, 3, 4, 4, 4, 5, 6, 6, 60, 61]);
    let status = prop_oneof![14 => Just(0u32), 6 => 1..=5u32];
    prop_oneof![
        5 => (0..ASSETS, part, gap).prop_map(|(a, cap, gap)| Order::Rule(a, cap, gap)),
        2 => (0..ASSETS, policy).prop_map(|(a, policy)| Order::Policy(a, policy)),
        1 => (0..ASSETS).prop_map(Order::OneSource),
        3 => (rate, positions, least, any::<bool>())
            .prop_map(|(rate, positions, min, door)| Order::Pool(rate, positions, min, door)),
        5 => (status, any::<bool>()).prop_map(|(status, door)| Order::Status(status, door)),
        1 => (to(), any::<bool>()).prop_map(|(to, signs)| Order::GiveBack(to, signs)),
        1 => to().prop_map(Order::Offer),
        1 => Just(Order::Accept),
        6 => prop_oneof![9 => Just(DOOR), 1 => to()].prop_map(Order::Install),
        1 => prop::bool::weighted(0.7).prop_map(Order::Engine),
    ]
}

/// Pays back a part of one debt and takes collateral.
fn step_out((who, way, asset, part, size): (Who, Way, usize, i128, Size)) -> Step {
    let repay = Want {
        kind: REPAY,
        asset,
        size: Size::Part(part),
    };
    let take = Want {
        kind: TAKE_BACK,
        asset,
        size,
    };
    Step::Ask(who, way, std::vec![repay, take])
}

fn steps() -> impl Strategy<Value = Step> {
    let list = |least, most| prop::collection::vec(wants(), least..=most);
    let loan = (assets(), sizes()).prop_map(|(asset, size)| Want {
        kind: BORROW,
        asset,
        size,
    });
    let number = prop_oneof![
        8 => Just(1u32),
        5 => 2..=12u32,
        1 => 13..=40u32,
        1 => 100..=2_000u32,
    ];
    let jump = select(std::vec![
        500, 700, 800, 900, 950, 1_050, 1_100, 1_300, 2_000
    ]);
    let off = prop_oneof![2 => -100..=100i128, 1 => -800..=800i128];
    let queued = prop_oneof![2 => Just(0), 1 => select(std::vec![29, 30, 49, 50, 59, 60, 74, 75])];
    let holds = prop_oneof![2 => Just(500), 1 => select(std::vec![0, 1, 4, 5, 50, 99, 100])];
    let moment = prop_oneof![
        3 => Just(Moment::Hour),
        2 => (0..ASSETS).prop_map(Moment::Old),
        1 => (0..ASSETS).prop_map(Moment::DayOld),
        4 => select(std::vec![0, 1, 100, 200, 400, 500]).prop_map(Moment::Ledgers),
    ];
    let help = (select(std::vec![SUPPLY, PLEDGE, REPAY]), 0..ASSETS, sizes());
    let help = help.prop_map(|(kind, asset, size)| Want { kind, asset, size });
    let rescue = prop::collection::vec(help, 0..=2);
    let then = select(std::vec![0u32, 0, 1, 2, 3, 3, 4, 4, 5, 5]);
    let calls = prop_oneof![
        40 => (whos(), ways(), list(1, 3)).prop_map(|(who, way, list)| Step::Ask(who, way, list)),
        6 => (whos(), ways(), loan, list(0, 2))
            .prop_map(|(who, way, loan, list)| Step::Flash(who, way, loan, list)),
        10 => (whos(), ways(), 0..10usize, sizes(), then)
            .prop_map(|(who, way, n, size, then)| Step::Fill(who, way, n, size, then)),
        8 => (whos(), ways(), 0..ASSETS, 100..1_000i128, sizes()).prop_map(step_out),
        2 => (0..3usize, 0..ASSETS).prop_map(|(filler, a)| Step::Ruin(filler, a)),
        6 => (ways(), 0..10usize, rescue, prop::bool::weighted(0.9))
            .prop_map(|(way, n, list, ends)| Step::Rescue(way, n, list, ends)),
        8 => (0..12usize, 0..=101u32, prop::bool::weighted(0.8), 0..9usize)
            .prop_map(|(who, percent, look, list)| Step::Liquidate(who, percent, look, list)),
    ];
    let seldom = prop_oneof![
        3 => (1..=2u32, 0..12u32).prop_map(|(kind, how)| Step::Sell(kind, how)),
        2 => (0..4u32, 0..12usize).prop_map(|(kind, who)| Step::Clear(kind, who)),
        2 => (0..12usize).prop_map(Step::BadDebt),
        1 => (assets(), select(std::vec![0, 1, 12_345_678])).prop_map(|(a, n)| Step::Gulp(a, n)),
        2 => Just(Step::UpdateStatus),
        3 => (whos(), 0..ASSETS, sizes(), select(std::vec![0, 0, 3, 3, 4, 5]))
            .prop_map(|(who, a, size, then)| Step::TakeOver(who, a, size, then)),
    ];
    let around = prop_oneof![
        1 => queued.prop_map(Step::Queued),
        1 => holds.prop_map(Step::FundHolds),
        25 => (number, prop::option::weighted(0.35, lies()))
            .prop_map(|(rounds, lie)| Step::Prices(rounds, lie)),
        // About as many rounds without a new price as the history can miss.
        2 => (8..=14u32, 0..=ASSETS, any::<bool>()).prop_map(|(rounds, asset, again)| {
            let lie = Lie {
                sources: 1 << FEED,
                asset,
                what: if again { What::Again } else { What::Silent },
                held: true,
            };
            Step::Prices(rounds, Some(lie))
        }),
        2 => (1..8_000u64).prop_map(Step::Wait),
        4 => (moment, -1..=1i64).prop_map(|(moment, n)| Step::Until(moment, n)),
        4 => (0..ASSETS, jump).prop_map(|(a, times)| Step::Jump(a, times)),
        2 => (0..3usize, 0..ASSETS, off).prop_map(|(s, a, off)| Step::Off(s, a, off)),
        11 => (orders(), prop::bool::weighted(0.97))
            .prop_map(|(order, signed)| Step::Owner(order, signed)),
    ];
    prop_oneof![75 => calls, 10 => seldom, 52 => around]
}

/// Settings that Blend accepts, from careful to reckless.
fn terms() -> impl Strategy<Value = Terms> {
    let c_factor = prop_oneof![9 => 5_000_000..=9_500_000i128, 1 => Just(0)];
    let l_factor = 7_000_000..=10_000_000i128;
    let util = (3_000_000..=9_000_000i128, 1..=10_000_000i128);
    let rates = (
        1_000..500_000i128,
        0..1_000_000i128,
        0..5_000_000i128,
        0..20_000_000i128,
    );
    let rest = (0..=1_000i128, select(std::vec![2_000, 5_000, 20_000]));
    (c_factor, l_factor, util, rates, rest).prop_map(
        |(c_factor, l_factor, (util, more), (r_base, one, two, three), (reactivity, cap))| Terms {
            c_factor,
            l_factor,
            util,
            max_util: (util + more).min(ONE7),
            r_base,
            r_one: one,
            r_two: one + two,
            r_three: one + two + three,
            reactivity,
            supply_cap: cap,
        },
    )
}

fn cases(most_steps: usize) -> impl Strategy<Value = Case> {
    let decimals = || select(std::vec![14, 14, 7, 9, 18]);
    (
        any::<Index>(),
        any::<[Index; ASSETS]>(),
        [decimals(), decimals(), decimals()],
        [terms(), terms(), terms()],
        (
            select(std::vec![1, 30, 300, 300]),
            select(std::vec![500, 800, 1_000]),
            prop::option::weighted(0.15, 0..ASSETS),
        ),
        prop::collection::vec(steps(), 1..=most_steps),
    )
        .prop_map(|(start, assets, decimals, terms, first, steps)| Case {
            start,
            assets,
            decimals,
            terms,
            lent: first.0,
            borrowed: first.1,
            without: first.2,
            steps,
        })
}

/// How every case starts: the pool opens, three rich users lend, everybody pledges and
/// borrows, the owner sets the rules, and the door takes over.
fn opening(case: &Case) -> List<Step> {
    let want = |kind, asset: usize, part| Want {
        kind,
        asset: asset % ASSETS,
        size: Size::Part(part),
    };
    let ask = |from, wants| {
        let who = Who {
            from,
            payer: None,
            to: None,
            signed: true,
        };
        Step::Ask(who, Way::Pool, wants)
    };
    let mut steps = std::vec![
        Step::Owner(Order::Status(3, false), true),
        Step::UpdateStatus,
        Step::Owner(Order::Status(0, false), true),
    ];
    steps.extend((0..3).map(|n| ask(n, (0..ASSETS).map(|a| want(SUPPLY, a, case.lent)).collect())));
    steps.extend((0..10).map(|n| {
        let part = case.borrowed * (10 + n as i128) / 20;
        let two = [n + 1, n + 2].map(|a| want(BORROW, a, part / 2));
        let mut list = std::vec![want(PLEDGE, n, 500)];
        list.extend(two.into_iter().take(1 + n % 2));
        ask(n, list)
    }));
    for a in 0..ASSETS {
        steps.push(Step::Owner(Order::Policy(a, Some(a > 0)), true));
        if case.without != Some(a) {
            steps.push(Step::Owner(Order::Rule(a, 20, 100), true));
        }
    }
    steps.push(Step::Owner(Order::Pool(1_000_000, 6, 5, false), true));
    steps.push(Step::Owner(Order::Install(DOOR), true));
    steps
}

// ---- both worlds

type Check<T = ()> = Result<T, TestCaseError>;

/// From here on a price is too large for the sums that make the next one from it.
const TOO_LARGE: i128 = 1 << 100;

/// Blend forgets an auction after 45 days, so a case ends before that.
const MOST_ROUNDS: usize = 12_000;

struct Sim<'a> {
    e: Env,
    /// The address behind each number that `reference.rs` uses.
    at: List<Address>,
    pool: pool::Client<'static>,
    door: DoorClient<'static>,
    engine: PolicyEngineClient<'static>,
    quotes: [QuotesClient<'static>; 3],
    fund: FundClient<'static>,
    says: Reference,
    rounds: &'a [Round],
    /// The round that comes next, and which recorded assets stand for the pool's.
    next: usize,
    columns: [usize; ASSETS],
    /// The prices' distance from the recorded ones: in thousandths, and per source in
    /// hundredths of a percent.
    level: [i128; ASSETS],
    off: [[i128; ASSETS]; 3],
    /// What was called so far, for the report of a difference.
    log: List<String>,
    /// How many calls were compared, and how often each kind got which answer.
    calls: u64,
    seen: BTreeMap<String, u64>,
}

fn name(at: At) -> String {
    match at {
        0..ASSETS => format!("asset {at}"),
        FUND_TOKEN => "the fund's token".into(),
        POOL => "the pool".into(),
        FUND => "the fund".into(),
        DOOR => "the door".into(),
        RECEIVER => "the loan's receiver".into(),
        OWNER => "the owner".into(),
        user => format!("simulated user {}", user - USERS),
    }
}

/// Everything that is compared, line by line with its name.
fn lines(w: &Reference, used: [i128; ASSETS]) -> List<(String, String)> {
    let mut lines = List::new();
    let mut line = |what: String, value: &dyn Debug| lines.push((what, format!("{value:?}")));
    for who in 0..EVERYBODY {
        let name = name(who);
        line(format!("{name} has"), &w.money[who]);
        line(format!("the pool may take from {name}"), &w.allowed[who]);
        line(format!("{name} in the pool"), &w.positions[who]);
    }
    for a in 0..ASSETS {
        line(format!("the pool's books for asset {a}"), &w.reserves[a]);
        let rule = (w.door.rules[a], used[a]);
        line(format!("the door's rule and count for asset {a}"), &rule);
    }
    line("the auctions".into(), &w.auctions);
    let settings = (w.status, w.take_rate, w.max_positions, w.min_collateral);
    line(
        "status, take rate, positions, min_collateral".into(),
        &settings,
    );
    let offer = w.offer.filter(|(_, until)| w.ledger <= *until);
    let admin = (w.admin, offer.map(|(to, _)| to));
    line("the pool's admin, and who may take over".into(), &admin);
    let door = (w.door.installed, w.door.normal);
    line("the door is in charge, the owner's number".into(), &door);
    lines
}

/// The largest number up to `all` that passes, if all smaller ones pass too. 0 if none does.
fn most(all: i128, passes: impl Fn(i128) -> bool) -> i128 {
    if all <= 0 || passes(all) {
        return all.max(0);
    }
    let (mut good, mut bad) = (0, all);
    while bad - good > 1 {
        let middle = good + (bad - good) / 2;
        if passes(middle) {
            good = middle;
        } else {
            bad = middle;
        }
    }
    good
}

fn put_engine(e: &Env, at: &Address, owner: &Address) {
    let args = (owner.clone(), Address::generate(e)); // Shadow needs no guardian
    match wasm("firebreak_policy") {
        Some(code) => e.register_at(at, code.as_slice(), args),
        None => e.register_at(at, PolicyEngine, args),
    };
}

fn done<T>(r: Res<T>) -> Res<Says> {
    r.map(|_| Says::Done)
}

/// What a client's call came to. Two of the door's functions have errors of their own type.
fn by_pool<T>(r: Result<T, Result<soroban_sdk::Error, InvokeError>>) -> Res<Says> {
    done(r.map_err(|err| number(err.ok())))
}

fn by_door<T>(r: Result<T, Result<Error, InvokeError>>) -> Res<Says> {
    done(r.map_err(|err| match err {
        Ok(own) => Some(own as u32),
        Err(InvokeError::Contract(n)) => Some(n),
        Err(InvokeError::Abort) => None,
    }))
}

impl<'a> Sim<'a> {
    /// The pool, the door and everybody else, and the same in the reference.
    fn new(case: &Case, rounds: &'a [Round]) -> Self {
        let e = Env::new_with_config(EnvTestConfig {
            capture_snapshot_at_drop: false,
        });
        e.mock_all_auths();
        e.cost_estimate().budget().reset_unlimited();
        let mut start = 19 + case.start.index(rounds.len() - 40);
        let quoted = |n: usize| rounds[n].prices.iter().filter(|price| **price > 0).count();
        while quoted(start) < ASSETS {
            start -= 1; // in a few recorded rounds nearly all prices are missing
        }
        let now = &rounds[start];
        e.ledger().with_mut(|l| {
            l.timestamp = now.close;
            l.sequence_number = now.ledger;
            l.min_persistent_entry_ttl = 1_000_000;
            l.max_entry_ttl = 3_110_400;
        });
        let mut columns = List::new();
        for pick in &case.assets {
            let mut column = pick.index(now.prices.len());
            while now.prices[column] == 0 || columns.contains(&column) {
                column = (column + 1) % now.prices.len();
            }
            columns.push(column);
        }
        // One dollar is 10 million units of a token with a price of 1.
        let dollars = |a: usize, n: i128| n * ONE7 * ONE / now.prices[columns[a]];
        let mut terms = case.terms.clone();
        for (a, t) in terms.iter_mut().enumerate() {
            t.supply_cap = dollars(a, t.supply_cap * 1_000);
        }

        let owner = Address::generate(&e);
        let token = |_| {
            let asset = e.register_stellar_asset_contract_v2(owner.clone());
            asset.address()
        };
        let mut at: List<Address> = (0..4).map(token).collect();
        let quotes = [0; 3].map(|_| QuotesClient::new(&e, &e.register(Quotes, ())));
        let fund = FundClient::new(&e, &e.register(Fund, (&at[FUND_TOKEN],)));
        let (oracle, blnd) = (&quotes[ORACLE].address, &at[FUND_TOKEN]);
        let id = deploy_pool(&e, &owner, oracle, &fund.address, blnd);
        let pool = pool::Client::new(&e, &id);
        for (a, t) in terms.iter().enumerate() {
            let config = pool::ReserveConfig {
                index: a as u32,
                decimals: 7,
                enabled: true,
                c_factor: t.c_factor as u32,
                l_factor: t.l_factor as u32,
                util: t.util as u32,
                max_util: t.max_util as u32,
                r_base: t.r_base as u32,
                r_one: t.r_one as u32,
                r_two: t.r_two as u32,
                r_three: t.r_three as u32,
                reactivity: t.reactivity as u32,
                supply_cap: t.supply_cap,
            };
            pool.queue_set_reserve(&at[a], &config);
            pool.set_reserve(&at[a]);
        }
        let engine = Address::generate(&e);
        put_engine(&e, &engine, &owner);
        let engine = PolicyEngineClient::new(&e, &engine);
        let door = deploy_door(&e, &owner, &id, &engine.address);
        let (fund_at, door_at) = (fund.address.clone(), door.address.clone());
        at.extend([id, fund_at, door_at, e.register(FlashReceiver, ()), owner]);
        at.extend((0..10).map(|_| Address::generate(&e)));

        // Three rich users and seven others. One lets the pool take little, one nothing.
        let mut money = [[0; 4]; EVERYBODY];
        let mut allowed = [[0; ASSETS]; EVERYBODY];
        let until = now.ledger + 3_000_000;
        for who in USERS..EVERYBODY {
            let worth = if who < USERS + 3 { 1_000_000 } else { 100_000 };
            for a in 0..ASSETS {
                money[who][a] = dollars(a, worth);
                allowed[who][a] = match who - USERS {
                    9 => 0,
                    8 => dollars(a, 2_000),
                    _ => dollars(a, 1_000_000_000),
                };
                let token = TokenClient::new(&e, &at[a]);
                token.approve(&at[who], &at[POOL], &allowed[who][a], &until);
            }
            money[who][FUND_TOKEN] = 100_000 * ONE7;
        }
        money[FUND][FUND_TOKEN] = 500_000 * ONE7;
        for (who, row) in money.iter().enumerate() {
            for (token, amount) in row.iter().enumerate().filter(|(_, n)| **n > 0) {
                StellarAssetClient::new(&e, &at[token]).mint(&at[who], amount);
            }
        }

        let mut order = [0, 1, 2];
        order.sort_by(|a, b| at[*a].cmp(&at[*b]));
        let fresh = Reserve {
            d_rate: ONE12,
            b_rate: ONE12,
            ir_mod: ONE7,
            d_supply: 0,
            b_supply: 0,
            credit: 0,
            last_time: now.close,
        };
        let says = Reference {
            now: now.close,
            ledger: now.ledger,
            money,
            allowed,
            terms,
            reserves: [fresh; ASSETS],
            positions: [Position::default(); EVERYBODY],
            auctions: BTreeMap::new(),
            status: 6,
            take_rate: 1_000_000,
            max_positions: 4,
            min_collateral: 0,
            admin: OWNER,
            offer: None,
            queued: 0,
            sources: case.decimals.map(|decimals| Source {
                up: true,
                decimals,
                book: [List::new(), List::new(), List::new()],
            }),
            policies: [None; ASSETS],
            has_second: [true; ASSETS],
            engine_works: true,
            door: DoorBook {
                installed: false,
                normal: None,
                rules: [None; ASSETS],
                left: List::new(),
            },
            order,
        };
        let mut sim = Sim {
            e,
            at,
            pool,
            door,
            engine,
            quotes,
            fund,
            says,
            rounds: &rounds[..rounds.len().min(start + MOST_ROUNDS)],
            next: start.saturating_sub(19),
            columns: [columns[0], columns[1], columns[2]],
            level: [1_000; ASSETS],
            off: [[0; ASSETS]; 3],
            log: List::new(),
            calls: 0,
            seen: BTreeMap::new(),
        };
        while sim.next <= start {
            sim.quote(None);
        }
        sim.publish();
        sim
    }

    // ---- the comparison

    /// What there really is, read from the contracts' own storage into a copy of the
    /// reference, and what counts against each ceiling.
    fn really(&self) -> (Reference, [i128; ASSETS]) {
        let (e, at, mut w) = (&self.e, &self.at, self.says.clone());
        for (t, token) in at.iter().enumerate().take(4) {
            let token = TokenClient::new(e, token);
            for who in POOL..EVERYBODY {
                w.money[who][t] = token.balance(&at[who]);
                if t < ASSETS && who >= USERS {
                    w.allowed[who][t] = token.allowance(&at[who], &at[POOL]);
                }
            }
        }
        let number = |a: &Address| at.iter().position(|b| a == b).unwrap();
        let by_asset = |m: Map<u32, i128>| [0, 1, 2].map(|a| m.get(a).unwrap_or(0));
        let by_token = |m: Map<Address, i128>| m.iter().map(|(t, n)| (number(&t), n)).collect();
        w.auctions.clear();
        e.as_contract(&at[POOL], || {
            use pool::PoolDataKey as Key;
            let (kept, short) = (e.storage().persistent(), e.storage().temporary());
            for who in POOL..EVERYBODY {
                let p: Option<pool::Positions> = kept.get(&Key::Positions(at[who].clone()));
                w.positions[who] = p.map_or(Position::default(), |p| Position {
                    owed: by_asset(p.liabilities),
                    pledged: by_asset(p.collateral),
                    lent: by_asset(p.supply),
                });
                for kind in 0..3 {
                    let key = Key::Auction(pool::AuctionKey {
                        user: at[who].clone(),
                        auct_type: kind,
                    });
                    if let Some(a) = short.get::<_, pool::AuctionData>(&key) {
                        let auction = Auction {
                            bid: by_token(a.bid),
                            lot: by_token(a.lot),
                            block: a.block,
                        };
                        w.auctions.insert((kind, who), auction);
                    }
                }
            }
            for a in 0..ASSETS {
                let r = kept.get::<_, pool::ReserveData>(&Key::ResData(at[a].clone()));
                let r = r.unwrap();
                w.reserves[a] = Reserve {
                    d_rate: r.d_rate,
                    b_rate: r.b_rate,
                    ir_mod: r.ir_mod,
                    d_supply: r.d_supply,
                    b_supply: r.b_supply,
                    credit: r.backstop_credit,
                    last_time: r.last_time,
                };
            }
            let own = e.storage().instance();
            let config: pool::PoolConfig = own.get(&symbol_short!("Config")).unwrap();
            w.status = config.status;
            w.take_rate = config.bstop_rate as i128;
            w.max_positions = config.max_positions as usize;
            w.min_collateral = config.min_collateral;
            let admin: Address = own.get(&symbol_short!("Admin")).unwrap();
            w.admin = number(&admin);
            let offer: Option<Address> = short.get(&symbol_short!("PropAdmin"));
            w.offer = offer.map(|to| (number(&to), u32::MAX));
        });
        w.door.installed = self.door.installed();
        w.door.normal = self.door.try_normal().ok().map(|n| n.unwrap());
        let mut used = [0; ASSETS];
        for a in 0..ASSETS {
            w.door.rules[a] = self.door.rule(&at[a]).map(|r| RuleBook {
                cap: r.cap,
                max_gap_bps: r.max_gap_bps,
                feed_decimals: r.feed_decimals,
            });
            used[a] = self.door.used(&at[a]);
        }
        (w, used)
    }

    /// Everything must be the same in both worlds.
    fn compare(&self) -> Check {
        let (there, used) = self.really();
        let there = lines(&there, used);
        let here = lines(&self.says, [0, 1, 2].map(|a| self.says.used(a)));
        let mut report = String::new();
        for ((what, there), (_, here)) in there.iter().zip(&here).filter(|(a, b)| a != b) {
            report += &format!("\n{what}\n  contracts: {there}\n  reference: {here}");
        }
        if report.is_empty() {
            return Ok(());
        }
        self.fail(report)
    }

    fn fail(&self, what: String) -> Check {
        let log = self.log.join("\n");
        let what = format!("{what}\n\nThe calls so far, with the reference's answers:\n{log}\n");
        Err(TestCaseError::fail(what))
    }

    /// The same call in both worlds. Both must answer the same, a refusal must be recorded
    /// and nothing else, and everything must be the same afterwards. Says if it was done.
    fn both(
        &mut self,
        (label, what): (&str, String),
        from: At,
        signed: bool,
        real: impl FnOnce(&Self) -> Res<Says>,
        says: impl FnOnce(&mut Reference) -> Res<Says>,
    ) -> Check<bool> {
        if !signed {
            self.e.set_auths(&[]);
        }
        let real = real(self);
        let events = self.e.events().all();
        let events = events.filter_by_contract(&self.door.address);
        self.e.mock_all_auths();
        let says = self.says.attempt(says);
        let unsigned = if signed { "" } else { ", nobody signs" };
        self.log
            .push(format!("{label}{unsigned}: {what} -> {says:?}"));
        if real != says {
            self.fail(format!(
                "the contracts say {real:?}, the reference {says:?}"
            ))?;
        }
        let refusal = |asset: usize, why: u32| {
            let whys = [
                Why::NoRule,
                Why::Abnormal,
                Why::CannotJudge,
                Why::NoSecondSource,
                Why::PoolPriceDiffers,
                Why::EngineFailed,
            ];
            let event = Refused {
                from: self.at[from].clone(),
                asset: self.at[asset].clone(),
                why: whys[why as usize - 1],
            };
            event.to_xdr(&self.e, &self.door.address)
        };
        let (answer, recorded) = match says {
            Ok(Says::Done) => (String::from("done"), None),
            Ok(Says::Refused(asset, why)) => (format!("refused, {why}"), Some(refusal(asset, why))),
            Err(Some(code)) => (format!("fails, {code}"), None),
            Err(None) => ("fails without a number".into(), None),
        };
        if events.events() != recorded.as_slice() {
            self.fail(format!("the door recorded {:?}", events.events()))?;
        }
        self.calls += 1;
        *self.seen.entry(format!("{label}: {answer}")).or_default() += 1;
        self.compare()?;
        Ok(says == Ok(Says::Done))
    }

    // ---- prices and time

    /// Takes the next recorded round into the reference's sources, with a lie or without.
    fn quote(&mut self, lie: Option<&Lie>) {
        let round = &self.rounds[self.next];
        self.next += 1;
        for s in [FEED, SECOND, ORACLE] {
            self.says.sources[s].up = true;
            let decimals = self.says.sources[s].decimals;
            for a in 0..ASSETS {
                let real = round.prices[self.columns[a]];
                if real == 0 {
                    continue; // Reflector had none either
                }
                let real = real * self.level[a] / 1_000;
                let real = real * (10_000 + self.off[s][a]) / 10_000;
                let mut price = down(real, 10i128.pow(decimals), ONE).unwrap();
                let (mut ts, mut swap) = (round.ts, None);
                let here = |l: &&Lie| (l.sources >> s) & 1 == 1 && [a, ASSETS].contains(&l.asset);
                match lie.filter(here).map(|l| &l.what) {
                    Some(What::Times(n)) => price = price * n / 1_000,
                    Some(What::Exactly(n)) => price = *n,
                    Some(What::Edge(up, more, units)) => {
                        price = self.edge(s, a, *up, *more).unwrap_or(price) + units;
                    }
                    Some(What::Move(up, more, units)) => {
                        price = match s {
                            FEED => self.edge(s, a, *up, *more).unwrap_or(price) + units,
                            _ => {
                                let feed = &self.says.sources[FEED];
                                let newest = feed.book[a].first().map(|(price, _)| *price);
                                let fits =
                                    |price: &i128| decimals <= feed.decimals || *price < TOO_LARGE;
                                let newest = newest.filter(fits);
                                rescale(newest.unwrap_or(0), feed.decimals, decimals)
                            }
                        };
                    }
                    Some(What::Huge) if s == FEED => price = 1 << 120,
                    Some(What::Huge) if s == SECOND => price = 0,
                    Some(What::Huge) => {}
                    Some(What::Again) => {
                        let book = &self.says.sources[s].book[a];
                        (price, ts) = book.first().copied().unwrap_or((price, ts));
                    }
                    Some(What::Time(secs)) => ts = round.close.saturating_add_signed(*secs),
                    Some(What::Silent) => continue,
                    Some(What::Swapped(i)) => swap = Some(*i),
                    Some(What::Down) => self.says.sources[s].up = false,
                    None => {}
                }
                let book = &mut self.says.sources[s].book[a];
                book.insert(0, (price, ts));
                book.truncate(20);
                if let Some(i) = swap.filter(|i| i + 1 < book.len()) {
                    book.swap(i, i + 1);
                }
            }
        }
    }

    /// The price that is as far off as the rule for this source allows, or `more`.
    fn edge(&self, s: usize, a: usize, up: bool, more: i128) -> Option<i128> {
        let w = &self.says;
        let gap = w.door.rules[a].map_or(100, |rule| rule.max_gap_bps as i128);
        let far = [gap, MAX_DEV_BPS, REF_MAX_DEV_BPS][s] + more;
        let far = 10_000 + if up { far } else { -far };
        let feed = &w.sources[FEED];
        let from = match s {
            FEED => {
                let earlier = feed.book[a].iter().take(RECORDS).map(|(price, _)| *price);
                median(earlier.collect())
            }
            _ => feed.book[a].first()?.0,
        };
        if from >= TOO_LARGE {
            return None;
        }
        let price = match s {
            SECOND => from * 10_000 / far,
            _ => from * far / 10_000,
        };
        Some(rescale(price, feed.decimals, w.sources[s].decimals))
    }

    /// Hands the reference's prices to the three contracts.
    fn publish(&self) {
        let e = &self.e;
        for (source, quotes) in self.says.sources.iter().zip(&self.quotes) {
            let mut all = Map::new(e);
            for (a, book) in source.book.iter().enumerate() {
                let mut prices = Vec::new(e);
                for (price, timestamp) in book.iter().copied() {
                    prices.push_back(PriceData { price, timestamp });
                }
                all.set(Asset::Stellar(self.at[a].clone()), prices);
            }
            quotes.set(&source.up, &source.decimals, &all);
        }
    }

    /// Moves both clocks.
    fn time(&mut self, now: u64, ledger: u32) {
        (self.says.now, self.says.ledger) = (now, ledger);
        self.e.ledger().with_mut(|l| {
            l.timestamp = now;
            l.sequence_number = ledger;
        });
    }

    /// No new prices for so long, with a ledger every five seconds.
    fn wait(&mut self, secs: u64) {
        let ledgers = (secs / 5).max(1) as u32;
        self.time(self.says.now + secs, self.says.ledger + ledgers);
        self.log.push(format!("{secs} seconds pass"));
    }

    fn until(&mut self, moment: Moment, off: i64) {
        let w = &self.says;
        let old = |s: usize, a: usize, age: u64| {
            let newest = w.sources[s].book[a].first();
            newest.map(|(_, at)| (at + age) as i64 - w.now as i64 + off)
        };
        let secs = match moment {
            Moment::Hour => Some(3_600 - (w.now % 3_600) as i64 + off),
            Moment::Old(a) => old(FEED, a, MAX_AGE),
            Moment::DayOld(a) => old(ORACLE, a, 86_400),
            Moment::Ledgers(n) => {
                let auction = w.auctions.values().next();
                auction.map(|auction| (auction.block as i64 + n + off - w.ledger as i64) * 5)
            }
        };
        if let Some(secs) = secs.filter(|secs| (1..100_000).contains(secs)) {
            self.wait(secs as u64);
        }
    }

    /// The next recorded rounds, each after the real time since the one before it.
    fn prices(&mut self, rounds: u32, lie: Option<&Lie>) {
        let left = (self.rounds.len() - self.next) / 4 + 1;
        let rounds = (rounds as usize).min(left);
        for n in 1..=rounds {
            // Rounds that passed while everybody waited are in the sources' lists by now.
            while self
                .rounds
                .get(self.next)
                .is_some_and(|r| r.close <= self.says.now)
            {
                self.quote(None);
            }
            let Some(round) = self.rounds.get(self.next) else {
                break;
            };
            let ledger = round.ledger.max(self.says.ledger + 1);
            self.quote(lie.filter(|l| l.held || n == rounds));
            self.time(round.close, ledger);
        }
        self.publish();
        let newest = |s: usize| {
            let books = self.says.sources[s].book.iter();
            books.map(|book| book.first().copied()).collect::<List<_>>()
        };
        let now = [ORACLE, FEED, SECOND].map(newest);
        let line = format!("{rounds} rounds, {lie:?}, now {}: {now:?}", self.says.now);
        self.log.push(line);
    }

    // ---- users

    /// The reference with the loan and the requests in `c` done, whether the end is
    /// allowed or not.
    fn after(&self, c: &Call) -> Reference {
        let mut w = self.says.clone();
        let _ = w.grow();
        let _ = w.requests(c);
        w
    }

    /// `None` is a pool that no door has closed.
    fn passes(&self, way: Option<Way>, c: &Call) -> bool {
        let mut w = self.says.clone();
        match way {
            Some(Way::Door) => w.ask_door(c) == Ok(Says::Done),
            Some(_) => w.pool(c).is_ok(),
            None => {
                w.min_collateral = 0;
                w.pool(c).is_ok()
            }
        }
    }

    /// The request that a `Want` stands for, after what is in `c`, or the loan before it.
    fn concrete(&self, way: Way, c: &Call, want: &Want, as_loan: bool) -> Ask {
        let (w, kind) = (self.after(c), want.kind);
        let me = &w.positions[c.from];
        let there = |a: usize| {
            let r = &w.reserves[a];
            let tokens = match kind {
                SUPPLY | PLEDGE => Ok(w.money[c.payer][a]),
                WITHDRAW => down(me.lent[a], r.b_rate, ONE12),
                TAKE_BACK => down(me.pledged[a], r.b_rate, ONE12),
                REPAY => up(me.owed[a], r.d_rate, ONE12),
                _ => Ok(w.money[POOL][a]),
            };
            tokens.unwrap_or(0) // no number after an earlier request for far too much
        };
        let fill = (FILL_LIQUIDATION..CANCEL).contains(&kind);
        let at = match kind {
            _ if fill => {
                let open = w.auctions.keys();
                let mut open =
                    open.filter(|key| key.0 == kind - FILL_LIQUIDATION && key.1 != c.from);
                let other = if want.asset == 0 { c.from } else { FUND };
                open.nth(want.asset % 2).map_or(other, |key| key.1)
            }
            _ if want.asset == ASSETS => FUND_TOKEN, // the pool doesn't know it
            WITHDRAW | TAKE_BACK | REPAY => {
                let mut next = (0..ASSETS).map(|n| (want.asset + n) % ASSETS);
                next.find(|a| there(*a) > 0).unwrap_or(want.asset)
            }
            _ => want.asset,
        };
        let all = match at {
            _ if fill => 100,
            0..ASSETS => there(at),
            _ => ONE7,
        };
        let most_by = |way: Option<Way>| {
            most(all, |amount| {
                let mut c = c.clone();
                if as_loan {
                    c.loan = Some((at, amount));
                } else {
                    c.asks.push(Ask { kind, at, amount });
                }
                self.passes(way, &c)
            })
        };
        let most_allowed = || match most_by(Some(way)) {
            0 => most_by(None),
            n => n,
        };
        let amount = match want.size {
            Size::Exactly(n) => n,
            Size::Part(n) if fill => (n + 9) / 10,
            // Without a look at the ceiling, or no loan would ever be above it.
            Size::Part(n) if kind == BORROW && at < ASSETS => match most_by(None) {
                0 => w.terms[at].supply_cap / 2_000 * n / 1_000,
                most => most.saturating_mul(n) / 1_000,
            },
            // Also after a request for the largest number there is.
            Size::Part(n) => all.saturating_mul(n) / 1_000,
            Size::Edge(n) => most_allowed().saturating_add(n),
        };
        Ask { kind, at, amount }
    }

    fn ask(&mut self, who: &Who, way: Way, loan: Option<&Want>, wants: &[Want]) -> Check {
        let from = USERS + who.from;
        let other = |n: Option<usize>| n.map_or(from, account);
        let mut c = Call {
            from,
            payer: other(who.payer),
            to: other(who.to),
            by_allowance: way == Way::Allowance,
            loan: None,
            asks: List::new(),
        };
        if let Some(want) = loan {
            (c.payer, c.to) = (from, from);
            let loan = self.concrete(way, &c, want, true);
            c.loan = Some((loan.at, loan.amount));
        }
        for want in wants {
            let ask = self.concrete(way, &c, want, false);
            c.asks.push(ask);
        }
        self.send(way, c, who.signed)
    }

    /// A part of an open auction, and what `then` stands for.
    fn fill(&mut self, who: &Who, way: Way, n: usize, size: Size, then: u32) -> Check {
        let from = USERS + who.from;
        let open = self.says.auctions.keys().copied();
        let open: List<_> = open.filter(|key| key.1 != from).collect();
        if open.is_empty() {
            return self.liquidate(n, 50, true, 0);
        }
        let (kind, whose) = open[n % open.len()];
        let list = |percent: i128| {
            let mut c = Call {
                from,
                payer: from,
                to: from,
                by_allowance: way == Way::Allowance,
                loan: None,
                asks: std::vec![Ask {
                    kind: FILL_LIQUIDATION + kind,
                    at: whose,
                    amount: percent,
                }],
            };
            let at = n % ASSETS;
            let little = self.says.terms[at].supply_cap / 200_000;
            match then {
                4 => c.asks.push(Ask {
                    kind: BORROW,
                    at,
                    amount: little,
                }),
                5 => c.loan = Some((at, little)),
                _ => {}
            }
            let kinds: &[u32] = match then {
                1 => &[REPAY],
                2 => &[REPAY, TAKE_BACK],
                3 => &[TAKE_BACK],
                _ => &[],
            };
            for kind in kinds.iter().copied() {
                let w = self.after(&c);
                let me = &w.positions[from];
                for (a, r) in w.reserves.iter().enumerate() {
                    let (shares, rate) = match kind {
                        REPAY => (me.owed[a], r.d_rate),
                        _ => (me.pledged[a], r.b_rate),
                    };
                    if shares > 0 {
                        let all = up(shares, rate, ONE12).unwrap_or(0);
                        let amount = if then == 3 { all / 20 } else { all };
                        c.asks.push(Ask {
                            kind,
                            at: a,
                            amount,
                        });
                    }
                }
            }
            c
        };
        let percent = match size {
            Size::Exactly(n) => n,
            // Of what the pool would let this user take over.
            Size::Part(n) => (most(100, |p| self.passes(None, &list(p))) * n / 1_000).max(1),
            Size::Edge(n) => most(100, |p| self.passes(Some(way), &list(p))) + n,
        };
        let c = list(percent);
        self.send(way, c, who.signed)
    }

    fn send(&mut self, way: Way, c: Call, signed: bool) -> Check {
        let [from, payer, to] = [c.from, c.payer, c.to].map(|who| self.at[who].clone());
        let mut list = Vec::new(&self.e);
        for ask in &c.asks {
            list.push_back(pool::Request {
                request_type: ask.kind,
                address: self.at[ask.at].clone(),
                amount: ask.amount,
            });
        }
        let loan = c.loan.map(|(at, amount)| pool::FlashLoan {
            asset: self.at[at].clone(),
            amount,
            contract: self.at[RECEIVER].clone(),
        });
        let label = match (way, &loan) {
            (Way::Door, None) => "door, submit",
            (Way::Door, Some(_)) => "door, flash_loan",
            (Way::Pool, None) => "pool, submit",
            (Way::Allowance, None) => "pool, submit_with_allowance",
            (_, Some(_)) => "pool, flash_loan",
        };
        let counted = self.says.door.left.len();
        let done = self.both(
            (label, format!("{c:?}")),
            c.from,
            signed,
            |sim| match (way, &loan) {
                (Way::Door, None) => {
                    sim.outcome(answer(sim.door.try_submit(&from, &payer, &to, &list)))
                }
                (Way::Door, Some(loan)) => {
                    sim.outcome(answer(sim.door.try_flash_loan(&from, loan, &list)))
                }
                (Way::Pool, None) => by_pool(sim.pool.try_submit(&from, &payer, &to, &list)),
                (Way::Allowance, None) => {
                    let pool = &sim.pool;
                    by_pool(pool.try_submit_with_allowance(&from, &payer, &to, &list))
                }
                (_, Some(loan)) => by_pool(sim.pool.try_flash_loan(&from, loan, &list)),
            },
            |w| {
                crash_if(!signed)?;
                match way {
                    Way::Door => w.ask_door(&c),
                    _ => w.pool(&c).map(|_| Says::Done),
                }
            },
        )?;
        if self.says.door.left.len() > counted {
            // Something was lent or let go, so the worst-price rule had to agree as well.
            *self.seen.entry(LEFT.into()).or_default() += 1;
        }
        let not_covered = format!("{:?}", Err::<Says, _>(Some(NOT_COVERED)));
        let last = self.log.last().unwrap();
        let answer = match way {
            _ if done => "done",
            Way::Door if last.ends_with(&not_covered) => "not covered",
            _ => return Ok(()),
        };
        for ask in &c.asks {
            let what = format!("{label}: {answer}, with request type {}", ask.kind);
            *self.seen.entry(what).or_default() += 1;
        }
        Ok(())
    }

    fn outcome(&self, r: Answer) -> Res<Says> {
        r.map(|outcome| match outcome {
            Outcome::Done => Says::Done,
            Outcome::Refused(asset, why) => {
                let asset = self.at.iter().position(|a| *a == asset).unwrap();
                Says::Refused(asset, why as u32)
            }
        })
    }

    // ---- auctions

    fn auction(&mut self, kind: u32, whose: At, bid: &[At], lot: &[At], percent: u32) -> Check {
        let list = |of: &[At]| {
            let mut v = Vec::new(&self.e);
            of.iter().for_each(|at| v.push_back(self.at[*at].clone()));
            v
        };
        let (bids, lots, user) = (list(bid), list(lot), self.at[whose].clone());
        let what = format!("{kind}, {}, {bid:?}, {lot:?}, {percent}%", name(whose));
        self.both(
            ("pool, new_auction", what),
            OWNER,
            false,
            |sim| {
                let pool = &sim.pool;
                by_pool(pool.try_new_auction(&kind, &user, &bids, &lots, &percent))
            },
            |w| done(w.new_auction(kind, whose, bid, lot, percent)),
        )?;
        Ok(())
    }

    fn liquidate(&mut self, who: usize, percent: u32, look: bool, shape: usize) -> Check {
        let mut w = self.says.clone();
        let _ = w.grow();
        let short = |who: At| {
            let worth = w.worth(&w.positions[who]);
            let sold = w.auctions.contains_key(&(LIQUIDATION, who));
            !sold && worth.is_ok_and(|worth| worth.debt > worth.collateral)
        };
        let mut others = (0..10).map(|n| USERS + (who + n) % 10);
        let found = others.find(|who| look && short(*who));
        let whose = found.unwrap_or(account(who));
        let some = |of: &[i128]| (0..ASSETS).filter(|a| of[*a] > 0).collect::<List<At>>();
        let me = &w.positions[whose];
        let (mut bid, mut lot) = (some(&me.owed), some(&me.pledged));
        match shape {
            4 => bid.truncate(1),
            5 => lot.truncate(1),
            6 => bid.extend_from_within(..bid.len().min(1)),
            7 => bid.push(who % 4),
            8 => lot.push(who % 4),
            _ => {}
        }
        let mut percent = percent;
        if found.is_some() {
            let accepted = |percent: &u32| {
                let r = w
                    .clone()
                    .new_auction(LIQUIDATION, whose, &bid, &lot, *percent);
                r.is_ok()
            };
            let mut next = (0..100).map(|n| (percent + n) % 100 + 1);
            percent = next.find(accepted).unwrap_or(percent);
        }
        self.auction(LIQUIDATION, whose, &bid, &lot, percent)
    }

    // ---- everybody's calls

    fn step(&mut self, step: &Step) -> Check {
        match step {
            Step::Ask(who, way, list) => self.ask(who, *way, None, list)?,
            Step::Flash(who, way, loan, list) => self.ask(who, *way, Some(loan), list)?,
            Step::Rescue(way, n, list, ends) => {
                let open = self.says.auctions.keys();
                let mut open = open.filter(|key| key.0 == LIQUIDATION).cycle();
                let from = open.nth(*n).map_or(*n, |key| key.1 - USERS);
                let who = Who {
                    from,
                    payer: None,
                    to: None,
                    signed: true,
                };
                let mut list = list.clone();
                if *ends {
                    list.push(Want {
                        kind: CANCEL,
                        asset: 0,
                        size: Size::Exactly(0),
                    });
                }
                self.ask(&who, *way, None, &list)?;
            }
            Step::Fill(who, way, n, size, then) => self.fill(who, *way, *n, *size, *then)?,
            Step::Liquidate(who, percent, look, shape) => {
                self.liquidate(*who, *percent, *look, *shape)?;
            }
            Step::TakeOver(who, a, size, then) => {
                // 14 rounds later the lower price is the normal one, four more and the debt
                // costs less than it brings.
                self.step(&Step::Jump(*a, 800))?;
                self.step(&Step::Prices(14, None))?;
                self.step(&Step::Liquidate(who.from + 1, 49, true, 0))?;
                self.step(&Step::Prices(4, None))?;
                self.step(&Step::Fill(who.clone(), Way::Door, 0, *size, *then))?;
            }
            Step::Ruin(filler, a) => {
                let says = &self.says;
                let hit = |who: &At| {
                    let me = &says.positions[*who];
                    me.pledged[*a] > 0 && me.in_debt() && *who != USERS + filler
                };
                let Some(whose) = (USERS + 3..EVERYBODY).find(hit) else {
                    return Ok(());
                };
                let filler = Who {
                    from: *filler,
                    payer: None,
                    to: None,
                    signed: true,
                };
                self.step(&Step::Jump(*a, 50))?;
                self.step(&Step::Prices(1, None))?;
                self.step(&Step::Liquidate(whose - USERS, 99, false, 0))?;
                self.step(&Step::Liquidate(whose - USERS, 1, true, 0))?;
                self.step(&Step::Prices(4, None))?;
                let key = (LIQUIDATION, whose);
                let others = self
                    .says
                    .auctions
                    .keys()
                    .filter(|key| key.1 != USERS + filler.from);
                let others: List<_> = others.copied().collect();
                if let Some(n) = others.iter().position(|other| *other == key) {
                    let all = Size::Exactly(100);
                    self.step(&Step::Fill(filler, Way::Pool, n, all, 1))?;
                }
                self.step(&Step::BadDebt(whose - USERS))?;
                self.step(&Step::Jump(*a, 20_000))?;
                self.step(&Step::Sell(BAD_DEBT, 9))?;
                self.step(&Step::Prices(2, None))?;
            }
            Step::Sell(kind, how) => {
                let w = &self.says;
                let owed = (0..ASSETS).filter(|a| w.positions[FUND].owed[*a] > 0);
                let earned = (0..ASSETS).filter(|a| w.reserves[*a].credit > 0);
                let (mut bid, mut lot): (List<At>, List<At>) = match *kind {
                    BAD_DEBT => (owed.collect(), std::vec![FUND_TOKEN]),
                    _ => (std::vec![FUND_TOKEN], earned.collect()),
                };
                if *how == 1 {
                    std::mem::swap(&mut bid, &mut lot);
                }
                self.auction(*kind, FUND, &bid, &lot, 99 + (*how).min(1))?;
            }
            Step::Clear(kind, who) => {
                let (kind, whose) = (*kind, account(*who));
                let user = self.at[whose].clone();
                self.both(
                    ("pool, del_auction", format!("{kind}, {}", name(whose))),
                    OWNER,
                    false,
                    |sim| by_pool(sim.pool.try_del_auction(&kind, &user)),
                    |w| done(w.del_auction(kind, whose)),
                )?;
            }
            Step::BadDebt(who) => {
                let whose = account(*who);
                let user = self.at[whose].clone();
                self.both(
                    ("pool, bad_debt", name(whose)),
                    OWNER,
                    false,
                    |sim| by_pool(sim.pool.try_bad_debt(&user)),
                    |w| done(w.bad_debt(whose)),
                )?;
            }
            Step::Gulp(a, gift) => {
                let (a, gift) = (*a, *gift);
                let asset = self.at[a].clone();
                if a < ASSETS && self.says.money[USERS][a] >= gift {
                    let token = TokenClient::new(&self.e, &asset);
                    token.transfer(&self.at[USERS], &self.at[POOL], &gift);
                    self.says.money[USERS][a] -= gift;
                    self.says.money[POOL][a] += gift;
                }
                self.both(
                    ("pool, gulp", format!("asset {a}, after a gift of {gift}")),
                    OWNER,
                    false,
                    |sim| by_pool(sim.pool.try_gulp(&asset)),
                    |w| done(w.gulp(a)),
                )?;
            }
            Step::UpdateStatus => {
                self.both(
                    ("pool, update_status", String::new()),
                    OWNER,
                    false,
                    |sim| by_pool(sim.pool.try_update_status()),
                    |w| done(w.update_status()),
                )?;
            }
            Step::Queued(percent) => {
                self.says.queued = percent * ONE7 / 100;
                self.fund.set_queued(&self.says.queued);
                self.log
                    .push(format!("{percent}% of the fund is wanted back"));
            }
            Step::FundHolds(thousands) => {
                let holds = &mut self.says.money[FUND][FUND_TOKEN];
                let more = thousands * 1_000 * ONE7 - *holds;
                *holds += more;
                let (token, fund) = (&self.at[FUND_TOKEN], &self.at[FUND]);
                if more > 0 {
                    StellarAssetClient::new(&self.e, token).mint(fund, &more);
                } else if more < 0 {
                    TokenClient::new(&self.e, token).burn(fund, &-more);
                }
                self.log
                    .push(format!("the fund holds {thousands} thousand"));
            }
            Step::Prices(rounds, lie) => self.prices(*rounds, lie.as_ref()),
            Step::Wait(secs) => self.wait(*secs),
            Step::Until(moment, off) => self.until(*moment, *off),
            Step::Jump(a, times) => {
                let level = self.level[*a] * times / 1_000;
                self.level[*a] = level.clamp(10, 100_000);
            }
            Step::Off(s, a, off) => self.off[*s][*a] = *off,
            Step::Owner(order, signed) => self.order(order, *signed)?,
        }
        self.compare() // time alone changes what counts against a ceiling
    }

    // ---- the owner

    /// `signed` goes for the owner at the door, and for the pool's admin at the pool. The
    /// door itself signs nothing but what its owner asks for.
    fn order(&mut self, order: &Order, signed: bool) -> Check {
        let by_admin = signed && self.says.admin != DOOR;
        match order {
            Order::Rule(a, part, gap) => {
                let (a, gap, r) = (*a, *gap, self.says.reserves[*a]);
                let deposits = down(r.b_supply, r.b_rate, ONE12).unwrap();
                let cap = if *part < 0 {
                    *part
                } else {
                    deposits * part / 1_000
                };
                let asset = self.at[a].clone();
                self.both(
                    ("door, set_rule", format!("asset {a}, {cap}, {gap}")),
                    OWNER,
                    signed,
                    |sim| by_door(sim.door.try_set_rule(&asset, &cap, &gap)),
                    |w| {
                        crash_if(!signed)?;
                        done(w.set_rule(a, cap, gap))
                    },
                )?;
            }
            Order::Policy(..) | Order::OneSource(_) => {
                let (a, second_decides, has_second) = match order {
                    Order::Policy(a, second_decides) => (*a, *second_decides, true),
                    Order::OneSource(a) => (*a, Some(false), false),
                    _ => unreachable!(),
                };
                (self.says.policies[a], self.says.has_second[a]) = (second_decides, has_second);
                if self.says.engine_works {
                    self.set_policy(a);
                }
                let line = format!("policy for asset {a}: {second_decides:?}, {has_second}");
                self.log.push(line);
            }
            Order::Engine(works) => {
                let (engine, owner) = (&self.engine.address, &self.at[OWNER]);
                if *works {
                    put_engine(&self.e, engine, owner);
                    (0..ASSETS).for_each(|a| self.set_policy(a));
                } else {
                    self.e.register_at(engine, FlashReceiver, ());
                }
                self.says.engine_works = *works;
                self.log.push(format!("the engine works: {works}"));
            }
            Order::Pool(rate, positions, min, at_door) => {
                let one = 10i128.pow(self.says.sources[ORACLE].decimals);
                let dollars = (0..=1_000).contains(min);
                let min = if dollars { min * one } else { *min };
                let (rate, positions, at_door) = (*rate, *positions, *at_door);
                let (label, signed) = match at_door {
                    true => ("door, update_pool", signed),
                    false => ("pool, update_pool", by_admin),
                };
                self.both(
                    (label, format!("{rate}, {positions}, {min}")),
                    OWNER,
                    signed,
                    |sim| match at_door {
                        true => by_pool(sim.door.try_update_pool(&rate, &positions, &min)),
                        false => by_pool(sim.pool.try_update_pool(&rate, &positions, &min)),
                    },
                    |w| {
                        crash_if(!signed)?;
                        done(match at_door {
                            true => w.door_update_pool(rate, positions, min),
                            false => w.update_pool(rate, positions, min),
                        })
                    },
                )?;
            }
            Order::Status(status, at_door) => {
                let (status, at_door) = (*status, *at_door);
                let (label, signed) = match at_door {
                    true => ("door, set_status", signed),
                    false => ("pool, set_status", by_admin),
                };
                self.both(
                    (label, format!("{status}")),
                    OWNER,
                    signed,
                    |sim| match at_door {
                        true => by_pool(sim.door.try_set_status(&status)),
                        false => by_pool(sim.pool.try_set_status(&status)),
                    },
                    |w| {
                        crash_if(!signed)?;
                        done(match at_door {
                            true => w.door_set_status(status),
                            false => w.set_status(status),
                        })
                    },
                )?;
            }
            Order::GiveBack(to, to_signs) => {
                let to = *to;
                // The test can let everybody sign inside the call, or nobody but the owner.
                // With everybody, a pool that belongs to a user would obey the door.
                let to_signs = *to_signs && signed && [OWNER, DOOR].contains(&self.says.admin);
                let new = self.at[to].clone();
                if to_signs {
                    self.e.mock_all_auths_allowing_non_root_auth();
                }
                let and = if to_signs { ", who signs too" } else { "" };
                self.both(
                    ("door, give_back", format!("to {}{and}", name(to))),
                    OWNER,
                    signed,
                    |sim| by_pool(sim.door.try_give_back(&new)),
                    |w| {
                        crash_if(!signed)?;
                        done(w.give_back(to, to_signs))
                    },
                )?;
            }
            Order::Offer(to) => self.offer(*to, by_admin)?,
            Order::Accept => {
                let to = self.says.offer.map(|(to, _)| to);
                let signed = signed && to != Some(DOOR);
                self.both(
                    ("pool, accept_admin", format!("{to:?}")),
                    OWNER,
                    signed,
                    |sim| by_pool(sim.pool.try_accept_admin()),
                    |w| done(w.accept_admin(|_| signed)),
                )?;
            }
            Order::Install(to) => {
                if self.says.admin != DOOR {
                    self.offer(*to, signed)?;
                }
                self.both(
                    ("door, install", String::new()),
                    OWNER,
                    signed,
                    |sim| by_door(sim.door.try_install()),
                    |w| {
                        crash_if(!signed)?;
                        done(w.install())
                    },
                )?;
            }
        }
        Ok(())
    }

    /// The pool's admin offers the role.
    fn offer(&mut self, to: At, signed: bool) -> Check {
        let new = self.at[to].clone();
        self.both(
            ("pool, propose_admin", name(to)),
            OWNER,
            signed,
            |sim| by_pool(sim.pool.try_propose_admin(&new)),
            |w| {
                crash_if(!signed)?;
                w.propose_admin(to);
                Ok(Says::Done)
            },
        )?;
        Ok(())
    }

    /// Tells the engine what the reference has for this asset.
    fn set_policy(&self, a: usize) {
        let (pool, asset) = (&self.at[POOL], &self.at[a]);
        match self.says.policies[a] {
            Some(require_ref) => {
                let mut policy = self.policy(asset, require_ref);
                if !self.says.has_second[a] {
                    policy.refs = Vec::new(&self.e);
                }
                self.engine.set_policy(pool, asset, &policy);
            }
            None => self.engine.remove_policy(pool, asset),
        }
    }

    /// The numbers in `reference.rs`, which are those in eval/thresholds.json.
    fn policy(&self, asset: &Address, require_ref: bool) -> Policy {
        let name = Name::Stellar(asset.clone());
        let second = RefCfg {
            source: RefSource::Sep40(self.quotes[SECOND].address.clone(), name.clone()),
            max_age: MAX_AGE,
        };
        Policy {
            feed: self.quotes[FEED].address.clone(),
            feed_asset: name,
            records: RECORDS as u32,
            min_history: min_history() as u32,
            max_dev_bps: MAX_DEV_BPS as u32,
            max_age: MAX_AGE,
            refs: vec![&self.e, second],
            ref_max_dev_bps: REF_MAX_DEV_BPS as u32,
            require_ref,
            level: 2,
            min_hold_ledgers: 360,
            normal_rounds: 6,
            band_bps: 750,
        }
    }
}

/// In the counts: requests at the door after which something counted against a ceiling.
const LEFT: &str = "door: something left";

/// Always the same steps, unless PROPTEST_RNG_SEED=<n> asks for others. More of them with
/// PROPTEST_CASES=<n> and MODEL_STEPS=<n>, the most steps in a case.
#[test]
fn contracts_and_reference_agree_after_every_step() {
    // The second program has the rules of Blend's own pool, not those of its forks.
    if std::env::var_os("FIREBREAK_POOL").is_some() {
        return;
    }
    let number = |name, other| std::env::var(name).map_or(other, |n| n.parse().unwrap());
    let seed: u64 = number("PROPTEST_RNG_SEED", 1);
    let (count, steps) = (number("PROPTEST_CASES", 2), number("MODEL_STEPS", 60));
    let rounds = recorded();
    let all = RefCell::new((0, BTreeMap::<String, u64>::new()));
    let mut runner = TestRunner::new(ProptestConfig {
        cases: count as u32,
        rng_seed: RngSeed::Fixed(seed),
        ..ProptestConfig::default()
    });
    let result = runner.run(&cases(steps as usize), |case| {
        let mut sim = Sim::new(&case, &rounds);
        for step in opening(&case) {
            sim.step(&step)?;
        }
        // The start is always much the same, so it doesn't count.
        (sim.calls, sim.seen) = (0, BTreeMap::new());
        for step in &case.steps {
            sim.step(step)?;
        }
        let mut all = all.borrow_mut();
        all.0 += sim.calls;
        for (what, n) in sim.seen {
            *all.1.entry(what).or_default() += n;
        }
        Ok(())
    });
    result.unwrap_or_else(|e| panic!("seed {seed}, {count} cases: {e}"));
    let (calls, seen) = all.into_inner();
    std::println!("seed {seed}: {count} cases, {calls} calls, no difference");
    for (what, n) in &seen {
        std::println!("  {n:>8}  {what}");
    }
    let by_door = |answer: &str| -> u64 {
        let ways = ["submit", "flash_loan"].map(|way| format!("door, {way}: {answer}"));
        ways.iter().filter_map(|what| seen.get(what)).sum()
    };
    let refused = [1, 2, 3, 4, 5, 6].map(|why| by_door(&format!("refused, {why}")));
    let own = [NOT_INSTALLED, OVER_CEILING, FILL_ALONE].map(|n| by_door(&format!("fails, {n}")));
    let accepted = by_door("done");
    std::println!(
        "seed {seed}, users at the door: {accepted} accepted, refused by reason {refused:?}, \
         not installed, over the ceiling, fill not alone {own:?}"
    );
    if cfg!(feature = "worst-price") {
        let not_covered = by_door(&format!("fails, {NOT_COVERED}"));
        let covered = seen.get(LEFT).unwrap_or(&0);
        std::println!("seed {seed}, covered at the worst prices: {covered}");
        std::println!("seed {seed}, not covered at the worst prices: {not_covered}");
        assert!(calls < 100_000 || not_covered > 0);
    }
    // A long run that never met one of these shows nothing about it.
    let all = refused.iter().chain(&own).chain([&accepted]);
    assert!(calls < 100_000 || all.into_iter().all(|n| *n > 0));
}

/// The one answer in which the two differed, in a run of 400 cases: 2^120 as the price of a
/// debt, ten rounds ago. The contract said "not covered". The reference said that the call
/// breaks off, because it counted with numbers too small for that. It has been changed since,
/// the contract hasn't. The whole run is repeated in worst-price-long.yml, with seed 1.
#[cfg(feature = "worst-price")]
#[test]
fn a_debt_at_a_price_of_2_to_the_120_is_not_covered() {
    use proptest::strategy::ValueTree;
    if std::env::var_os("FIREBREAK_POOL").is_some() {
        return; // the reference knows Blend's own pool, not its forks
    }

    let rounds = recorded();
    let any = cases(1).new_tree(&mut TestRunner::deterministic()).unwrap();
    let case = Case {
        decimals: [14, 18, 9],
        without: None,
        ..any.current()
    };
    let mut sim = Sim::new(&case, &rounds);
    for step in opening(&case) {
        sim.step(&step).unwrap();
    }
    let huge = Lie {
        sources: 7,
        asset: 0,
        what: What::Huge,
        held: false,
    };
    sim.step(&Step::Prices(1, Some(huge))).unwrap();
    sim.step(&Step::Prices(10, None)).unwrap();
    let mut window = sim.says.sources[FEED].book[0].iter().take(RECORDS + 1);
    assert!(window.any(|(price, _)| *price == 1 << 120));

    let owed = [132_949_210_638_414, 38_386_250_827, 41_110_414_896_077];
    let pledged = [0, 500_687_657_856, 0];
    let p = Position {
        owed,
        pledged,
        lent: [0; ASSETS],
    };
    assert!(matches!(sim.says.covered_at_the_worst(&p), Ok(false)));

    let e = &sim.e;
    let mut p = pool::Positions {
        liabilities: Map::new(e),
        collateral: Map::new(e),
        supply: Map::new(e),
    };
    (0..).zip(owed).for_each(|(i, n)| p.liabilities.set(i, n));
    p.collateral.set(1, pledged[1]);
    let reserves = sim.pool.get_reserve_list();
    let covers = e.as_contract(&sim.door.address, || {
        let mut ranges = Map::new(e);
        for (i, asset) in (0..).zip(reserves.iter()) {
            ranges.set(i, price_range(e, &sim.pool.address, &asset).unwrap());
        }
        covered(e, &sim.pool, &reserves, &p, &ranges)
    });
    assert!(!covers);
}
