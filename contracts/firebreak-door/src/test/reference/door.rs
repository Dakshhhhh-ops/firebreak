//! The price door's own rules, on top of the pool's in `reference.rs`: which prices pass, what a
//! call through the door comes to, the ceiling, and what the owner can do.

use super::*;

// ---- the price: docs/DOOR.md, "What has to be true of a price"

/// Why a price doesn't pass, with the door's numbers.
pub const NO_RULE: u32 = 1;
pub const ABNORMAL: u32 = 2;
pub const CANNOT_JUDGE: u32 = 3;
pub const NO_SECOND_SOURCE: u32 = 4;
pub const POOL_PRICE_DIFFERS: u32 = 5;
/// The policy engine itself didn't answer.
pub const ENGINE_FAILED: u32 = 6;

/// The engine's policy for every asset here: the numbers in eval/thresholds.json, and a
/// second source that may be 6.9% off.
pub const RECORDS: usize = 19;
pub const MAX_DEV_BPS: i128 = 750;
pub const MAX_AGE: u64 = 600;
pub const REF_MAX_DEV_BPS: i128 = 690;
/// So many earlier prices have to be there, or nobody judges the newest: 9 in
/// eval/thresholds.json. MIN_HISTORY=<n> runs every test with another number.
pub fn min_history() -> usize {
    std::env::var("MIN_HISTORY").map_or(9, |n| n.parse().unwrap())
}
/// Seconds between two prices of a source.
pub const RESOLUTION: u64 = 300;

/// How far `price` is from `other`, in hundredths of a percent of `other`, rounded down.
fn distance(price: i128, other: i128) -> i128 {
    down((price - other).abs(), 10_000, other).unwrap_or(CLOSED) // CLOSED: more than any limit
}

/// The gap between two prices in basis points of `other`, as the engine measures it.
fn gap_bps(price: i128, other: i128) -> Option<i128> {
    if price <= 0 || other <= 0 {
        return None;
    }
    let diff = (price - other).abs();
    let bps = match diff.checked_mul(10_000) {
        Some(d) => d / other,
        None => diff / (other / 10_000).max(1),
    };
    Some(bps.min(u32::MAX as i128))
}

/// The same price with other decimals, rounded towards zero.
pub fn rescale(price: i128, from: u32, to: u32) -> i128 {
    if to >= from {
        price * 10i128.pow(to - from)
    } else {
        price / 10i128.pow(from - to)
    }
}

/// The middle one, or the mean of the two in the middle, rounded down.
pub fn median(mut prices: Vec<i128>) -> i128 {
    prices.sort();
    let n = prices.len();
    if n % 2 == 1 {
        prices[n / 2]
    } else {
        (prices[n / 2 - 1] + prices[n / 2]) / 2
    }
}

impl World {
    /// A price's time is at most 10 minutes ago, and at most one minute ahead.
    fn fresh(&self, at: u64) -> bool {
        at <= self.now + 60 && at + MAX_AGE >= self.now
    }

    /// The newest price of a source, in the feed's decimals.
    fn newest(&self, source: usize, a: usize, decimals: u32) -> Option<(i128, u64)> {
        let s = &self.sources[source];
        let (price, at) = *s.book[a].first().filter(|_| s.up)?;
        Some((rescale(price, s.decimals, decimals), at))
    }

    /// The prices before the newest one that count: in the order of time, above zero, and
    /// not older than 20 rounds.
    pub fn earlier(&self, a: usize) -> Vec<i128> {
        let book = &self.sources[FEED].book[a];
        let oldest = book[0].1.saturating_sub(RESOLUTION * (RECORDS as u64 + 1));
        let (mut prices, mut last) = (Vec::new(), book[0].1);
        for &(price, at) in book.iter().skip(1).take(RECORDS) {
            if price > 0 && at < last && at >= oldest {
                prices.push(price);
                last = at;
            }
        }
        prices
    }

