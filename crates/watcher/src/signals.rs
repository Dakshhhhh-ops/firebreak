//! The SCOPE-V2 6.2 signal plugins. Each is a `firebreak_rs::Signal`.
//! Price book keys are asset symbols (shortcut: two assets with one code on different issuers would
//! collide; key by contract id once a watched pool lists such a pair).
use firebreak_rs::signal::dev_bps;
use firebreak_rs::{Class, Hit, Observation, Policy, PriceBook, Signal};
use std::collections::VecDeque;

pub fn default_signals() -> Vec<Box<dyn Signal>> {
    vec![
        Box::new(ThinPrint),
        Box::new(OwnHistory),
        Box::new(CollateralJump),
        Box::new(BorrowVelocity::default()),
        Box::new(Q4wSurge::default()),
        Box::new(AdminWasm),
        Box::new(AmmDrift),
    ]
}

/// Price of `symbol` in feed base: 1.0 for the base itself, else the robust reference (median of recent records).
fn ref_px(book: &PriceBook, p: &Policy, symbol: &str) -> Option<f64> {
    if p.base_symbols.iter().any(|s| s == symbol) {
        return Some(1.0);
    }
    book.reference(symbol, p.records)
}

fn hit(class: Class, obs: &Observation, asset: Option<String>, value: f64, threshold: f64, detail: String) -> Hit {
    Hit {
        class,
        ledger: obs.ledger(),
        ts: obs.ts(),
        asset,
        value,
        threshold,
        detail,
        src: obs.src().into(),
        onchain_checkable: class == Class::OracleVsHistory,
    }
}

/// A: a small-notional SDEX trade printing far from the feed's reference.
pub struct ThinPrint;
impl Signal for ThinPrint {
    fn class(&self) -> Class {
        Class::ThinMarketPrint
    }
    fn observe(&mut self, book: &PriceBook, p: &Policy, o: &Observation) -> Option<Hit> {
        let Observation::Trade { base, counter, counter_amount, price, .. } = o else { return None };
        let cpx = ref_px(book, p, counter)?;
        let reference = ref_px(book, p, base)?;
        let notional = counter_amount * cpx;
        let dev = dev_bps(price * cpx, reference);
        (notional < p.thin_notional && dev > p.thin_dev_bps).then(|| {
            hit(Class::ThinMarketPrint, o, Some(base.clone()), dev, p.thin_dev_bps,
                format!("{base}/{counter} trade of notional {notional:.4} printed {:.6} vs reference {reference:.6} ({dev:.0} bps)", price * cpx))
        })
    }
}

/// B: the pool feed's new record vs the median of its own prior N records. Same rule as
/// `firebreak-policy-oracle::check`, so a hit here is re-checkable on-chain (permissionless trip).
pub struct OwnHistory;
impl Signal for OwnHistory {
    fn class(&self) -> Class {
        Class::OracleVsHistory
    }
    fn observe(&mut self, book: &PriceBook, p: &Policy, o: &Observation) -> Option<Hit> {
        let Observation::Price { feed, asset, symbol, price, ts, .. } = o else { return None };
        if *feed != p.feed {
            return None;
        }
        let (median, n) = book.median_prior(symbol, p.records, *ts, p.resolution)?;
        let dev = dev_bps(*price, median);
        (n >= p.min_history && dev > p.max_dev_bps).then(|| {
            hit(Class::OracleVsHistory, o, Some(asset.clone()), dev, p.max_dev_bps,
                format!("{symbol} feed price {price:.6} vs median {median:.6} of {n} prior records ({dev:.0} bps)"))
        })
    }
}

/// C: collateral supplied while the feed values it far above the reference ("phantom" value).
pub struct CollateralJump;
impl Signal for CollateralJump {
    fn class(&self) -> Class {
        Class::CollateralJump
    }
    fn observe(&mut self, book: &PriceBook, p: &Policy, o: &Observation) -> Option<Hit> {
        let Observation::PoolRequest { pool, symbol, request_type, amount, .. } = o else { return None };
        if *pool != p.pool || !matches!(request_type, 0 | 2) {
            return None;
        }
        let last = book.last(symbol)?;
        let reference = ref_px(book, p, symbol)?;
        let phantom = amount * (last - reference);
        (phantom > p.collateral_jump).then(|| {
            hit(Class::CollateralJump, o, Some(symbol.clone()), phantom, p.collateral_jump,
                format!("{amount} {symbol} supplied: worth {:.2} at feed price, {:.2} at reference", amount * last, amount * reference))
        })
    }
}

