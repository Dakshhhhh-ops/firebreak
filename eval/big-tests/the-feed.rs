//! What Reflector's deployed code hands out when prices are missing, and what the lock with the worst-price rule makes
//! of it. `feed.sh` puts this file beside the lock's other tests, like on-the-contract.rs, and the feed's code from
//! mainnet beside that. All prices here are made up.

use super::*;
use firebreak_fixtures::{ROUND_LEDGERS, ROUND_SECS};
use soroban_sdk::Bytes;
use std::collections::BTreeMap;

mod reflector {
    soroban_sdk::contractimport!(
        file = "../../feed.wasm",
        sha256 = "25fc306065cbb9b05461db78ec259802cb916053ba5b3ab911b0a72dd1a81439"
    );
}

/// How many rounds back its record of who had a price goes.
const MEMORY: usize = 256;
const TWICE: i128 = 2 * ONE;

struct Feed {
    e: Env,
    c: reflector::Client<'static>,
    asset: Address,
    /// The newest round first: what the asset cost in it, if anything.
    said: List<Option<i128>>,
}

/// The deployed code with the settings that both mainnet feeds have: rounds of five minutes, kept for a day, two in its cache.
fn feed(e: &Env, asset: &Address) -> Feed {
    let c = reflector::Client::new(e, &e.register(reflector::WASM, ()));
    let other = |name: &str| reflector::Asset::Other(Symbol::new(e, name));
    c.config(&reflector::ConfigData {
        admin: Address::generate(e),
        history_retention_period: 86_400_000,
        // The second asset always has a price, so that the feed goes on when the first one has none.
        assets: vec![e, reflector::Asset::Stellar(asset.clone()), other("BUSY")],
        base_asset: other("USD"),
        decimals: 14,
        resolution: 300_000,
        cache_size: 2,
        fee_config: reflector::FeeConfig::None,
    });
    Feed {
        e: e.clone(),
        c,
        asset: asset.clone(),
        said: List::new(),
    }
}

impl Feed {
    /// The round of the present ledger.
    fn publish(&mut self, price: Option<i128>) {
        let e = &self.e;
        let mut mask = [0u8; 32];
        mask[0] = if price.is_some() { 0b11 } else { 0b10 };
        let prices = match price {
            Some(p) => vec![e, p, ONE],
            None => vec![e, ONE],
        };
        let update = reflector::PriceUpdate {
            prices,
            mask: Bytes::from_array(e, &mask),
        };
        let now = e.ledger().timestamp();
        self.c.set_price(&update, &(now / 300 * 300_000));
        self.said.insert(0, price);
        self.said.truncate(2 * MEMORY);
    }

    fn prices(&self) -> List<(usize, i128)> {
        let last = self.c.last_timestamp();
        let asset = reflector::Asset::Stellar(self.asset.clone());
        let answer = self.c.prices(&asset, &20);
        let row = answer.iter().flat_map(|v| v.iter());
        row.map(|r| (((last - r.timestamp) / 300) as usize, r.price))
            .collect()
    }

    /// Our reading of its source: every price of the newest 20 rounds, and then the first older one, if it is
    /// among the newest 256 rounds.
    fn expected(&self) -> List<(usize, i128)> {
        let have = || {
            let all = self.said.iter().take(MEMORY).enumerate();
            all.filter_map(|(back, p)| p.map(|p| (back, p)))
        };
        have()
            .take_while(|(back, _)| *back < 20)
            .chain(have().find(|(back, _)| *back >= 20))
            .collect()
    }
}

fn time_goes_on(e: &Env) {
    e.ledger().with_mut(|l| {
        l.timestamp += ROUND_SECS;
        l.sequence_number += ROUND_LEDGERS;
    });
}

