//! Three equal Blend pools in the same stories: plain, with a guarded price feed, and with our door.
//! The rules, written before the first run: eval/compare/RULES.md, and RULES-THREE.md for a feed of
//! three sources. The answer: docs/WHY-NOT-A-FEED.md.
//! All people in here are simulated.
pub mod past;
pub mod prices;
pub mod world;

use firebreak_backfill::frozen_policy;
use firebreak_core::{decide, math::deviation_bps, DecideCfg, Reason, RefPrice, Round};
use prices::{last, recorded, stories, stories_for_three, Pair, Story};
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    sync::{
        atomic::{AtomicUsize, Ordering},
        LazyLock,
    },
};
use world::{cost, env, run, Design, GAP_BPS, MAX_AGE};

/// The hash of Stellar's main-network ledger 66,222,800, which RULES.md named before it closed.
pub const SEED: &str = "c508573ab429861cbdc0abcac2bd53503cdb447836c1cddb8ce7befc8f255ab9";

pub const PLAIN: Design = Design {
    name: "plain",
    feed: 0,
    door: None,
    seconds: 0,
    judges_the_feed: false,
};
pub const GUARDED: Design = Design {
    name: "guarded feed",
    feed: 2,
    door: None,
    seconds: 0,
    judges_the_feed: false,
};
pub const DOOR: Design = Design {
    name: "door",
    feed: 0,
    door: Some(false),
    seconds: 1,
    judges_the_feed: false,
};
pub const DESIGNS: [Design; 5] = [
    PLAIN,
    GUARDED,
    DOOR,
    Design {
        name: "door, second source decides",
        feed: 0,
        door: Some(true),
        seconds: 1,
        judges_the_feed: false,
    },
    Design {
        name: "guarded feed and door",
        feed: 2,
        door: Some(false),
        seconds: 1,
        judges_the_feed: false,
    },
];
/// The same two ideas with a third source.
pub const MAJORITY: Design = Design {
    name: "majority feed",
    feed: 3,
    door: None,
    seconds: 0,
    judges_the_feed: false,
};
pub const THREE: [Design; 3] = [
    MAJORITY,
    Design {
        name: "door, two second sources",
        feed: 0,
        door: Some(false),
        seconds: 2,
        judges_the_feed: false,
    },
    Design {
        name: "majority feed and door",
        feed: 3,
        door: Some(false),
        seconds: 2,
        judges_the_feed: false,
    },
];
/// Added after the first results were seen (eval/compare/RULES-PAST.md).
pub const JUDGES_THE_FEED: Design = Design {
    name: "majority feed, and the door judges the feed",
    judges_the_feed: true,
    ..THREE[2]
};
/// Since then RedStone writes a price for XLM every ten minutes or sooner. 10 November 2026, 00:00 UTC.
const FRESH_SINCE: u64 = 1_794_268_800;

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
    json!({
        "seed": { "ledger": 66_222_800, "hash": SEED },
        "door_source_sha256": sha256(include_bytes!("../../../contracts/firebreak-door/src/lib.rs")),
        "runs": runs(&jobs),
        "thirteen_months": pairs.iter().map(thirteen_months).collect::<Vec<_>>(),
    })
}

/// The three designs with a third source, in every story for which a third price is on record, and
/// all designs in the four stories that came with it.
pub fn with_three_sources() -> Value {
    let pairs = recorded();
    let known = stories(&pairs, &seed());
    let new = stories_for_three(&pairs, &seed());
    let known = known.iter().filter(|s| !s.name.contains("fall"));
    let all = |s| DESIGNS.iter().chain(&THREE).map(move |d| (s, d));
    let jobs: Vec<(&Story, &Design)> = new
        .iter()
        .flat_map(all)
        .chain(known.flat_map(|s| THREE.iter().map(move |d| (s, d))))
        .collect();
    json!({
        "seed": { "ledger": 66_222_800, "hash": SEED },
        "door_source_sha256": sha256(include_bytes!("../../../contracts/firebreak-door/src/lib.rs")),
        "runs": runs(&jobs),
        "since_10_november": Vec::from([&pairs[0], &pairs[2]].map(since_november)),
    })
}

/// That pool in all twelve stories of the test with three sources.
pub fn where_the_door_judges_the_feed() -> Value {
    let pairs = recorded();
    let mut stories = stories(&pairs, &seed());
    stories.retain(|s| !s.name.contains("fall"));
    stories.extend(stories_for_three(&pairs, &seed()));
    let jobs: Vec<(&Story, &Design)> = stories.iter().map(|s| (s, &JUDGES_THE_FEED)).collect();
    json!({
        "seed": { "ledger": 66_222_800, "hash": SEED },
        "door_source_sha256": sha256(include_bytes!("../../../contracts/firebreak-door/src/lib.rs")),
        "runs": runs(&jobs),
    })
}

