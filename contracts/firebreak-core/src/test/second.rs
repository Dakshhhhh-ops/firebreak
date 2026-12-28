//! The rule and its second program (program.rs) side by side: random questions that sit on the
//! edges of every limit, and then the edges that chance rarely meets. The same comparison with
//! random bytes, for much longer: contracts/firebreak-core/fuzz.

use super::program::{is_over, says};
use super::*;

/// Prices close to each other, so that every limit is met from both sides, and a few odd ones.
fn price() -> impl Strategy<Value = i128> {
    prop_oneof![
        20 => 980i128..1_020,
        4 => 900i128..1_110,
        1 => Just(0),
        1 => Just(-7),
        1 => Just(1),
        1 => Just(1 << 90),
    ]
}

/// Steps between two rounds. Some go nowhere, some back.
fn step() -> impl Strategy<Value = i64> {
    prop_oneof![20 => Just(300i64), 2 => Just(299), 2 => Just(301), 1 => Just(0), 1 => Just(-300), 1 => Just(900)]
}

prop_compose! {
    fn feed_of(max: usize)(
        first in prop_oneof![8 => -300i64..=0, 1 => 59i64..=62, 1 => -902i64..=-898],
        list in prop::collection::vec((price(), step()), 0..max),
    ) -> Vec<Round> {
        let mut at = NOW as i64 + first;
        list.into_iter().map(|(price, step)| {
            let r = Round { price, ts: at as u64 };
            at -= step;
            r
        }).collect()
    }
}

prop_compose! {
    fn some_refs()(list in prop::collection::vec((price(), prop_oneof![6 => -300i64..=0, 1 => 59i64..=62, 2 => -602i64..=-598]), 0..7)) -> Vec<RefPrice> {
        list.into_iter().map(|(price, at)| RefPrice { price, ts: (NOW as i64 + at) as u64, max_age: 600 }).collect()
    }
}

prop_compose! {
    fn some_cfg()(
        records in prop_oneof![1u32..=6, 15u32..=22], min_history in 0u32..=5,
        max_dev_bps in 0u32..=300, ref_max_dev_bps in 0u32..=300, require_ref in any::<bool>(),
    ) -> DecideCfg {
        DecideCfg { records, min_history, max_dev_bps, max_age: 900, resolution: 300, ref_max_dev_bps, require_ref }
    }
}

proptest! {
    // More of them with PROPTEST_CASES=<n>.
    #![proptest_config(ProptestConfig::with_cases(ProptestConfig::default().cases.max(20_000)))]

    #[test]
    fn both_programs_judge_alike(rounds in feed_of(26), refs in some_refs(), cfg in some_cfg()) {
        prop_assert_eq!(decide(NOW, &rounds, &refs, &cfg), says(NOW, &rounds, &refs, &cfg));
    }

    #[test]
    fn both_programs_end_an_incident_alike(
        rounds in feed_of(12), refs in some_refs(), cfg in some_cfg(),
        baseline in price(), normal_rounds in 0u32..5, band_bps in 0u32..=300,
    ) {
        // Wide limits, or almost no feed gets past the first question.
        let cfg = DecideCfg { max_dev_bps: 400 + cfg.max_dev_bps, ref_max_dev_bps: 100 + cfg.ref_max_dev_bps, ..cfg };
        let rec = RecoveryCfg { normal_rounds, band_bps };
        prop_assert_eq!(
            recovered(NOW, &rounds, &refs, baseline, &rec, &cfg),
            is_over(NOW, &rounds, &refs, baseline, &rec, &cfg)
        );
    }
}

#[test]
fn every_status_has_its_severity() {
    let want = [0, 0, 1, 1, 2, 2, 2].map(Some);
    assert_eq!([0, 1, 2, 3, 4, 5, 6].map(severity), want);
    assert_eq!([7, 8, u32::MAX].map(severity), [None; 3]);
}

/// Above 2^127 / 10,000 the difference can't be multiplied first. The answer may then be off
/// by the rounding of `reference / 10,000`, and is never small for a price that is far away.
#[test]
fn distances_between_huge_prices() {
    let big = i128::MAX / 4;
    assert_eq!(deviation_bps(big + big / 2, big), Some(5_000));
    assert_eq!(deviation_bps(big / 2, big), Some(5_000));
    assert_eq!(deviation_bps(big * 3, big), Some(20_000));
    // The reference is below 10,000, so its ten-thousandth part would be zero.
    assert_eq!(deviation_bps(big, 9_999), Some(u32::MAX));
    assert_eq!(deviation_bps(3 * 10_000, 10_000), Some(20_000));
    for (a, b) in [(0, 5), (5, 0), (-1, 5), (5, -1), (0, 0)] {
        assert_eq!(deviation_bps(a, b), None);
    }
}

#[test]
fn decimals_up_to_the_largest_power_of_ten() {
    assert_eq!(MAX_DECIMALS, 38);
    assert_eq!(rescale(1, 0, 38), Some(10i128.pow(38)));
    assert_eq!(rescale(10i128.pow(38), 38, 0), Some(1));
    assert_eq!(rescale(7, 38, 38), Some(7));
    assert_eq!([rescale(7, 39, 39), rescale(7, 39, 38)], [None; 2]);
    assert_eq!(rescale(7, 38, 39), None);
    assert_eq!(rescale(1_999, 3, 0), Some(1));
    assert_eq!(rescale(-1_999, 3, 0), Some(-1)); // toward zero
}