/// One unit is one answer of the deployed code to `prices(asset, 20)`, after one more round.
#[test]
fn what_the_deployed_feed_hands_out() {
    let e = Env::default();
    e.mock_all_auths();
    e.cost_estimate().budget().reset_unlimited();
    e.ledger().with_mut(|l| {
        l.timestamp = 1_800_000_020;
        l.min_persistent_entry_ttl = 5_000_000;
        l.max_entry_ttl = 6_000_000;
    });
    let mut f = feed(&e, &Address::generate(&e));
    // How long the asset has a price and then has none, by turns. In between, every second or third round.
    let mut plan: List<(usize, usize)> = (1..=40).map(|silent| (45, silent)).collect();
    plan.extend([
        (45, 100),
        (45, 200),
        (45, 234),
        (45, 235),
        (45, 236),
        (45, 254),
    ]);
    plan.extend([
        (45, 255),
        (45, 256),
        (45, 257),
        (45, 300),
        (1, 10),
        (2, 18),
        (3, 5),
    ]);
    plan.extend([(1, 1); 30]);
    plan.extend([(1, 2); 30]);
    plan.extend([(5, 1); 10]);
    let (mut asked, mut gaps, mut none, mut wrong) = (0, 0, 0, List::new());
    let mut sizes: BTreeMap<usize, u32> = BTreeMap::new();
    for (speaks, silent) in plan {
        for n in 0..speaks + silent {
            time_goes_on(&e);
            f.publish((n < speaks).then_some(ONE + asked as i128));
            let (got, want) = (f.prices(), f.expected());
            asked += 1;
            none += got.is_empty() as u32;
            gaps += (f.said.iter().take(20).any(|p| p.is_none())) as u32;
            *sizes.entry(got.len()).or_default() += 1;
            if got != want {
                wrong.push((asked, got, want));
            }
        }
    }
    std::println!("FEED asked {asked}, with a price missing in the newest 20 rounds {gaps}, no answer {none}, otherwise than expected {}", wrong.len());
    std::println!("FEED answers by their number of prices: {sizes:?}");
    assert!(wrong.is_empty(), "{:?}", &wrong[..wrong.len().min(3)]);
    // It gives nothing at all to somebody who asks for more than 20.
    let asset = reflector::Asset::Stellar(f.asset.clone());
    assert_eq!(f.c.prices(&asset, &21), None);
}

/// One unit is one simulated lie: the asset is silent for `silent` rounds, then every source shows twice its price for
/// `lies` rounds, and somebody asks for a loan that only the false price covers.
#[test]
fn a_silent_feed_and_then_a_lie_at_the_lock() {
    let t = setup();
    let e = t.w.e.clone();
    // What a loan costs is measured below, and never stops it here.
    e.cost_estimate().disable_resource_limits();
    e.cost_estimate().budget().reset_unlimited();
    e.ledger()
        .with_mut(|l| l.timestamp = l.timestamp / 300 * 300 + 320);
    let asset = t.w.ustry.clone();
    let mut f = feed(&e, &asset);
    t.set_policy(&t.w.usdc, &t.w.feed.address, true);
    t.set_policy(&asset, &f.c.address, true);
    t.door.set_rule(&asset, &CAP, &100);
    let mut round = |price: Option<i128>| {
        time_goes_on(&e);
        let at = e.ledger().timestamp() - 20;
        // The pool's own source and the second one repeat the last price where the feed is silent.
        for (name, price) in [(&t.w.usdc, ONE), (&asset, price.unwrap_or(ONE))] {
            let name = FeedAsset::Stellar(name.clone());
            t.w.feed.set_price(&name, &price, &at);
            t.second.set_price(&name, &price, &at);
        }
        f.publish(price);
        f.expected()
    };
    let who = Address::generate(&e);
    for token in [&t.w.usdc, &asset] {
        soroban_sdk::token::StellarAssetClient::new(&e, token).mint(&who, &(1_000_000 * UNIT));
    }
    let ask = |list: &Requests| answer(t.door.try_submit(&who, &who, &who, &t.requests(list)));
    let mut cases: List<(usize, usize)> = List::new();
    for silent in [
        0, 1, 2, 5, 9, 10, 11, 15, 18, 19, 20, 30, 100, 235, 236, 245, 246, 247, 260,
    ] {
        cases.extend([1, 5, 9, 10, 11, 15, 18, 19, 20, 21, 22].map(|lies| (silent, lies)));
    }
    let (mut count, mut lent, mut wrong) = (BTreeMap::new(), List::new(), List::new());
    for (silent, lies) in cases {
        for _ in 0..25 {
            round(Some(ONE));
        }
        for _ in 0..silent {
            round(None);
        }
        let mut handed = List::new();
        for _ in 0..lies {
            handed = round(Some(TWICE));
        }
        // The rule: nine earlier prices of the last 100 minutes, then the lowest of all that the feed handed out.
        let earlier = handed[1..].iter().filter(|(back, _)| *back <= 20).count();
        let lowest = handed.iter().map(|(_, p)| *p).min().unwrap();
        let want = if earlier.min(19) < 9 {
            refused(&asset, Why::CannotJudge)
        } else if lowest < TWICE {
            Err(Some(WorstPrice::NotCovered as u32))
        } else {
            DONE
        };
        // 1,000 are worth 1,000 dollars and good for 675. At the false price for 1,350.
        let got = ask(&[
            (SUPPLY_COLLATERAL, &asset, 1_000),
            (BORROW, &t.w.usdc, 1_200),
        ]);
        *count.entry(std::format!("{got:?}")).or_insert(0) += 1;
        if got == DONE {
            lent.push((silent, lies));
            let back = [
                (REPAY, &t.w.usdc, 1_300),
                (WITHDRAW_COLLATERAL, &asset, 1_100),
            ];
            assert_eq!(ask(&back), DONE);
        }
        if got != want {
            wrong.push((silent, lies, got, want));
        }
    }
    std::println!("LOCK answers: {count:?}");
    std::println!("LOCK lends at (rounds of silence, rounds of lies): {lent:?}");
    assert!(wrong.is_empty(), "{wrong:?}");
}

