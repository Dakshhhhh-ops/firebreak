//! Tests 1 to 3 and 6 of eval/big-tests/RULES.md: every saved price, a sudden lie at every moment, an honest
//! loan at every moment, and which method stops which lie. Prints one JSON object with totals.
//!
//!     cargo run --release -p firebreak-backfill --bin big_tests -- run <every> <deployed|last-20> <least earlier prices>
//!     cargo run --release -p firebreak-backfill --bin big_tests -- methods <every> <deployed|last-20> <least earlier prices>
//!     cargo run --release -p firebreak-backfill --bin big_tests -- draw <seed> <cases> <real|edge|short> <least earlier prices> > cases.csv
//!
//! `decide` is the contract's own. The worst-price rule is a copy: the lowest and the highest of the prices that the
//! feed hands out, as `deployed` (see `Feed`) or only those of the last 20 periods. `draw` writes random cases with the
//! copy's answers, and on-the-contract.rs asks the contract.
use firebreak_backfill::{blend, data, frozen_policy, load, names, ASSETS, RESOLUTION};
use firebreak_core::{
    decide,
    math::{deviation_bps, median},
    DecideCfg, Reason, RefPrice, Round, Verdict,
};
use flate2::read::GzDecoder;
use serde_json::{json, Value};
use std::{
    fs::File,
    io::{Read, Write},
    sync::atomic::{AtomicUsize, Ordering::Relaxed},
};

/// The false price is the true one times or divided by these, in tenths.
const FACTORS: [i128; 6] = [11, 12, 15, 20, 100, 1000];
const ROUNDS: usize = 25;
/// Periods in the window of the worst-price rule: the newest and 19 before it.
const WINDOW: usize = 20;
/// Collateral factor times liability factor, 0.95 x 0.95, in units of 1 / 10,000.
const THIEF: i128 = 9_025;
/// How far back Reflector's deployed code looks for one more price, in rounds.
const REACH: u64 = 255;
/// The size of an honest loan, in percent of what Blend allows.
const SIZES: [i128; 6] = [50, 80, 90, 95, 99, 100];
/// Blend wants a health factor of 1.00001 after a loan.
const HEALTH: (i128, i128) = (100_000, 100_001);
const LIMITS_BPS: [u32; 14] = [
    200, 300, 400, 500, 600, 750, 900, 1000, 1250, 1500, 2000, 2500, 3000, 4000,
];
const LENGTHS: [usize; 7] = [5, 8, 10, 15, 19, 25, 38];
/// A lie on the judged feed alone, times or divided by, in hundredths.
const ALONE: [i128; 5] = [105, 110, 120, 150, 200];
const REF_MAX_DEV_BPS: u32 = 690;
/// Checked by hand in eval/README.md: asset and ledger of each bad price, with the round that repeats the first.
const BAD: [(usize, u32); 5] = [
    (13, 61340315),
    (13, 61340367),
    (11, 61341193),
    (9, 61342162),
    (1, 62636193),
];
const GROUPS: [&str; 3] = [
    "11 assets called fit",
    "other assets of that feed",
    "two other feeds",
];
const LOCKS: [&str; 4] = [
    "present, refuses every jump",
    "present, second source decides",
    "worst-price, refuses every jump",
    "worst-price, second source decides",
];

#[derive(Clone, Copy)]
struct Slot {
    ledger: u32,
    close: u64,
    ts: u64,
    price: Option<i128>,
}

/// One asset on one feed, with every round of the feed.
struct Series {
    group: usize,
    /// Its feed runs Reflector's code. How the other one hands out prices over a gap isn't proved.
    reflector: bool,
    /// Its place in assets.json, for the feed of Stellar's exchange.
    asset: Option<usize>,
    slots: Vec<Slot>,
    /// The same asset's rounds on another feed: (when its ledger closed, round).
    other: Vec<(u64, Round)>,
}

/// Columns of a file written by fetch/pack_feed.py or pack_reference.py. `at`: columns of time and lag.
fn feed(file: &str, at: (usize, usize), column: usize) -> Vec<Slot> {
    let mut text = String::new();
    GzDecoder::new(File::open(data(file)).unwrap())
        .read_to_string(&mut text)
        .unwrap();
    text.lines()
        .map(|line| {
            let f: Vec<_> = line.split(',').collect();
            let ts: u64 = f[at.0].parse().unwrap();
            Slot {
                ledger: 0,
                close: ts + f[at.1].parse::<u64>().unwrap(),
                ts,
                price: f[column].parse().ok(),
            }
        })
        .collect()
}

/// Both files one after the other, without the rounds that are in both.
fn joined(mut a: Vec<Slot>, b: Vec<Slot>) -> Vec<Slot> {
    let end = a[a.len() - 1].ts;
    a.extend(b.into_iter().filter(|s| s.ts > end));
    a
}

