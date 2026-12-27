//! Three equal Blend pools in the same stories: plain, with a guarded price feed, and with our door.
//! The rules, written before the first run: eval/compare/RULES.md. The answer: docs/WHY-NOT-A-FEED.md.
//! All people in here are simulated.
pub mod prices;
pub mod world;

use firebreak_backfill::frozen_policy;
use firebreak_core::{decide, math::deviation_bps, DecideCfg, Reason, RefPrice, Round};
use prices::{last, recorded, stories, Pair, Story};
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    sync::atomic::{AtomicUsize, Ordering},
};
use world::{cost, env, run, Design, GAP_BPS, MAX_AGE};

/// The hash of Stellar's main-network ledger 66,222,800, which RULES.md named before it closed.
pub const SEED: &str = "0000000000000000000000000000000000000000000000000000000000000000";

pub const PLAIN: Design = Design {
    name: "plain",
    guarded: false,
    door: None,
};
pub const GUARDED: Design = Design {
    name: "guarded feed",
    guarded: true,
    door: None,
};
pub const DOOR: Design = Design {
    name: "door",
    guarded: false,
    door: Some(false),
};
pub const DESIGNS: [Design; 5] = [
    PLAIN,
    GUARDED,
    DOOR,
    Design {
        name: "door, second source decides",
        guarded: false,
        door: Some(true),
    },
    Design {
        name: "guarded feed and door",
        guarded: true,
        door: Some(false),
    },
];

pub fn seed() -> [u8; 32] {
    let byte = |i: usize| u8::from_str_radix(&SEED[2 * i..2 * i + 2], 16).unwrap();
    std::array::from_fn(byte)
}

/// Every story in every design, and the 13 months without a pool.
pub fn everything() -> Value {
    let pairs = recorded();
    let stories = stories(&pairs, &seed());
    let jobs: Vec<(&Story, &Design)> = stories
        .iter()
        .flat_map(|s| DESIGNS.iter().map(move |d| (s, d)))
        .collect();
    // From the back: the quiet week takes longest.
    let left = AtomicUsize::new(jobs.len());
    let take = || left.fetch_update(Ordering::SeqCst, Ordering::SeqCst, |n| n.checked_sub(1));
    let work = || {
        let mut done = Vec::new();
        while let Ok(n) = take() {
            let (story, design) = jobs[n - 1];
            done.push((n, run(design, story, &seed())));
            eprintln!("{}, {}", story.name, design.name);
        }
        done
    };
    let threads = std::thread::available_parallelism().map_or(4, |n| n.get());
    let mut runs: Vec<(usize, Value)> = std::thread::scope(|s| {
        let workers: Vec<_> = (0..threads).map(|_| s.spawn(work)).collect();
        workers
            .into_iter()
            .flat_map(|w| w.join().unwrap())
            .collect()
    });
    runs.sort_by_key(|r| r.0);
    json!({
        "seed": { "ledger": 66_222_800, "hash": SEED },
        "door_source_sha256": sha256(include_bytes!("../../../contracts/firebreak-door/src/lib.rs")),
        "runs": runs.into_iter().map(|r| r.1).collect::<Vec<_>>(),
        "thirteen_months": pairs.iter().map(thirteen_months).collect::<Vec<_>>(),
    })
}

/// The same loan in every design, on the first evening of the quiet week.
pub fn costs() -> Value {
    let stories = stories(&recorded(), &seed());
    let quiet = stories.last().unwrap();
    DESIGNS.iter().map(|d| cost(d, quiet, &seed())).collect()
}

fn sha256(bytes: &[u8]) -> String {
    let e = env();
    let bytes = soroban_sdk::Bytes::from_slice(&e, bytes);
    let hash = e.crypto().sha256(&bytes).to_array();
    hash.map(|b| format!("{b:02x}")).concat()
}