/// D: borrowed value (at reference prices) within the lookback.
#[derive(Default)]
pub struct BorrowVelocity {
    window: VecDeque<(u32, f64)>,
}
impl Signal for BorrowVelocity {
    fn class(&self) -> Class {
        Class::AbnormalBorrow
    }
    fn observe(&mut self, book: &PriceBook, p: &Policy, o: &Observation) -> Option<Hit> {
        let Observation::PoolRequest { pool, symbol, request_type: 4, amount, ledger, .. } = o else { return None };
        if *pool != p.pool {
            return None;
        }
        let value = amount * ref_px(book, p, symbol)?;
        self.window.push_back((*ledger, value));
        while self.window.front().is_some_and(|(l, _)| l + p.lookback_ledgers < *ledger) {
            self.window.pop_front();
        }
        let total: f64 = self.window.iter().map(|(_, v)| v).sum();
        (total > p.borrow_window).then(|| {
            hit(Class::AbnormalBorrow, o, Some(symbol.clone()), total, p.borrow_window,
                format!("{:.2} borrowed (reference value) in the last {} ledgers", total, p.lookback_ledgers))
        })
    }
}

/// F: backstop q4w surge, or crossing the line where statuses 2/3 can no longer be set.
#[derive(Default)]
pub struct Q4wSurge {
    seen: VecDeque<(u32, f64)>,
}
impl Signal for Q4wSurge {
    fn class(&self) -> Class {
        Class::BackstopQ4w
    }
    fn observe(&mut self, _: &PriceBook, p: &Policy, o: &Observation) -> Option<Hit> {
        let Observation::Q4w { pool, pct, ledger, .. } = o else { return None };
        if *pool != p.pool {
            return None;
        }
        while self.seen.front().is_some_and(|(l, _)| l + p.lookback_ledgers < *ledger) {
            self.seen.pop_front();
        }
        let low = self.seen.iter().map(|(_, v)| *v).fold(*pct, f64::min);
        let was_below = self.seen.back().is_none_or(|(_, v)| *v < p.q4w_block);
        self.seen.push_back((*ledger, *pct));
        let rise_pp = (pct - low) * 100.0;
        if *pct >= p.q4w_block && was_below {
            Some(hit(Class::BackstopQ4w, o, None, *pct, p.q4w_block, format!("q4w {:.1}% >= {:.0}%: statuses 2/3 now blocked", pct * 100.0, p.q4w_block * 100.0)))
        } else if rise_pp >= p.q4w_jump_pp {
            Some(hit(Class::BackstopQ4w, o, None, rise_pp, p.q4w_jump_pp, format!("q4w rose {rise_pp:.1} pp within lookback")))
        } else {
            None
        }
    }
}

/// G: admin or WASM change on a watched contract.
pub struct AdminWasm;
impl Signal for AdminWasm {
    fn class(&self) -> Class {
        Class::AdminWasmChange
    }
    fn observe(&mut self, _: &PriceBook, _: &Policy, o: &Observation) -> Option<Hit> {
        let Observation::AdminChange { contract, field, old, new, .. } = o else { return None };
        Some(hit(Class::AdminWasmChange, o, None, 1.0, 1.0, format!("{field} of {contract} changed {old} -> {new}")))
    }
}