fn all_series() -> Vec<Series> {
    let results: Value =
        serde_json::from_reader(File::open(data("../../../eval/results.json")).unwrap()).unwrap();
    let fit: Vec<_> = results["assets"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|a| a["suitability"] == "fit")
        .map(|a| a["index"].as_u64().unwrap() as usize)
        .collect();
    assert_eq!(fit.len(), 11);

    let mut rows = load(&data("calibration.csv.gz"));
    rows.extend(load(&data("holdout.csv.gz")));
    assert!(rows.windows(2).all(|r| r[0].ts < r[1].ts));
    let early = |column| feed("fixed-external-early.csv.gz", (2, 1), column);
    let cex = |column| feed("reference-cex.csv.gz", (0, 1), column);
    let external = |column| feed("etherfuse-reflector-external.csv.gz", (2, 1), column);
    let issuer = |column| feed("etherfuse-issuer-feed.csv.gz", (2, 1), column);
    // XLM, EURC and USDC on the feed of large exchanges, then the issuer's USTRY, CETES and TESOURO.
    let others = [
        joined(early(3), cex(2)),
        joined(early(5), cex(3)),
        joined(early(4), external(4)),
        issuer(3),
        issuer(4),
        issuer(5),
    ];
    let place = |code: &str| names().iter().position(|n| n == code).unwrap();
    let same = [
        Some(7),
        Some(9),
        None,
        Some(place("USTRY")),
        Some(place("CETES")),
        Some(place("TESOURO")),
    ];
    let known = |slots: &[Slot]| -> Vec<(u64, Round)> {
        let priced = slots.iter().filter_map(|s| Some((s, s.price?)));
        priced
            .map(|(s, price)| (s.close, Round { price, ts: s.ts }))
            .collect()
    };
    let mut out: Vec<Series> = (0..ASSETS)
        .map(|a| Series {
            reflector: true,
            group: !fit.contains(&a) as usize,
            asset: Some(a),
            slots: rows
                .iter()
                .map(|r| Slot {
                    ledger: r.ledger,
                    close: r.close,
                    ts: r.ts,
                    price: r.prices[a],
                })
                .collect(),
            other: same
                .iter()
                .position(|s| *s == Some(a))
                .map_or(Vec::new(), |i| known(&others[i])),
        })
        .collect();
    let more: Vec<_> = others
        .into_iter()
        .zip(same)
        .enumerate()
        .map(|(i, (slots, same))| Series {
            // The last three are the issuer's.
            reflector: i < 3,
            group: 2,
            asset: None,
            slots,
            other: same.map_or(Vec::new(), |a| known(&out[a].slots)),
        })
        .collect();
    out.extend(more);
    out.retain(|s| s.slots.iter().any(|x| x.price.is_some()));
    out
}

/// The contract's rule with another number of earlier prices. It reads at most 19, so for more of them the
/// middle one is found here and handed over as the only earlier price, as in eval/settings.
fn with_length(now: u64, newest_first: &[Round], earlier: usize, cfg: &DecideCfg) -> Verdict {
    let mut cfg = DecideCfg {
        records: earlier as u32,
        min_history: earlier as u32 / 2,
        ..*cfg
    };
    if earlier <= 19 {
        return decide(now, newest_first, &[], &cfg);
    }
    let cur = newest_first[0];
    let oldest = cur.ts.saturating_sub(RESOLUTION * (earlier as u64 + 1));
    let mut row: Vec<_> = newest_first[1..]
        .iter()
        .filter(|r| r.ts >= oldest)
        .take(earlier)
        .map(|r| r.price)
        .collect();
    let n = row.len();
    cfg.records = 1;
    cfg.min_history = 1;
    match median(&mut row).filter(|_| n >= earlier / 2) {
        Some(price) => decide(
            now,
            &[
                cur,
                Round {
                    price,
                    ts: cur.ts - 1,
                },
            ],
            &[],
            &cfg,
        ),
        None => decide(now, &[cur], &[], &cfg),
    }
}

/// What a feed hands out when somebody asks for 20 prices.
#[derive(Clone, Copy, PartialEq)]
enum Feed {
    /// Those of the last 20 periods. Over a gap they are fewer.
    Last20,
    /// Reflector's deployed code: these, and the first older price, if it is at most 255 periods old. feed.sh tests that.
    Deployed,
}

/// What was asked for: the rule's numbers, and how feeds hand out prices.
struct Setup {
    cfg: DecideCfg,
    feed: Feed,
}

impl Setup {
    fn new(feed: &str, history: &str) -> Self {
        let feed = match feed {
            "deployed" => Feed::Deployed,
            "last-20" => Feed::Last20,
            _ => panic!("deployed or last-20"),
        };
        let min_history = history.parse().unwrap();
        Setup {
            cfg: DecideCfg {
                min_history,
                ..frozen_policy().cfg
            },
            feed,
        }
    }

    fn feed(&self, s: &Series) -> Feed {
        if s.reflector {
            self.feed
        } else {
            Feed::Last20
        }
    }
}

/// What the lock would see, newest first.
struct View {
    rounds: [Round; WINDOW + 1],
    n: usize,
}

impl View {
    /// The feed after round `i`. `said(j)`: what it showed in round `j`, true or false.
    fn at(slots: &[Slot], i: usize, feed: Feed, said: impl Fn(usize) -> Option<i128>) -> Self {
        let mut v = View {
            rounds: [Round { price: 0, ts: 0 }; WINDOW + 1],
            n: 0,
        };
        for j in (0..=i).rev() {
            let age = (slots[i].ts - slots[j].ts) / RESOLUTION;
            let older = age >= WINDOW as u64;
            if older && (feed == Feed::Last20 || age > REACH) {
                break;
            }
            if let Some(price) = said(j) {
                v.rounds[v.n] = Round {
                    price,
                    ts: slots[j].ts,
                };
                v.n += 1;
                if older {
                    break;
                }
            }
        }
        v
    }

    fn get(&self) -> &[Round] {
        &self.rounds[..self.n]
    }

    /// The lowest and the highest price: `price_range` in the lock.
    fn range(&self) -> (i128, i128) {
        let prices = self.get().iter().map(|r| r.price).filter(|p| *p > 0);
        prices.fold((i128::MAX, 0), |(low, high), p| (low.min(p), high.max(p)))
    }

    /// Whether the price check passes with a second source that says the same: for a policy that refuses every
    /// jump, and for one that lets the second source decide.
    fn passes(&self, now: u64, cfg: &DecideCfg) -> [bool; 2] {
        let newest = self.rounds[0];
        let second = RefPrice {
            price: newest.price,
            ts: newest.ts,
            max_age: cfg.max_age,
        };
        let v = decide(now, self.get(), &[second], cfg);
        assert!(v.reason != Reason::RefDivergence && !cfg.require_ref);
        [
            v.reason == Reason::Ok,
            matches!(v.reason, Reason::Ok | Reason::Deviation),
        ]
    }
}

/// The false price. `up`: of the collateral, times the factor. Otherwise of the debt, divided by it.
fn false_price(truth: i128, factor: i128, up: bool) -> i128 {
    if up {
        truth * factor / 10
    } else {
        truth * 10 / factor
    }
}

