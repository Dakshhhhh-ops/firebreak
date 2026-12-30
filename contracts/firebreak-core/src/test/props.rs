//! Properties of the frozen rule that hold for every input, not only for the ones we thought of.
//! 10,000 cases each by default; the property-tests job of .github/workflows/ci.yml runs
//! 100,000 each with PROPTEST_CASES=100000.

use super::second::{feed_of, price, some_cfg, some_refs};
use super::*;

fn cases() -> ProptestConfig {
    ProptestConfig::with_cases(ProptestConfig::default().cases.max(10_000))
}

/// |a - b| in bps of b, rounded down, written out again. Both positive and below 2^110.
fn apart(a: i128, b: i128) -> i128 {
    (a - b).abs() * 10_000 / b
}

/// Usable as the rule says: one of the first four, above zero, not ahead by more than a
/// minute and not older than its own age limit.
fn usable(refs: &[RefPrice]) -> impl Iterator<Item = &RefPrice> {
    refs.iter()
        .take(4)
        .filter(|r| r.price > 0 && r.ts <= NOW + 60 && r.ts + r.max_age >= NOW)
}

/// A reference the rule must ignore: no price, too old, or dated ahead.
fn junk() -> impl Strategy<Value = RefPrice> {
    prop_oneof![
        (-5i128..=0).prop_map(|price| RefPrice {
            price,
            ts: NOW,
            max_age: 600
        }),
        (601u64..5_000).prop_map(|old| RefPrice {
            price: 1_000,
            ts: NOW - old,
            max_age: 600
        }),
        (61u64..5_000).prop_map(|ahead| RefPrice {
            price: 1_000,
            ts: NOW + ahead,
            max_age: 600
        }),
    ]
}

/// What the lock's door asks of the rule before a loan: no trip, a judgement, a second source.
fn door_passes(v: &Verdict) -> bool {
    !v.tripped && v.reason == Reason::Ok && v.refs_used > 0
}

proptest! {
    #![proptest_config(cases())]

    /// Moving the clock and every timestamp by the same amount changes nothing: the rule reads
    /// ages and gaps, never the time of day.
    #[test]
    fn only_ages_count_not_the_clock(
        rounds in feed_of(26), refs in some_refs(), cfg in some_cfg(), shift in 0u64..1 << 40,
    ) {
        let later = |ts: u64| ts + shift;
        let rounds2: Vec<_> = rounds.iter().map(|r| Round { ts: later(r.ts), ..*r }).collect();
        let refs2: Vec<_> = refs.iter().map(|r| RefPrice { ts: later(r.ts), ..*r }).collect();
        prop_assert_eq!(decide(NOW, &rounds, &refs, &cfg), decide(later(NOW), &rounds2, &refs2, &cfg));
    }

    /// A tighter limit trips at least whenever a looser one does, and `require_ref` only
    /// ever removes trips.
    #[test]
    fn tighter_limits_trip_at_least_as_often(
        rounds in feed_of(26), refs in some_refs(), cfg in some_cfg(),
        less_dev in 0u32..=300, less_ref in 0u32..=300,
    ) {
        let tight = DecideCfg {
            max_dev_bps: cfg.max_dev_bps.saturating_sub(less_dev),
            ref_max_dev_bps: cfg.ref_max_dev_bps.saturating_sub(less_ref),
            require_ref: false,
            ..cfg
        };
        if decide(NOW, &rounds, &refs, &cfg).tripped {
            prop_assert!(decide(NOW, &rounds, &refs, &tight).tripped);
        }
    }

    /// The order of the references the rule reads does not matter.
    #[test]
    fn the_order_of_the_references_does_not_matter(
        rounds in feed_of(26), refs in some_refs(), cfg in some_cfg(),
        order in Just(Vec::from([0usize, 1, 2, 3])).prop_shuffle(),
    ) {
        let k = refs.len().min(MAX_REFS as usize);
        let mut moved = refs.clone();
        for (to, from) in order.into_iter().filter(|&i| i < k).enumerate() {
            moved[to] = refs[from];
        }
        prop_assert_eq!(decide(NOW, &rounds, &refs, &cfg), decide(NOW, &rounds, &moved, &cfg));
    }

    /// A reference with no price, too old or dated ahead changes nothing, wherever it sits.
    #[test]
    fn a_dead_reference_changes_nothing(
        rounds in feed_of(26), refs in some_refs(), cfg in some_cfg(), dead in junk(), at in 0usize..4,
    ) {
        let refs: Vec<_> = refs.into_iter().take(3).collect();
        let mut more = refs.clone();
        more.insert(at.min(refs.len()), dead);
        prop_assert_eq!(decide(NOW, &rounds, &refs, &cfg), decide(NOW, &rounds, &more, &cfg));
    }

    /// When the door would let a loan through, the evidence is there, counted again here by
    /// hand: the newest price is fresh and within the limit of its median (unless only
    /// references count), and within the limit of at least one usable reference.
    #[test]
    fn a_pass_has_its_evidence(rounds in feed_of(26), refs in some_refs(), cfg in some_cfg()) {
        let v = decide(NOW, &rounds, &refs, &cfg);
        if door_passes(&v) {
            let cur = rounds[0];
            prop_assert!(cur.price > 0 && cur.ts <= NOW + 60 && cur.ts + cfg.max_age >= NOW);
            prop_assert_eq!(v.current, cur.price);
            prop_assert!(v.history >= cfg.min_history && v.history > 0 && v.median > 0);
            prop_assert!(cfg.require_ref || apart(cur.price, v.median) <= cfg.max_dev_bps as i128);
            prop_assert!(usable(&refs).any(|r| apart(cur.price, r.price) <= cfg.ref_max_dev_bps as i128));
        }
    }

    /// An incident ends only on a clean verdict now, with the newest rounds in time order,
    /// fresh and inside the band, and every usable reference agreeing, counted again by hand.
    #[test]
    fn an_incident_ends_only_with_its_evidence(
        rounds in feed_of(12), refs in some_refs(), cfg in some_cfg(),
        baseline in price(), normal_rounds in 0u32..5, band_bps in 0u32..=300,
    ) {
        let cfg = DecideCfg { max_dev_bps: 400 + cfg.max_dev_bps, ref_max_dev_bps: 100 + cfg.ref_max_dev_bps, ..cfg };
        let rec = RecoveryCfg { normal_rounds, band_bps };
        if recovered(NOW, &rounds, &refs, baseline, &rec, &cfg) {
            let v = decide(NOW, &rounds, &refs, &cfg);
            prop_assert!(!v.tripped && v.reason == Reason::Ok);
            prop_assert!(!cfg.require_ref || v.refs_used > 0);
            let k = normal_rounds as usize;
            prop_assert!(k > 0 && baseline > 0);
            for (i, r) in rounds[..k].iter().enumerate() {
                prop_assert!(r.price > 0 && apart(r.price, baseline) <= band_bps as i128);
                prop_assert!(i == 0 || r.ts < rounds[i - 1].ts);
            }
            prop_assert!(usable(&refs).all(|r| apart(rounds[0].price, r.price) <= cfg.ref_max_dev_bps as i128));
        }
    }
}
