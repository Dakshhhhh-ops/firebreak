use serde::{Deserialize, Serialize};

/// One normalized fact from chain. Recorded fixtures (`fixtures/recorded-ledgers/*.jsonl`) are lines of this.
/// Prices are in the feed's base (Reflector mainnet SDEX feed: USDC), already divided by 10^decimals.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Observation {
    /// A price record from a SEP-40 feed (Reflector `update` event or decoded `set_price`).
    Price {
        ledger: u32,
        ts: u64,
        feed: String,
        asset: String,
        symbol: String,
        price: f64,
        #[serde(default)]
        src: String,
    },
    /// An SDEX trade (Horizon). `price` = counter per base.
    Trade {
        ledger: u32,
        ts: u64,
        base: String,
        counter: String,
        base_amount: f64,
        counter_amount: f64,
        price: f64,
        #[serde(default)]
        src: String,
    },
    /// A Blend `submit` request (0/1 supply/withdraw, 2/3 supply/withdraw collateral, 4 borrow, 5 repay).
    PoolRequest {
        ledger: u32,
        ts: u64,
        pool: String,
        asset: String,
        symbol: String,
        request_type: u32,
        amount: f64,
        #[serde(default)]
        src: String,
    },
    /// Backstop queued-for-withdrawal share of a pool's backstop, 0..1.
    Q4w {
        ledger: u32,
        ts: u64,
        pool: String,
        pct: f64,
        #[serde(default)]
        src: String,
    },
    /// Admin or WASM change on a watched contract (`field` = "admin" | "wasm").
    AdminChange {
        ledger: u32,
        ts: u64,
        contract: String,
        field: String,
        old: String,
        new: String,
        #[serde(default)]
        src: String,
    },
    /// AMM accounting snapshot: stored reserves vs actual token balances.
    Amm {
        ledger: u32,
        ts: u64,
        pool: String,
        reserves: Vec<f64>,
        balances: Vec<f64>,
        #[serde(default)]
        src: String,
    },
}

impl Observation {
    pub fn ledger(&self) -> u32 {
        match self {
            Observation::Price { ledger, .. }
            | Observation::Trade { ledger, .. }
            | Observation::PoolRequest { ledger, .. }
            | Observation::Q4w { ledger, .. }
            | Observation::AdminChange { ledger, .. }
            | Observation::Amm { ledger, .. } => *ledger,
        }
    }
    pub fn ts(&self) -> u64 {
        match self {
            Observation::Price { ts, .. }
            | Observation::Trade { ts, .. }
            | Observation::PoolRequest { ts, .. }
            | Observation::Q4w { ts, .. }
            | Observation::AdminChange { ts, .. }
            | Observation::Amm { ts, .. } => *ts,
        }
    }
    pub fn src(&self) -> &str {
        match self {
            Observation::Price { src, .. }
            | Observation::Trade { src, .. }
            | Observation::PoolRequest { src, .. }
            | Observation::Q4w { src, .. }
            | Observation::AdminChange { src, .. }
            | Observation::Amm { src, .. } => src,
        }
    }
}

/// Signal classes (SCOPE-V2 6.2). The bit goes into the on-chain evidence bitmask.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum Class {
    /// A: thin SDEX print far from the reference.
    ThinMarketPrint,
    /// B: pool oracle vs the median of its own history (the on-chain-checkable one).
    OracleVsHistory,
    /// C: collateral valued at a jumped price.
    CollateralJump,
    /// D: abnormal borrow velocity.
    AbnormalBorrow,
    /// F: backstop q4w surge / crossing the 75% line that blocks levels 2-3.
    BackstopQ4w,
    /// G: admin or WASM change on a watched contract.
    AdminWasmChange,
    /// H: AMM reserves vs balances drift.
    AmmAccounting,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum DataSource {
    Sdex,
    Oracle,
    Pool,
    Backstop,
    ChainMeta,
    Amm,
}

impl Class {
    pub fn bit(self) -> u32 {
        1 << match self {
            Class::ThinMarketPrint => 0,
            Class::OracleVsHistory => 1,
            Class::CollateralJump => 2,
            Class::AbnormalBorrow => 3,
            Class::BackstopQ4w => 5,
            Class::AdminWasmChange => 6,
            Class::AmmAccounting => 7,
        }
    }
    pub fn letter(self) -> char {
        match self {
            Class::ThinMarketPrint => 'A',
            Class::OracleVsHistory => 'B',
            Class::CollateralJump => 'C',
            Class::AbnormalBorrow => 'D',
            Class::BackstopQ4w => 'F',
            Class::AdminWasmChange => 'G',
            Class::AmmAccounting => 'H',
        }
    }
    pub fn source(self) -> DataSource {
        match self {
            Class::ThinMarketPrint => DataSource::Sdex,
            Class::OracleVsHistory => DataSource::Oracle,
            Class::CollateralJump | Class::AbnormalBorrow => DataSource::Pool,
            Class::BackstopQ4w => DataSource::Backstop,
            Class::AdminWasmChange => DataSource::ChainMeta,
            Class::AmmAccounting => DataSource::Amm,
        }
    }
}

/// A signal firing. `value` and `threshold` are in the units named by `detail`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Hit {
    pub class: Class,
    pub ledger: u32,
    pub ts: u64,
    pub asset: Option<String>,
    pub value: f64,
    pub threshold: f64,
    pub detail: String,
    /// The fact this hit came from (fetched URL / RPC id).
    pub src: String,
    /// True when the policy oracle can re-check this on-chain (permissionless trip possible).
    pub onchain_checkable: bool,
}