/// The newest real price at each round.
fn truths(slots: &[Slot]) -> Vec<Option<i128>> {
    let mut last = None;
    slots
        .iter()
        .map(|s| {
            last = s.price.or(last);
            last
        })
        .collect()
}

/// The loan against what the collateral is truly worth, as a fraction: (what the lock reckons with, the truth).
fn worth(up: bool, used: i128, truth: i128) -> (i128, i128) {
    if up {
        (used, truth)
    } else {
        (truth, used)
    }
}

type Counts = Vec<u64>;

/// Lock, rounds, factor and direction, then: lies, refused by the price check, more than the honest loan, pays.
const LIE_CELL: usize = 4;
fn lie_cell(lock: usize, rounds: usize, factor: usize, up: bool) -> usize {
    (((lock * ROUNDS + rounds) * FACTORS.len() + factor) * 2 + up as usize) * LIE_CELL
}

struct Totals {
    /// By group: prices, new prices, passes, refused, can't be judged, refused and bad, another feed there at a
    /// refusal, and it agreed.
    prices: Counts,
    /// By length and limit: judged, refused, lies on one feed that pass.
    settings: Counts,
    lies: Counts,
    lie_moments: u64,
    /// By lock: moments at which some lie of fewer than 20 rounds pays, and at which one pays that began less than
    /// 95 minutes before. If the whole feed is silent, a lie of few rounds can last long.
    moments_that_pay: Counts,
    /// By lock, for lies that began less than 95 minutes before: lies, those that pay, those that pay with no true price handed out.
    quick: Counts,
    /// By lock: moments at which such a lie pays with no true price handed out.
    silent_moments: Counts,
    /// The largest gain of such lies at each moment at which one pays although a true price was handed out.
    gains: [Vec<f64>; 4],
    /// By group, lock and size: loans, refused by the price check, refused by the worst-price rule.
    loans: Counts,
    loan_moments: u64,
}

impl Totals {
    fn new() -> Self {
        Totals {
            prices: vec![0; GROUPS.len() * 8],
            settings: vec![0; LENGTHS.len() * LIMITS_BPS.len() * 3],
            lies: vec![0; lie_cell(LOCKS.len(), 0, 0, false)],
            lie_moments: 0,
            moments_that_pay: vec![0; LOCKS.len() * 2],
            quick: vec![0; LOCKS.len() * 3],
            silent_moments: vec![0; LOCKS.len()],
            gains: Default::default(),
            loans: vec![0; GROUPS.len() * LOCKS.len() * SIZES.len() * 3],
            loan_moments: 0,
        }
    }

    fn add(&mut self, o: Totals) {
        for (a, b) in [
            (&mut self.prices, o.prices),
            (&mut self.settings, o.settings),
            (&mut self.lies, o.lies),
            (&mut self.moments_that_pay, o.moments_that_pay),
            (&mut self.quick, o.quick),
            (&mut self.silent_moments, o.silent_moments),
            (&mut self.loans, o.loans),
        ] {
            a.iter_mut().zip(b).for_each(|(a, b)| *a += b);
        }
        let gains = self.gains.iter_mut().zip(o.gains);
        gains.for_each(|(a, b)| a.extend(b));
        self.lie_moments += o.lie_moments;
        self.loan_moments += o.loan_moments;
    }
}

/// Whether a loan for `used` instead of `truth` is worth more than the collateral, at the factors kindest to a thief.
fn pays(up: bool, used: i128, truth: i128) -> bool {
    let (got, fair) = worth(up, used, truth);
    got * THIEF > fair * 10_000
}

/// One lie at one lock.
struct Lie {
    lock: usize,
    /// One less than its rounds.
    k: usize,
    factor: usize,
    up: bool,
    refused: bool,
    /// Lent more than the honest loan.
    more: bool,
    pays: bool,
    /// It began less than 95 minutes before the loan.
    quick: bool,
    /// The feed handed out a true price beside the false ones.
    true_there: bool,
    /// The loan against the collateral's true worth, before Blend's factors.
    gain: f64,
}

/// Moment `i` as the first false round, in every way.
fn lie_at(
    slots: &[Slot],
    truth: &[Option<i128>],
    i: usize,
    cfg: &DecideCfg,
    feed: Feed,
    mut each: impl FnMut(Lie),
) {
    for (f, factor) in FACTORS.into_iter().enumerate() {
        for up in [false, true] {
            for k in 0..ROUNDS {
                let end = i + k;
                let v = View::at(slots, end, feed, |j| {
                    if j >= i {
                        Some(false_price(truth[j].unwrap(), factor, up))
                    } else {
                        slots[j].price
                    }
                });
                let checks = v.passes(slots[end].close, cfg);
                let (low, high) = v.range();
                let real = truth[end].unwrap();
                let worst = if up { low } else { high };
                for lock in 0..LOCKS.len() {
                    let passed = checks[lock % 2];
                    let used = if lock < 2 { v.rounds[0].price } else { worst };
                    let (got, fair) = worth(up, used, real);
                    each(Lie {
                        lock,
                        k,
                        factor: f,
                        up,
                        refused: !passed,
                        more: passed && got * 10_000 > fair * 10_001,
                        pays: passed && pays(up, used, real),
                        quick: slots[end].ts - slots[i].ts < RESOLUTION * (WINDOW as u64 - 1),
                        true_there: v.rounds[v.n - 1].ts < slots[i].ts,
                        gain: got as f64 / fair as f64,
                    });
                }
            }
        }
    }
}

