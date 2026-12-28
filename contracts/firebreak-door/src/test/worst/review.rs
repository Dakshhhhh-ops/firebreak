//! A second look at the worst-price rule by somebody who didn't write it. A test that fails
//! here is a finding or a claim that is too strong; its comment says which.

use super::*;
use soroban_sdk::InvokeError;
use std::collections::VecDeque;

// ---- the closed pool itself

/// `CLOSED` stands on "no position is ever worth this much". Blend asks for
/// `collateral < min_collateral`, so a position worth exactly the maximum passes. That takes a
/// reserve whose collateral counts in full (factor 100%) and a pool price of `i128::MAX`.
#[test]
fn at_the_highest_price_there_is_the_pool_itself_stays_closed() {
    let said = [75, 99, 100].map(|percent| {
        let t = locked(New);
        let (usdc, ustry) = (&t.w.usdc, &t.w.ustry);
        let mut config = reserve_config(1);
        config.c_factor = percent * 100_000;
        t.door.give_back(&t.w.admin);
        t.w.pool.queue_set_reserve(ustry, &config);
        t.w.e.ledger().with_mut(|l| l.timestamp += 7 * 86_400);
        t.pool.set_reserve(ustry);
        t.pool.propose_admin(&t.door.address);
        t.door.install();
        t.rounds(20, ONE, ONE);
        t.rounds(1, i128::MAX, i128::MAX);
        let list = [(SUPPLY_COLLATERAL, ustry, 1), (BORROW, usdc, 100_000)];
        assert_eq!(t.min(), CLOSED);
        let through = ask(&t, &t.spare, &list);
        let direct = t.direct(&t.spare, &list);
        std::println!("factor {percent}%: through the lock {through:?}, at the pool {direct:?}");
        (percent, through == DONE, direct == Ok(()))
    });
    assert_eq!(said, [75, 99, 100].map(|p| (p, false, false)));
}

// ---- feeds

/// An honest feed whose records have one field more than SEP-40 asks for. The policy engine
/// reads records field by field so that such a feed works.
#[contract]
pub struct Wordy;

#[contracttype]
#[derive(Clone)]
pub struct WordyPrice {
    pub price: i128,
    pub timestamp: u64,
    pub trades: u32,
}

#[contractimpl]
impl Wordy {
    pub fn decimals(_e: Env) -> u32 {
        14
    }

    pub fn resolution(_e: Env) -> u32 {
        ROUND_SECS as u32
    }

    pub fn prices(e: Env, _asset: Asset, records: u32) -> Option<Vec<WordyPrice>> {
        let now = e.ledger().timestamp() - 20;
        let mut all = Vec::new(&e);
        for i in 0..records as u64 {
            all.push_back(WordyPrice {
                price: ONE,
                timestamp: now - i * ROUND_SECS,
                trades: 1,
            });
        }
        Some(all)
    }
}

/// FAILS if the rule reads fewer feeds than the engine does.
#[test]
fn a_feed_the_engine_can_read_is_enough_for_the_rule() {
    let said = [Deployed, New].map(|lock| {
        let t = locked(lock);
        let feed = t.w.e.register(Wordy, ());
        t.set_policy(&t.w.ustry, &feed, true);
        t.door.set_rule(&t.w.ustry, &CAP, &100);
        t.rounds(1, ONE, ONE);
        let check = t.engine.check(&t.pool.address, &t.w.ustry);
        assert_eq!((check.tripped, check.reason, check.history), (false, 0, 19));
        ask(&t, &t.user, &[(BORROW, &t.w.usdc, 1)])
    });
    assert_eq!(said, [DONE, DONE]);
}

/// FAILS if the owner can set a lock with the rule whose window is two rounds long.
#[test]
fn a_rule_without_a_window_is_not_accepted() {
    let t = locked(New);
    let (pool, ustry) = (&t.pool.address, &t.w.ustry);
    let mut policy = t.engine.policy(pool, ustry).unwrap();
    (policy.records, policy.min_history) = (1, 1);
    t.engine.set_policy(pool, ustry, &policy);
    let accepted = t.door.try_set_rule(ustry, &CAP, &100).is_ok();
    t.rounds(1, BAD, BAD);
    let paid = [pays(&t), {
        t.rounds(1, BAD, BAD);
        pays(&t)
    }];
    std::println!("one earlier round: accepted {accepted}, pays after 1 and 2 rounds {paid:?}");
    assert!(!accepted || paid == [false, false]);
}

