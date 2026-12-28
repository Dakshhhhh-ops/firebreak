//! Any bytes as the answers of the price sources and as settings: rounds in any order, twice, with
//! prices of zero, below zero or far too large, or none at all. The rule must not break, and has
//! to say what its second program says.
#![no_main]

use firebreak_core::{
    decide, recovered, DecideCfg, Reason, RecoveryCfg, RefPrice, Round, Verdict, MAX_REFS,
};
use libfuzzer_sys::{
    arbitrary::{Result, Unstructured},
    fuzz_target,
};

#[path = "../../src/test/program.rs"]
mod program;

const NOW: u64 = 1_771_700_000;

/// Most often close to 1,000, so that the limits matter. Sometimes any number at all.
fn price(u: &mut Unstructured) -> Result<i128> {
    Ok(match u.arbitrary::<u8>()? {
        0..=199 => 900 + u.arbitrary::<u8>()? as i128,
        200..=239 => u.arbitrary::<i16>()? as i128,
        240..=247 => u.arbitrary::<i64>()? as i128,
        _ => u.arbitrary()?,
    })
}

/// A time near `from`, or any.
fn time(u: &mut Unstructured, from: u64) -> Result<u64> {
    Ok(match u.arbitrary::<u8>()? {
        0..=149 => from.saturating_sub(300),
        150..=239 => from.saturating_add_signed(u.arbitrary::<i16>()? as i64),
        240..=247 => from,
        _ => u.arbitrary()?,
    })
}

fn small_or_any(u: &mut Unstructured) -> Result<u32> {
    Ok(match u.arbitrary::<bool>()? {
        true => u.arbitrary::<u8>()? as u32,
        false => u.arbitrary()?,
    })
}

fn seconds(u: &mut Unstructured) -> Result<u64> {
    Ok(match u.arbitrary::<u8>()? {
        0..=239 => u.arbitrary::<u8>()? as u64 * 5,
        _ => u.arbitrary()?,
    })
}

fn ask(u: &mut Unstructured) -> Result<()> {
    let now = if u.arbitrary::<u8>()? < 250 {
        NOW
    } else {
        u.arbitrary()?
    };
    let cfg = DecideCfg {
        records: small_or_any(u)?,
        min_history: u.arbitrary::<u8>()? as u32 % 24,
        max_dev_bps: small_or_any(u)?,
        max_age: seconds(u)?,
        resolution: seconds(u)?,
        ref_max_dev_bps: small_or_any(u)?,
        require_ref: u.arbitrary()?,
    };
    let rec = RecoveryCfg {
        normal_rounds: small_or_any(u)?,
        band_bps: small_or_any(u)?,
    };
    let baseline = price(u)?;
    let mut refs = Vec::new();
    for _ in 0..u.arbitrary::<u8>()? % 7 {
        refs.push(RefPrice {
            price: price(u)?,
            ts: time(u, now)?,
            max_age: seconds(u)?,
        });
    }
    let (mut rounds, mut at) = (Vec::new(), now.saturating_add(300));
    while !u.is_empty() && rounds.len() < 30 {
        at = time(u, at)?;
        rounds.push(Round {
            price: price(u)?,
            ts: at,
        });
    }

    let v = decide(now, &rounds, &refs, &cfg);
    let over = recovered(now, &rounds, &refs, baseline, &rec, &cfg);
    assert!(!(v.tripped && over));
    assert!(v.history <= 19 && v.refs_used <= MAX_REFS);
    if v.tripped {
        assert!(v.current > 0 && v.baseline > 0 && v.history >= cfg.min_history);
        assert!(!cfg.require_ref || v.refs_used > 0);
    }
    let mut all = rounds
        .iter()
        .map(|r| r.price)
        .chain(refs.iter().map(|r| r.price))
        .chain([baseline]);
    if all.all(|p| p <= i128::MAX / 10_000) {
        assert_eq!(v, program::says(now, &rounds, &refs, &cfg));
        assert_eq!(
            over,
            program::is_over(now, &rounds, &refs, baseline, &rec, &cfg)
        );
    }
    Ok(())
}

fuzz_target!(|bytes: &[u8]| {
    let _ = ask(&mut Unstructured::new(bytes));
});