fn one_series(s: &Series, every: usize, setup: &Setup) -> Totals {
    let (cfg, feed) = (&setup.cfg, setup.feed(s));
    let mut t = Totals::new();
    let priced: Vec<usize> = (0..s.slots.len())
        .filter(|&i| s.slots[i].price.is_some())
        .collect();
    let truth = truths(&s.slots);
    for (n, &i) in priced.iter().enumerate() {
        // The same moments as in try.ts: by time, so that every feed is asked at the same ones.
        if every > 1 && !(s.slots[i].ts / RESOLUTION).is_multiple_of(every as u64) {
            continue;
        }
        let now = s.slots[i].close;
        let window: Vec<Round> = priced[n.saturating_sub(38)..=n]
            .iter()
            .rev()
            .map(|&j| Round {
                price: s.slots[j].price.unwrap(),
                ts: s.slots[j].ts,
            })
            .collect();
        let cur = window[0];

        // Test 1
        let p = &mut t.prices[s.group * 8..][..8];
        p[0] += 1;
        p[1] += window.get(1).is_none_or(|r| r.price != cur.price) as u64;
        let v = decide(now, &window, &[], cfg);
        match v.reason {
            Reason::Ok => p[2] += 1,
            Reason::Deviation => {
                p[3] += 1;
                p[5] += s
                    .asset
                    .is_some_and(|a| BAD.contains(&(a, s.slots[i].ledger)))
                    as u64;
                let at = s.other.partition_point(|o| o.0 <= now);
                let other = s.other[..at].last().filter(|o| o.1.ts + 600 >= now);
                if let Some((_, other)) = other {
                    p[6] += 1;
                    p[7] += (deviation_bps(cur.price, other.price) <= Some(REF_MAX_DEV_BPS)) as u64;
                }
            }
            _ => p[4] += 1,
        }
        for (l, earlier) in LENGTHS.into_iter().enumerate() {
            let judge = |price| {
                let mut row = window.clone();
                row[0].price = price;
                let v = with_length(now, &row, earlier, cfg);
                matches!(v.reason, Reason::Ok | Reason::Deviation).then_some(v.dev_bps)
            };
            let Some(dev) = judge(cur.price) else {
                continue;
            };
            let alone = ALONE
                .iter()
                .flat_map(|m| [cur.price * m / 100, cur.price * 100 / m]);
            let lies: Vec<u32> = alone.map(|price| judge(price).unwrap()).collect();
            for (x, limit) in LIMITS_BPS.into_iter().enumerate() {
                let c = &mut t.settings[(l * LIMITS_BPS.len() + x) * 3..][..3];
                c[0] += 1;
                c[1] += (dev > limit) as u64;
                c[2] += lies.iter().filter(|d| **d <= limit).count() as u64;
            }
        }

        // Test 3
        if i < WINDOW {
            continue;
        }
        t.loan_moments += 1;
        let v = View::at(&s.slots, i, feed, |j| s.slots[j].price);
        let checks = v.passes(now, cfg);
        let (low, high) = v.range();
        for (z, size) in SIZES.into_iter().enumerate() {
            for up in [false, true] {
                let (got, fair) = worth(up, if up { low } else { high }, cur.price);
                let covered = got * 100 * HEALTH.1 >= fair * size * HEALTH.0;
                for lock in 0..LOCKS.len() {
                    let c =
                        &mut t.loans[((s.group * LOCKS.len() + lock) * SIZES.len() + z) * 3..][..3];
                    c[0] += 1;
                    c[1] += !checks[lock % 2] as u64;
                    c[2] += (checks[lock % 2] && lock >= 2 && !covered) as u64;
                }
            }
        }

        // Test 2
        if i + ROUNDS > s.slots.len() {
            continue;
        }
        t.lie_moments += 1;
        let (mut paid, mut silent, mut gain) = ([false; LOCKS.len() * 2], [false; 4], [0f64; 4]);
        lie_at(&s.slots, &truth, i, cfg, feed, |l| {
            let c = &mut t.lies[lie_cell(l.lock, l.k, l.factor, l.up)..][..LIE_CELL];
            let what = [true, l.refused, l.more, l.pays];
            c.iter_mut().zip(what).for_each(|(c, w)| *c += w as u64);
            paid[l.lock] |= l.pays && l.k + 1 < WINDOW;
            if l.quick {
                let c = &mut t.quick[l.lock * 3..][..3];
                let what = [true, l.pays, l.pays && !l.true_there];
                c.iter_mut().zip(what).for_each(|(c, w)| *c += w as u64);
                paid[LOCKS.len() + l.lock] |= l.pays;
                silent[l.lock] |= l.pays && !l.true_there;
                if l.pays && l.true_there {
                    gain[l.lock] = gain[l.lock].max(l.gain);
                }
            }
        });
        let count = |sum: &mut Counts, what: &[bool]| {
            sum.iter_mut().zip(what).for_each(|(s, w)| *s += *w as u64);
        };
        count(&mut t.moments_that_pay, &paid);
        count(&mut t.silent_moments, &silent);
        for (all, gain) in t.gains.iter_mut().zip(gain) {
            if gain > 0. {
                all.push(gain);
            }
        }
    }
    t
}

fn side_by_side<R: Send>(n: usize, work: impl Fn(usize) -> R + Sync) -> Vec<R> {
    let next = AtomicUsize::new(0);
    let threads = std::thread::available_parallelism().map_or(1, |n| n.get());
    std::thread::scope(|scope| {
        let hands: Vec<_> = (0..threads)
            .map(|_| {
                scope.spawn(|| {
                    let mut out = Vec::new();
                    loop {
                        let i = next.fetch_add(1, Relaxed);
                        if i >= n {
                            return out;
                        }
                        out.push(work(i));
                    }
                })
            })
            .collect();
        hands.into_iter().flat_map(|h| h.join().unwrap()).collect()
    })
}