    /// The second source is fresh and agrees with the newest price, so a move is real.
    fn confirmed(&self, a: usize) -> bool {
        let decimals = self.sources[FEED].decimals;
        let Some((price, _)) = self.newest(FEED, a, decimals) else {
            return false;
        };
        let second = self.newest(SECOND, a, decimals);
        // As the lock: a second price is only too old, never too new, and the gap is the
        // engine's deviation, with its own fallback when the product overflows.
        let second =
            second.filter(|(_, at)| self.has_second[a] && at.saturating_add(MAX_AGE) >= self.now);
        second.is_some_and(|(other, _)| gap_bps(price, other).is_some_and(|g| g <= REF_MAX_DEV_BPS))
    }

    /// Why the price of `a` doesn't pass, if it doesn't.
    pub fn objection(&self, a: usize) -> Option<u32> {
        // 1. The owner's rule and policy.
        let Some(rule) = self.door.rules[a] else {
            return Some(NO_RULE);
        };
        if !self.engine_works {
            return Some(ENGINE_FAILED);
        }
        let Some(second_decides) = self.policies[a] else {
            return Some(NO_RULE);
        };
        // 2. The newest price against the median of those before it.
        let decimals = self.sources[FEED].decimals;
        let Some((price, at)) = self.newest(FEED, a, decimals) else {
            return Some(CANNOT_JUDGE);
        };
        if price <= 0 || !self.fresh(at) {
            return Some(CANNOT_JUDGE);
        }
        let earlier = self.earlier(a);
        if earlier.len() < min_history() {
            return Some(CANNOT_JUDGE);
        }
        let jumped = distance(price, median(earlier)) > MAX_DEV_BPS;
        // 3. The second source.
        let second = self.newest(SECOND, a, decimals);
        let second =
            second.filter(|(price, at)| self.has_second[a] && *price > 0 && self.fresh(*at));
        let agrees = second.map(|(other, _)| distance(price, other) <= REF_MAX_DEV_BPS);
        if agrees == Some(false) || jumped && !second_decides {
            return Some(ABNORMAL);
        }
        if agrees.is_none() {
            return Some(NO_SECOND_SOURCE);
        }
        // 4. The price the pool is about to use.
        let Some((used, _)) = self.newest(ORACLE, a, rule.feed_decimals) else {
            return Some(CANNOT_JUDGE);
        };
        let close = used > 0 && distance(used, price) <= rule.max_gap_bps as i128;
        (!close).then_some(POOL_PRICE_DIFFERS)
    }
}

// ---- the door: docs/DOOR.md

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Answer {
    Done,
    /// The first asset whose price doesn't pass, and why.
    Refused(usize, u32),
}

/// The door's own numbers for a failure.
pub const NOT_INSTALLED: u32 = 1;
pub const OVER_CEILING: u32 = 2;
pub const FILL_ALONE: u32 = 3;
pub const ALREADY_CLOSED: u32 = 4;
pub const INVALID_RULE: u32 = 5;
/// Only with the worst-price rule: docs/WORST-PRICE.md
pub const NOT_COVERED: u32 = 8;

/// These never make a debt and never free collateral.
pub const HARMLESS: [u32; 4] = [SUPPLY, PLEDGE, REPAY, CANCEL];

/// A list of only these is passed on without a look at any price.
pub fn is_harmless(c: &Call) -> bool {
    c.loan.is_none() && c.asks.iter().all(|ask| HARMLESS.contains(&ask.kind))
}

impl World {
    /// What somebody owes or has as collateral, and everything the call asks for.
    fn judged(&self, c: &Call) -> [bool; ASSETS] {
        let me = &self.positions[c.from];
        let mut judged = [0, 1, 2].map(|a| me.owed[a] > 0 || me.pledged[a] > 0);
        let mut asked: Vec<At> = c.loan.iter().map(|(at, _)| *at).collect();
        for ask in &c.asks {
            match ask.kind {
                PLEDGE | TAKE_BACK | BORROW => asked.push(ask.at),
                FILL_LIQUIDATION | FILL_BAD_DEBT => {
                    let key = (ask.kind - FILL_LIQUIDATION, ask.at);
                    if let Some(auction) = self.auctions.get(&key) {
                        asked.extend(auction.bid.keys().chain(auction.lot.keys()));
                    }
                }
                _ => {}
            }
        }
        for at in asked {
            if at < ASSETS {
                judged[at] = true;
            }
        }
        judged
    }