/// Every round is listed twice, so 20 records are ten rounds. The engine is content with that.
#[test]
fn rounds_that_are_listed_twice_halve_the_window_and_no_more() {
    let t = locked(New);
    let say = hand_written(&t);
    let first = (1..=WINDOW as u64).find(|n| {
        t.rounds(1, BAD, BAD);
        let price = |i| if i < *n { BAD } else { ONE };
        let list = (0..WINDOW as u64).map(|k| (price(k / 2), k / 2 * ROUND_SECS));
        say(&list.collect::<List<_>>());
        pays(&t)
    });
    std::println!("every round twice: pays after {first:?} rounds");
    assert!(first.is_none_or(|n| n >= 10));
}

// ---- numbers

/// FAILS if somebody whom the deployed lock serves is stopped by the size of the numbers.
/// 200 million tokens of 18 decimals at a millionth of a dollar are 200 dollars.
#[test]
fn many_cheap_tokens_with_18_decimals_can_be_collateral() {
    let said = [Deployed, New].map(|lock| {
        let t = locked(lock);
        let e = &t.w.e;
        let sac = e.register_stellar_asset_contract_v2(t.w.admin.clone());
        let token = sac.address();
        let mut config = reserve_config(3);
        (config.decimals, config.supply_cap) = (18, i128::MAX);
        t.door.give_back(&t.w.admin);
        t.w.pool.queue_set_reserve(&token, &config);
        e.ledger().with_mut(|l| l.timestamp += 7 * 86_400);
        t.pool.set_reserve(&token);
        t.pool.propose_admin(&t.door.address);
        t.door.install();
        for _ in 0..WINDOW {
            t.rounds(1, ONE, ONE);
            let now = e.ledger().timestamp() - 20;
            for feed in [&t.w.feed, &t.second] {
                feed.set_price(&FeedAsset::Stellar(token.clone()), &(ONE / 1_000_000), &now);
            }
        }
        t.set_policy(&token, &t.w.feed.address, true);
        t.door.set_rule(&token, &i128::MAX, &100);
        [10_000_000, 200_000_000].map(|n| {
            let who = Address::generate(e);
            let all = n * 10i128.pow(18);
            StellarAssetClient::new(e, &token).mint(&who, &all);
            let request = |request_type, address: &Address, amount| pool::Request {
                request_type,
                address: address.clone(),
                amount,
            };
            let list = vec![
                e,
                request(SUPPLY_COLLATERAL, &token, all),
                request(BORROW, &t.w.usdc, 6 * UNIT),
            ];
            answer(t.door.try_submit(&who, &who, &who, &list))
        })
    });
    std::println!(
        "10 and 200 million tokens: the deployed lock {:?}, the new one {:?}",
        said[0],
        said[1]
    );
    assert!(said.iter().flatten().all(|said| *said == DONE));
}

// ---- after a failure

/// A contract that goes on after the lock said no, in the same transaction.
#[contract]
pub struct Stubborn;

#[contractimpl]
impl Stubborn {
    pub fn go(
        e: Env,
        door: Address,
        at: Address,
        list: Vec<pool::Request>,
    ) -> (Option<u32>, i128, Option<u32>, i128) {
        let me = e.current_contract_address();
        let (door, at) = (DoorClient::new(&e, &door), pool::Client::new(&e, &at));
        let code = |r: Result<InvokeError, ()>| match r {
            Ok(InvokeError::Contract(n)) => Some(n),
            _ => None,
        };
        let first = match door.try_submit(&me, &me, &me, &list) {
            Err(Err(err)) => code(Ok(err)),
            _ => None,
        };
        let between = at.get_config().min_collateral;
        let second = match at.try_submit(&me, &me, &me, &list) {
            Err(Ok(err)) => code(Ok(InvokeError::from(err))),
            _ => None,
        };
        (first, between, second, at.get_config().min_collateral)
    }
}

