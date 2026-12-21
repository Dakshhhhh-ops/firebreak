//! Two-class trip rule (SCOPE-V2 6.3) plus the permissionless lane (SPEC v3: hero path).
//!
//! - Any hit of class B (feed vs own-history median) -> `Permissionless`: the policy oracle can re-check it,
//!   so anyone (this watcher included) calls `permissionless_trip`. The contract decides.
//! - Two distinct classes from two distinct data sources within `lookback_ledgers` -> `KeeperVote` at
//!   `default_level` (2). Level 4 only if `max_level == 4` and (3+ classes or an executed borrow, D).
//! - Otherwise each hit is a `Watch` (alert only).
use firebreak_rs::{Class, Hit, Observation, Policy, PriceBook, Signal};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::{BTreeSet, HashSet, VecDeque};

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(tag = "decision", rename_all = "snake_case")]
pub enum Decision {
    Watch { hit: Hit },
    Permissionless { hit: Hit },
    KeeperVote { ledger: u32, ts: u64, level: u32, signals: u32, classes: Vec<char>, evidence_hash: String, hits: Vec<Hit> },
}

impl Decision {
    pub fn ledger(&self) -> u32 {
        match self {
            Decision::Watch { hit } | Decision::Permissionless { hit } => hit.ledger,
            Decision::KeeperVote { ledger, .. } => *ledger,
        }
    }
}

pub struct Engine {
    pub policy: Policy,
    pub book: PriceBook,
    signals: Vec<Box<dyn Signal>>,
    recent: VecDeque<Hit>,
    voted_level: u32,
}

impl Engine {
    pub fn new(policy: Policy, signals: Vec<Box<dyn Signal>>) -> Self {
        Engine { policy, book: PriceBook::default(), signals, recent: VecDeque::new(), voted_level: 0 }
    }

    pub fn step(&mut self, obs: &Observation) -> Vec<Decision> {
        let hits: Vec<Hit> = self.signals.iter_mut().filter_map(|s| s.observe(&self.book, &self.policy, obs)).collect();
        if let Observation::Price { symbol, ts, price, .. } = obs {
            self.book.push(symbol, *ts, *price);
        }
        let ledger = obs.ledger();
        let lb = self.policy.lookback_ledgers;
        while self.recent.front().is_some_and(|h| h.ledger + lb < ledger) {
            self.recent.pop_front();
        }
        let mut out = Vec::new();
        for h in hits {
            self.recent.push_back(h.clone());
            out.push(if h.onchain_checkable { Decision::Permissionless { hit: h } } else { Decision::Watch { hit: h } });
        }
        if out.is_empty() {
            return out;
        }
        let classes: BTreeSet<Class> = self.recent.iter().map(|h| h.class).collect();
        let sources: HashSet<_> = classes.iter().map(|c| c.source()).collect();
        if classes.len() < 2 || sources.len() < 2 {
            return out;
        }
        let executed_borrow = classes.contains(&Class::AbnormalBorrow);
        let level = if self.policy.max_level >= 4 && (classes.len() >= 3 || executed_borrow) { 4 } else { self.policy.default_level };
        if level > self.voted_level {
            self.voted_level = level;
            let hits: Vec<Hit> = self.recent.iter().cloned().collect();
            out.push(Decision::KeeperVote {
                ledger,
                ts: obs.ts(),
                level,
                signals: classes.iter().fold(0, |m, c| m | c.bit()),
                classes: classes.iter().map(|c| c.letter()).collect(),
                evidence_hash: evidence_hash(&hits),
                hits,
            });
        }
        out
    }

    /// Governance thawed the pool: new epoch, keepers may vote again.
    pub fn reset_epoch(&mut self) {
        self.voted_level = 0;
        self.recent.clear();
    }
}

/// sha256 over the canonical JSON of the hits; stored off-chain and sent on-chain as `evidence.hash`.
pub fn evidence_hash(hits: &[Hit]) -> String {
    hex::encode(Sha256::digest(serde_json::to_vec(hits).expect("hits serialize")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::signals::default_signals;

    fn price(ledger: u32, ts: u64, px: f64) -> Observation {
        Observation::Price { ledger, ts, feed: firebreak_rs::REFLECTOR_MAINNET.into(), asset: "CUSTRY".into(), symbol: "USTRY".into(), price: px, src: String::new() }
    }
    fn thin(ledger: u32) -> Observation {
        Observation::Trade { ledger, ts: 0, base: "USTRY".into(), counter: "USDC".into(), base_amount: 0.05, counter_amount: 5.3, price: 106.0, src: String::new() }
    }
    fn warm(e: &mut Engine) {
        for i in 0..12 {
            assert!(e.step(&price(100 + i, 1000 + i as u64 * 300, 1.0574)).is_empty());
        }
    }

    #[test]
    fn one_class_is_watch_only() {
        let mut e = Engine::new(Policy::default(), default_signals());
        warm(&mut e);
        let d = e.step(&thin(200));
        assert!(matches!(d.as_slice(), [Decision::Watch { .. }]));
    }

    #[test]
    fn two_classes_two_sources_vote_level_2_once() {
        let mut e = Engine::new(Policy::default(), default_signals());
        warm(&mut e);
        e.step(&thin(200));
        let d = e.step(&price(252, 1000 + 12 * 300, 106.7));
        assert!(matches!(d[0], Decision::Permissionless { .. }));
        let Decision::KeeperVote { level, signals, ref classes, .. } = d[1] else { panic!("{d:?}") };
        assert_eq!((level, signals, classes.clone()), (2, 0b11, vec!['A', 'B']));
        // more evidence at the same level does not re-vote
        let d = e.step(&thin(253));
        assert!(d.iter().all(|x| !matches!(x, Decision::KeeperVote { .. })));
    }

    #[test]
    fn hits_outside_lookback_do_not_combine() {
        let mut e = Engine::new(Policy::default(), default_signals());
        warm(&mut e);
        e.step(&thin(200));
        let d = e.step(&price(200 + Policy::default().lookback_ledgers + 1, 1000 + 12 * 300, 106.7));
        assert!(d.iter().all(|x| !matches!(x, Decision::KeeperVote { .. })));
    }

    #[test]
    fn level_4_only_when_opted_in() {
        let p = Policy { max_level: 4, ..Policy::default() };
        let mut e = Engine::new(p, default_signals());
        warm(&mut e);
        e.step(&thin(200));
        let d = e.step(&price(252, 1000 + 12 * 300, 106.7));
        // A + B = 2 classes, no borrow -> still 2
        assert!(d.iter().any(|x| matches!(x, Decision::KeeperVote { level: 2, .. })));
        let borrow = Observation::PoolRequest { ledger: 260, ts: 0, pool: firebreak_rs::YIELDBLOX_POOL.into(), asset: String::new(), symbol: "USDC".into(), request_type: 4, amount: 1_000_000.0, src: String::new() };
        let d = e.step(&borrow);
        assert!(d.iter().any(|x| matches!(x, Decision::KeeperVote { level: 4, .. })));
    }
}