/// H: AMM stored reserves drifting from actual balances.
pub struct AmmDrift;
impl Signal for AmmDrift {
    fn class(&self) -> Class {
        Class::AmmAccounting
    }
    fn observe(&mut self, _: &PriceBook, p: &Policy, o: &Observation) -> Option<Hit> {
        let Observation::Amm { pool, reserves, balances, .. } = o else { return None };
        let worst = reserves
            .iter()
            .zip(balances)
            .filter(|(r, _)| **r > 0.0)
            .map(|(r, b)| dev_bps(*b, *r))
            .fold(0.0, f64::max);
        (worst > p.amm_drift_bps).then(|| {
            hit(Class::AmmAccounting, o, Some(pool.clone()), worst, p.amm_drift_bps, format!("AMM {pool} reserves vs balances drift {worst:.0} bps"))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn price(ledger: u32, ts: u64, sym: &str, px: f64) -> Observation {
        Observation::Price { ledger, ts, feed: firebreak_rs::REFLECTOR_MAINNET.into(), asset: format!("C-{sym}"), symbol: sym.into(), price: px, src: String::new() }
    }
    fn book_with(sym: &str, px: f64, n: u64) -> PriceBook {
        let mut b = PriceBook::default();
        for i in 0..n {
            b.push(sym, 1000 + i * 300, px);
        }
        b
    }
    fn req(rt: u32, sym: &str, amount: f64, ledger: u32) -> Observation {
        Observation::PoolRequest { ledger, ts: 0, pool: firebreak_rs::YIELDBLOX_POOL.into(), asset: String::new(), symbol: sym.into(), request_type: rt, amount, src: String::new() }
    }

    #[test]
    fn own_history_fires_on_100x_not_on_noise() {
        let p = Policy::default();
        let b = book_with("USTRY", 1.0574, 12);
        let ts = 1000 + 12 * 300;
        assert!(OwnHistory.observe(&b, &p, &price(1, ts, "USTRY", 1.0575)).is_none());
        let h = OwnHistory.observe(&b, &p, &price(1, ts, "USTRY", 106.737)).unwrap();
        assert!(h.onchain_checkable && h.value > 990_000.0);
    }

    #[test]
    fn own_history_needs_min_history_and_same_feed() {
        let p = Policy::default();
        let b = book_with("USTRY", 1.0, 3);
        assert!(OwnHistory.observe(&b, &p, &price(1, 1900, "USTRY", 100.0)).is_none());
        let b = book_with("USTRY", 1.0, 12);
        let mut o = price(1, 1000 + 12 * 300, "USTRY", 100.0);
        if let Observation::Price { feed, .. } = &mut o {
            *feed = "COTHER".into();
        }
        assert!(OwnHistory.observe(&b, &p, &o).is_none());
    }

    #[test]
    fn thin_print_only_small_and_far() {
        let p = Policy::default();
        let b = book_with("USTRY", 1.0574, 12);
        let t = |counter_amount: f64, price: f64| Observation::Trade { ledger: 1, ts: 0, base: "USTRY".into(), counter: "USDC".into(), base_amount: counter_amount / price, counter_amount, price, src: String::new() };
        assert!(ThinPrint.observe(&b, &p, &t(5.3475699, 106.7372828)).is_some()); // the real L263 print
        assert!(ThinPrint.observe(&b, &p, &t(5.0, 1.06)).is_none()); // small but at reference
        assert!(ThinPrint.observe(&b, &p, &t(50_000.0, 106.0)).is_none()); // far but not thin
    }

    #[test]
    fn collateral_jump_and_borrow_velocity() {
        let p = Policy::default();
        let mut b = book_with("USTRY", 1.0574, 12);
        assert!(CollateralJump.observe(&b, &p, &req(2, "USTRY", 13_003.2374199, 10)).is_none());
        b.push("USTRY", 99_999, 106.737);
        assert!(CollateralJump.observe(&b, &p, &req(2, "USTRY", 13_003.2374199, 10)).is_some());
        assert!(CollateralJump.observe(&b, &p, &req(4, "USTRY", 13_003.0, 10)).is_none()); // borrow is not collateral
        let mut d = BorrowVelocity::default();
        assert!(d.observe(&b, &p, &req(4, "USDC", 200_000.0, 10)).is_none());
        assert!(d.observe(&b, &p, &req(4, "USDC", 100_000.0, 20)).is_some()); // 300k within lookback
        let mut d = BorrowVelocity::default();
        assert!(d.observe(&b, &p, &req(4, "USDC", 200_000.0, 10)).is_none());
        assert!(d.observe(&b, &p, &req(4, "USDC", 100_000.0, 10 + p.lookback_ledgers + 1)).is_none()); // aged out
    }

    #[test]
    fn q4w_admin_amm() {
        let p = Policy::default();
        let b = PriceBook::default();
        let q = |l: u32, pct: f64| Observation::Q4w { ledger: l, ts: 0, pool: p.pool.clone(), pct, src: String::new() };
        let mut s = Q4wSurge::default();
        assert!(s.observe(&b, &p, &q(1, 0.424)).is_none());
        assert!(s.observe(&b, &p, &q(2, 0.45)).is_none());
        assert!(s.observe(&b, &p, &q(3, 0.53)).is_some()); // +10.6 pp
        let mut s = Q4wSurge::default();
        s.observe(&b, &p, &q(1, 0.70));
        assert!(s.observe(&b, &p, &q(2, 0.76)).is_some()); // crosses 75%
        let a = Observation::AdminChange { ledger: 1, ts: 0, contract: "C".into(), field: "admin".into(), old: "A".into(), new: "B".into(), src: String::new() };
        assert!(AdminWasm.observe(&b, &p, &a).is_some());
        let amm = |bal: f64| Observation::Amm { ledger: 1, ts: 0, pool: "P".into(), reserves: vec![100.0, 50.0], balances: vec![100.0, bal], src: String::new() };
        assert!(AmmDrift.observe(&b, &p, &amm(50.2)).is_none());
        assert!(AmmDrift.observe(&b, &p, &amm(45.0)).is_some());
    }
}