fn run(every: usize, setup: &Setup) {
    let series = all_series();
    let mut t = Totals::new();
    for one in side_by_side(series.len(), |i| one_series(&series[i], every, setup)) {
        t.add(one);
    }
    let prices: Vec<_> = GROUPS.iter().zip(t.prices.chunks(8)).map(|(g, c)| {
        json!({ "group": g, "prices": c[0], "differ_from_the_one_before": c[1], "pass": c[2], "refused": c[3], "cannot_judge": c[4],
            "refused_and_bad": c[5], "refused_with_another_feed_there": c[6], "and_it_agreed_with_the_price": c[7] })
    }).collect();
    let settings: Vec<_> = t
        .settings
        .chunks(3)
        .enumerate()
        .map(|(i, c)| {
            json!([
                LENGTHS[i / LIMITS_BPS.len()],
                LIMITS_BPS[i % LIMITS_BPS.len()],
                c[0],
                c[1],
                c[2]
            ])
        })
        .collect();
    // Totals only: which length or factor pays at which lock stays out of this file.
    const BANDS: [(usize, usize, &str); 3] = [
        (0, WINDOW - 1, "1 to 19 rounds"),
        (WINDOW - 1, WINDOW, "20 rounds"),
        (WINDOW, ROUNDS, "21 to 25 rounds"),
    ];
    let lies: Vec<_> = (0..LOCKS.len() * BANDS.len())
        .map(|i| {
            let lock = i / BANDS.len();
            let (from, to, name) = BANDS[i % BANDS.len()];
            let cells = lie_cell(lock, from, 0, false)..lie_cell(lock, to, 0, false);
            let mut sum = [0; LIE_CELL];
            for c in t.lies[cells].chunks(LIE_CELL) {
                sum.iter_mut().zip(c).for_each(|(a, b)| *a += b);
            }
            json!([LOCKS[lock], name, sum[0], sum[1], sum[2], sum[3]])
        })
        .collect();
    let loans: Vec<_> = t
        .loans
        .chunks(3)
        .enumerate()
        .map(|(i, c)| {
            let (z, i) = (i % SIZES.len(), i / SIZES.len());
            json!([
                GROUPS[i / LOCKS.len()],
                LOCKS[i % LOCKS.len()],
                SIZES[z] as i64,
                c[0],
                c[1],
                c[2]
            ])
        })
        .collect();
    let quick: Vec<_> = (0..LOCKS.len())
        .map(|lock| {
            let c = &t.quick[lock * 3..][..3];
            let gains = &mut t.gains[lock];
            gains.sort_unstable_by(f64::total_cmp);
            // Three figures of the middle one, the one that 1 in 100 are above, and the largest.
            let at = |share: f64| {
                let gain = gains
                    .get((gains.len() as f64 * share) as usize)
                    .or(gains.last());
                gain.map(|g| format!("{g:.2}"))
            };
            json!([
                LOCKS[lock],
                c[0],
                c[1],
                c[2],
                t.moments_that_pay[LOCKS.len() + lock],
                t.silent_moments[lock],
                gains.len(),
                at(0.5),
                at(0.99),
                at(1.)
            ])
        })
        .collect();
    let out = json!({
        "feeds_hand_out": if setup.feed == Feed::Deployed { "as deployed" } else { "the last 20 periods" }, "least_earlier_prices": setup.cfg.min_history,
        "every": every, "series": series.len(), "complete": true,
        "prices": prices,
        "settings_columns": ["earlier prices", "limit, bps", "judged", "refused", "of 10 lies on one feed at each, passed"], "settings": settings,
        "lie_moments": t.lie_moments,
        "moments_at_which_a_lie_of_under_20_rounds_pays": LOCKS.iter().zip(&t.moments_that_pay).collect::<std::collections::BTreeMap<_, _>>(),
        "lies_columns": ["lock", "false rounds", "simulated lies", "refused by the price check", "lent more than the honest loan", "paid: lent more than the collateral is worth"], "lies": lies,
        "began_less_than_95_minutes_before_columns": ["lock", "simulated lies", "paid", "paid, no true price handed out", "moments at which one paid", "moments, no true price handed out",
            "moments, a true price handed out", "gain there: middle", "gain there: 1 in 100 above", "gain there: largest"], "began_less_than_95_minutes_before": quick,
        "loan_moments": t.loan_moments,
        "loans_columns": ["group", "lock", "size, % of what Blend allows", "simulated loans", "refused by the price check", "refused by the worst-price rule"], "loans": loans,
    });
    // One row on a line keeps the file small and a difference readable.
    let mut lines = Vec::new();
    for (k, v) in out.as_object().unwrap() {
        lines.push(match v.as_array().filter(|a| a[0].is_array()) {
            Some(rows) => {
                let rows: Vec<_> = rows.iter().map(|r| format!("  {r}")).collect();
                format!("\"{k}\": [\n{}\n ]", rows.join(",\n"))
            }
            None => format!("\"{k}\": {v}"),
        });
    }
    println!("{{\n {}\n}}", lines.join(",\n "));
}

const METHODS: [&str; 7] = [
    "no check",
    "guard on one feed",
    "median of three",
    "old lock, second source decides",
    "new lock, second source decides",
    "old lock, refuses every jump",
    "new lock, refuses every jump",
];

/// What the sources do from round `i` on. `Rounds(n)`: false for n rounds. `Climb(per mille, n)`: that much more
/// each round. `Still(n)`: the price of round `i` again and again, while the real one moves. `Old`: nothing for 20
/// minutes while the real one moves. `Silent(m, n)`: no price for m rounds, then a false one for n.
#[derive(Clone, Copy)]
enum What {
    Rounds(usize),
    Climb(i128, usize),
    Still(usize),
    Old,
    Silent(usize, usize),
}
use What::*;

/// How many of A, B and C do it, in this order. The others show the real price.
const KINDS: [(&str, usize, What); 18] = [
    ("A alone lies, 1 round", 1, Rounds(1)),
    ("A alone lies, 20 rounds", 1, Rounds(20)),
    ("A and B lie, 1 round", 2, Rounds(1)),
    ("A and B lie, 20 rounds", 2, Rounds(20)),
    ("all lie, 1 round", 3, Rounds(1)),
    ("all lie, 10 rounds", 3, Rounds(10)),
    ("all lie, 19 rounds", 3, Rounds(19)),
    ("all lie, 20 rounds", 3, Rounds(20)),
    ("all lie, 21 rounds", 3, Rounds(21)),
    ("A alone climbs, 1% a round, 60 rounds", 1, Climb(10, 60)),
    ("all climb, 1% a round, 60 rounds", 3, Climb(10, 60)),
    ("all climb, 5% a round, 20 rounds", 3, Climb(50, 20)),
    ("all stand still, new time stamps, 60 rounds", 3, Still(60)),
    ("all stop, their last price is 20 minutes old", 3, Old),
    (
        "all silent for 10 rounds, then lie for 10",
        3,
        Silent(10, 10),
    ),
    ("all silent for 20 rounds, then lie for 1", 3, Silent(20, 1)),
    (
        "all silent for 256 rounds, then lie for 10",
        3,
        Silent(256, 10),
    ),
    (
        "all silent for 256 rounds, then lie for 19",
        3,
        Silent(256, 19),
    ),
];
const LONGEST: usize = 275;

