//! The same rules a second time, in a program of its own.
//!
//! What does Blend's pool answer, what does the price door answer, and what does
//! everybody own afterwards? This file works it out with plain numbers. It calls and
//! copies nothing from the contracts. `compare.rs` lets simulated users act on both
//! and stops at the first unit of difference.
//!
//! Written from Blend's published code (blend-contracts-v2, commit 0bf9b74, the names
//! of its files are given below), docs/DOOR.md and docs/SPEC.md. One function per rule.
//! The order matters: the first rule that is broken decides the answer.
//!
//! Not in here: BLND rewards, and changes to an asset's own settings.

extern crate std;

use std::{collections::BTreeMap, vec::Vec};

/// Everybody and everything with an address is a number here. The pool's assets come first.
pub type At = usize;
pub const ASSETS: usize = 3;
/// The token that the pool's insurance fund ("backstop") holds.
pub const FUND_TOKEN: At = 3;
pub const POOL: At = 4;
pub const FUND: At = 5;
pub const DOOR: At = 6;
/// Gets the money of every flash loan, and keeps it.
pub const RECEIVER: At = 7;
/// Owns the door, and the pool while the door is not in charge.
pub const OWNER: At = 8;
/// The first of the ten simulated users.
pub const USERS: At = 9;
pub const EVERYBODY: usize = USERS + 10;

// Blend's request types.
pub const SUPPLY: u32 = 0;
pub const WITHDRAW: u32 = 1;
pub const PLEDGE: u32 = 2;
pub const TAKE_BACK: u32 = 3;
pub const BORROW: u32 = 4;
pub const REPAY: u32 = 5;
pub const FILL_LIQUIDATION: u32 = 6;
pub const FILL_BAD_DEBT: u32 = 7;
pub const FILL_INTEREST: u32 = 8;
pub const CANCEL: u32 = 9;

// Kinds of auction.
pub const LIQUIDATION: u32 = 0;
pub const BAD_DEBT: u32 = 1;
pub const INTEREST: u32 = 2;

/// 1 with 7 and with 12 decimals.
pub const ONE7: i128 = 10_000_000;
pub const ONE12: i128 = 1_000_000_000_000;
const YEAR: i128 = 31_536_000;
const DAY: u64 = 86_400;
/// `min_collateral` while the door is closed.
pub const CLOSED: i128 = i128::MAX;

// ---- answers and numbers

/// A failure: the contract's number, or `None` if it stops without one.
pub type Res<T> = Result<T, Option<u32>>;

fn stop_if(bad: bool, code: u32) -> Res<()> {
    if bad {
        Err(Some(code))
    } else {
        Ok(())
    }
}

/// For everything a contract doesn't expect: it stops, and gives no number.
pub fn crash_if(bad: bool) -> Res<()> {
    if bad {
        Err(None)
    } else {
        Ok(())
    }
}

fn plus(a: i128, b: i128) -> Res<i128> {
    a.checked_add(b).ok_or(None)
}

/// `a * b / c` and the rest, for numbers from zero up. `a * b` may be larger than any
/// number here, so this goes through `a` one binary digit at a time and divides as it
/// goes, like a long division on paper.
pub fn divide(a: i128, b: i128, c: i128) -> Res<(i128, i128)> {
    assert!(a >= 0 && b >= 0 && c >= 0);
    crash_if(c == 0)?;
    let once = (b / c, b % c);
    // So far, `whole * c + rest` is the product, and `rest` is below `c`.
    let (mut whole, mut rest) = (0, 0);
    for digit in (0..127).rev() {
        let twice = (whole, rest);
        let more = if (a >> digit) & 1 == 1 { once } else { (0, 0) };
        for (w, r) in [twice, more] {
            whole = plus(whole, w)?;
            rest -= c - r;
            if rest < 0 {
                rest += c;
            } else {
                whole = plus(whole, 1)?;
            }
        }
    }
    Ok((whole, rest))
}

/// `a * b / c`, rounded down.
pub fn down(a: i128, b: i128, c: i128) -> Res<i128> {
    Ok(divide(a, b, c)?.0)
}

/// `a * b / c`, rounded up.
pub fn up(a: i128, b: i128, c: i128) -> Res<i128> {
    let (whole, rest) = divide(a, b, c)?;
    plus(whole, (rest > 0) as i128)
}

// ---- what there is

/// The owner's settings for an asset. 7 decimals, except the last.
#[derive(Clone, Debug)]
pub struct Terms {
    /// How much of a collateral's value counts, and by what a debt's value is divided.
    pub c_factor: i128,
    pub l_factor: i128,
    /// The part of the deposits that should be lent out, and the most that a loan may leave lent out.
    pub util: i128,
    pub max_util: i128,
    pub r_base: i128,
    pub r_one: i128,
    pub r_two: i128,
    pub r_three: i128,
    pub reactivity: i128,
    /// The most deposits, in tokens.
    pub supply_cap: i128,
}

/// What the pool keeps for an asset. Debts and deposits are counted in shares, whose
/// price in tokens (`d_rate`, `b_rate`, 12 decimals) grows with the interest.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Reserve {
    pub d_rate: i128,
    pub b_rate: i128,
    pub ir_mod: i128,
    pub d_supply: i128,
    pub b_supply: i128,
    /// The fund's part of the interest, in tokens.
    pub credit: i128,
    pub last_time: u64,
}

