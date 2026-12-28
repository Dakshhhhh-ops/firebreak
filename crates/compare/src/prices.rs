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
/// 22 February 2026, 00:15 UTC: the first round with the false price.
const FALSE_FROM: u64 = 1_771_719_300;

/// Every recorded round of one asset on both sources.
pub struct Pair {
    pub name: &'static str,
    pub a: Vec<Tick>,
    pub b: Vec<Tick>,
}

/// One round of source A: what each source says anew for USDC, XLM and USTRY, and what is true.
#[derive(Clone)]
pub struct Moment {
    pub ledger: u32,
    pub now: u64,
    pub a: [Option<Round>; 3],
    pub b: [Option<Round>; 3],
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
    let pair = |name, column, b| Pair {
        name,
        a: series(&dex, column),
        b,
    };
    [
        pair("XLM", 7, outside(0, 2)),
        pair("USTRY", 13, series(&issuer, 0)),
        pair("EURC", 9, outside(2, 3)),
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
            truth: [ONE; 3],
            lie: false,
        };
        for asset in [XLM, USTRY] {
            let Pair { a, b, .. } = &pairs[asset - 1];
            let now = a.binary_search_by_key(&ts, |t| t.round.ts).ok();
            m.a[asset] = now.map(|i| a[i].round);
            let newest = last(b, |b| b.close <= t.close).unwrap();
            let price = last(b, |b| b.round.ts + late <= newest.ts).unwrap().price;
            m.b[asset] = (newest.ts > told[asset]).then_some(Round {
                price,
                ts: newest.ts,
            });
            m.truth[asset] = newest.price;
            told[asset] = newest.ts;
        }
        m
    };
    let until = rounds.partition_point(|t| t.round.ts <= to);
    rounds[first..until].iter().map(moment).collect()
}

/// Source A, and B too if `both`, says these prices for USTRY from 00:15 on, one a round.
fn lie(mut moments: Vec<Moment>, prices: &[i128], both: bool) -> Vec<Moment> {
    let is_first = |m: &Moment| m.a[USTRY].is_some_and(|r| r.ts == FALSE_FROM);
    let first = moments.iter().position(is_first).unwrap();
    for (m, price) in moments[first..].iter_mut().zip(prices) {
        m.a[USTRY].as_mut().unwrap().price = *price;
        if both {
            m.b[USTRY].as_mut().unwrap().price = *price;
        }
        m.lie = true;
    }
    moments
}

pub fn stories(pairs: &[Pair; 3], hash: &[u8; 32]) -> Vec<Story> {
    let story = |name: &str, asset, moments| Story {
        name: name.into(),
        asset,
        moments,
    };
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
    // 21 February, 23:00 UTC, until 03:00, 05:00 and 09:00.
    let night = |until| real(pairs, 1_771_714_800, until, 0);
    let (short, long, longest) = (1_771_729_200, 1_771_736_400, 1_771_750_800);
    let mut all = vec![
        story(
            "February, one source",
            USTRY,
            lie(night(short), &held[..2], false),
        ),
        story(
            "February, both sources",
            USTRY,
            lie(night(short), &held[..2], true),
        ),
        story(
            "February, both sources, two hours",
            USTRY,
            lie(night(long), &held, true),
        ),
        story(
            "Climb, one source",
            USTRY,
            lie(night(longest), &climb, false),
        ),
        story(
            "Climb, both sources",
            USTRY,
            lie(night(longest), &climb, true),
        ),
    ];

    // 14 to 21 December 2026.
    let week = real(pairs, 1_797_206_400, 1_797_811_199, 0);
    let silent = WARM_UP + 24 + (draw(hash, 255) % 1_900) as usize;
    let day = &week[silent - HOUR - WARM_UP..silent + 3 * HOUR];
    for (name, source) in [
        ("The pool's own source is silent", 0),
        ("The second source is silent", 1),
    ] {
        let mut moments = day.to_vec();
        for m in &mut moments[WARM_UP + HOUR..][..HOUR] {
            *[&mut m.a, &mut m.b][source] = [None; 3];
        }
        all.push(story(name, XLM, moments));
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