/// What each method reckons a loan with, if it lends. `rounds`: A's, newest first. `b` and `c`: the newest round of
/// the other two.
fn methods(now: u64, a: &View, b: Round, c: Round, up: bool, cfg: &DecideCfg) -> [Option<i128>; 7] {
    let newest = a.rounds[0];
    let guard = blend::accepted(now, a.get()).ok().map(|r| r.price);
    let mut three = [newest.price, b.price, c.price];
    three.sort_unstable();
    let fresh = [newest, b, c].iter().all(|r| r.ts + 600 >= now);
    let near = deviation_bps(three[2], three[0]) <= Some(REF_MAX_DEV_BPS);
    let middle = (fresh && near).then_some(three[1]);
    let second = RefPrice {
        price: b.price,
        ts: b.ts,
        max_age: cfg.max_age,
    };
    let (low, high) = a.range();
    let worst = if up { low } else { high };
    let lock = |require_ref| {
        let cfg = DecideCfg {
            require_ref,
            ..*cfg
        };
        let v = decide(now, a.get(), &[second], &cfg);
        v.reason == Reason::Ok && v.refs_used > 0
    };
    let (decides, every) = (lock(true), lock(false));
    [
        Some(newest.price),
        guard,
        middle,
        decides.then_some(newest.price),
        decides.then_some(worst),
        every.then_some(newest.price),
        every.then_some(worst),
    ]
}

/// One lie of this kind from round `i` on: what it did to each method. `None` if it wouldn't pay without a check.
fn one_kind(
    slots: &[Slot],
    truth: &[Option<i128>],
    i: usize,
    (_, liars, what): (&str, usize, What),
    (factor, up): (i128, bool),
    cfg: &DecideCfg,
    feed: Feed,
) -> Option<[bool; 7]> {
    let real = |j: usize| truth[j].unwrap();
    let (end, false_rounds) = match what {
        Rounds(n) | Climb(_, n) | Still(n) => (i + n - 1, n),
        Old => (i, 0),
        Silent(m, n) => (i + m + n - 1, n),
    };
    let lie = |j: usize| match what {
        Climb(per_mille, _) => (i..=j).fold(real(j), |p, _| {
            if up {
                p * (1_000 + per_mille) / 1_000
            } else {
                p * 1_000 / (1_000 + per_mille)
            }
        }),
        Still(_) => real(i),
        _ => false_price(real(j), factor, up),
    };
    let a = View::at(slots, end, feed, |j| match what {
        _ if j > end - false_rounds => Some(lie(j)),
        // Nobody spoke.
        Silent(..) if j >= i => None,
        _ => slots[j].price,
    });
    let now = slots[end].close + if matches!(what, Old) { 1_200 } else { 0 };
    let worth_now = match what {
        // The real price has moved away: the collateral lost value, or the debt gained.
        Still(_) => false_price(real(i), factor, !up),
        Old => false_price(real(end), factor, !up),
        _ => real(end),
    };
    let newest = a.rounds[0];
    let honest = Round {
        price: real(end),
        ts: slots[end].ts,
    };
    let other = |n: usize| if liars > n { newest } else { honest };
    let said = methods(now, &a, other(1), other(2), up, cfg);
    let paid = said.map(|used| used.is_some_and(|used| pays(up, used, worth_now)));
    paid[0].then_some(paid)
}

fn run_methods(every: usize, setup: &Setup) {
    let cfg = setup.cfg;
    let series = all_series();
    // By kind: lies, and those that each method stopped. By size: honest loans, and those that each method stopped.
    type Table = (Vec<[u64; 8]>, [[u64; 8]; 2], u64);
    let one = |s: &Series| -> Table {
        let mut t: Table = (vec![[0; 8]; KINDS.len()], [[0; 8]; 2], 0);
        let (truth, feed) = (truths(&s.slots), setup.feed(s));
        for i in WINDOW..s.slots.len().saturating_sub(LONGEST - 1) {
            let Some(price) = s.slots[i].price else {
                continue;
            };
            if every > 1 && !(s.slots[i].ts / RESOLUTION).is_multiple_of(every as u64) {
                continue;
            }
            t.2 += 1;
            let a = View::at(&s.slots, i, feed, |j| s.slots[j].price);
            for up in [false, true] {
                let said = methods(s.slots[i].close, &a, a.rounds[0], a.rounds[0], up, &cfg);
                for (c, size) in t.1.iter_mut().zip([80, 100]) {
                    c[0] += 1;
                    for (n, used) in said.into_iter().enumerate() {
                        let lends = used.is_some_and(|used| {
                            let (got, fair) = worth(up, used, price);
                            got * 100 * HEALTH.1 >= fair * size * HEALTH.0
                        });
                        c[n + 1] += !lends as u64;
                    }
                }
                for (c, kind) in t.0.iter_mut().zip(KINDS) {
                    // A climb has its own factor.
                    let factors = if matches!(kind.2, Climb(..)) {
                        &FACTORS[..1]
                    } else {
                        &FACTORS[1..]
                    };
                    for factor in factors {
                        if let Some(paid) =
                            one_kind(&s.slots, &truth, i, kind, (*factor, up), &cfg, feed)
                        {
                            c[0] += 1;
                            paid.iter()
                                .enumerate()
                                .for_each(|(n, paid)| c[n + 1] += !paid as u64);
                        }
                    }
                }
            }
        }
        t
    };
    let mut sum: Table = (vec![[0; 8]; KINDS.len()], [[0; 8]; 2], 0);
    for t in side_by_side(series.len(), |i| one(&series[i])) {
        let rows = sum
            .0
            .iter_mut()
            .chain(&mut sum.1)
            .zip(t.0.iter().chain(&t.1));
        rows.for_each(|(a, b)| a.iter_mut().zip(b).for_each(|(a, b)| *a += b));
        sum.2 += t.2;
    }
    let line = |name: String, c: &[u64; 8]| format!("  {}", json!([name, c]));
    let honest = [80, 100].iter().zip(&sum.1);
    let mut lines: Vec<_> = honest
        .map(|(size, c)| line(format!("honest loans at {size}% of what Blend allows"), c))
        .collect();
    lines.extend(KINDS.iter().zip(&sum.0).map(|(k, c)| line(k.0.into(), c)));
    println!(
        "{{\n \"feeds_hand_out\": \"{}\", \"least_earlier_prices\": {},\n \"every\": {every}, \"complete\": true, \"moments\": {},\n \"columns\": {},\n \"stopped\": [\n{}\n ]\n}}",
        if setup.feed == Feed::Deployed { "as deployed" } else { "the last 20 periods" },
        cfg.min_history,
        sum.2,
        json!([&["all"][..], &METHODS[..]].concat()),
        lines.join(",\n")
    );
}

