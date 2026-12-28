//! The recorded prices, and the stories made from them. eval/compare/RULES.md says how each was chosen.
use crate::world::env;
use firebreak_backfill::{data, load, series, Tick};
use firebreak_core::Round;
use firebreak_fixtures::ONE;
use flate2::read::GzDecoder;
use soroban_sdk::Bytes;
use std::{fs::File, io::Read};

pub const XLM: usize = 1;
pub const USTRY: usize = 2;
/// Rounds before the people come in. The door needs some as history.
pub const WARM_UP: usize = 24;
/// Rounds in an hour.
const HOUR: usize = 12;
/// 48 hours.
const TWO_DAYS: usize = 48 * HOUR;
/// 22 February 2026, 00:15 UTC: the first round with the false price.
const FALSE_FROM: u64 = 1_771_719_300;

/// 21 February 2026, 23:00 UTC, and 22 February, 03:00.
const NIGHT: u64 = 1_771_714_800;
const EARLY: u64 = 1_771_729_200;

/// Every recorded round of one asset on source A and B, and what we have of source C, RedStone.
pub struct Pair {
    pub name: &'static str,
    pub a: Vec<Tick>,
    pub b: Vec<Tick>,
    pub c: Vec<Tick>,
    /// Seconds for which one of C's prices counts. It writes when the price moved, or after half a day.
    pub c_max_age: u64,
}

/// One round of source A: what each source says anew for USDC, XLM and USTRY, and what is true.
#[derive(Clone)]
pub struct Moment {
    pub ledger: u32,
    pub now: u64,
    pub a: [Option<Round>; 3],
    pub b: [Option<Round>; 3],
    /// Under a fresh time stamp for as long as it counts.
    pub c: [Option<Round>; 3],
    pub truth: [i128; 3],
    /// Some source says a false price.
    pub lie: bool,
}

pub struct Story {
    pub name: String,
    /// The asset it is about.
    pub asset: usize,
    /// The people come in at number [`WARM_UP`]. The story begins with the next one.
    pub moments: Vec<Moment>,
}

/// One column of data/reference-cex.csv.gz: round, seconds until the network had it, XLM, EURC.
fn exchanges(column: usize) -> Vec<Tick> {
    let mut text = String::new();
    GzDecoder::new(File::open(data("reference-cex.csv.gz")).unwrap())
        .read_to_string(&mut text)
        .unwrap();
    let tick = |line: &str| {
        let f: Vec<&str> = line.split(',').collect();
        let ts = f[0].parse().unwrap();
        Tick {
            ledger: 0, // not in the file, and nothing asks for it
            close: ts + f[1].parse::<u64>().unwrap(),
            round: Round {
                price: f[column].parse().unwrap(),
                ts,
            },
        }
    };
    text.lines().map(tick).collect()
}

/// Rows of asset, ledger, time and price at 8 decimals, from eval/second-sources.
fn redstone(asset: &str) -> Vec<Tick> {
    let path = data("../../../eval/second-sources/redstone.csv.gz");
    let mut text = String::new();
    GzDecoder::new(File::open(path).unwrap())
        .read_to_string(&mut text)
        .unwrap();
    let rows = text.lines().map(|line| line.split(',').collect::<Vec<_>>());
    rows.filter(|f| f[0] == asset)
        .map(|f| written(f[1], f[2], f[3]))
        .collect()
}

fn written(ledger: &str, ts: &str, price: &str) -> Tick {
    let ts = ts.parse().unwrap();
    Tick {
        ledger: ledger.parse().unwrap(),
        close: ts,
        round: Round {
            price: price.parse::<i128>().unwrap() * 1_000_000,
            ts,
        },
    }
}

/// What RedStone wrote for USTRY in February. It wrote the issuer's own number, once or twice a day.
/// We have no record from 23 February to 20 December, so there we take the issuer's price every 12 hours.
fn redstone_ustry(issuer: &[Tick]) -> Vec<Tick> {
    let path = data("../../../eval/second-sources/redstone-ustry.csv");
    let text = std::fs::read_to_string(path).unwrap();
    let rows = text.lines().map(|line| line.split(',').collect::<Vec<_>>());
    let mut all: Vec<_> = rows.map(|f| written(f[0], f[1], f[2])).collect();
    let after = all[1].round.ts;
    let half_days = issuer.chunk_by(|x, y| x.round.ts / 43_200 == y.round.ts / 43_200);
    all.truncate(2);
    all.extend(half_days.map(|day| day[0]).filter(|t| t.round.ts > after));
    all
}