#[derive(Default)]
struct Refusals {
    minutes: u32,
    times: u32,
    longest: u32,
    now: u32,
    why: BTreeMap<&'static str, u32>,
}

impl Refusals {
    fn add(&mut self, why: Option<&'static str>) {
        let Some(why) = why else {
            self.now = 0;
            return;
        };
        self.times += (self.now == 0) as u32;
        self.now += 5;
        self.longest = self.longest.max(self.now);
        self.minutes += 5;
        *self.why.entry(why).or_default() += 5;
    }
}

/// No pool, only the rules: looks at one asset every five minutes, a minute after each round was
/// due, and counts the minutes in which each design would have refused its price.
fn thirteen_months(Pair { name, a, b }: &Pair) -> Value {
    let guarded = |now: u64, a: Round, b: Round| {
        let old = |r: Round| r.ts + MAX_AGE < now;
        let apart = deviation_bps(a.price, b.price).is_none_or(|gap| gap > GAP_BPS);
        match (old(a), old(b), apart) {
            (true, _, _) => Some("no fresh price from the first source"),
            (_, true, _) => Some("no fresh price from the second source"),
            (_, _, true) => Some("the two sources disagree"),
            _ => None,
        }
    };
    let frozen = frozen_policy().cfg;
    let door = |now: u64, window: &[Round], b: Round, require_ref: bool| {
        let cfg = DecideCfg {
            ref_max_dev_bps: GAP_BPS,
            require_ref,
            ..frozen
        };
        let second = RefPrice {
            price: b.price,
            ts: b.ts,
            max_age: MAX_AGE,
        };
        let v = decide(now, window, &[second], &cfg);
        match v.reason {
            Reason::Deviation | Reason::RefDivergence => Some("abnormal"),
            Reason::Ok if v.refs_used == 0 => Some("no fresh price from the second source"),
            Reason::Ok => None,
            _ => Some("too little history, or an old price"),
        }
    };
    let mut refusals: [Refusals; 3] = Default::default();
    let from = a[20].round.ts.max(b[1].round.ts);
    let until = a.last().unwrap().round.ts;
    let mut looks = 0;
    for now in (from..=until).step_by(300).map(|ts| ts + 60) {
        let known = a.partition_point(|t| t.close <= now);
        let window: Vec<Round> = a[known - 20..known].iter().rev().map(|t| t.round).collect();
        let second = last(b, |t| t.close <= now).unwrap();
        looks += 1;
        refusals[0].add(guarded(now, window[0], second));
        refusals[1].add(door(now, &window, second, false));
        refusals[2].add(door(now, &window, second, true));
    }
    let names = ["guarded feed", "door", "door, second source decides"];
    let designs = names.iter().zip(&refusals).map(|(name, r)| {
        json!({ "design": name, "refused_minutes": r.minutes, "times": r.times, "longest_minutes": r.longest, "why_in_minutes": r.why })
    });
    json!({ "asset": name, "minutes": 5 * looks, "from": from, "until": until, "designs": designs.collect::<Vec<_>>() })
}

#[cfg(test)]
mod test {
    use super::*;
    use firebreak_fixtures::{ONE, REPAY, SUPPLY_COLLATERAL, UNIT, WITHDRAW_COLLATERAL};
    use guarded_feed::{Asset, GuardedFeedClient};
    use prices::{USTRY, WARM_UP};
    use soroban_sdk::testutils::Ledger as _;
    use thin_market_oracle::Asset as Name;
    use world::{World, ALL, FILL_LIQUIDATION, NO_CODE, USDC};

    fn february() -> Story {
        stories(&recorded(), &seed()).remove(0)
    }

    /// The pool in the first round with the false price. With `sell`, the liquidation of
    /// `under[0]` began one round earlier.
    fn at_the_false_price(design: &Design, sell: bool) -> World {
        let story = february();
        let (mut w, _) = World::new(design, &story, &seed());
        let false_from = story.moments.iter().position(|m| m.lie).unwrap();
        for (i, m) in story.moments[..=false_from]
            .iter()
            .enumerate()
            .skip(WARM_UP + 1)
        {
            w.publish(m);
            if sell && i + 1 == false_from {
                w.sell(&w.under[0], USDC, USTRY, 100).unwrap();
            }
        }
        w
    }