fn runs(jobs: &[(&Story, &Design)]) -> Vec<Value> {
    // From the back: the quiet week takes longest.
    let left = AtomicUsize::new(jobs.len());
    let take = || left.try_update(Ordering::SeqCst, Ordering::SeqCst, |n| n.checked_sub(1));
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
    runs.into_iter().map(|r| r.1).collect()
}

/// The same loan in every design, on the first evening of the quiet week.
pub fn costs() -> Value {
    let stories = stories(&recorded(), &seed());
    let quiet = stories.last().unwrap();
    let all = DESIGNS.iter().chain(&THREE);
    all.map(|d| cost(d, quiet, &seed())).collect()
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
fn thirteen_months(Pair { name, a, b, .. }: &Pair) -> Value {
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
        let second = [(second, MAX_AGE)];
        refusals[1].add(door(now, &window, &second, false));
        refusals[2].add(door(now, &window, &second, true));
    }
    let names = ["guarded feed", "door", "door, second source decides"];
    json!({ "asset": name, "minutes": 5 * looks, "from": from, "until": until, "designs": listed(&names, &refusals) })
}

fn listed(names: &[&str], refusals: &[Refusals]) -> Vec<Value> {
    let design = |(name, r): (&&str, &Refusals)| json!({ "design": name, "refused_minutes": r.minutes, "times": r.times, "longest_minutes": r.longest, "why_in_minutes": r.why });
    names.iter().zip(refusals).map(design).collect()
}

/// Read once: the file is opened and parsed each time.
static FROZEN: LazyLock<DecideCfg> = LazyLock::new(|| frozen_policy().cfg);

/// Why the door would refuse, with these second prices, each with the seconds for which it counts.
fn door(
    now: u64,
    window: &[Round],
    seconds: &[(Round, u64)],
    strict: bool,
) -> Option<&'static str> {
    let cfg = DecideCfg {
        ref_max_dev_bps: GAP_BPS,
        require_ref: strict,
        ..*FROZEN
    };
    let price = |&(Round { price, ts }, max_age): &(Round, u64)| RefPrice { price, ts, max_age };
    let seconds: Vec<RefPrice> = seconds.iter().map(price).collect();
    let v = decide(now, window, &seconds, &cfg);
    match v.reason {
        Reason::Deviation | Reason::RefDivergence => Some("abnormal"),
        Reason::Ok if v.refs_used == 0 => Some("no fresh price from the second source"),
        Reason::Ok => None,
        _ => Some("too little history, or an old price"),
    }
}

/// The same looks as in [`thirteen_months`] since RedStone writes often enough to be a third source.
fn since_november(p: &Pair) -> Value {
    let until = p.a.last().unwrap().round.ts;
    let mut refusals: [Refusals; 4] = Default::default();
    let mut looks = 0;
    for now in (FRESH_SINCE..=until).step_by(300).map(|ts| ts + 60) {
        let known = p.a.partition_point(|t| t.close <= now);
        let rounds = p.a[known - 20..known].iter().rev();
        let window: Vec<Round> = rounds.map(|t| t.round).collect();
        let second = last(&p.b, |t| t.close <= now).unwrap();
        let third = last(&p.c, |t| t.close <= now).unwrap();
        let seconds = [(second, MAX_AGE), (third, p.c_max_age)];
        let feed = |others: &[(Round, u64)]| {
            let own = [(window[0], MAX_AGE)];
            let all = own.iter().chain(others);
            let fresh: Vec<_> = all.filter(|(r, age)| r.ts + age >= now).collect();
            let agree = |i: usize| {
                let mut later = fresh[i + 1..].iter();
                later.any(|q| {
                    deviation_bps(fresh[i].0.price, q.0.price).is_some_and(|gap| gap <= GAP_BPS)
                })
            };
            match fresh.len() {
                0 | 1 => Some("fewer than two fresh prices"),
                n => (!(0..n).any(agree)).then_some("no two sources agree"),
            }
        };
        looks += 1;
        refusals[0].add(feed(&seconds[..1]));
        refusals[1].add(feed(&seconds));
        refusals[2].add(door(now, &window, &seconds[..1], false));
        refusals[3].add(door(now, &window, &seconds, false));
    }
    let names = [
        "guarded feed",
        "majority feed",
        "door",
        "door, two second sources",
    ];
    json!({ "asset": p.name, "minutes": 5 * looks, "from": FRESH_SINCE, "until": until, "designs": listed(&names, &refusals) })
}