    /// `submit` and `flash_loan` of the door.
    pub fn ask_door(&mut self, c: &Call) -> Res<Answer> {
        stop_if(!self.door.installed, NOT_INSTALLED)?;
        let before = self.positions[c.from];
        if !is_harmless(c) {
            let judged = self.judged(c);
            let fills = |kind: &u32| [FILL_LIQUIDATION, FILL_BAD_DEBT].contains(kind);
            let fills_only = cfg!(feature = "worst-price")
                && c.loan.is_none()
                && c.asks.iter().any(|ask| fills(&ask.kind))
                && c.asks
                    .iter()
                    .all(|ask| fills(&ask.kind) || HARMLESS.contains(&ask.kind));
            for a in (0..ASSETS).filter(|a| judged[*a]) {
                // Lock v3: in a real crash a fill alone goes on if the second source confirms
                // the abnormal price. The worst-price rule below still has to pass.
                let why = self.objection(a);
                let why = why.filter(|why| !(fills_only && *why == ABNORMAL && self.confirmed(a)));
                if let Some(why) = why {
                    // The closed pool still does what ends without a debt.
                    let done = self.attempt(|w| w.pool(c)).is_ok();
                    let refused = Answer::Refused(a, why);
                    return Ok(if done { Answer::Done } else { refused });
                }
            }
        }
        self.min_collateral = self.door.normal.ok_or(None)?;
        self.pool(c)?;
        self.min_collateral = CLOSED;
        let after = self.positions[c.from];
        if after.in_debt() {
            let asks_for = |kinds: &[u32]| c.asks.iter().any(|ask| kinds.contains(&ask.kind));
            let takes = c.loan.is_some() || asks_for(&[BORROW, TAKE_BACK]);
            let fills = asks_for(&[FILL_LIQUIDATION, FILL_BAD_DEBT]);
            stop_if(takes && fills, FILL_ALONE)?;
            let counts = self.count_what_left(&before, &after)?;
            if cfg!(feature = "worst-price") && counts {
                stop_if(!self.covered_at_the_worst(&after)?, NOT_COVERED)?;
            }
        }
        Ok(Answer::Done)
    }

    /// "The worst-price rule": with every asset at the price of the last 20 that is worst
    /// for this position, the collateral still covers the debt, by the pool's own factors.
    /// This tries all 20.
    pub fn covered_at_the_worst(&self, p: &Position) -> Res<bool> {
        // A price can be any number. In two halves its products stay small enough to add up.
        const HALF: i128 = 10_000_000_000_000_000_000;
        let times = |net: i128, price: i128| -> Res<i128> { net.checked_mul(price).ok_or(None) };
        let (mut upper, mut lower) = (0, 0);
        for a in (0..ASSETS).filter(|a| p.pledged[*a] > 0 || p.owed[*a] > 0) {
            let (r, t) = (self.grown(a)?, &self.terms[a]);
            let good = down(down(p.pledged[a], r.b_rate, ONE12)?, t.c_factor, ONE7)?;
            let bad = up(up(p.owed[a], r.d_rate, ONE12)?, ONE7, t.l_factor)?;
            let last = self.sources[FEED].book[a].iter().take(RECORDS + 1);
            let mut worst = None;
            for (price, _) in last.filter(|(price, _)| *price > 0) {
                let net = good - bad;
                let value = (times(net, price / HALF)?, times(net, price % HALF)?);
                worst = Some(worst.map_or(value, |so_far| value.min(so_far)));
            }
            let (u, l) = worst.ok_or(None)?;
            upper = plus(upper, u)?;
            lower = plus(lower, l)?;
        }
        Ok(plus(upper, lower.div_euclid(HALF))? >= 0)
    }

