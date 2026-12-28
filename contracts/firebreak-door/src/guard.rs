//! Optional pacing and independent corroboration for a guarded asset.
//! Existing rules keep the V2 behavior until the owner opts in.
use super::*;

// Both name their own error 8, and nobody has tested them together.
#[cfg(feature = "worst-price")]
compile_error!("build the door with `candidate` or with `worst-price`, not with both");

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum GuardError {
    /// A status-only pool accepted a risky operation despite a failed price check.
    UnsafeExit = 8,
}

#[contracttype]
pub(crate) enum Setting {
    Guard(Address),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Guard {
    /// Asset units, including decimals. Both limits also count the previous bucket.
    pub five_minutes: i128,
    pub per_borrower: i128,
    /// Mandatory SEP-40 witness using the Stellar asset address and same quote.
    pub witness: Address,
    pub max_age: u64,
    pub gap_bps: u32,
}

#[contracttype]
enum Window {
    Burst(Address),
    Borrower(Address, Address),
}

impl Guard {
    pub(crate) fn distinct(&self, p: &engine::Policy, oracle: &Address) -> bool {
        self.witness != p.feed
            && &self.witness != oracle
            && p.refs.iter().all(|r| match r.source {
                engine::RefSource::Sep40(id, _) | engine::RefSource::Chainlink(id, _) => {
                    id != self.witness && id != p.feed
                }
            })
    }

    pub(crate) fn verify(
        &self,
        e: &Env,
        asset: &Address,
        primary: i128,
        decimals: u32,
    ) -> Result<(), Why> {
        let witness = FeedClient::new(e, &self.witness);
        let Ok(Ok(Some(v))) = witness.try_lastprice(&Asset::Stellar(asset.clone())) else {
            return Err(Why::CannotJudge);
        };
        let Some(age) = e.ledger().timestamp().checked_sub(v.timestamp) else {
            return Err(Why::CannotJudge);
        };
        if v.price <= 0 || age > self.max_age {
            return Err(Why::CannotJudge);
        }
        let Ok(Ok(scale)) = witness.try_decimals() else {
            return Err(Why::CannotJudge);
        };
        let price = rescale(v.price, scale, decimals)
            .filter(|v| *v > 0)
            .ok_or(Why::CannotJudge)?;
        match deviation_bps(primary, price) {
            Some(gap) if gap <= self.gap_bps => Ok(()),
            _ => Err(Why::Abnormal),
        }
    }

    pub(crate) fn charge(
        &self,
        e: &Env,
        asset: &Address,
        from: &Address,
        tokens: i128,
    ) -> Result<(), Error> {
        let burst = Window::Burst(asset.clone());
        let user = Window::Borrower(asset.clone(), from.clone());
        apply(
            e,
            burst,
            e.ledger().timestamp() / 300,
            self.five_minutes,
            tokens,
        )?;
        apply(e, user, hour(e), self.per_borrower, tokens)
    }

    pub(crate) fn remaining(&self, e: &Env, asset: Address, from: Address) -> i128 {
        let burst = Window::Burst(asset.clone());
        let user = Window::Borrower(asset, from);
        remaining(e, &burst, e.ledger().timestamp() / 300, self.five_minutes).min(remaining(
            e,
            &user,
            hour(e),
            self.per_borrower,
        ))
    }
}

fn buckets(e: &Env, key: &Window, period: u64) -> (i128, i128) {
    roll(
        e.storage().temporary().get(key).unwrap_or((0, 0, 0)),
        period,
    )
}

fn remaining(e: &Env, key: &Window, period: u64, cap: i128) -> i128 {
    let (prior, now) = buckets(e, key, period);
    cap.saturating_sub(prior).saturating_sub(now).max(0)
}

fn apply(e: &Env, key: Window, period: u64, cap: i128, tokens: i128) -> Result<(), Error> {
    let (prior, current) = buckets(e, &key, period);
    let now = current.checked_add(tokens).ok_or(Error::OverCeiling)?;
    if now > cap.saturating_sub(prior) {
        return Err(Error::OverCeiling);
    }
    let s = e.storage().temporary();
    s.set(&key, &(period, prior, now));
    s.extend_ttl(&key, DAY, DAY);
    Ok(())
}