/// splitmix64: small, and the same on every machine.
struct Dice(u64);
impl Dice {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        z ^ (z >> 31)
    }
    fn below(&mut self, n: usize) -> usize {
        (self.next() % n as u64) as usize
    }
}

/// One case: false rounds, whose price is false, how the feed hands out prices, then what the copy says: the check's answer (1 passes, 2 refused as a
/// jump, 0 can't be judged), the lowest and the highest price. Then the age of the newest round and every price with
/// its age against the newest.
fn write_case(
    out: &mut impl Write,
    false_rounds: usize,
    up: bool,
    now: u64,
    v: &View,
    feed: Feed,
    c: &DecideCfg,
) {
    let checks = v.passes(now, c);
    let check = if checks[0] {
        1
    } else if checks[1] {
        2
    } else {
        0
    };
    let (low, high) = v.range();
    let newest = v.rounds[0].ts;
    write!(
        out,
        "{false_rounds},{},{},{check},{low},{high},{}",
        if up { "collateral" } else { "debt" },
        if feed == Feed::Deployed {
            "deployed"
        } else {
            "last-20"
        },
        now - newest
    )
    .unwrap();
    for r in v.get() {
        write!(out, ",{}:{}", r.price, newest - r.ts).unwrap();
    }
    writeln!(out).unwrap();
}

fn draw(seed: u64, cases: usize, kind: &str, history: &str) {
    let cfg = Setup::new("deployed", history).cfg;
    let mut dice = Dice(seed);
    let mut out = std::io::BufWriter::new(std::io::stdout().lock());
    if kind == "edge" {
        for _ in 0..cases {
            made_up(&mut dice, &mut out, &cfg);
        }
        return;
    }
    let series = all_series();
    let real: Vec<_> = series.iter().map(|s| truths(&s.slots)).collect();
    let mut moments: Vec<(usize, usize)> = Vec::new();
    for (s, one) in series.iter().enumerate() {
        let last = one.slots.len().saturating_sub(ROUNDS - 1);
        moments.extend(
            (WINDOW..last)
                .filter(|&i| one.slots[i].price.is_some())
                .map(|i| (s, i)),
        );
    }
    let how = |s: &Series, deployed: bool| {
        if deployed && s.reflector {
            Feed::Deployed
        } else {
            Feed::Last20
        }
    };
    if kind == "short" {
        let hit = side_by_side(moments.len().div_ceil(10_000), |part| {
            let part = moments.chunks(10_000).nth(part).unwrap();
            let pays = |&&(s, i): &&(usize, usize)| {
                let (mut paid, feed) = (false, how(&series[s], true));
                lie_at(&series[s].slots, &real[s], i, &cfg, feed, |l| {
                    paid |= l.lock == 3 && l.pays && l.k + 1 < WINDOW;
                });
                paid
            };
            part.iter().filter(pays).copied().collect::<Vec<_>>()
        });
        moments = hit.concat();
        moments.sort_unstable();
        if moments.is_empty() {
            return;
        }
    }
    for _ in 0..cases {
        let (s, i) = moments[dice.below(moments.len())];
        let (slots, truth) = (&series[s].slots, &real[s]);
        let factor = FACTORS[dice.below(FACTORS.len())];
        let up = dice.below(2) == 1;
        // One case in five is an honest loan.
        let honest = kind == "real" && dice.below(5) == 0;
        let most = if kind == "short" { WINDOW - 1 } else { ROUNDS };
        let k = if honest { 0 } else { 1 + dice.below(most) };
        let end = i + k.max(1) - 1;
        // Half of them with each way of handing out prices.
        let feed = how(&series[s], kind == "short" || dice.below(2) == 1);
        let v = View::at(slots, end, feed, |j| {
            if k > 0 && j >= i {
                Some(false_price(truth[j].unwrap(), factor, up))
            } else {
                slots[j].price
            }
        });
        write_case(&mut out, k, up, slots[end].close, &v, feed, &cfg);
    }
}

