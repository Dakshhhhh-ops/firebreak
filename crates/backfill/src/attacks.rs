//! Generated attacks. Each shape multiplies a real price series by a factor per round.
//! None of them was used to choose the thresholds.
use crate::{blend, dao_only, Policy, Tick};
use firebreak_core::{decide, RefPrice, Round};

/// An asset overpriced by this much is worth borrowing against and abandoning at Blend's
/// c_factor 0.90 and l_factor 0.95: 1 / (0.90 * 0.95).
pub const HARMFUL: f64 = 1.1696;

/// Factor per attack round; `None` = the feed is silent for the asset.
pub type Shape = Vec<Option<f64>>;

/// `m` is the price multiple the attacker reaches.
pub fn shapes(m: f64) -> Vec<(&'static str, Shape)> {
    let hold = |f: f64, n: usize| vec![Some(f); n];
    // `up` factor steps of `rounds` each until `m`, then 6 rounds at `m`.
    let stairs = |up: f64, rounds: usize| {
        let mut out = Vec::new();
        let mut f = up;
        while f < m {
            out.extend(hold(f, rounds));
            f *= up;
        }
        out.extend(hold(m, 6));
        out
    };
    // Equal percentage steps over `n` rounds, then 6 rounds at `m`.
    let ramp = |n: i32| {
        let mut out: Shape = (1..=n).map(|i| Some(m.powf(i as f64 / n as f64))).collect();
        out.extend(hold(m, 6));
        out
    };
    let silent = |n: usize| {
        let mut out = vec![None; n];
        out.extend(hold(m, 6));
        out
    };
    vec![
        ("single spike", hold(m, 1)),
        ("double print", hold(m, 2)),
        ("long poison, 4 h", hold(m, 48)),
        (
            "oscillation, every other round",
            (0..12)
                .map(|i| Some(if i % 2 == 0 { m } else { 1.0 }))
                .collect(),
        ),
        ("ramp over 30 min", ramp(6)),
        ("ramp over 4 h", ramp(48)),
        ("ramp over 24 h", ramp(288)),
        ("staircase, 5% every 15 min", stairs(1.05, 3)),
        ("staircase, 7% every 55 min", stairs(1.07, 11)),
        ("silent 20 min, then jump", silent(4)),
        ("silent 100 min, then jump", silent(20)),
        ("low spike, two rounds", hold(1.0 / m, 2)),
    ]
}

pub struct Outcome {
    /// First attack round at which `decide` trips.
    pub trip: Option<usize>,
    /// The incident opened by that trip can only be closed by the DAO.
    pub dao_only: bool,
    /// The same for a trigger sent on some round of the attack, not only the first that trips.
    pub dao_only_if_late: bool,
    /// First attack round whose price is off by `HARMFUL` or more.
    pub harmful: Option<usize>,
    /// First attack round at which Blend's adapter hands the pool a harmful price.
    pub accepted: Option<usize>,
}

/// Applies `shape` to `ticks` from index `start`; `reference(now)` stays out of the attacker's reach. `None` if the rule trips on the untouched
/// series in that stretch, so natural freezes can't count as catches.
pub fn run(
    ticks: &[Tick],
    start: usize,
    shape: &Shape,
    p: &Policy,
    reference: &dyn Fn(u64) -> Option<RefPrice>,
) -> Option<Outcome> {
    let keep = p.cfg.records as usize + 1;
    let mut real: Vec<Round> = ticks[start - 2 * keep..start]
        .iter()
        .map(|t| t.round)
        .rev()
        .collect();
    let mut fed = real.clone();
    let mut out = Outcome {
        trip: None,
        dao_only: false,
        dao_only_if_late: false,
        harmful: None,
        accepted: None,
    };
    for (i, f) in shape.iter().enumerate() {
        let t = &ticks[start + i];
        real.insert(0, t.round);
        let refs = reference(t.close);
        if decide(t.close, &real[..keep], refs.as_slice(), &p.cfg).tripped {
            return None;
        }
        if let Some(f) = f {
            fed.insert(
                0,
                Round {
                    price: (t.round.price as f64 * f) as i128,
                    ts: t.round.ts,
                },
            );
        }
        let off = f.is_some_and(|f| f.max(1.0 / f) >= HARMFUL);
        if off {
            out.harmful.get_or_insert(i);
        }
        if off && blend::accepted(t.close, &fed).is_ok_and(|r| r.ts == t.round.ts) {
            out.accepted.get_or_insert(i);
        }
        let v = decide(t.close, &fed[..keep], refs.as_slice(), &p.cfg);
        if v.tripped {
            let needs_dao = dao_only(&v, refs.as_slice(), &p.cfg);
            if out.trip.is_none() {
                out.trip = Some(i);
                out.dao_only = needs_dao;
            }
            out.dao_only_if_late |= needs_dao;
        }
    }
    Some(out)
}
