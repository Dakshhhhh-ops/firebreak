//! The price door's own arithmetic, cut out of its deployed source by the build script.

use core::cell::Cell;

/// Stand-in for Stellar's map: up to eight entries, in order of their keys.
struct Map<K, V>([(K, V); 8], usize);

impl Map<u32, i128> {
    /// Any amounts in any assets, each small enough for the door's own math.
    fn any() -> Self {
        let m = Self(kani::any(), kani::any_where(|n| *n <= 8));
        for i in 0..8 {
            kani::assume(0 <= m.0[i].1 && m.0[i].1 <= i128::MAX / RATE);
            kani::assume(i == 0 || i >= m.1 || m.0[i - 1].0 < m.0[i].0);
        }
        m
    }

    fn iter(&self) -> Entries<'_> {
        Entries(self, 0)
    }

    fn get(&self, key: u32) -> Option<i128> {
        let mut found = None;
        for i in 0..8 {
            if i < self.1 && self.0[i].0 == key {
                found = Some(self.0[i].1);
            }
        }
        found
    }
}

struct Entries<'a>(&'a Map<u32, i128>, usize);

impl Iterator for Entries<'_> {
    type Item = (u32, i128);

    fn next(&mut self) -> Option<(u32, i128)> {
        let i = self.1;
        self.1 += 1;
        if i < 8 && i < self.0 .1 {
            Some(self.0 .0[i])
        } else {
            None
        }
    }
}

mod pool {
    use super::Map;

    pub struct Positions {
        pub liabilities: Map<u32, i128>,
        pub collateral: Map<u32, i128>,
    }
}

/// Stand-in for the contract's storage and the network's clock, for one asset.
struct Ledger {
    time: u64,
    cap: i128,
    record: Cell<Option<(u64, i128, i128)>>,
}

#[derive(Clone, Copy)]
struct Env<'a>(&'a Ledger);

impl Env<'_> {
    fn ledger(&self) -> &Self {
        self
    }

    fn timestamp(&self) -> u64 {
        self.0.time
    }

    fn storage(&self) -> &Self {
        self
    }

    fn temporary(&self) -> &Self {
        self
    }

    fn get(&self, _: &Key) -> Option<(u64, i128, i128)> {
        self.0.record.get()
    }

    fn set(&self, _: &Key, record: &(u64, i128, i128)) {
        self.0.record.set(Some(*record));
    }

    fn extend_ttl(&self, _: &Key, _: u32, _: u32) {}
}

#[derive(Clone)]
struct Address;

enum Key {
    #[allow(dead_code)]
    Left(Address),
}

enum Error {
    OverCeiling,
}

struct Rule {
    cap: i128,
}

struct Door;

impl Door {
    fn rule(e: Env, _: Address) -> Option<Rule> {
        Some(Rule { cap: e.0.cap })
    }
}

include!(concat!(env!("OUT_DIR"), "/door.rs"));

/// Whether `up` is `a * b / c`, rounded up: the smallest whole number that isn't below it.
fn is_rounded_up(up: i128, a: i128, b: i128, c: i128) -> bool {
    let product = (a * b) as u128;
    let up_c = (up as u128).checked_mul(c as u128);
    up_c.is_some_and(|up_c| up_c >= product && up_c - product < c as u128)
}

#[kani::proof]
#[kani::solver(cvc5)]
fn rounding_up_is_exact() {
    let (a, b, c): (i128, i128, i128) = kani::any();
    kani::assume(a >= 0 && b >= 0 && c > 0);
    kani::assume(a.checked_mul(b).is_some()); // else the call fails
    let up = mul_div_up(a, b, c);
    kani::cover!(a == 5 && b == 1 && c == 2 && up == 3);
    assert!(up >= 0 && is_rounded_up(up, a, b, c));
    assert!((a > c || up <= b) && (b > c || up <= a));
}

/// The one question to `mul_div_up` that a proof looks at, and its answer.
static mut KNOWN: Option<((i128, i128, i128), i128)> = None;

/// Stand-in for `mul_div_up`: any answer that fits the proof above, and the same one every time for
/// the known question. No product here can overflow: the largest is `i128::MAX / RATE * RATE`.
fn any_rounded_up(a: i128, b: i128, c: i128) -> i128 {
    assert!(0 <= a && a <= i128::MAX / RATE && 0 <= b && b <= RATE && c > 0);
    match unsafe { KNOWN } {
        Some((question, answer)) if question == (a, b, c) => answer,
        _ => kani::any_where(|up| *up >= 0 && (a > c || *up <= b) && (b > c || *up <= a)),
    }
}

/// Settles the answer to one question in advance.
fn ask(a: i128, b: i128, c: i128) -> i128 {
    let up = any_rounded_up(a, b, c);
    unsafe { KNOWN = Some(((a, b, c), up)) };
    up
}

fn any_positions() -> pool::Positions {
    pool::Positions {
        liabilities: Map::any(),
        collateral: Map::any(),
    }
}

