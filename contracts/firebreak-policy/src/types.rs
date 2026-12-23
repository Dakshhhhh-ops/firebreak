//! Public types, errors and events of the policy engine.

use firebreak_core::Reason;
use soroban_sdk::{contracterror, contractevent, contracttype, Address, BytesN, Symbol, Vec};

/// How a SEP-40 feed names an asset.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum RefSource {
    /// A SEP-40 contract and its name for the asset.
    Sep40(Address, Asset),
    /// A Chainlink data feeds proxy and the feed's id.
    Chainlink(Address, BytesN<32>),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RefCfg {
    pub source: RefSource,
    /// Seconds after which this reference is ignored.
    pub max_age: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Policy {
    /// The raw SEP-40 feed, not the pool's adapter: an adapter may hide the bad price.
    pub feed: Address,
    /// The feed's name for the asset.
    pub feed_asset: Asset,
    /// N: prior rounds the median uses, 1..=19.
    pub records: u32,
    /// Prior rounds needed before anything can trip, 1..=records.
    pub min_history: u32,
    /// Trips above this distance from the median. A price can't fall by more
    /// than 10,000 bps, so a higher value only catches spikes.
    pub max_dev_bps: u32,
    /// Seconds after which the feed's newest round is stale.
    pub max_age: u64,
    /// At most 4 independent references, each a different source. Use three or
    /// more. Without any, one held step down of about 7% can freeze an honest
    /// pool until the DAO acts. With one, a single blip in it can.
    pub refs: Vec<RefCfg>,
    /// With references, 697 at most for a band of 750.
    pub ref_max_dev_bps: u32,
    /// Trip only if a fresh reference disagrees with the feed.
    pub require_ref: bool,
    /// Status to set in Active mode: 2 or 4.
    pub level: u32,
    /// Ledgers an incident stays open at least.
    pub min_hold_ledgers: u32,
    /// K: newest rounds that must be back near the baseline, 1..=20.
    pub normal_rounds: u32,
    /// How near. At most `max_dev_bps`.
    pub band_bps: u32,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Mode {
    /// Records what it would have done.
    Shadow = 0,
    /// Freezes the pool.
    Active = 1,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Outcome {
    Open = 0,
    /// Closed by `recover` on evidence.
    Recovered = 1,
    /// Closed by a DAO decision.
    Resolved = 2,
    /// Replaced by a newer incident on the same asset.
    Superseded = 3,
}

/// `Check::reason` when `require_ref` is set and no reference is fresh.
pub const NO_REFERENCE: u32 = 7;

/// `firebreak_core::Verdict`, with one more reason.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Check {
    pub tripped: bool,
    /// 0 to 6 as in `Reason`. 7: the policy requires a reference and none is
    /// fresh, so nothing can trip. Only 0 means the price is normal.
    pub reason: u32,
    pub current: i128,
    pub median: i128,
    pub baseline: i128,
    pub dev_bps: u32,
    pub history: u32,
    pub refs_used: u32,
    pub ref_dev_bps: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Incident {
    pub id: u32,
    pub pool: Address,
    pub asset: Address,
    pub mode: Mode,
    pub reason: Reason,
    pub price: i128,
    /// The normal price at the trip, in feed decimals. Recovery is measured from it.
    pub baseline: i128,
    pub dev_bps: u32,
    /// Fresh references used.
    pub refs: u32,
    /// The baseline rests on fewer than two references that agree, so only the
    /// DAO may close this incident.
    pub dao_only: bool,
    /// The guardian's hold behind the freeze, 0 in Shadow mode. Once the
    /// guardian has moved on, this incident can neither freeze nor restore.
    pub hold: u32,
    pub opened_ledger: u32,
    pub opened_ts: u64,
    pub prev_status: u32,
    /// The status after the trip. In Shadow mode, the status it would have been.
    pub new_status: u32,
    /// 0 while open.
    pub closed_ledger: u32,
    pub outcome: Outcome,
    /// SHA-256 of everything `decide` was given at the trip. The byte layout is
    /// under "Evidence hash" in docs/handoff/contracts.md.
    pub evidence_hash: BytesN<32>,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    NoPolicy = 1,
    InvalidPolicy = 2,
    /// The evidence is good and the price is normal. Nothing was stored.
    NotTripped = 3,
    /// An incident is open and the pool is already as strict as the policy asks.
    AlreadyOpen = 4,
    NoOpenIncident = 5,
    HoldNotElapsed = 6,
    NotRecovered = 7,
    /// The guardian or the pool refused. Nothing was stored.
    GuardianRejected = 8,
    /// The guardian does not list this engine and pool, or is not the pool's admin.
    GuardianNotReady = 9,
    TooManyPolicies = 10,
    /// The pool is already this strict without Firebreak. Nothing was stored.
    AlreadyFrozen = 11,
    /// A feed or reference failed to answer or gave no usable price, so the price
    /// can't be called normal or not. Nothing was stored.
    EvidenceUnusable = 12,
    /// Only the DAO may close this incident.
    DaoOnly = 13,
    /// Another Active policy on this pool trips right now.
    OtherAssetTripping = 14,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PolicySet {
    #[topic]
    pub pool: Address,
    #[topic]
    pub asset: Address,
    pub policy: Policy,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PolicyRemoved {
    #[topic]
    pub pool: Address,
    #[topic]
    pub asset: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ModeSet {
    #[topic]
    pub pool: Address,
    #[topic]
    pub asset: Address,
    pub mode: Mode,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct IncidentOpened {
    #[topic]
    pub pool: Address,
    #[topic]
    pub asset: Address,
    pub incident: Incident,
}

/// Someone other than the DAO got the pool out of the freeze while the incident
/// was open, and `trigger` froze it again, whatever the price was.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct IncidentRefrozen {
    #[topic]
    pub pool: Address,
    #[topic]
    pub asset: Address,
    pub id: u32,
    pub from_status: u32,
    pub to_status: u32,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct IncidentClosed {
    #[topic]
    pub pool: Address,
    #[topic]
    pub asset: Address,
    pub incident: Incident,
}