/// For one gap after another: what the feed hands out, how long a lie of every source has to last until the lock lends
/// too much, and when an honest loan passes. Every lie shows twice the price.
#[test]
fn how_long_a_lie_needs_after_a_gap() {
    let t = setup();
    let e = t.w.e.clone();
    // What a loan costs is measured below, and never stops it here.
    e.cost_estimate().disable_resource_limits();
    e.cost_estimate().budget().reset_unlimited();
    e.ledger()
        .with_mut(|l| l.timestamp = l.timestamp / 300 * 300 + 320);
    let asset = t.w.ustry.clone();
    let mut f = feed(&e, &asset);
    t.set_policy(&t.w.usdc, &t.w.feed.address, true);
    t.set_policy(&asset, &f.c.address, true);
    t.door.set_rule(&asset, &CAP, &100);
    let who = Address::generate(&e);
    for token in [&t.w.usdc, &asset] {
        soroban_sdk::token::StellarAssetClient::new(&e, token).mint(&who, &(1_000_000 * UNIT));
    }
    let mut last = ONE;
    // One round, and the time stamps that the feed then hands out, as rounds back.
    let mut round = |price: Option<i128>| {
        last = price.unwrap_or(last);
        time_goes_on(&e);
        let at = e.ledger().timestamp() - 20;
        for (name, price) in [(&t.w.usdc, ONE), (&asset, last)] {
            let name = FeedAsset::Stellar(name.clone());
            t.w.feed.set_price(&name, &price, &at);
            t.second.set_price(&name, &price, &at);
        }
        f.publish(price);
        let got = f.prices();
        assert_eq!(got, f.expected());
        let first = got.first().map_or(-1, |r| r.0 as i64);
        std::format!(
            "{} prices, {first} to {} rounds old",
            got.len(),
            got.last().map_or(-1, |r| r.0 as i64)
        )
    };
    // 1,000 are good for 675 dollars at the true price, for 1,350 at the false one.
    let cost = std::cell::Cell::new((0, 0));
    let loan = |dollars: i128| {
        e.cost_estimate().budget().reset_unlimited();
        let ask = |list: &Requests| answer(t.door.try_submit(&who, &who, &who, &t.requests(list)));
        let got = ask(&[
            (SUPPLY_COLLATERAL, &asset, 1_000),
            (BORROW, &t.w.usdc, dollars),
        ]);
        let used = e.cost_estimate().resources();
        let (memory, steps) = cost.get();
        cost.set((memory.max(used.mem_bytes), steps.max(used.instructions)));
        if got == DONE {
            let back = [
                (REPAY, &t.w.usdc, 2 * dollars),
                (WITHDRAW_COLLATERAL, &asset, 1_100),
            ];
            assert_eq!(ask(&back), DONE);
        }
        match got {
            Ok(Outcome::Done) => "lent",
            Ok(Outcome::Refused(_, why)) if why == Why::CannotJudge => "can't judge",
            Ok(Outcome::Refused(..)) => "refused",
            Err(Some(8)) => "not covered",
            _ => "something else",
        }
    };
    // What happened before: (rounds, what they show). `S` silence, `T` the true price, `F` the false one.
    let gap = |n: usize| std::vec![(n, 'S')];
    let sides = |lies: usize, silent: usize| std::vec![(lies, 'F'), (silent, 'S')];
    let mut before: List<(std::string::String, List<(usize, char)>)> = std::vec![
        ("nothing missing".into(), std::vec![]),
        (
            "1 missing, 5 rounds ago".into(),
            std::vec![(1, 'S'), (5, 'T')]
        ),
        (
            "10 missing in the middle".into(),
            std::vec![(10, 'S'), (5, 'T')]
        ),
    ];
    for n in [
        1, 2, 10, 19, 20, 100, 200, 235, 236, 245, 246, 250, 254, 255, 256, 300,
    ] {
        before.push((std::format!("{n} missing at the newest end"), gap(n)));
    }
    for (lies, silent) in [
        (1, 10),
        (5, 10),
        (9, 10),
        (1, 18),
        (1, 19),
        (1, 30),
        (10, 5),
        (10, 19),
        (5, 245),
        (5, 300),
    ] {
        before.push((
            std::format!("{lies} false, {silent} missing"),
            sides(lies, silent),
        ));
    }
    let mut short = List::new();
    for (name, before) in before {
        let mut play = |honest: bool| {
            for _ in 0..25 {
                round(Some(ONE));
            }
            let mut out = std::string::String::new();
            for (n, what) in &before {
                for _ in 0..*n {
                    out = round(match what {
                        'S' => None,
                        'F' if !honest => Some(TWICE),
                        _ => Some(ONE),
                    });
                }
            }
            (out, loan(if honest { 600 } else { 1_200 }))
        };
        // The honest side: a loan right after the gap, and the round from which one passes again.
        cost.set((0, 0));
        let (handed, at_once) = play(true);
        let at_first = cost.get();
        let mut rounds = 0;
        while loan(600) != "lent" {
            round(Some(ONE));
            rounds += 1;
            assert!(rounds < 40);
        }
        // The lie, one more round at a time.
        let mut play = |list: &[(usize, char)]| {
            for _ in 0..25 {
                round(Some(ONE));
            }
            for (n, what) in list {
                for _ in 0..*n {
                    round((*what != 'S').then_some(if *what == 'F' { TWICE } else { ONE }));
                }
            }
        };
        play(&before);
        let (mut lies, mut now) = (0, std::string::String::new());
        while loan(1_200) != "lent" {
            now = round(Some(TWICE));
            lies += 1;
            assert!(lies < 40);
        }
        // From the first false price to the last one.
        let earlier: usize = match before.first() {
            Some((n, 'F')) => n + before[1].0,
            _ => 0,
        };
        let minutes = (earlier + lies - 1) * 5;
        std::println!("GAP {name}: feed gives {handed}. Honest loan at once: {at_once}, passes after {rounds} rounds. Lie: {lies} more false rounds, {minutes} minutes since its first price, then {now}. Memory in bytes and instructions, at once {at_first:?}, the most {:?}", cost.get());
        if minutes < 95 {
            short.push((name, lies, minutes));
        }
    }
    std::println!("GAP pays before 95 minutes: {short:?}");
}
