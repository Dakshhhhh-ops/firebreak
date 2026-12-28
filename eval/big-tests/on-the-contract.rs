//! Test 4 of eval/big-tests/RULES.md: random cases of tests 2 and 3, asked at the lock itself, in front of Blend's
//! own pool code. `contract.sh` puts this file beside the lock's other tests, in a copy of the repo at the commit
//! that has the worst-price rule. The contracts there and here stay as they are.
//!
//! Each case has the prices that a feed hands out and what the copy of the arithmetic says about them. From that follows the largest loan. One part
//! in a million less has to pass, one part in a million more has to be refused, and for the right reason.

use super::*;
use firebreak_fixtures::{ROUND_LEDGERS, ROUND_SECS};
use soroban_sdk::{contract, contractimpl, symbol_short, token::StellarAssetClient};
use std::collections::BTreeMap;

const DEPLOYED: &[u8] = include_bytes!("../../../../deployments/wasm/firebreak_door.wasm");
const PLENTY: i128 = 10i128.pow(25);
/// After so many cases a new pool, so that nothing piles up.
const CASES_A_POOL: usize = 250;

/// A price source with these prices. Asked for some, it gives those of so many periods, newest first. If `deployed`, it
/// gives one older price as well, like Reflector's deployed code. feed.sh compares that with the code itself.
#[contract]
struct Told;

#[contractimpl]
impl Told {
    pub fn tell(e: Env, deployed: bool, rounds: Vec<PriceData>) {
        let all = (deployed, rounds);
        e.storage().instance().set(&symbol_short!("all"), &all);
    }

    pub fn decimals(_e: Env) -> u32 {
        14
    }

    pub fn resolution(_e: Env) -> u32 {
        ROUND_SECS as u32
    }

    pub fn prices(e: Env, _asset: FeedAsset, records: u32) -> Option<Vec<PriceData>> {
        let all = e.storage().instance().get(&symbol_short!("all"));
        let (deployed, rounds): (bool, Vec<PriceData>) = all.unwrap();
        let newest = rounds.first()?.timestamp;
        let mut out = Vec::new(&e);
        for r in rounds {
            let older = newest - r.timestamp >= records as u64 * ROUND_SECS;
            if older && !deployed {
                break;
            }
            out.push_back(r);
            if older {
                break;
            }
        }
        Some(out)
    }
}

struct Desk {
    t: T,
    /// The judged feed of the asset in question. Its price at the pool and at the second source is the newest one here.
    judged: ToldClient<'static>,
    who: Address,
}

struct Case {
    honest: bool,
    /// The asset with these prices is the collateral, otherwise the debt.
    up: bool,
    deployed: bool,
    /// 1 passes, 2 refused as a jump, 0 can't be judged.
    check: u32,
    low: i128,
    high: i128,
    lag: u64,
    rounds: List<(i128, u64)>,
}

fn read(line: &str) -> Case {
    let f: List<&str> = line.split(',').collect();
    let n = |i: usize| f[i].parse::<i128>().unwrap();
    Case {
        honest: n(0) == 0,
        up: f[1] == "collateral",
        deployed: f[2] == "deployed",
        check: n(3) as u32,
        low: n(4),
        high: n(5),
        lag: n(6) as u64,
        rounds: f[7..]
            .iter()
            .map(|r| {
                let (price, age) = r.split_once(':').unwrap();
                (price.parse().unwrap(), age.parse().unwrap())
            })
            .collect(),
    }
}

fn ask(d: &Desk, list: &[(u32, &Address, i128)]) -> Answer {
    let mut requests = Vec::new(&d.t.w.e);
    for (request_type, address, amount) in list {
        requests.push_back(pool::Request {
            request_type: *request_type,
            address: (*address).clone(),
            amount: *amount,
        });
    }
    answer(d.t.door.try_submit(&d.who, &d.who, &d.who, &requests))
}