#[cfg(test)]
mod test {
    use super::*;
    use firebreak_fixtures::{ONE, REPAY, SUPPLY_COLLATERAL, UNIT, WITHDRAW_COLLATERAL};
    use guarded_feed::{Asset, GuardedFeedClient};
    use prices::{USTRY, WARM_UP, XLM};
    use soroban_sdk::testutils::Ledger as _;
    use thin_market_oracle::Asset as Name;
    use world::{World, ALL, FILL_LIQUIDATION, NO_CODE, USDC};

    fn february() -> Story {
        stories(&recorded(), &seed()).remove(0)
    }

    /// Which sources say 106.74 in the two rounds of that night: B and C, but not A.
    #[test]
    fn in_the_night_of_the_two_other_sources_the_first_one_is_right() {
        let story = stories_for_three(&recorded(), &seed()).remove(0);
        let false_rounds: Vec<_> = story.moments.iter().filter(|m| m.lie).collect();
        assert_eq!(false_rounds.len(), 2);
        for m in false_rounds {
            let [a, b, c] = [m.a, m.b, m.c].map(|s| s[USTRY].unwrap().price);
            assert!(a < 2 * ONE && b > 100 * ONE && b == c);
        }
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

    #[test]
    fn a_majority_feed_outvotes_one_source_and_believes_any_two() {
        let (w, _) = World::new(&MAJORITY, &february(), &seed());
        let feed = GuardedFeedClient::new(&w.e, &w.pool.get_config().oracle);
        let ustry = &w.tokens[USTRY];
        let mut now = w.e.ledger().timestamp();
        // Half an hour later, so what a source said before is too old. 0: it says nothing.
        let mut say = |prices: [i128; 3]| {
            now += 1_800;
            w.e.ledger().with_mut(|l| l.timestamp = now);
            for (source, price) in w.sources.iter().zip(prices) {
                if price > 0 {
                    source.set_price(&Name::Stellar(ustry.clone()), &price, &now);
                }
            }
            Some(feed.lastprice(&Asset::Stellar(ustry.clone()))?.price)
        };
        let (right, near, wrong) = (ONE, ONE * 101 / 100, 100 * ONE);
        assert_eq!(say([right, near, near]), Some(right));
        assert_eq!(say([wrong, right, near]), Some(right));
        assert_eq!(say([right, wrong, near]), Some(right));
        assert_eq!(say([right, near, wrong]), Some(right));
        for two in [
            [wrong, wrong, right],
            [wrong, right, wrong],
            [right, wrong, wrong],
        ] {
            assert_eq!(say(two), Some(wrong));
        }
        assert_eq!(say([0, right, near]), Some(right));
        assert_eq!(say([right, 0, near]), Some(right));
        assert_eq!(say([right, 0, wrong]), None);
        assert_eq!(say([0, 0, right]), None);
        assert_eq!(say([right, 2 * right, 3 * right]), None);
    }

    /// The door hears the past of the source that the feed follows: A's, and B's once A is gone.
    #[test]
    fn a_door_that_judges_the_feed_goes_on_when_the_first_source_ends() {
        let week = stories_for_three(&recorded(), &seed()).remove(1);
        let gone = week
            .moments
            .iter()
            .position(|m| m.a[XLM].is_none())
            .unwrap();
        let (mut w, _) = World::new(&JUDGES_THE_FEED, &week, &seed());
        let (mut old, _) = World::new(&THREE[2], &week, &seed());
        for m in &week.moments[WARM_UP + 1..gone + 6] {
            w.publish(m);
            old.publish(m);
        }
        let borrow = |w: &World| w.ask().into_iter().find(|a| a.0 == "borrow").unwrap().1;
        assert_eq!(borrow(&w), Ok(()));
        assert_eq!(borrow(&old), Err(103)); // CannotJudge: A's price is too old
    }

    #[test]
    #[should_panic]
    fn a_feed_does_not_take_the_same_source_twice() {
        let (w, _) = World::new(&MAJORITY, &february(), &seed());
        let same = w.sources[0].address.clone();
        let args = (
            soroban_sdk::vec![&w.e, same.clone(), same],
            GAP_BPS,
            MAX_AGE,
        );
        w.e.register(guarded_feed::GuardedFeed, args);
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