#[test]
fn whoever_catches_the_refusal_still_finds_the_pool_closed() {
    let t = locked(New);
    let e = &t.w.e;
    t.rounds(1, BAD, BAD);
    let id = e.register(Stubborn, ());
    StellarAssetClient::new(e, &t.w.ustry).mint(&id, &(1_000 * UNIT));
    e.mock_all_auths_allowing_non_root_auth();
    let list = [
        (SUPPLY_COLLATERAL, &t.w.ustry, 100),
        (BORROW, &t.w.usdc, 5_000),
    ];
    let said = StubbornClient::new(e, &id).go(&t.door.address, &t.pool.address, &t.requests(&list));
    let shut = Some(MIN_COLLATERAL);
    assert_eq!(said, (Some(8), CLOSED, shut, CLOSED));
    assert_eq!(t.w.balance(&id, &t.w.usdc), 0);
}

// ---- the claim, measured without the lock's own words

struct Dice(u64);

impl Dice {
    fn roll(&mut self, n: u64) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 >> 11) % n
    }

    fn of<T: Copy>(&mut self, all: &[T]) -> T {
        all[self.roll(all.len() as u64) as usize]
    }
}

type Held = [[i128; 2]; 3];

/// Shares of collateral and debt in each asset.
fn held(t: &T, who: &Address) -> Held {
    let p = t.pool.get_positions(who);
    [0, 1, 2].map(|i| [&p.collateral, &p.liabilities].map(|m| m.get(i).unwrap_or(0)))
}

/// Collateral less debt by the pool's factors, in dollars with 21 decimals.
fn worth(h: &Held, rates: &[[i128; 2]; 3], prices: [i128; 3]) -> i128 {
    let one = |i: usize| {
        let [has, owes] = [0, 1].map(|k| h[i][k] * rates[i][k] / RATE);
        (has * 3 / 4 - owes * 10 / 9) * prices[i]
    };
    one(0) + one(1) + one(2)
}