/// XLM, USTRY and EURC over all 13 months.
pub fn recorded() -> [Pair; 3] {
    let mut dex = load(&data("calibration.csv.gz"));
    dex.extend(load(&data("holdout.csv.gz")));
    let early = load(&data("fixed-external-early.csv.gz"));
    let outside = |before: usize, after: usize| {
        let after = exchanges(after);
        let mut all = series(&early, before);
        all.retain(|t| t.round.ts < after[0].round.ts);
        all.extend(after);
        all
    };
    let issuer = load(&data("etherfuse-issuer-feed.csv.gz"));
    let issuer = series(&issuer, 0);
    let pair = |name, column, b, c, c_max_age| Pair {
        name,
        a: series(&dex, column),
        b,
        c,
        c_max_age,
    };
    let ustry = redstone_ustry(&issuer);
    [
        pair("XLM", 7, outside(0, 2), redstone("XLM"), 1_800),
        pair("USTRY", 13, issuer, ustry, 90_000),
        pair("EURC", 9, outside(2, 3), redstone("EURC"), 46_800),
    ]
}

/// The last round for which `past` holds. The rounds are in order.
pub fn last(ticks: &[Tick], past: impl Fn(&Tick) -> bool) -> Option<Round> {
    let n = ticks.partition_point(past);
    Some(ticks[..n].last()?.round)
}

/// The first four bytes of SHA-256(hash, tag) as a number.
pub fn draw(hash: &[u8; 32], tag: u8) -> u32 {
    let e = env();
    let mut data = Bytes::from_array(&e, hash);
    data.push_back(tag);
    let d = e.crypto().sha256(&data).to_array();
    u32::from_be_bytes([d[0], d[1], d[2], d[3]])
}

/// The recorded rounds of source A from [`WARM_UP`] rounds before `from` until `to`, and what B had
/// said by then. B's prices are `late` seconds old, under a fresh time stamp.
fn real(pairs: &[Pair; 3], from: u64, to: u64, late: u64) -> Vec<Moment> {
    let rounds = &pairs[0].a;
    let first = rounds.partition_point(|t| t.round.ts < from) - WARM_UP;
    let mut told = [0; 3];
    let moment = |t: &Tick| {
        let ts = t.round.ts;
        let one = Some(Round { price: ONE, ts });
        let mut m = Moment {
            ledger: t.ledger,
            now: t.close,
            a: [one; 3],
            b: [one; 3],
            c: [one; 3],
            truth: [ONE; 3],
            lie: false,
        };
        for asset in [XLM, USTRY] {
            let Pair {
                a, b, c, c_max_age, ..
            } = &pairs[asset - 1];
            let now = a.binary_search_by_key(&ts, |t| t.round.ts).ok();
            m.a[asset] = now.map(|i| a[i].round);
            let newest = last(b, |b| b.close <= t.close).unwrap();
            let price = last(b, |b| b.round.ts + late <= newest.ts).unwrap().price;
            m.b[asset] = (newest.ts > told[asset]).then_some(Round {
                price,
                ts: newest.ts,
            });
            let third = last(c, |c| c.ledger <= t.ledger).filter(|c| c.ts + c_max_age >= t.close);
            m.c[asset] = third.map(|c| Round { price: c.price, ts });
            m.truth[asset] = newest.price;
            told[asset] = newest.ts;
        }
        m
    };
    let until = rounds.partition_point(|t| t.round.ts <= to);
    rounds[first..until].iter().map(moment).collect()
}

/// These sources say these prices for USTRY from 00:15 on, one a round.
fn lie(mut moments: Vec<Moment>, prices: &[i128], wrong: &[usize]) -> Vec<Moment> {
    let is_first = |m: &Moment| m.a[USTRY].is_some_and(|r| r.ts == FALSE_FROM);
    let first = moments.iter().position(is_first).unwrap();
    for (m, price) in moments[first..].iter_mut().zip(prices) {
        let sources = [&mut m.a, &mut m.b, &mut m.c];
        for (i, source) in sources.into_iter().enumerate() {
            if wrong.contains(&i) {
                source[USTRY].as_mut().unwrap().price = *price;
            }
        }
        m.lie = true;
    }
    moments
}

