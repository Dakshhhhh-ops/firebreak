extern crate std;

mod program;
mod props;
mod second;

use super::math::*;
use super::*;
use proptest::prelude::*;
use std::vec::Vec;

const NOW: u64 = 1_771_700_000;
const RES: u64 = 300;
const CFG: DecideCfg = DecideCfg {
    records: 12,
    min_history: 6,
    max_dev_bps: 1_000,
    max_age: 900,
    resolution: RES,
    ref_max_dev_bps: 1_000,
    require_ref: false,
};
const REC: RecoveryCfg = RecoveryCfg {
    normal_rounds: 3,
    band_bps: 300,
};

/// Newest first, one round per resolution, the newest at `NOW`.
fn rounds(prices: &[i128]) -> Vec<Round> {
    (0..)
        .zip(prices)
        .map(|(i, &price)| Round {
            price,
            ts: NOW - i * RES,
        })
        .collect()
}

fn feed(newest: &[i128], rest: i128) -> Vec<Round> {
    let mut p = newest.to_vec();
    p.resize(19, rest);
    rounds(&p)
}

fn reference(price: i128) -> RefPrice {
    RefPrice {
        price,
        ts: NOW,
        max_age: 3_600,
    }
}

#[test]
fn lane_table() {
    for c in 0..9 {
        assert_eq!(lane_allows(c, 2), [0, 1, 3].contains(&c), "{c}->2");
        assert_eq!(lane_allows(c, 4), [0, 1, 2, 3, 5].contains(&c), "{c}->4");
        for t in [0, 1, 3, 5, 6, 7] {
            assert!(!lane_allows(c, t), "{c}->{t}");
        }
    }
}

#[test]
fn math_edges() {
    assert_eq!(median(&mut [4, 1, 3, 2]), Some(2)); // floor((2+3)/2)
    assert_eq!(median(&mut [i128::MAX - 1, i128::MAX]), Some(i128::MAX - 1));
    assert_eq!(median(&mut []), None);
    assert_eq!(deviation_bps(i128::MAX, 1), Some(u32::MAX));
    assert_eq!(deviation_bps(i128::MAX, i128::MAX / 2), Some(10_000));
    assert_eq!(deviation_bps(0, 1), None);
    assert_eq!(rescale(1, 0, 39), None);
    assert_eq!(rescale(i128::MAX, 0, 1), None);
}

#[test]
fn one_bad_print_trips_and_keeps_the_old_level_as_baseline() {
    let v = decide(NOW, &feed(&[10_000], 100), &[], &CFG);
    assert!(v.tripped);
    assert_eq!(
        (v.reason, v.current, v.baseline),
        (Reason::Deviation, 10_000, 100)
    );
    assert_eq!((v.dev_bps, v.history), (990_000, 12));
    // The repeat print still trips: one bad round can't move a 12-round median.
    assert!(decide(NOW, &feed(&[10_000, 10_000], 100), &[], &CFG).tripped);
    // A low print trips as well.
    assert!(decide(NOW, &feed(&[1], 100), &[], &CFG).tripped);
}

#[test]
fn threshold_is_exclusive() {
    assert!(!decide(NOW, &feed(&[1_100], 1_000), &[], &CFG).tripped);
    assert!(decide(NOW, &feed(&[1_101], 1_000), &[], &CFG).tripped);
}

#[test]
fn unusable_feeds_never_trip() {
    let reason = |r: &[Round]| {
        let v = decide(NOW, r, &[], &CFG);
        assert!(!v.tripped);
        v.reason
    };
    assert_eq!(reason(&[]), Reason::NoPrice);
    assert_eq!(reason(&feed(&[0], 100)), Reason::BadData);
    assert_eq!(reason(&feed(&[-5], 100)), Reason::BadData);
    assert_eq!(reason(&rounds(&[9_999, 100, 100])), Reason::ShortHistory);

    let mut future = feed(&[9_999], 100);
    future[0].ts = NOW * 1_000; // milliseconds
    assert_eq!(reason(&future), Reason::BadData);

    // Exactly max_age old is still fresh.
    let old = feed(&[100], 100);
    assert_eq!(decide(NOW + 900, &old, &[], &CFG).reason, Reason::Ok);
    assert_eq!(decide(NOW + 901, &old, &[], &CFG).reason, Reason::Stale);
}