    /// "The ceiling": new debt counts, and so does collateral that left out of step with
    /// repaid debt. If 70% of a debt is still owed, 70% of the collateral must still be
    /// there. The debt that shrank least decides. Every rounding counts too much. Answers
    /// whether anything counted.
    fn count_what_left(&mut self, before: &Position, after: &Position) -> Res<bool> {
        let mut any = false;
        let mut still_owed = 0;
        for a in 0..ASSETS {
            let (was, is) = (before.owed[a], after.owed[a]);
            if is > 0 {
                let part = if is < was { up(is, ONE12, was)? } else { ONE12 };
                still_owed = still_owed.max(part);
            }
        }
        for a in 0..ASSETS {
            let debt = (after.owed[a] - before.owed[a]).max(0);
            let should_stay = up(before.pledged[a], still_owed, ONE12)?;
            let taken = (should_stay - after.pledged[a]).max(0);
            if debt > 0 || taken > 0 {
                any = true;
                let r = self.grown(a)?;
                let tokens = up(debt * r.d_rate + taken * r.b_rate, 1, ONE12)?;
                let cap = self.door.rules[a].map_or(0, |rule| rule.cap);
                stop_if(self.used(a) + tokens > cap, OVER_CEILING)?;
                self.door.left.push((self.now / 3600, a, tokens));
            }
        }
        Ok(any)
    }

    /// What counts now: this clock hour and the one before it.
    pub fn used(&self, a: usize) -> i128 {
        let recent = |hour: u64| hour + 1 >= self.now / 3600;
        let left = self.door.left.iter();
        left.filter(|(hour, asset, _)| *asset == a && recent(*hour))
            .map(|(_, _, tokens)| tokens)
            .sum()
    }
}

// ---- the owner at the door. The owner signs each of these.

/// The signatures in a call that the owner makes to the door: the owner's, and the door's
/// own for what it asks of the pool.
fn owner_and_door(who: At) -> bool {
    who == OWNER || who == DOOR
}

impl World {
    pub fn install(&mut self) -> Res<()> {
        if self.admin == DOOR {
            self.propose_admin(DOOR); // takes back an offer to somebody else
        }
        self.accept_admin(owner_and_door)?;
        stop_if(self.admin != DOOR, NOT_INSTALLED)?;
        stop_if(self.min_collateral == CLOSED, ALREADY_CLOSED)?;
        self.door.normal = Some(self.min_collateral);
        self.door.installed = true;
        self.min_collateral = CLOSED;
        Ok(())
    }

    /// The way out. The role moves at once if the new admin signs too.
    pub fn give_back(&mut self, to: At, to_signs: bool) -> Res<()> {
        crash_if(!owner_and_door(self.admin))?;
        self.min_collateral = self.door.normal.ok_or(None)?;
        self.propose_admin(to);
        let signed = |who| owner_and_door(who) || to_signs;
        let _ = self.attempt(|w| w.accept_admin(signed));
        self.door.installed = false;
        Ok(())
    }

    pub fn set_rule(&mut self, a: usize, cap: i128, max_gap_bps: u32) -> Res<()> {
        crash_if(!self.engine_works)?;
        let judged = self.policies[a].is_some() && self.has_second[a];
        let wrong = !judged || cap < 0 || max_gap_bps >= 10_000;
        stop_if(wrong, INVALID_RULE)?;
        crash_if(!self.sources[FEED].up)?;
        self.door.rules[a] = Some(Rule {
            cap,
            max_gap_bps,
            feed_decimals: self.sources[FEED].decimals,
        });
        Ok(())
    }

    /// The pool's `update_pool` through the door. The number is kept, and the pool stays closed.
    pub fn door_update_pool(&mut self, take_rate: u32, positions: u32, min: i128) -> Res<()> {
        crash_if(!owner_and_door(self.admin))?;
        self.update_pool(take_rate, positions, min)?;
        self.door.normal = Some(min);
        if self.door.installed {
            self.min_collateral = CLOSED;
        }
        Ok(())
    }

    pub fn door_set_status(&mut self, status: u32) -> Res<()> {
        crash_if(!owner_and_door(self.admin))?;
        self.set_status(status)
    }
}