/// Every source lies in the same words, in any rounds, as long as one of the last 20 was
/// honest. True prices move as well. Whoever calls the lock and still owes something is then
/// covered at every corner of the honest prices of the window, or not worse off there than
/// before. This doesn't ask what the lock counts, and doesn't look at the false prices.
#[test]
fn no_mix_of_lies_beats_the_honest_worst_price() {
    let number =
        |name, or| std::env::var(name).map_or(or, |n: std::string::String| n.parse().unwrap());
    let (first, seeds) = (number("REVIEW_FIRST", 1u64), number("REVIEW_SEEDS", 6u64));
    let [mut calls, mut done, mut took, mut stopped, mut fills, mut flashes] = [0u32; 6];
    for seed in first..first + seeds {
        let t = locked(New);
        let e = &t.w.e;
        let mut dice = Dice(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1);
        for _ in 0..5 {
            dice.roll(2);
        }
        let people = [3, 4, 5].map(|n| account(&t, n));
        for who in &people {
            for asset in t.assets() {
                let token = TokenClient::new(e, asset);
                token.approve(&who.address, &t.pool.address, &CAP, &100_000);
            }
            let (a, b) = (dice.of(&t.assets()), dice.of(&t.assets()));
            let most = 60 + dice.roll(600) as i128;
            let _ = ask(&t, who, &[(SUPPLY_COLLATERAL, a, 1_000), (BORROW, b, most)]);
        }
        let mut truth = [ONE; 3];
        let mut window: VecDeque<Option<[i128; 3]>> = (0..20).map(|_| Some(truth)).collect();
        let lying = 1 + dice.roll(9);
        for _ in 0..60 {
            for price in &mut truth[1..] {
                *price = *price * (970 + dice.roll(61) as i128) / 1_000;
            }
            window.pop_front();
            let honest = !window.iter().any(|w| w.is_some()) || dice.roll(10) >= lying;
            window.push_back(honest.then_some(truth));
            let said = if honest {
                truth
            } else {
                truth.map(|p| dice.of(&[p, p * 100, p / 100, p * 3, p / 3, p * 11 / 10]))
            };
            publish(&t, 1, said, said);

            let honest: List<[i128; 3]> = window.iter().copied().flatten().collect();
            let edge = [0, 1, 2].map(|i| {
                let all = honest.iter().map(|p| p[i]);
                [all.clone().min().unwrap(), all.max().unwrap()]
            });
            // Whoever looks uncovered now is liquidated, as on any pool.
            let victim = &people[dice.roll(3) as usize].address;
            let h = held(&t, victim);
            let pick = |k: usize| {
                let mut some = Vec::new(e);
                for i in (0..3).filter(|i| h[*i][k] > 0) {
                    some.push_back(t.assets()[i].clone());
                }
                some
            };
            let percent = dice.of(&[100, 50, 20]);
            let _ = t
                .pool
                .try_new_auction(&0, victim, &pick(1), &pick(0), &percent);

            for _ in 0..3 {
                let who = &people[dice.roll(3) as usize].address;
                let mut list = Vec::new(e);
                for _ in 0..1 + dice.roll(4) {
                    let kind = dice.of(&[0, 1, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 6, 9]);
                    let (address, amount) = if kind == 6 {
                        let other = &people[dice.roll(3) as usize].address;
                        (other.clone(), dice.of(&[100, 50, 1]))
                    } else {
                        let whole = 1 + dice.roll(1_200) as i128;
                        let n = [whole * UNIT, whole, whole * UNIT / 7, 5_000 * UNIT];
                        (dice.of(&t.assets()).clone(), dice.of(&n))
                    };
                    list.push_back(pool::Request {
                        request_type: kind,
                        address,
                        amount,
                    });
                }
                // Fills are rare by chance, so some calls take over whatever is open.
                let open = people.iter().find(|p| {
                    let auction = t.pool.try_get_auction(&0, &p.address);
                    p.address != *who && matches!(auction, Ok(Ok(_)))
                });
                if let (Some(open), 0) = (open, dice.roll(2)) {
                    let part = dice.of(&[100, 50, 10, 1]);
                    list = t.requests(&[(FILL_LIQUIDATION, &open.address, part)]);
                }
                let was = held(&t, who);
                let flash = dice.roll(6) == 0;
                let r = if flash {
                    let loan = pool::FlashLoan {
                        amount: (1 + dice.roll(900) as i128) * UNIT,
                        asset: dice.of(&t.assets()).clone(),
                        contract: t.w.flash_receiver.clone(),
                    };
                    answer(t.door.try_flash_loan(who, &loan, &list))
                } else {
                    answer(t.door.try_submit(who, who, who, &list))
                };
                calls += 1;
                assert_eq!(t.min(), CLOSED);
                let is = held(&t, who);
                stopped += (r == not_covered()) as u32;
                if r != DONE {
                    assert_eq!(was, is);
                    continue;
                }
                done += 1;
                if is.iter().all(|a| a[1] == 0) {
                    continue;
                }
                let worse = (0..3).any(|i| is[i][0] < was[i][0] || is[i][1] > was[i][1]);
                took += worse as u32;
                fills += (worse && list.iter().any(|r| r.request_type == 6)) as u32;
                flashes += (worse && flash) as u32;
                let rates = t.assets().map(|a| {
                    let r = t.pool.get_reserve(a).data;
                    [r.b_rate, r.d_rate]
                });
                for corner in 0..8 {
                    let at = [0, 1, 2].map(|i| edge[i][corner >> i & 1]);
                    let (then, now) = (worth(&was, &rates, at), worth(&is, &rates, at));
                    let slack = 1_000 * at.iter().max().unwrap();
                    assert!(
                        now >= then.min(0) - slack,
                        "seed {seed}: {who:?} at {at:?}, {then} before and {now} after, {list:?}"
                    );
                }
            }
        }
    }
    std::println!(
        "seeds {first} to {}: {calls} calls, {done} accepted, {took} of them took something and \
         left a debt ({fills} with a fill, {flashes} flash loans), {stopped} not covered",
        first + seeds - 1
    );
    assert!(took > 0 && stopped > 0);
}

/// The name of the rule's number is not in the list that `submit` declares. A client sees 8.
#[test]
fn a_client_sees_the_rule_as_a_number() {
    let t = locked(New);
    t.rounds(1, BAD, BAD);
    let who = &t.spare.address;
    let list = t.requests(&[
        (SUPPLY_COLLATERAL, &t.w.ustry, 100),
        (BORROW, &t.w.usdc, 5_000),
    ]);
    let said = t.door.try_submit(who, who, who, &list);
    assert_eq!(said, Err(Err(InvokeError::Contract(8))));
}

