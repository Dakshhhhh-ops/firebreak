use crate::{Class, Hit, Observation, Policy};
use std::collections::{HashMap, VecDeque};

/// A detection plugin. Implement this to add a protocol-specific invariant.
/// `observe` is called for every observation *before* the observation is added to the
/// [`PriceBook`], so for a price record the book holds only strictly older records.
pub trait Signal: Send {
    fn class(&self) -> Class;
    fn observe(&mut self, book: &PriceBook, policy: &Policy, obs: &Observation) -> Option<Hit>;
}

/// Last records per (feed asset), shared by all signals.
#[derive(Default, Debug)]
pub struct PriceBook {
    hist: HashMap<String, VecDeque<(u64, f64)>>,
}

const KEEP: usize = 20; // Reflector caps prices() at 20 records

impl PriceBook {
    pub fn push(&mut self, asset: &str, ts: u64, price: f64) {
        let h = self.hist.entry(asset.to_string()).or_default();
        if h.back().is_some_and(|(t, _)| *t == ts) {
            h.pop_back(); // same timestamp re-reported: keep the newest
        }
        h.push_back((ts, price));
        if h.len() > KEEP {
            h.pop_front();
        }
    }

    pub fn last(&self, asset: &str) -> Option<f64> {
        self.hist.get(asset)?.back().map(|(_, p)| *p)
    }

    /// Median of the newest `n` records older than `before_ts`, no older than `(n + 1) * resolution`
    /// before it. Mirrors `firebreak-policy-oracle::check` (even counts: lower + (upper - lower) / 2).
    pub fn median_prior(&self, asset: &str, n: usize, before_ts: u64, resolution: u64) -> Option<(f64, usize)> {
        let oldest = before_ts.saturating_sub(resolution * (n as u64 + 1));
        let mut xs: Vec<f64> = self
            .hist
            .get(asset)?
            .iter()
            .rev()
            .filter(|(t, p)| *t < before_ts && *t >= oldest && *p > 0.0)
            .take(n)
            .map(|(_, p)| *p)
            .collect();
        if xs.is_empty() {
            return None;
        }
        xs.sort_by(|a, b| a.partial_cmp(b).unwrap());
        let k = xs.len();
        let m = if k % 2 == 1 { xs[k / 2] } else { xs[k / 2 - 1] + (xs[k / 2] - xs[k / 2 - 1]) / 2.0 };
        Some((m, k))
    }

    /// Robust reference: median of the newest `n` records (manipulated single prints barely move it).
    pub fn reference(&self, asset: &str, n: usize) -> Option<f64> {
        let h = self.hist.get(asset)?;
        let mut xs: Vec<f64> = h.iter().rev().take(n).map(|(_, p)| *p).filter(|p| *p > 0.0).collect();
        if xs.is_empty() {
            return None;
        }
        xs.sort_by(|a, b| a.partial_cmp(b).unwrap());
        Some(xs[xs.len() / 2])
    }
}

/// |a - b| in basis points of b.
pub fn dev_bps(a: f64, b: f64) -> f64 {
    ((a - b) / b).abs() * 10_000.0
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn median_prior_excludes_current_and_old() {
        let mut b = PriceBook::default();
        for (i, p) in [1.0, 2.0, 3.0, 100.0].iter().enumerate() {
            b.push("X", 300 * (i as u64 + 1), *p);
        }
        // before ts 1200 (the 100.0 record) with n=3: records 300,600,900 -> median 2
        assert_eq!(b.median_prior("X", 3, 1200, 300), Some((2.0, 3)));
        // even count: lower + (upper-lower)/2
        assert_eq!(b.median_prior("X", 2, 1200, 300), Some((2.5, 2)));
        // window cut: n=1 window is 600s before 1200 -> only 900 qualifies
        assert_eq!(b.median_prior("X", 1, 1200, 300), Some((3.0, 1)));
        assert_eq!(b.reference("X", 4), Some(3.0));
    }
}