fn story(name: &str, asset: usize, moments: Vec<Moment>) -> Story {
    Story {
        name: name.into(),
        asset,
        moments,
    }
}

/// 14 to 21 December 2026.
fn week(pairs: &[Pair; 3]) -> Vec<Moment> {
    real(pairs, 1_797_206_400, 1_797_811_199, 0)
}

/// An hour of the week, and then so many rounds, in the first of which this source says nothing.
fn silent(
    week: &[Moment],
    hash: &[u8; 32],
    source: usize,
    gone: usize,
    rounds: usize,
) -> Vec<Moment> {
    let from = WARM_UP + 24 + (draw(hash, 255) % 1_900) as usize;
    let mut moments = week[from - HOUR - WARM_UP..from + rounds].to_vec();
    for m in &mut moments[WARM_UP + HOUR..][..gone] {
        *[&mut m.a, &mut m.b][source] = [None; 3];
    }
    moments
}

pub fn stories(pairs: &[Pair; 3], hash: &[u8; 32]) -> Vec<Story> {
    let ustry = &pairs[USTRY - 1].a;
    let mut price = last(ustry, |t| t.round.ts < FALSE_FROM).unwrap().price;
    let fake = last(ustry, |t| t.round.ts <= FALSE_FROM).unwrap().price;
    let held = [fake; 2 * HOUR];
    let mut climb = Vec::new();
    while price < fake {
        price = (price * 11 / 10).min(fake);
        climb.push(price);
    }
    assert_eq!(climb.len(), 49);
    climb.extend(held);
    // Until 03:00, 05:00 and 09:00.
    let night = |until| real(pairs, NIGHT, until, 0);
    let (short, long, longest) = (EARLY, 1_771_736_400, 1_771_750_800);
    let mut all = vec![
        story(
            "February, one source",
            USTRY,
            lie(night(short), &held[..2], &[0]),
        ),
        story(
            "February, both sources",
            USTRY,
            lie(night(short), &held[..2], &[0, 1]),
        ),
        story(
            "February, both sources, two hours",
            USTRY,
            lie(night(long), &held, &[0, 1]),
        ),
        story(
            "Climb, one source",
            USTRY,
            lie(night(longest), &climb, &[0]),
        ),
        story(
            "Climb, both sources",
            USTRY,
            lie(night(longest), &climb, &[0, 1]),
        ),
    ];

    let week = week(pairs);
    for (name, source) in [
        ("The pool's own source is silent", 0),
        ("The second source is silent", 1),
    ] {
        all.push(story(
            name,
            XLM,
            silent(&week, hash, source, HOUR, 3 * HOUR),
        ));
    }

    // 30 May, 03:55 UTC, and 22 August, 05:05 UTC.
    for (name, from, to) in [
        ("The deepest fall", 1_780_113_300, 1_780_196_400),
        ("The fastest fall", 1_787_375_100, 1_787_389_200),
    ] {
        for minutes in [0, 10, 20, 30] {
            let late = match minutes {
                0 => "B on time".into(),
                n => format!("B {n} minutes late"),
            };
            let moments = real(pairs, from, to, 60 * minutes);
            all.push(story(&format!("{name}, {late}"), XLM, moments));
        }
    }
    all.push(story("Quiet week", XLM, week));
    all
}

/// The stories that came with the third source (eval/compare/RULES-THREE.md).
pub fn stories_for_three(pairs: &[Pair; 3], hash: &[u8; 32]) -> Vec<Story> {
    let ustry = &pairs[USTRY - 1].a;
    let right = last(ustry, |t| t.round.ts < FALSE_FROM).unwrap().price;
    let fake = last(ustry, |t| t.round.ts <= FALSE_FROM).unwrap().price;
    // That night A really was wrong, so here it repeats its last right price.
    let night = lie(real(pairs, NIGHT, EARLY, 0), &[right; 2], &[0]);
    let week = week(pairs);
    let ends = |source| silent(&week, hash, source, TWO_DAYS, TWO_DAYS);
    vec![
        story(
            "February, the two other sources",
            USTRY,
            lie(night, &[fake; 2], &[1, 2]),
        ),
        story("The pool's own source ends for good", XLM, ends(0)),
        story("The second source ends for good", XLM, ends(1)),
        // 4 December, 01:15 UTC, to 5 December, 01:00.
        story(
            "The deepest fall since 10 November",
            XLM,
            real(pairs, 1_796_346_900, 1_796_432_400, 0),
        ),
    ]
}