/// Shares of one account. Zero stands for "has none".
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Position {
    pub owed: [i128; ASSETS],
    pub pledged: [i128; ASSETS],
    /// Deposits that are not collateral.
    pub lent: [i128; ASSETS],
}

impl Position {
    fn count(&self) -> usize {
        let both = self.owed.iter().chain(&self.pledged);
        both.filter(|shares| **shares > 0).count()
    }
    pub fn in_debt(&self) -> bool {
        self.owed != [0; ASSETS]
    }
}

/// What the buyer pays (`bid`) and gets (`lot`), by asset or [`FUND_TOKEN`], and the first
/// ledger that counts.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Auction {
    pub bid: BTreeMap<usize, i128>,
    pub lot: BTreeMap<usize, i128>,
    pub block: u32,
}

/// A price source. Each asset's prices with their times, the newest first.
#[derive(Clone, Debug, PartialEq)]
pub struct Source {
    pub up: bool,
    pub decimals: u32,
    pub book: [Vec<(i128, u64)>; ASSETS],
}

/// The source that the pool uses, the one that is judged, and the one it is compared with.
pub const ORACLE: usize = 0;
pub const FEED: usize = 1;
pub const SECOND: usize = 2;

/// The owner's rule for an asset at the door, and whether the second source alone
/// decides after a jump (`require_ref`).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rule {
    pub cap: i128,
    pub max_gap_bps: u32,
    pub feed_decimals: u32,
}

#[derive(Clone, Debug)]
pub struct Door {
    pub installed: bool,
    /// The owner's own `min_collateral`.
    pub normal: Option<i128>,
    pub rules: [Option<Rule>; ASSETS],
    /// Everything that ever counted against a ceiling: clock hour, asset, tokens.
    pub left: Vec<(u64, usize, i128)>,
}

#[derive(Clone, Debug)]
pub struct World {
    pub now: u64,
    pub ledger: u32,
    /// Tokens outside the pool's books: the three assets and the fund's token.
    pub money: [[i128; 4]; EVERYBODY],
    /// What the pool may take from an account without asking again.
    pub allowed: [[i128; ASSETS]; EVERYBODY],
    pub terms: [Terms; ASSETS],
    pub reserves: [Reserve; ASSETS],
    pub positions: [Position; EVERYBODY],
    /// By kind and by whose debt it is.
    pub auctions: BTreeMap<(u32, At), Auction>,
    /// The pool's own settings.
    pub status: u32,
    pub take_rate: i128,
    pub max_positions: usize,
    pub min_collateral: i128,
    pub admin: At,
    /// To whom the admin role is on offer, and until which ledger.
    pub offer: Option<(At, u32)>,
    /// The part of the fund that people want back. 7 decimals.
    pub queued: i128,
    pub sources: [Source; 3],
    /// Whether an asset has a policy, and its `require_ref`.
    pub policies: [Option<bool>; ASSETS],
    pub engine_works: bool,
    pub door: Door,
    /// The tokens in the order of their addresses. They move in this order.
    pub order: [usize; ASSETS],
}

// ---- interest: pool/reserve.rs and pool/interest.rs

impl Reserve {
    fn debts(&self) -> Res<i128> {
        up(self.d_supply, self.d_rate, ONE12)
    }
    fn deposits(&self) -> Res<i128> {
        down(self.b_supply, self.b_rate, ONE12)
    }
    /// The part of the deposits that is lent out. 7 decimals, rounded up.
    fn in_use(&self) -> Res<i128> {
        let (debts, deposits) = (self.debts()?, self.deposits()?);
        if debts == 0 {
            Ok(0)
        } else if debts >= deposits {
            Ok(ONE7)
        } else {
            up(debts, ONE7, deposits)
        }
    }
}

/// Interest for a year: slow up to the target, faster up to 95%, steep above.
fn yearly_rate(t: &Terms, in_use: i128, ir_mod: i128) -> Res<i128> {
    let high = 9_500_000;
    if in_use <= t.util {
        let part = up(in_use, ONE7, t.util)?;
        up(up(part, t.r_one, ONE7)? + t.r_base, ir_mod, ONE7)
    } else if in_use <= high {
        let part = up(in_use - t.util, ONE7, high - t.util)?;
        up(up(part, t.r_two, ONE7)? + t.r_one + t.r_base, ir_mod, ONE7)
    } else {
        let part = up(in_use - high, ONE7, ONE7 - high)?;
        let steep = up(part, t.r_three, ONE7)?;
        Ok(steep + up(ir_mod, t.r_two + t.r_one + t.r_base, ONE7)?)
    }
}