/// Time goes on by a round. The dollar stays at 1, the asset gets `price` at the pool and at the second source.
fn publish(d: &Desk, price: i128) {
    let t = &d.t;
    t.w.e.ledger().with_mut(|l| {
        l.timestamp += ROUND_SECS;
        l.sequence_number += ROUND_LEDGERS;
    });
    let at = t.w.e.ledger().timestamp() - 20;
    for (asset, price) in [(&t.w.usdc, ONE), (&t.w.ustry, price)] {
        let name = FeedAsset::Stellar(asset.clone());
        t.w.feed.set_price(&name, &price, &at);
        t.second.set_price(&name, &price, &at);
    }
}

/// A pool with far more to lend than any case asks for, behind one of the two locks.
fn desk(new: bool, second_decides: bool) -> Desk {
    let mut t = setup();
    let e = t.w.e.clone();
    if !new {
        t.door.give_back(&t.w.admin);
        let args = (&t.owner, &t.pool.address, &t.engine.address);
        t.door = DoorClient::new(&e, &e.register(DEPLOYED, args));
        for asset in t.assets() {
            t.door.set_rule(asset, &CAP, &100);
        }
        t.pool.propose_admin(&t.door.address);
        t.door.install();
    }
    let assets = [t.w.usdc.clone(), t.w.ustry.clone()];
    for asset in &assets {
        let mut config = t.pool.get_reserve(asset).config;
        config.supply_cap = i128::MAX;
        t.door.queue_set_reserve(asset, &config);
    }
    e.ledger().with_mut(|l| {
        l.timestamp += 8 * 86_400;
        l.sequence_number += 8 * DAY;
    });
    let judged = ToldClient::new(&e, &e.register(Told, ()));
    judged.tell(&false, &Vec::new(&e));
    let d = Desk {
        who: Address::generate(&e),
        judged,
        t,
    };
    let t = &d.t;
    for asset in &assets {
        t.pool.set_reserve(asset);
        for one in [&d.who, &t.w.lender] {
            StellarAssetClient::new(&e, asset).mint(one, &PLENTY);
        }
        let supply = pool::Request {
            request_type: SUPPLY,
            address: asset.clone(),
            amount: PLENTY,
        };
        let from = &t.w.lender;
        t.pool.submit(from, from, from, &vec![&e, supply]);
    }
    t.set_policy(&t.w.usdc, &t.w.feed.address, second_decides);
    t.set_policy(&t.w.ustry, &d.judged.address, second_decides);
    let mut policy = t.engine.policy(&t.pool.address, &t.w.ustry).unwrap();
    policy.min_history = std::env::var("BIG_HISTORY").unwrap().parse().unwrap();
    t.engine.set_policy(&t.pool.address, &t.w.ustry, &policy);
    for asset in &assets {
        t.door.set_rule(asset, &10i128.pow(30), &100);
    }
    for _ in 0..20 {
        publish(&d, ONE);
    }
    d
}

/// Loans at the usual factors, 0.75 and 0.90, that `tokens` of collateral are good for.
fn allows(tokens: i128) -> i128 {
    tokens * 675 / 1_000
}