    /// What Blend's own code does for somebody whose price is missing. It is less than "nothing
    /// works": whatever ends without debt, or only brings something, still goes through.
    #[test]
    fn what_a_pool_without_a_price_refuses() {
        let w = at_the_false_price(&GUARDED, false);
        let answers: BTreeMap<_, _> = w.ask().into_iter().collect();
        let refused = [
            "borrow",
            "take collateral out",
            "save a loan by adding as much again",
            "save a loan by paying half",
            "end a right liquidation for free",
            "liquidate",
        ];
        for (question, answer) in &answers {
            let expected = if refused.contains(question) {
                Err(NO_CODE)
            } else {
                Ok(())
            };
            assert_eq!(*answer, expected, "{question}");
        }
        assert_eq!(answers.len(), 13);
    }

    #[test]
    fn without_a_price_only_somebody_who_keeps_no_debt_can_finish_a_liquidation() {
        let w = at_the_false_price(&GUARDED, true);
        let (usdc, ustry) = (&w.tokens[USDC], &w.tokens[USTRY]);
        let fill = (FILL_LIQUIDATION, &w.under[0], 100);
        let keep = [fill, (SUPPLY_COLLATERAL, usdc, 5_000 * UNIT)];
        assert_eq!(w.could(&w.liquidator, &keep), Err(NO_CODE));
        let pay = [fill, (REPAY, usdc, ALL), (WITHDRAW_COLLATERAL, ustry, ALL)];
        assert_eq!(w.could(&w.liquidator, &pay), Ok(()));
    }

    #[test]
    fn the_guarded_feed_answers_only_if_both_are_fresh_and_agree() {
        let (w, _) = World::new(&GUARDED, &february(), &seed());
        let feed = GuardedFeedClient::new(&w.e, &w.pool.get_config().oracle);
        let ustry = &w.tokens[USTRY];
        let price = || Some(feed.lastprice(&Asset::Stellar(ustry.clone()))?.price);
        let mut now = w.e.ledger().timestamp();
        let mut say = |a: i128, b: i128| {
            now += 300;
            w.e.ledger().with_mut(|l| l.timestamp = now);
            for (source, price) in w.sources.iter().zip([a, b]) {
                if price > 0 {
                    source.set_price(&Name::Stellar(ustry.clone()), &price, &now);
                }
            }
        };
        say(ONE, ONE);
        assert_eq!(price(), Some(ONE));
        say(ONE * 1_069 / 1_000, ONE);
        assert_eq!(price(), Some(ONE * 1_069 / 1_000));
        say(ONE * 1_070 / 1_000, ONE);
        assert_eq!(price(), None);
        say(ONE, ONE);
        for silent in [[0, ONE], [ONE, 0]] {
            say(ONE, ONE);
            let [a, b] = silent;
            say(a, b);
            say(a, b);
            assert_eq!(price(), Some(ONE)); // ten minutes old is still fresh
            say(a, b);
            assert_eq!(price(), None);
        }
        assert!(feed
            .lastprice(&Asset::Stellar(w.pool.address.clone()))
            .is_none());
    }

    /// February's real prices. The issuer's right price would have stopped a guarded feed too.
    #[test]
    fn with_one_false_source_both_designs_stop_the_loans() {
        let story = february();
        let loans = |design| run(design, &story, &seed())["loans_at_a_false_price"]["usd"].clone();
        assert!(loans(&PLAIN).as_f64().unwrap() > 10_871_338.0);
        assert_eq!(loans(&GUARDED), 0.0);
        assert_eq!(loans(&DOOR), 0.0);
    }
}