impl World {
    /// An asset as it is now, with the interest since it was last written.
    pub fn grown(&self, a: usize) -> Res<Reserve> {
        let (mut r, t) = (self.reserves[a], &self.terms[a]);
        let secs = (self.now - r.last_time) as i128;
        r.last_time = self.now;
        let in_use = r.in_use()?;
        if secs == 0 || r.b_supply == 0 || in_use == 0 {
            return Ok(r);
        }
        let rate = yearly_rate(t, in_use, r.ir_mod)?;
        // The rate drifts up while too much is lent out, and down while too little is.
        let drift = down(secs * (in_use - t.util).abs(), t.reactivity, ONE7)?;
        r.ir_mod = if in_use >= t.util {
            (r.ir_mod + drift).min(10 * ONE7)
        } else {
            (r.ir_mod - drift).max(ONE7 / 10)
        };
        let growth = ONE12 + up(secs * ONE12 / YEAR, rate, ONE7)?;
        let (debts, deposits) = (r.debts()?, r.deposits()?);
        r.d_rate = up(growth, r.d_rate, ONE12)?;
        let interest = r.debts()? - debts;
        if interest > 0 {
            let for_the_fund = down(interest, self.take_rate, ONE7)?;
            r.credit += for_the_fund;
            r.b_rate = down(deposits + interest - for_the_fund, ONE12, r.b_supply)?;
        }
        Ok(r)
    }

    /// Lets the interest of all assets grow until now. Blend stores only the assets that a
    /// call `used`, so the others are put back afterwards: see `keep`.
    pub fn grow(&mut self) -> Res<[Reserve; ASSETS]> {
        let stored = self.reserves;
        for a in 0..ASSETS {
            self.reserves[a] = self.grown(a)?;
        }
        Ok(stored)
    }

    fn keep(&mut self, used: [bool; ASSETS], stored: [Reserve; ASSETS]) {
        for a in 0..ASSETS {
            if !used[a] {
                self.reserves[a] = stored[a];
            }
        }
    }
}

// ---- health: pool/health_factor.rs and pool/pool.rs

/// What a position is worth at the pool's prices: the way Blend counts it, and in full.
#[derive(Clone, Copy, Debug)]
pub struct Worth {
    pub collateral: i128,
    pub collateral_full: i128,
    pub debt: i128,
    pub debt_full: i128,
    /// 1 in the pool's price source.
    pub one: i128,
}

impl Worth {
    /// Collateral divided by debt is below `limit` (7 decimals).
    fn below(&self, limit: i128) -> Res<bool> {
        if self.debt == 0 {
            return Ok(false);
        }
        let health = down(self.collateral, self.one, self.debt)?;
        Ok(health < down(self.one, limit, ONE7)?)
    }
    fn above(&self, limit: i128) -> Res<bool> {
        if self.debt == 0 {
            return Ok(true);
        }
        let health = down(self.collateral, self.one, self.debt)?;
        Ok(health > up(self.one, limit, ONE7)?)
    }
}

impl World {
    /// The price the pool uses. It takes any price above zero that is less than a day old.
    fn pool_price(&self, a: usize) -> Res<i128> {
        let newest = self.sources[ORACLE].book[a].first();
        let (price, at) = *newest.ok_or(None)?;
        stop_if(at + DAY < self.now || price <= 0, 1210)?;
        Ok(price)
    }

    pub fn worth(&self, p: &Position) -> Res<Worth> {
        crash_if(!self.sources[ORACLE].up)?;
        let mut w = Worth {
            collateral: 0,
            collateral_full: 0,
            debt: 0,
            debt_full: 0,
            one: 10i128.pow(self.sources[ORACLE].decimals),
        };
        for a in 0..ASSETS {
            if p.pledged[a] == 0 && p.owed[a] == 0 {
                continue;
            }
            let (price, t) = (self.pool_price(a)?, &self.terms[a]);
            if p.pledged[a] > 0 {
                let tokens = down(p.pledged[a], self.reserves[a].b_rate, ONE12)?;
                w.collateral += down(price, down(tokens, t.c_factor, ONE7)?, ONE7)?;
                w.collateral_full += down(price, tokens, ONE7)?;
            }
            if p.owed[a] > 0 {
                let tokens = up(p.owed[a], self.reserves[a].d_rate, ONE12)?;
                w.debt += up(price, up(tokens, ONE7, t.l_factor)?, ONE7)?;
                w.debt_full += up(price, tokens, ONE7)?;
            }
        }
        Ok(w)
    }
}

// ---- requests: pool/submit.rs and pool/actions.rs

#[derive(Clone, Copy, Debug)]
pub struct Ask {
    pub kind: u32,
    /// The asset, or whose auction it is.
    pub at: At,
    /// Tokens, or the percentage of an auction.
    pub amount: i128,
}

/// `submit`, `submit_with_allowance` or, with a loan, `flash_loan`.
#[derive(Clone, Debug)]
pub struct Call {
    pub from: At,
    pub payer: At,
    pub to: At,
    pub by_allowance: bool,
    /// Asset and amount. The money goes to [`RECEIVER`].
    pub loan: Option<(At, i128)>,
    pub asks: Vec<Ask>,
}

/// What a call has to settle at its end.
#[derive(Default)]
pub struct Open {
    comes_in: [i128; ASSETS],
    goes_out: [i128; ASSETS],
    used: [bool; ASSETS],
    borrowed: [bool; ASSETS],
    check: bool,
}

fn asset(at: At) -> Res<usize> {
    crash_if(at >= ASSETS)?; // the pool doesn't know this address
    Ok(at)
}