/// Asks for the loans of one case. What was asked for and answered, and whether all of it was as the copy says.
fn one(d: &Desk, c: &Case, new: bool, second_decides: bool) -> (List<&'static str>, bool) {
    let t = &d.t;
    let e = &t.w.e;
    let newest = c.rounds[0].0;
    publish(d, newest);
    let mut rounds = Vec::new(e);
    for (price, age) in &c.rounds {
        rounds.push_back(PriceData {
            price: *price,
            timestamp: e.ledger().timestamp() - c.lag - age,
        });
    }
    let (usdc, asset) = (&t.w.usdc, &t.w.ustry);
    d.judged.tell(&c.deployed, &rounds);

    // About 1,000 dollars, and never so few units that rounding shows.
    let (own, other, brings, most) = if c.up {
        let brings = (1_000 * UNIT * ONE / c.low).max(10 * UNIT);
        let at = |price: i128| allows(brings * price / ONE);
        let pool = at(newest) * 100_000 / 100_001;
        let worst = if new { at(c.low) } else { pool };
        (asset, usdc, brings, pool.min(worst))
    } else {
        let brings = (1_000 * UNIT).max(20 * UNIT * (c.high / ONE + 1));
        let at = |price: i128| allows(brings * 1_000) * (ONE / 1_000) / price;
        let pool = at(newest) * 100_000 / 100_001;
        let worst = if new { at(c.high) } else { pool };
        (usdc, asset, brings, pool.min(worst))
    };
    let give = (SUPPLY_COLLATERAL, own, brings);
    let ppm = most / 1_000_000 + 2;

    let why = match c.check {
        0 => Some(Why::CannotJudge),
        2 if !second_decides => Some(Why::Abnormal),
        _ => None,
    };
    if let Some(why) = why {
        let name = match why {
            Why::Abnormal => "refused, Abnormal",
            _ => "refused, CannotJudge",
        };
        let said = ask(d, &[give, (BORROW, other, most / 2)]);
        return (std::vec![name], said == refused(asset, why));
    }
    // Pays back and leaves, so that the next question starts from nothing.
    let leave = || {
        let back = [
            (REPAY, other, 2 * most),
            (WITHDRAW_COLLATERAL, own, 2 * brings),
        ];
        assert_eq!(ask(d, &back), DONE);
        assert_eq!(d.t.pool.get_positions(&d.who).collateral.len(), 0);
    };
    let too_much = ask(d, &[give, (BORROW, other, most + ppm)]);
    let name = match too_much {
        Ok(Outcome::Done) => {
            leave();
            "lent too much"
        }
        Err(Some(8)) => "refused, NotCovered",
        Err(Some(INVALID_HF)) => "refused by Blend's own limit",
        _ => "something else",
    };
    // At the edge between the two limits either may answer. Without the new rule only Blend's can.
    let ok = name == "refused by Blend's own limit" || new && name == "refused, NotCovered";
    let lent = ask(d, &[give, (BORROW, other, most - ppm)]) == DONE;
    if lent {
        leave();
    }
    let first = if lent { "lent" } else { "refused too much" };
    (std::vec![first, name], ok && lent)
}

#[test]
fn the_contract_answers_like_the_copy() {
    let text = std::fs::read_to_string(std::env::var("BIG_CASES").unwrap()).unwrap();
    let kind = std::env::var("BIG_KIND").unwrap();
    let history = std::env::var("BIG_HISTORY").unwrap();
    let show = kind == "edge";
    let mut desks: [[Option<Desk>; 2]; 2] = Default::default();
    type Seen = (u64, u64, u64, BTreeMap<&'static str, u64>);
    let mut seen: BTreeMap<(bool, bool), Seen> = BTreeMap::new();
    let mut differ = List::new();
    for (n, line) in text.lines().enumerate() {
        let c = read(line);
        if n % (2 * CASES_A_POOL) == 0 {
            desks = Default::default();
        }
        let second_decides = n % 2 == 1;
        for new in [false, true] {
            let place = &mut desks[new as usize][second_decides as usize];
            let d = place.get_or_insert_with(|| desk(new, second_decides));
            let (answers, right) = one(d, &c, new, second_decides);
            let s = seen.entry((new, c.honest)).or_default();
            s.0 += 1;
            s.1 += answers.len() as u64;
            s.2 += !right as u64;
            for a in &answers {
                *s.3.entry(a).or_default() += 1;
            }
            if !right {
                // A real moment stays unnamed: only the number of the draw.
                differ.push(if show {
                    std::format!("draw {n}, new {new}, {answers:?}: {line}")
                } else {
                    std::format!("draw {n}, new {new}")
                });
            }
        }
    }
    for ((new, honest), (cases, tried, wrong, answers)) in seen {
        let (lock, ran_on) = match new {
            true => ("worst-price", "contract"),
            false => ("present", "built-file"),
        };
        let line = serde_json::json!({
            "test": "on-the-contract", "kind": kind, "least_earlier_prices": history, "lock": lock, "ran_on": ran_on, "loans": if honest { "honest" } else { "at a false price" },
            "cases": cases, "tried": tried, "wrong": wrong, "answers": answers,
        });
        std::println!("BIG {line}");
    }
    assert!(
        differ.is_empty(),
        "{} differ: {:#?}",
        differ.len(),
        &differ[..differ.len().min(5)]
    );
}