/// An asset uses up nothing if its debt didn't grow and its collateral didn't shrink. So a request
/// that only adds collateral or pays back debt never counts, whatever else is in it.
#[kani::proof]
#[kani::solver(bitwuzla)]
#[kani::stub(mul_div_up, any_rounded_up)]
#[kani::stub(kani::mem::cbmc::same_allocation, crate::inside_the_list)]
#[kani::unwind(10)]
fn adding_and_paying_back_never_count() {
    let (before, after, i) = (any_positions(), any_positions(), kani::any());
    let of = |m: &Map<u32, i128>| m.get(i).unwrap_or(0);
    kani::assume(of(&after.liabilities) <= of(&before.liabilities));
    kani::assume(of(&after.collateral) >= of(&before.collateral));
    let share = still_owed(&before.liabilities, &after.liabilities);
    kani::cover!(share < RATE && of(&before.collateral) > 0);
    assert!(counted(&before, &after, share, i) == (0, 0));
}

/// Whatever leaves out of step with the part of the debt that was paid back counts in full. The
/// part that is still owed is never less than that of any single debt, rounded up.
#[kani::proof]
#[kani::solver(bitwuzla)]
#[kani::stub(mul_div_up, any_rounded_up)]
#[kani::stub(kani::mem::cbmc::same_allocation, crate::inside_the_list)]
#[kani::unwind(10)]
fn whatever_leaves_out_of_step_counts() {
    let (before, after, i) = (any_positions(), any_positions(), kani::any());
    let of = |m: &Map<u32, i128>| m.get(i).unwrap_or(0);
    let (owed_before, owed_after) = (of(&before.liabilities), of(&after.liabilities));
    let (held_before, held_after) = (of(&before.collateral), of(&after.collateral));
    let paid_some = owed_after < owed_before;
    let part = if paid_some {
        ask(owed_after, RATE, owed_before)
    } else {
        RATE
    };

    let share = still_owed(&before.liabilities, &after.liabilities);
    assert!((0..=RATE).contains(&share));
    assert!(share >= part || owed_after == 0);

    let may_stay = ask(held_before, share, RATE);
    let (debt, taken) = counted(&before, &after, share, i);
    kani::cover!(share < RATE && owed_after > 0 && taken == 0 && held_after < held_before);
    assert!(
        debt == if paid_some {
            0
        } else {
            owed_after - owed_before
        }
    );
    assert!(taken == (may_stay - held_after).max(0));
}

#[kani::proof]
#[kani::solver(cvc5)]
fn sixty_minutes_touch_two_clock_hours_at_most() {
    let at = |time| {
        hour(&Env(&Ledger {
            time,
            cap: 0,
            record: Cell::new(None),
        }))
    };
    let (from, to): (u64, u64) = kani::any();
    kani::assume(from <= to && to - from <= 3600);
    kani::cover!(from == 3_599 && to == 3_600 && at(from) == 0 && at(to) == 1);
    assert!(at(to) - at(from) <= 1);
}

/// Whether the door remembers exactly what really left: `left.0` in the clock hour before
/// `second` and `left.1` in `second` itself. Nothing is asked of hours that are long over.
fn remembers(record: Option<(u64, i128, i128)>, second: u64, left: (i128, i128)) -> bool {
    let (hour, earlier, now) = record.unwrap_or((0, 0, 0));
    earlier >= 0
        && now >= 0
        && now <= i128::MAX - earlier
        && (hour > second || roll((hour, earlier, now), second) == left)
}

/// One request from every state that earlier ones can leave, so it holds for any number of them.
#[kani::proof]
#[kani::solver(cvc5)]
fn two_clock_hours_never_pass_more_than_the_cap() {
    let second: u64 = kani::any_where(|h| *h >= 1);
    assert!(remembers(None, second, (0, 0)));

    let (record, mut left): (Option<(u64, i128, i128)>, (i128, i128)) = kani::any();
    kani::assume(remembers(record, second, left));
    let ledger = Ledger {
        time: kani::any(),
        cap: kani::any(),
        record: Cell::new(record),
    };
    let e = Env(&ledger);
    let hour = hour(&e);
    let (then, earlier, now) = record.unwrap_or((0, 0, 0));
    kani::assume(then <= hour); // the network's clock never goes back
    let tokens: i128 = kani::any_where(|t| *t >= 0);
    kani::assume(tokens <= i128::MAX - earlier - now); // else the addition fails the call
    if count(&e, Address, tokens).is_ok() && (hour == second || hour + 1 == second) {
        if hour == second {
            left.1 += tokens;
        } else {
            left.0 += tokens;
        }
        kani::cover!(hour == second && left.0 > 0 && left.0 + left.1 == ledger.cap);
        assert!(left.0 + left.1 <= ledger.cap);
    }
    assert!(remembers(ledger.record.get(), second, left));
}