impl World {
    /// Does all of it, or nothing.
    pub fn attempt<T>(&mut self, what: impl FnOnce(&mut World) -> Res<T>) -> Res<T> {
        let mut next = self.clone();
        let answer = what(&mut next)?;
        *self = next;
        Ok(answer)
    }

    fn pay(&mut self, token: usize, from: At, to: At, amount: i128) -> Res<()> {
        stop_if(self.money[from][token] < amount, 10)?;
        self.money[from][token] -= amount;
        self.money[to][token] += amount;
        Ok(())
    }

    /// No loans and no cancelled auctions unless the pool is active, no deposits if it is frozen.
    fn status_allows(&self, kind: u32) -> Res<()> {
        let active_only = kind == BORROW || kind == CANCEL;
        let deposit = kind == SUPPLY || kind == PLEDGE;
        stop_if(
            self.status > 1 && active_only || self.status > 3 && deposit,
            1206,
        )
    }

    fn borrow(&mut self, who: At, a: usize, amount: i128) -> Res<()> {
        let shares = up(amount, ONE12, self.reserves[a].d_rate)?;
        stop_if(shares <= 0, 1218)?;
        self.positions[who].owed[a] = plus(self.positions[who].owed[a], shares)?;
        self.reserves[a].d_supply = plus(self.reserves[a].d_supply, shares)?;
        stop_if(self.reserves[a].in_use()? >= ONE7, 1207)
    }

    /// Everything a user can ask of the pool.
    pub fn pool(&mut self, c: &Call) -> Res<()> {
        stop_if([c.from, c.payer, c.to].contains(&POOL), 1200)?;
        let stored = self.grow()?;
        let positions = self.positions[c.from].count();
        let open = self.requests(c)?;
        self.end_state_allowed(c.from, positions, &open)?;
        if let Some((at, amount)) = c.loan {
            self.pay(at, POOL, RECEIVER, amount)?;
        }
        self.settle(c, &open)?;
        self.keep(open.used, stored);
        Ok(())
    }

    /// The loan and then the requests, one after the other.
    pub fn requests(&mut self, c: &Call) -> Res<Open> {
        let mut open = Open::default();
        if let Some((at, amount)) = c.loan {
            self.status_allows(BORROW)?;
            let a = asset(at)?;
            self.borrow(c.from, a, amount.max(0))?;
            (open.used[a], open.borrowed[a], open.check) = (true, true, true);
        }
        for ask in &c.asks {
            self.request(c.from, ask, &mut open)?;
        }
        Ok(open)
    }

    fn request(&mut self, from: At, ask: &Ask, open: &mut Open) -> Res<()> {
        let amount = ask.amount;
        stop_if(amount < 0, 8)?;
        self.status_allows(ask.kind)?;
        match ask.kind {
            SUPPLY | PLEDGE => {
                let a = asset(ask.at)?;
                let (me, r) = (&mut self.positions[from], &mut self.reserves[a]);
                let shares = down(amount, ONE12, r.b_rate)?;
                stop_if(shares <= 0, 1216)?;
                let mine = if ask.kind == SUPPLY {
                    &mut me.lent[a]
                } else {
                    &mut me.pledged[a]
                };
                *mine = plus(*mine, shares)?;
                r.b_supply = plus(r.b_supply, shares)?;
                open.comes_in[a] = plus(open.comes_in[a], amount)?;
                open.used[a] = true;
                stop_if(r.deposits()? > self.terms[a].supply_cap, 1220)
            }
            WITHDRAW | TAKE_BACK => {
                let a = asset(ask.at)?;
                let (me, r) = (&mut self.positions[from], &mut self.reserves[a]);
                let mine = if ask.kind == WITHDRAW {
                    &mut me.lent[a]
                } else {
                    open.check = true;
                    &mut me.pledged[a]
                };
                // Asking for more than there is gives all there is.
                let (mut shares, mut tokens) = (up(amount, ONE12, r.b_rate)?, amount);
                if shares > *mine {
                    (shares, tokens) = (*mine, down(*mine, r.b_rate, ONE12)?);
                }
                stop_if(shares <= 0, 1217)?;
                *mine -= shares;
                r.b_supply -= shares;
                stop_if(r.in_use()? >= ONE7, 1207)?;
                open.goes_out[a] = plus(open.goes_out[a], tokens)?;
                open.used[a] = true;
                Ok(())
            }
            BORROW => {
                let a = asset(ask.at)?;
                self.borrow(from, a, amount)?;
                open.goes_out[a] = plus(open.goes_out[a], amount)?;
                (open.used[a], open.borrowed[a], open.check) = (true, true, true);
                Ok(())
            }
            REPAY => {
                let a = asset(ask.at)?;
                let (mine, r) = (&mut self.positions[from].owed[a], &mut self.reserves[a]);
                let mut shares = down(amount, ONE12, r.d_rate)?;
                open.comes_in[a] = plus(open.comes_in[a], amount)?;
                if shares > *mine {
                    // The payer sends all of it and gets back what is too much.
                    let too_much = amount - up(*mine, r.d_rate, ONE12)?;
                    stop_if(too_much < 0, 8)?;
                    open.goes_out[a] = plus(open.goes_out[a], too_much)?;
                    shares = *mine;
                }
                stop_if(shares <= 0, 1219)?;
                *mine -= shares;
                r.d_supply -= shares;
                open.used[a] = true;
                Ok(())
            }
            FILL_LIQUIDATION | FILL_BAD_DEBT | FILL_INTEREST => {
                self.fill(from, ask.kind - FILL_LIQUIDATION, ask.at, amount, open)
            }
            CANCEL => {
                let mine = self.auctions.remove(&(LIQUIDATION, from));
                stop_if(mine.is_none(), 1200)?;
                open.check = true;
                Ok(())
            }
            _ => Err(Some(1200)),
        }
    }