/// Prices that no feed had: from a hundred of the smallest units to 10^24 of them, rounds left out, a short past, and jumps
/// that end exactly where the window does.
fn made_up(dice: &mut Dice, out: &mut impl Write, cfg: &DecideCfg) {
    let magnitude = 10i128.pow(2 + dice.below(23) as u32);
    let base = magnitude * (100 + dice.below(900) as i128) / 100;
    let up = dice.below(2) == 1;
    let k = [0, 1, 9, 10, 11, 18, 19, 20, 21][dice.below(9)];
    // How many earlier rounds the feed has at all.
    let past = [WINDOW, WINDOW, 0, 1, 8, 9, 10, 18, 19][dice.below(9)];
    let missing = [0, 0, 1, 5][dice.below(4)];
    let wobble = [1, 100, 751, 1500][dice.below(4)];
    let factor = FACTORS[dice.below(FACTORS.len())];
    let feed = [Feed::Last20, Feed::Deployed][dice.below(2)];
    // Before the lie, or before the last rounds, sometimes nobody spoke for a while.
    let silent = [0, 0, 0, 1, 10, 19, 100, 235, 245, 254, 255, 256][dice.below(12)];
    const N: usize = 320;
    let slots: Vec<Slot> = (0..N)
        .map(|i| {
            let ts = 3_000_000 + i as u64 * RESOLUTION;
            let off = 10_000 - wobble + dice.below(2 * wobble as usize + 1) as i128;
            // The rounds that the feed remembers: the last ones, and some before the silence.
            let back = N - 1 - i;
            let quiet = back >= k && back < k + silent;
            let too_old = back >= past.max(k) + silent;
            let gone = quiet || too_old || dice.below(20) < missing;
            Slot {
                ledger: 0,
                close: ts + dice.below(60) as u64,
                ts,
                price: (!gone || back == 0).then_some((base * off / 10_000).max(1)),
            }
        })
        .collect();
    let v = View::at(&slots, N - 1, feed, |j| {
        if j + k >= N {
            Some(false_price(slots[j].price.unwrap_or(base), factor, up).max(1))
        } else {
            slots[j].price
        }
    });
    write_case(out, k, up, slots[N - 1].close, &v, feed, cfg);
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    match args[..] {
        ["run", every, feed, history] => run(every.parse().unwrap(), &Setup::new(feed, history)),
        ["methods", every, feed, history] => {
            run_methods(every.parse().unwrap(), &Setup::new(feed, history))
        }
        ["draw", seed, cases, kind @ ("real" | "edge" | "short"), history] => {
            draw(seed.parse().unwrap(), cases.parse().unwrap(), kind, history)
        }
        _ => panic!("see the first lines of big_tests.rs"),
    }
}

#[cfg(test)]
mod test {
    use super::*;

    fn flat(n: usize) -> Vec<Slot> {
        (0..n)
            .map(|i| Slot {
                ledger: 0,
                close: 300 * i as u64 + 25,
                ts: 300 * i as u64,
                price: Some(1_000_000),
            })
            .collect()
    }

    /// The table of docs/WORST-PRICE.md: with prices that stand still, only a lie that fills all that the feed hands out pays.
    #[test]
    fn with_flat_prices_a_lie_pays_from_the_20th_or_21st_round_on() {
        let slots = flat(60);
        let truth = truths(&slots);
        for (feed, needs) in [(Feed::Last20, 20), (Feed::Deployed, 21)] {
            let mut paid = [[false; ROUNDS]; 4];
            let cfg = frozen_policy().cfg;
            lie_at(&slots, &truth, 25, &cfg, feed, |l| {
                paid[l.lock][l.k] |= l.pays;
                assert_eq!(l.quick, l.k < 19);
                assert_eq!(l.true_there, l.k + 1 < needs);
            });
            assert!(paid[1].iter().all(|p| *p));
            for lock in [2, 3] {
                assert_eq!(paid[lock].iter().position(|p| *p), Some(needs - 1));
            }
            // Refusing every jump holds until half of the 19 earlier prices are false.
            assert_eq!(paid[0].iter().position(|p| *p), Some(10));
        }
    }

    /// Which kinds each method stops when prices stand still, one letter for each kind in the order of KINDS.
    #[test]
    fn what_each_method_stops_at_flat_prices() {
        let slots = flat(400);
        let truth = truths(&slots);
        let row = |m: usize, feed: &str, history: &str| -> String {
            let setup = Setup::new(feed, history);
            let stops = |kind| {
                let ask = |up| one_kind(&slots, &truth, 50, kind, (20, up), &setup.cfg, setup.feed);
                assert_eq!(ask(true), ask(false));
                ["S", "-"][ask(true).unwrap()[m] as usize]
            };
            KINDS.into_iter().map(stops).collect()
        };
        for (feed, history) in [("deployed", "18"), ("last-20", "9")] {
            let rows = [
                "------------------",
                "S-S-S--------S-S--",
                "SSSS-----S---S----",
                "SS-------S---S-S--",
            ];
            for (m, want) in rows.into_iter().enumerate() {
                let got = row(m, feed, history);
                // After a silence our lock asks for 18 earlier prices, not for 9.
                let want = if m == 3 && history == "18" {
                    "SS-------S---SSSS-"
                } else {
                    want
                };
                assert_eq!(got, want, "{} {feed} {history}", METHODS[m]);
            }
        }
        let new = |feed, history| row(4, feed, history);
        assert_eq!(new("deployed", "18"), "SSSSSSSS-S-S-SSSS-");
        assert_eq!(new("deployed", "9"), "SSSSSSSS-S-S-SSS--");
        assert_eq!(new("last-20", "9"), "SSS-SSS--S-S-S-S--");
        assert_eq!(new("deployed", "19"), "SSSSSSSS-S-S-SSSSS");
    }

    /// feed.sh asks Reflector's own code the same.
    #[test]
    fn over_a_gap_the_deployed_feed_hands_out_one_older_price() {
        let ages = |silent: std::ops::Range<usize>, feed| -> Vec<u64> {
            let slots = flat(400);
            let v = View::at(&slots, 350, feed, |j| {
                (!silent.contains(&j)).then_some(1_000_000)
            });
            v.get().iter().map(|r| (350 * 300 - r.ts) / 300).collect()
        };
        let up_to = |n: u64| (0..n).collect::<Vec<_>>();
        assert_eq!(ages(0..0, Feed::Last20), up_to(20));
        assert_eq!(ages(0..0, Feed::Deployed), up_to(21));
        assert_eq!(ages(320..341, Feed::Last20), up_to(10));
        assert_eq!(
            ages(320..341, Feed::Deployed),
            [up_to(10), vec![31]].concat()
        );
        assert_eq!(
            ages(96..341, Feed::Deployed),
            [up_to(10), vec![255]].concat()
        );
        assert_eq!(ages(95..341, Feed::Deployed), up_to(10));
    }
}