#[test]
fn a_gap_or_repeated_timestamps_do_not_count_as_history() {
    let mut gap = feed(&[9_999], 100);
    for r in &mut gap[1..] {
        r.ts -= 20 * RES;
    }
    assert_eq!(decide(NOW, &gap, &[], &CFG).history, 0);

    let mut repeated = feed(&[9_999], 100);
    for r in &mut repeated[1..] {
        r.ts = NOW - RES;
    }
    assert_eq!(decide(NOW, &repeated, &[], &CFG).history, 1);
}

#[test]
fn references() {
    let poisoned = feed(&[], 10_000);
    assert!(!decide(NOW, &poisoned, &[], &CFG).tripped);
    let v = decide(NOW, &poisoned, &[reference(100)], &CFG);
    assert_eq!((v.reason, v.baseline), (Reason::RefDivergence, 100));
    // One reference that agrees is enough to stop a divergence trip.
    let v = decide(NOW, &poisoned, &[reference(100), reference(10_100)], &CFG);
    assert_eq!((v.tripped, v.refs_used), (false, 2));
    // Stale, future-dated and non-positive references are ignored.
    let stale = RefPrice {
        ts: NOW - 3_601,
        ..reference(100)
    };
    let ms = RefPrice {
        ts: NOW * 1_000,
        ..reference(100)
    };
    let v = decide(NOW, &poisoned, &[stale, ms, reference(0)], &CFG);
    assert_eq!((v.tripped, v.refs_used, v.ref_dev_bps), (false, 0, 0));
}

#[test]
fn require_ref_needs_a_disagreeing_reference() {
    let cfg = DecideCfg {
        require_ref: true,
        ..CFG
    };
    let bad = feed(&[10_000], 100);
    assert!(!decide(NOW, &bad, &[], &cfg).tripped);
    assert!(!decide(NOW, &bad, &[reference(10_000)], &cfg).tripped);
    let v = decide(NOW, &bad, &[reference(100)], &cfg);
    assert_eq!((v.tripped, v.reason), (true, Reason::Deviation));
}

#[test]
fn recovery_needs_k_rounds_in_the_band() {
    let ok = |newest: &[i128], rest| recovered(NOW, &feed(newest, rest), &[], 1_000, &REC, &CFG);
    assert!(ok(&[1_010, 1_000, 990], 1_000));
    assert!(ok(&[1_000, 1_000, 1_000, 99_999], 1_000));
    assert!(!ok(&[1_000, 1_000, 99_999], 1_000)); // only two good rounds
    assert!(!ok(&[1_040, 1_000, 1_000], 1_000)); // outside the band
    assert!(!ok(&[], 500)); // a real crash that settled
    let two = rounds(&[1_000, 1_000]);
    assert!(!recovered(NOW, &two, &[], 1_000, &REC, &CFG));
    assert!(!recovered(
        NOW + 901,
        &feed(&[], 1_000),
        &[],
        1_000,
        &REC,
        &CFG
    ));
}

/// Eight poisoned rounds, then the true price returns. The median is still
/// poisoned, so closing now would let anyone reopen with a poisoned baseline.
#[test]
fn recovery_waits_until_the_window_is_clean() {
    let mut p = [100i128; 19];
    p[3..11].fill(10_000);
    assert!(decide(NOW, &rounds(&p), &[], &CFG).tripped);
    assert!(!recovered(NOW, &rounds(&p), &[], 100, &REC, &CFG));
}

