//! The price door's own arithmetic, cut out of its deployed source by the build script.

use core::cell::Cell;

/// Stand-in for Stellar's map: up to eight entries, in order of their keys.
struct Map<K, V>([Option<V>; 8], core::marker::PhantomData<K>);

impl Map<u32, i128> {
    fn any() -> Self {
        Self(kani::any(), core::marker::PhantomData)
    }

    fn get(&self, key: u32) -> Option<i128> {
        self.0.get(key as usize).copied().flatten()
    }

    fn iter(&self) -> impl Iterator<Item = (u32, i128)> + '_ {
        (0..).zip(&self.0).filter_map(|(i, v)| v.map(|v| (i, v)))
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

#[kani::proof]
fn rounding_up_is_exact() {
    let (a, b, c): (i128, i128, i128) = kani::any();
    kani::assume(a >= 0 && b >= 0 && c > 0);
    kani::assume(a <= u32::MAX as i128 && b <= u32::MAX as i128 && c <= u32::MAX as i128);
    let up = mul_div_up(a, b, c);
    kani::cover!(up == 3);
    assert!(up * c >= a * b);
    assert!(up == 0 || (up - 1) * c < a * b);
}

#[kani::proof]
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
    kani::cover!(at(to) == at(from) + 1);
    assert!(at(to) - at(from) <= 1);
}

/// Whether the stored record says at least as much as what really left in the clock hour before
/// `second` and in `second`, and the two together are within the cap.
fn in_order(record: Option<(u64, i128, i128)>, second: u64, left: (i128, i128), cap: i128) -> bool {
    let (hour, earlier, now) = record.unwrap_or((0, 0, 0));
    let small = |x: i128| (0..=cap).contains(&x);
    small(left.0)
        && small(left.1)
        && small(earlier)
        && small(now)
        && left.0 <= cap - left.1
        && earlier <= cap - now
        && match second.checked_sub(hour) {
            Some(0) => left == (earlier, now),
            Some(1) => left == (now, 0),
            Some(_) => left == (0, 0),
            None => true,
        }
}

/// One step from every state that earlier steps can leave, so it holds for any number of them.
#[kani::proof]
fn two_clock_hours_never_pass_more_than_the_cap() {
    let cap = kani::any_where(|c| *c >= 0);
    let second = kani::any_where(|h| *h >= 1);
    assert!(in_order(None, second, (0, 0), cap));

    let (record, mut left): (_, (i128, i128)) = kani::any();
    kani::assume(in_order(record, second, left, cap));
    let ledger = Ledger {
        time: kani::any(),
        cap,
        record: Cell::new(record),
    };
    let e = Env(&ledger);
    let hour = hour(&e);
    kani::assume(record.is_none_or(|r| r.0 <= hour));
    let tokens: i128 = kani::any_where(|t| *t >= 0);
    kani::assume(tokens <= i128::MAX - cap);
    if count(&e, Address, tokens).is_ok() {
        if hour == second {
            left.1 += tokens;
        } else if hour + 1 == second {
            left.0 += tokens;
        }
        kani::cover!(hour == second && left.0 > 0 && left.1 == cap - left.0);
    }
    assert!(in_order(ledger.record.get(), second, left, cap));
}