    /// The rules for the state after all requests.
    fn end_state_allowed(&self, from: At, positions: usize, open: &Open) -> Res<()> {
        let me = &self.positions[from];
        let more = me.count() > positions;
        stop_if(more && me.count() > self.max_positions, 1208)?;
        stop_if(self.auctions.contains_key(&(LIQUIDATION, from)), 1212)?;
        for a in 0..ASSETS {
            let r = &self.reserves[a];
            stop_if(
                open.borrowed[a] && r.in_use()? > self.terms[a].max_util,
                1207,
            )?;
        }
        if open.check && me.in_debt() {
            let worth = self.worth(me)?;
            stop_if(worth.below(10_000_100)?, 1205)?;
            stop_if(worth.collateral < self.min_collateral, 1224)?;
        }
        Ok(())
    }

    /// Without an allowance the payer sends everything and gets everything. With one, only
    /// the difference moves. The first token that is short decides the answer.
    fn settle(&mut self, c: &Call, open: &Open) -> Res<()> {
        if !c.by_allowance && c.loan.is_none() {
            for a in self.order {
                self.pay(a, c.payer, POOL, open.comes_in[a])?;
            }
            for a in self.order {
                self.pay(a, POOL, c.to, open.goes_out[a])?;
            }
            return Ok(());
        }
        for a in self.order {
            let due = open.comes_in[a] - open.goes_out[a];
            if due > 0 {
                stop_if(self.allowed[c.payer][a] < due, 9)?;
                self.allowed[c.payer][a] -= due;
                self.pay(a, c.payer, POOL, due)?;
            } else {
                self.pay(a, POOL, c.to, -due)?;
            }
        }
        Ok(())
    }
}

// ---- auctions: auctions/*.rs and pool/bad_debt.rs

impl World {
    /// Takes over a part of an auction. The longer it has run, the more it gives: its lot
    /// grows from nothing to all of it in 200 ledgers, then its price falls to nothing in
    /// the next 200.
    fn fill(&mut self, from: At, kind: u32, whose: At, amount: i128, open: &mut Open) -> Res<()> {
        stop_if(whose == from, 1211)?;
        let auction = self.auctions.get(&(kind, whose)).cloned().ok_or(None)?;
        let percent = (amount as u64) as i128; // Blend drops what doesn't fit into 64 bits
        stop_if(percent == 0 || percent > 100, 1200)?;
        crash_if(self.ledger < auction.block)?; // it starts with the next ledger
        let half_percents = (self.ledger - auction.block) as i128;
        let lot_part = half_percents.min(200) * ONE7 / 200;
        let bid_part = (400 - half_percents).clamp(0, 200) * ONE7 / 200;
        let mut rest = Auction {
            block: auction.block,
            ..Auction::default()
        };
        let (mut pays, mut gets) = ([0; 4], [0; 4]);
        for (i, all) in auction.bid {
            let part = up(all, percent, 100)?;
            pays[i] = up(part, bid_part, ONE7)?;
            if all > part {
                rest.bid.insert(i, all - part);
            }
        }
        for (i, all) in auction.lot {
            let part = down(all, percent, 100)?;
            gets[i] = down(part, lot_part, ONE7)?;
            if all > part {
                rest.lot.insert(i, all - part);
            }
        }
        let whole = rest.bid.is_empty() && rest.lot.is_empty();
        match kind {
            LIQUIDATION => {
                for a in 0..ASSETS {
                    self.move_debt(a, whose, from, pays[a], open)?;
                    stop_if(self.positions[whose].pledged[a] < gets[a], 8)?;
                    self.positions[whose].pledged[a] -= gets[a];
                    self.positions[from].pledged[a] += gets[a];
                    open.used[a] |= gets[a] > 0;
                }
                if whole && self.is_hopeless(whose) {
                    self.fund_takes_debt_of(whose, open)?;
                }
                open.check = true;
            }
            BAD_DEBT => {
                for (a, shares) in pays.into_iter().enumerate().take(ASSETS) {
                    self.move_debt(a, whose, from, shares, open)?;
                }
                self.pay(FUND_TOKEN, FUND, from, gets[FUND_TOKEN])?;
                if whole && self.fund_is_empty() {
                    self.lenders_take_debt_of_fund(open)?;
                }
                open.check = true;
            }
            _ => {
                self.pay(FUND_TOKEN, from, FUND, pays[FUND_TOKEN])?;
                for a in self.order {
                    if gets[a] > 0 {
                        self.reserves[a].credit -= gets[a];
                        self.pay(a, POOL, from, gets[a])?;
                        open.used[a] = true;
                    }
                }
            }
        }
        if whole {
            self.auctions.remove(&(kind, whose));
        } else {
            self.auctions.insert((kind, whose), rest);
        }
        Ok(())
    }