#[test]
fn recovery_listens_to_every_fresh_reference() {
    let good = feed(&[], 1_000);
    let rec = |refs: &[RefPrice], cfg| recovered(NOW, &good, refs, 1_000, &REC, cfg);
    assert!(rec(&[reference(1_000)], &CFG));
    assert!(!rec(&[reference(1_000), reference(100)], &CFG));
    let strict = DecideCfg {
        require_ref: true,
        ..CFG
    };
    assert!(!rec(&[], &strict));
    assert!(rec(&[reference(1_000)], &strict));
}

#[test]
fn a_price_dated_more_than_a_minute_ahead_is_junk() {
    let mut early = feed(&[100], 100);
    early[0].ts = NOW + 60;
    assert_eq!(decide(NOW, &early, &[], &CFG).reason, Reason::Ok);
    early[0].ts = NOW + 61;
    assert_eq!(decide(NOW, &early, &[], &CFG).reason, Reason::BadData);
}

#[test]
fn exactly_the_required_history_is_enough() {
    let v = decide(
        NOW,
        &rounds(&[9_999, 100, 100, 100, 100, 100, 100]),
        &[],
        &CFG,
    );
    assert_eq!((v.history, v.tripped), (CFG.min_history, true));
}

#[test]
fn a_reference_at_exactly_the_limit_agrees() {
    let trips = |price| decide(NOW, &feed(&[], price), &[reference(1_000)], &CFG).tripped;
    assert!(!trips(1_100));
    assert!(trips(1_101));
}

/// The median keeps the baseline if any reference backs it, whatever the order.
#[test]
fn one_bad_reference_cannot_replace_a_good_baseline() {
    let bad = feed(&[10_000], 100);
    for refs in [[100, 5_000], [5_000, 100]] {
        let v = decide(NOW, &bad, &refs.map(reference), &CFG);
        assert_eq!((v.tripped, v.baseline), (true, 100));
    }
}

#[test]
fn the_recovery_band_includes_its_edge() {
    let ok = |newest| {
        let r = feed(&[newest], 1_000);
        recovered(NOW, &r, &[], 1_000, &REC, &CFG)
    };
    assert!(ok(1_030));
    assert!(!ok(1_031));
}

/// Recovery needs K different rounds, and each no older than its place in line.
#[test]
fn repeated_or_old_rounds_do_not_count_toward_recovery() {
    let ok = |r: &[Round]| {
        assert_eq!(decide(NOW, r, &[], &CFG).reason, Reason::Ok);
        recovered(NOW, r, &[], 1_000, &REC, &CFG)
    };
    let good = feed(&[], 1_000);
    let mut repeated = good.clone();
    repeated[1].ts = NOW;
    repeated[2].ts = NOW;
    assert!(ok(&good) && !ok(&repeated));

    let late = |secs| {
        let mut r = good.clone();
        r[1..].iter_mut().for_each(|r| r.ts -= secs);
        r
    };
    assert!(ok(&late(CFG.max_age)));
    assert!(!ok(&late(CFG.max_age + 1)));
}

/// Known limits (SPEC section 4), kept as tests so nobody claims otherwise.
#[test]
fn slow_drift_and_a_long_poison_are_missed() {
    let mut p = std::vec![100_000i128];
    for i in 0..118 {
        p.push(p[i] * 101 / 100);
    }
    p.reverse();
    for w in p.windows(19) {
        assert!(!decide(NOW, &rounds(w), &[], &CFG).tripped);
    }
    assert!(p[0] > p[118] * 3);
    assert!(!decide(NOW, &feed(&[10_000; 8], 100), &[], &CFG).tripped);
}

fn any_round() -> impl Strategy<Value = Round> {
    (
        any::<i128>(),
        prop_oneof![any::<u64>(), NOW - 9_000..NOW + 100],
    )
        .prop_map(|(price, ts)| Round { price, ts })
}

