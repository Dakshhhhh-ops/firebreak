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

/// `mul_div_up` is `a * b / c`, rounded up, whenever `a * b` fits in 128 bits.
#[kani::proof]
fn rounding_up_is_exact() {
    let (a, b, c): (i128, i128, i128) = kani::any();
    kani::assume(a >= 0 && b >= 0 && c > 0);
    kani::assume(a.checked_mul(b).is_some());
    let up = mul_div_up(a, b, c);
    kani::cover!(up == 3 && a * b == 5);
    assert!(up >= 0);
    if a * b > i128::MAX - c {
        return; // the check below would overflow
    }
    assert!(up * c >= a * b);
    assert!(up * c - a * b < c);
}

/// The same with the two shapes the door uses.
#[kani::proof]
fn rounding_up_a_share_is_exact() {
    let (now, was): (i128, i128) = kani::any();
    kani::assume(0 <= now && now < was && was <= i128::MAX / RATE);
    let share = mul_div_up(now, RATE, was);
    kani::cover!(share == RATE / 2 + 1);
    assert!((0..=RATE).contains(&share));
    assert!(share * was >= now * RATE);
    assert!(share * was - now * RATE < was);
}

#[kani::proof]
fn rounding_up_a_part_is_exact() {
    let (all, share): (i128, i128) = kani::any();
    kani::assume((0..=RATE).contains(&share) && (0..=i128::MAX / RATE).contains(&all));
    let part = mul_div_up(all, share, RATE);
    kani::cover!(part == 3);
    assert!((0..=all).contains(&part));
    assert!(part * RATE >= all * share);
    assert!(part * RATE - all * share < RATE);
}

impl pool::Positions {
    /// Any debts and collaterals in up to eight assets, small enough for the door's own math.
    fn any() -> Self {
        let any = || {
            let amounts: [Option<i128>; 8] = kani::any();
            for amount in amounts.into_iter().flatten() {
                kani::assume(0 <= amount && amount <= i128::MAX / RATE);
            }
            Map(amounts, core::marker::PhantomData)
        };
        Self {
            liabilities: any(),
            collateral: any(),
        }
    }
}

/// Whatever leaves out of step with the part of the debt that was paid back counts in full.
#[kani::proof]
#[kani::unwind(10)]
fn whatever_leaves_out_of_step_counts() {
    let (before, after) = (pool::Positions::any(), pool::Positions::any());
    let share = still_owed(&before.liabilities, &after.liabilities);
    let i: u32 = kani::any_where(|i| *i < 8);
    let (debt, taken) = counted(&before, &after, share, i);

    let of = |m: &Map<u32, i128>| m.get(i).unwrap_or(0);
    let (owed_before, owed_after) = (of(&before.liabilities), of(&after.liabilities));
    let (held_before, held_after) = (of(&before.collateral), of(&after.collateral));
    kani::cover!(debt == 0 && taken == 0 && 0 < share && held_after < held_before);
    assert!((0..=RATE).contains(&share));
    assert!(debt >= 0 && debt >= owed_after - owed_before);
    assert!(share == RATE || owed_after * RATE <= owed_before * share);
    assert!(taken >= 0 && (held_after + taken) * RATE >= held_before * share);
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