    fn move_debt(&mut self, a: usize, from: At, to: At, shares: i128, open: &mut Open) -> Res<()> {
        stop_if(self.positions[from].owed[a] < shares, 8)?;
        self.positions[from].owed[a] -= shares;
        self.positions[to].owed[a] += shares;
        open.used[a] |= shares > 0;
        Ok(())
    }

    /// In debt, and no collateral left to sell.
    fn is_hopeless(&self, who: At) -> bool {
        self.positions[who].in_debt() && self.positions[who].pledged == [0; ASSETS]
    }

    fn fund_takes_debt_of(&mut self, who: At, open: &mut Open) -> Res<()> {
        for a in 0..ASSETS {
            self.move_debt(a, who, FUND, self.positions[who].owed[a], open)?;
        }
        Ok(())
    }

    /// Blend's measure of a fund: 1 (7 decimals) stands for 100,000 BLND and as many USDC.
    /// Here each of the fund's tokens stands for one BLND and one USDC.
    fn fund_strength(&self) -> i128 {
        let tokens = self.money[FUND][FUND_TOKEN] / ONE7;
        let product = [tokens; 5].into_iter().fold(ONE7, i128::saturating_mul);
        product / 10i128.pow(25)
    }

    fn fund_is_empty(&self) -> bool {
        self.fund_strength() < 3
    }

    /// Nobody pays the fund's debts any more, so every deposit is worth less.
    fn lenders_take_debt_of_fund(&mut self, open: &mut Open) -> Res<()> {
        for a in 0..ASSETS {
            let shares = std::mem::take(&mut self.positions[FUND].owed[a]);
            if shares > 0 {
                let r = &mut self.reserves[a];
                r.d_supply -= shares;
                let loss = up(up(shares, r.d_rate, ONE12)?, ONE12, r.b_supply)?;
                r.b_rate = (r.b_rate - loss).max(0);
                open.used[a] = true;
            }
        }
        Ok(())
    }

    /// Anybody may move a debt without collateral to the fund, or from an empty fund to
    /// the lenders.
    pub fn bad_debt(&mut self, who: At) -> Res<()> {
        let (stored, mut open) = (self.grow()?, Open::default());
        if who == FUND {
            stop_if(self.auctions.contains_key(&(BAD_DEBT, FUND)), 1212)?;
            let due = self.positions[FUND].in_debt() && self.fund_is_empty();
            stop_if(!due, 1200)?;
            self.lenders_take_debt_of_fund(&mut open)?;
        } else {
            stop_if(self.auctions.contains_key(&(LIQUIDATION, who)), 1212)?;
            stop_if(!self.is_hopeless(who), 1200)?;
            self.fund_takes_debt_of(who, &mut open)?;
        }
        self.keep(open.used, stored);
        Ok(())
    }

    /// Anybody may start an auction. Nothing else changes.
    pub fn new_auction(
        &mut self,
        kind: u32,
        whose: At,
        bid: &[At],
        lot: &[At],
        percent: u32,
    ) -> Res<()> {
        let twice = |list: &[At]| (1..list.len()).any(|i| list[..i].contains(&list[i]));
        stop_if(twice(bid) || twice(lot) || kind > INTEREST, 1200)?;
        let stored = self.grow()?;
        let mut auction = match kind {
            LIQUIDATION => self.liquidation(whose, bid, lot, percent as i128)?,
            _ => {
                stop_if(whose != FUND || percent != 100, 1200)?;
                stop_if(self.auctions.contains_key(&(kind, FUND)), 1212)?;
                if kind == BAD_DEBT {
                    self.sale_of_bad_debt(bid, lot)?
                } else {
                    self.sale_of_interest(bid, lot)?
                }
            }
        };
        self.reserves = stored;
        auction.block = self.ledger + 1;
        self.auctions.insert((kind, whose), auction);
        Ok(())
    }