/// The insurance fund sells a bad debt while every source lies about the buyer's collateral.
/// The only way to a debt that no test of the rule takes (planted mistake R08).
#[test]
fn a_bad_debt_is_not_taken_over_at_a_false_price() {
    use super::super::ceiling::Insurance;
    let said = [Deployed, New].map(|lock| {
        let t = locked(lock);
        let (e, usdc, ustry) = (&t.w.e, &t.w.usdc, &t.w.ustry);
        let fund = &t.w.backstop.address;
        let token = e.register_stellar_asset_contract_v2(t.owner.clone());
        let token = token.address();
        e.register_at(fund, Insurance, (token.clone(),));
        StellarAssetClient::new(e, &token).mint(fund, &(1_000 * UNIT));
        let buyer = Account::new(e, 3, &[usdc, ustry, &t.w.xlm, &token], 1_000 * UNIT);
        t.direct(&buyer, &[(SUPPLY_COLLATERAL, ustry, 100)])
            .unwrap();

        // USTRY really loses 95%, `user` is liquidated and half of the debt is left over.
        let low = ONE / 20;
        t.rounds(1, low, low);
        let debt = vec![e, usdc.clone()];
        let lot = vec![e, ustry.clone()];
        t.pool.new_auction(&0, &t.user.address, &debt, &lot, &100);
        t.rounds(5, low, low);
        let whole = [
            (FILL_LIQUIDATION, &t.user.address, 100),
            (REPAY, usdc, 60),
            (WITHDRAW_COLLATERAL, ustry, 2_000),
        ];
        t.direct(&t.spare, &whole).unwrap();
        t.pool.new_auction(&1, fund, &debt, &vec![e, token], &100);

        t.rounds(1, 100 * low, 100 * low);
        let before = all(&t, &buyer);
        let said = ask(&t, &buyer, &[(FILL_BAD_DEBT, fund, 100)]);
        assert!(lock == Deployed || all(&t, &buyer) == before);
        assert_eq!(t.min(), CLOSED);
        said
    });
    assert_eq!(said, [DONE, not_covered()]);
}

/// Units of a token with 7 decimals: 2, 1,000 and 100,000 tokens. With these a whole price fits.
const AMOUNTS: [i128; 3] = [20_000_005, 10_000_002_268, 1_000_000_063_684];

/// How far below `i128::MAX` can the price be? Only the value of the whole position has to
/// be the maximum, to the last unit. So with more tokens a lower price does it, and it is
/// the pool's own source alone that matters: the second one is honest here.
#[test]
fn with_a_factor_of_100_percent_the_value_counts_and_not_the_price() {
    let shut = AMOUNTS.map(|amount| {
        let t = locked(New);
        let (e, usdc, ustry) = (&t.w.e, &t.w.usdc, &t.w.ustry);
        let mut config = reserve_config(1);
        config.c_factor = 10_000_000;
        t.door.give_back(&t.w.admin);
        t.w.pool.queue_set_reserve(ustry, &config);
        e.ledger().with_mut(|l| l.timestamp += 7 * 86_400);
        t.pool.set_reserve(ustry);
        t.pool.propose_admin(&t.door.address);
        t.door.install();
        // The price at which this many units are worth the maximum.
        let whole = i128::MAX / amount;
        let price = whole * UNIT + (i128::MAX % amount * UNIT + amount - 1) / amount;
        let who = &t.spare.address;
        [price - 1, price].map(|price| {
            t.rounds(1, price, ONE);
            let request = |request_type, address: &Address, amount| pool::Request {
                request_type,
                address: address.clone(),
                amount,
            };
            let list = vec![
                e,
                request(SUPPLY_COLLATERAL, ustry, amount),
                request(BORROW, usdc, 100_000 * UNIT),
            ];
            let through = answer(t.door.try_submit(who, who, who, &list));
            let direct = t.pool.try_submit(who, who, who, &list).is_ok();
            let dollars = price / ONE;
            std::println!("{amount} units at {dollars} dollars: through the lock {through:?}, at the pool {direct}");
            !direct
        })
    });
    assert_eq!(shut, [[true; 2]; 3]);
}