prop_compose! {
    fn any_cfg()(records in any::<u32>(), min_history in any::<u32>(), max_dev_bps in any::<u32>(),
        max_age in any::<u64>(), resolution in any::<u64>(), ref_max_dev_bps in any::<u32>(),
        require_ref in any::<bool>()) -> DecideCfg {
        DecideCfg { records, min_history, max_dev_bps, max_age, resolution, ref_max_dev_bps, require_ref }
    }
}

proptest! {
    /// Any sequence of lane moves only ever sets 2 or 4 and never lowers severity.
    #[test]
    fn lane_only_tightens(start in 0u32..9, targets in prop::collection::vec(0u32..9, 0..20)) {
        let mut s = start;
        for t in targets {
            if lane_allows(s, t) {
                prop_assert!(t == LEVEL_ON_ICE || t == LEVEL_FROZEN);
                prop_assert!(s != t && severity(t) >= severity(s));
                s = t;
            }
        }
    }

    #[test]
    fn median_is_between_the_middle_values(mut xs in prop::collection::vec(1i128.., 1..20)) {
        let mut sorted = xs.clone();
        sorted.sort();
        let (n, m) = (sorted.len(), median(&mut xs).unwrap());
        prop_assert!(sorted[(n - 1) / 2] <= m && m <= sorted[n / 2]);
    }

    #[test]
    fn deviation_ignores_scale(a in 1i128..1 << 50, b in 1i128..1 << 50, k in 1i128..1_000) {
        prop_assert_eq!(deviation_bps(a, a), Some(0));
        prop_assert_eq!(deviation_bps(a * k, b * k), deviation_bps(a, b));
    }

    #[test]
    fn rescale_round_trips(p in 1i128..1 << 59, d in 0u32..18, k in 0u32..18) {
        prop_assert_eq!(rescale(rescale(p, d, d + k).unwrap(), d + k, d), Some(p));
    }

    /// Junk input never panics, and a trip always has the evidence it claims.
    #[test]
    fn decide_survives_junk(
        now in prop_oneof![any::<u64>(), Just(NOW)],
        rs in prop::collection::vec(any_round(), 0..25),
        refs in prop::collection::vec((any_round(), any::<u64>()), 0..6),
        cfg in any_cfg(), k in any::<u32>(), band in any::<u32>(), baseline in any::<i128>(),
    ) {
        let refs: Vec<_> = refs.iter()
            .map(|(r, max_age)| RefPrice { price: r.price, ts: r.ts, max_age: *max_age }).collect();
        let v = decide(now, &rs, &refs, &cfg);
        if v.tripped {
            prop_assert!(v.history >= cfg.min_history && v.current > 0 && v.baseline > 0);
            prop_assert!(v.dev_bps > cfg.max_dev_bps || v.ref_dev_bps > cfg.ref_max_dev_bps);
            prop_assert!(!cfg.require_ref || (v.refs_used > 0 && v.ref_dev_bps > cfg.ref_max_dev_bps));
        }
        let rec = RecoveryCfg { normal_rounds: k, band_bps: band };
        prop_assert!(!(v.tripped && recovered(now, &rs, &refs, baseline, &rec, &cfg)));
    }

    /// Fewer than half the window poisoned: the bad price trips and the
    /// baseline stays inside the honest range.
    #[test]
    fn a_minority_cannot_move_the_baseline(
        honest in prop::collection::vec(9_900i128..10_100, 19), bad in 1usize..=6, price in 50_000i128..1 << 60,
    ) {
        let mut p = honest;
        p[..bad].fill(price);
        let v = decide(NOW, &rounds(&p), &[], &CFG);
        prop_assert!(v.tripped);
        prop_assert!((9_900..10_100).contains(&v.baseline));
    }

    #[test]
    fn small_noise_never_trips(p in prop::collection::vec(9_700i128..=10_300, 19)) {
        prop_assert!(!decide(NOW, &rounds(&p), &[], &CFG).tripped);
    }
}