    /// Sells `percent` of the chosen debts for as much of the chosen collateral as covers
    /// them, with a bonus for the buyer. The part must leave the borrower with a health
    /// between 1.03 and 1.15, unless everything is sold.
    fn liquidation(&self, whose: At, bid: &[At], lot: &[At], percent: i128) -> Res<Auction> {
        stop_if(whose == POOL || whose == FUND, 1211)?;
        stop_if(self.auctions.contains_key(&(LIQUIDATION, whose)), 1212)?;
        stop_if(percent > 100 || percent == 0, 1211)?;
        stop_if(self.max_positions < bid.len() + lot.len(), 1208)?;
        let me = self.positions[whose];
        let all = self.worth(&me)?;
        stop_if(all.debt <= all.collateral, 1211)?;

        let mut chosen = Position::default();
        for at in bid {
            let a = asset(*at)?;
            stop_if(me.owed[a] == 0, 1221)?;
            chosen.owed[a] = me.owed[a];
        }
        stop_if(bid.is_empty(), 1221)?;
        for at in lot {
            let a = asset(*at)?;
            stop_if(me.pledged[a] == 0, 1222)?;
            chosen.pledged[a] = me.pledged[a];
        }
        stop_if(lot.is_empty(), 1222)?;
        let some = self.worth(&chosen)?;
        let one = some.one;
        let all_collateral = some.collateral_full == all.collateral_full;
        let everything = all_collateral && some.debt_full == all.debt_full && percent > 95;
        // Selling everything is allowed if selling 95% is.
        let percent = if everything { 95 } else { percent };
        let part = percent * one / 100;

        // The bonus is half of what the factors keep back.
        let c_factor = down(some.collateral, one, some.collateral_full)?;
        let l_factor = down(some.debt, one, some.debt_full)?;
        let bonus = up(one - up(c_factor, one, l_factor)?, one, 2 * one)?;
        let value = down(down(some.debt_full, part, one)?, one + bonus, one)?;
        let mut lot_part = up(value, one, some.collateral_full)?;
        if lot_part > one {
            stop_if(!all_collateral, 1211)?;
            lot_part = one;
        }
        let (mut sold, mut left) = (Position::default(), me);
        for a in 0..ASSETS {
            sold.owed[a] = up(chosen.owed[a], part, one)?;
            sold.pledged[a] = up(chosen.pledged[a], lot_part, one)?;
            left.owed[a] -= sold.owed[a];
            left.pledged[a] -= sold.pledged[a];
        }
        let left = self.worth(&left)?;
        if everything {
            let too_much = value < all.collateral_full && left.above(11_500_000)?;
            stop_if(too_much, 1213)?;
            sold = chosen;
        } else {
            stop_if(left.above(11_500_000)?, 1213)?;
            stop_if(left.below(10_300_000)?, 1214)?;
        }
        Ok(Auction {
            bid: bid.iter().map(|at| (*at, sold.owed[*at])).collect(),
            lot: lot.iter().map(|at| (*at, sold.pledged[*at])).collect(),
            block: 0, // set by the caller
        })
    }

    /// 120% of a value in the fund's token, which is worth one dollar here.
    fn in_fund_tokens(&self, value: i128) -> Res<i128> {
        let one = 10i128.pow(self.sources[ORACLE].decimals);
        down(value, 12_000_000, one)
    }

    /// Sells debts of the fund for the fund's token.
    fn sale_of_bad_debt(&self, bid: &[At], lot: &[At]) -> Res<Auction> {
        stop_if(self.max_positions <= bid.len(), 1208)?;
        crash_if(!self.sources[ORACLE].up)?;
        let (mut auction, mut value) = (Auction::default(), 0);
        for at in bid {
            let a = asset(*at)?;
            let shares = self.positions[FUND].owed[a];
            stop_if(shares == 0, 1221)?;
            let tokens = up(shares, self.reserves[a].d_rate, ONE12)?;
            value += down(self.pool_price(a)?, tokens, ONE7)?;
            auction.bid.insert(a, shares);
        }
        stop_if(value <= 0, 1221)?;
        stop_if(lot != [FUND_TOKEN], 1222)?;
        let has = self.money[FUND][FUND_TOKEN];
        stop_if(has <= 0, 1222)?;
        let price = self.in_fund_tokens(value)?.min(has);
        auction.lot.insert(FUND_TOKEN, price);
        Ok(auction)
    }

    /// Sells the fund's part of the interest, from 200 dollars on, for the fund's token.
    fn sale_of_interest(&self, bid: &[At], lot: &[At]) -> Res<Auction> {
        stop_if(self.max_positions <= lot.len(), 1208)?;
        crash_if(!self.sources[ORACLE].up)?;
        let (mut auction, mut value) = (Auction::default(), 0);
        for at in lot {
            let a = asset(*at)?;
            let credit = self.reserves[a].credit;
            if credit > 0 {
                value += down(self.pool_price(a)?, credit, ONE7)?;
                auction.lot.insert(a, credit);
            }
        }
        stop_if(auction.lot.is_empty(), 1222)?;
        let one = 10i128.pow(self.sources[ORACLE].decimals);
        stop_if(value < 200 * one, 1215)?;
        stop_if(bid != [FUND_TOKEN], 1221)?;
        auction.bid.insert(FUND_TOKEN, self.in_fund_tokens(value)?);
        Ok(auction)
    }

    /// Anybody may clear away an auction that nobody wanted for 500 ledgers.
    pub fn del_auction(&mut self, kind: u32, whose: At) -> Res<()> {
        let old = self.auctions.get(&(kind, whose));
        let old = old.is_some_and(|auction| auction.block + 500 <= self.ledger);
        stop_if(!old, 1200)?;
        self.auctions.remove(&(kind, whose));
        Ok(())
    }
}

// ---- the pool's settings: contract.rs, pool/status.rs, pool/config.rs and pool/gulp.rs

impl World {
    /// Anybody may let the fund's state set the pool's status.
    pub fn update_status(&mut self) -> Res<u32> {
        let strong = self.fund_strength() >= ONE7;
        let percent = |n| n * ONE7 / 100;
        self.status = match self.status {
            4 | 6 => return Err(Some(1204)),
            2 if self.queued >= percent(75) => 5,
            2 => 2,
            0 if !strong || self.queued >= percent(50) => 3,
            0 => 0,
            _ if self.queued >= percent(60) => 5,
            _ if self.queued >= percent(30) || !strong => 3,
            _ => 1,
        };
        Ok(self.status)
    }

    /// The admin's own choice.
    pub fn set_status(&mut self, status: u32) -> Res<()> {
        let percent = |n| n * ONE7 / 100;
        match status {
            0 => {
                let strong = self.fund_strength() >= ONE7;
                stop_if(!strong || self.queued >= percent(50), 1204)?;
            }
            2 | 3 => stop_if(self.queued >= percent(75), 1204)?,
            4 => {}
            _ => return Err(Some(1200)),
        }
        self.status = status;
        Ok(())
    }

    /// The admin's take rate, limit of positions and least collateral.
    pub fn update_pool(&mut self, take_rate: u32, max_positions: u32, min: i128) -> Res<()> {
        if self.take_rate != take_rate as i128 {
            self.grow()?; // the old rate counts until now, for every asset
        }
        stop_if(take_rate as i128 >= ONE7, 1201)?;
        stop_if(!(2..=60).contains(&max_positions) || min < 0, 1201)?;
        self.take_rate = take_rate as i128;
        self.max_positions = max_positions as usize;
        self.min_collateral = min;
        Ok(())
    }

    /// Gives the fund what the pool holds beyond its books. Anybody may ask for it.
    pub fn gulp(&mut self, at: At) -> Res<i128> {
        self.status_allows(BORROW)?;
        let a = asset(at)?;
        let r = self.grown(a)?;
        let extra = self.money[POOL][a] - (r.deposits()? + r.credit - r.debts()?);
        if extra <= 0 {
            return Ok(0);
        }
        self.reserves[a] = r;
        self.reserves[a].credit += extra;
        Ok(extra)
    }

    /// Puts the admin role on offer for ten days.
    pub fn propose_admin(&mut self, to: At) {
        self.offer = Some((to, self.ledger + 172_800));
    }

    /// Whoever has the offer takes the role, if they sign.
    pub fn accept_admin(&mut self, signed: impl Fn(At) -> bool) -> Res<()> {
        let offer = self.offer.filter(|(_, until)| self.ledger <= *until);
        let (to, _) = offer.ok_or(Some(1200))?;
        crash_if(!signed(to))?;
        self.admin = to;
        Ok(())
    }
}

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
pub const MIN_HISTORY: usize = 9;
pub const MAX_DEV_BPS: i128 = 750;
pub const MAX_AGE: u64 = 600;
pub const REF_MAX_DEV_BPS: i128 = 690;
/// Seconds between two prices of a source.
pub const RESOLUTION: u64 = 300;

/// How far `price` is from `other`, in hundredths of a percent of `other`, rounded down.
fn distance(price: i128, other: i128) -> i128 {
    (price - other).abs() * 10_000 / other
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
        if earlier.len() < MIN_HISTORY {
            return Some(CANNOT_JUDGE);
        }
        let jumped = distance(price, median(earlier)) > MAX_DEV_BPS;
        // 3. The second source.
        let second = self.newest(SECOND, a, decimals);
        let second = second.filter(|(price, at)| *price > 0 && self.fresh(*at));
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
            for a in (0..ASSETS).filter(|a| judged[*a]) {
                if let Some(why) = self.objection(a) {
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
            self.count_what_left(&before, &after)?;
        }
        Ok(Answer::Done)
    }

    /// "The ceiling": new debt counts, and so does collateral that left out of step with
    /// repaid debt. If 70% of a debt is still owed, 70% of the collateral must still be
    /// there. The debt that shrank least decides. Every rounding counts too much.
    fn count_what_left(&mut self, before: &Position, after: &Position) -> Res<()> {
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
                let r = self.grown(a)?;
                let tokens = up(debt * r.d_rate + taken * r.b_rate, 1, ONE12)?;
                let cap = self.door.rules[a].map_or(0, |rule| rule.cap);
                stop_if(self.used(a) + tokens > cap, OVER_CEILING)?;
                self.door.left.push((self.now / 3600, a, tokens));
            }
        }
        Ok(())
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
        let wrong = self.policies[a].is_none() || cap < 0 || max_gap_bps >= 10_000;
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

/// The long division above against the host's numbers with 256 bits.
#[test]
fn the_long_division_is_exact() {
    use proptest::prelude::*;
    use soroban_sdk::{Env, I256};
    let e = Env::default();
    let any_size = || (0..127u32, 0..i128::MAX).prop_map(|(cut, n)| n >> cut);
    proptest!(ProptestConfig::with_cases(5_000), |(a in any_size(), b in any_size(), c in any_size())| {
        e.cost_estimate().budget().reset_unlimited();
        let big = |n| I256::from_i128(&e, n);
        let product = big(a).mul(&big(b));
        let right = (c > 0).then(|| (product.div(&big(c)), product.rem_euclid(&big(c))));
        let right = right.and_then(|(whole, rest)| Some((whole.to_i128()?, rest.to_i128()?)));
        prop_assert_eq!(divide(a, b, c), right.ok_or(None));
    });
}
