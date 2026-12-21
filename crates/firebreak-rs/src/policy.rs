use serde::{Deserialize, Serialize};

/// Per-pool detection policy. Loaded from JSON (`--policy file.json`); every field has a default.
///
/// The numeric thresholds are PLACEHOLDERS until the replay agent's Jan–Jun backfill picks them
/// (SPEC 7: "the YieldBlox thresholds are picked on the Jan–Jun backfill only"). Do not quote them as tuned.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct Policy {
    /// Pool contract this policy guards.
    pub pool: String,
    /// The pool's own SEP-40 feed (Reflector Pulse).
    pub feed: String,
    /// Feed resolution in seconds (Reflector Pulse: 300).
    pub resolution: u64,
    /// N: prior records in the own-history median (policy-oracle `records`).
    pub records: usize,
    /// Prior records needed before B may fire (policy-oracle `min_history`).
    pub min_history: usize,
    /// X: B fires when |current - median| > this many bps (policy-oracle `max_dev_bps`).
    pub max_dev_bps: f64,
    /// A: a trade below this notional (feed base units, USDC) ...
    pub thin_notional: f64,
    /// ... that prints more than this many bps away from the reference.
    pub thin_dev_bps: f64,
    /// C: collateral supplied whose value at the feed price exceeds its value at the reference by more than this.
    pub collateral_jump: f64,
    /// D: borrowed value (at reference prices) within the lookback above this.
    pub borrow_window: f64,
    /// F: q4w rise within the lookback, in percentage points.
    pub q4w_jump_pp: f64,
    /// F: q4w at/above this blocks statuses 2 and 3 (Blend v2: 75%).
    pub q4w_block: f64,
    /// H: AMM reserve vs balance drift in bps.
    pub amm_drift_bps: f64,
    /// Two-class rule lookback. YieldBlox needs >= 52 (L263 thin print -> L315 poisoned update).
    pub lookback_ledgers: u32,
    /// Level keepers vote for on a two-class trip (2 = Admin_On_Ice).
    pub default_level: u32,
    /// 4 only if the pool's policy opted in (SCOPE 6.3); default 2.
    pub max_level: u32,
    /// Symbols priced at 1.0 in feed base when the feed has no record (the base asset itself).
    pub base_symbols: Vec<String>,
    /// Feed decimals (Reflector mainnet SDEX feed: 14).
    pub feed_decimals: u32,
    /// Assets the live watcher follows: feed contract id, symbol, SDEX "CODE:ISSUER" | "native".
    pub assets: Vec<AssetCfg>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct AssetCfg {
    pub symbol: String,
    pub contract: String,
    pub sdex: String,
}

impl Default for Policy {
    fn default() -> Self {
        Policy {
            pool: crate::YIELDBLOX_POOL.into(),
            feed: crate::REFLECTOR_MAINNET.into(),
            resolution: 300,
            records: 12,
            min_history: 6,
            max_dev_bps: 5_000.0,
            thin_notional: 1_000.0,
            thin_dev_bps: 2_000.0,
            collateral_jump: 100_000.0,
            borrow_window: 250_000.0,
            q4w_jump_pp: 10.0,
            q4w_block: 0.75,
            amm_drift_bps: 100.0,
            lookback_ledgers: 120,
            default_level: 2,
            max_level: 2,
            base_symbols: vec!["USDC".into()],
            feed_decimals: 14,
            // SAC ids computed from the classic assets (stellar-sdk Asset.contract_id, mainnet passphrase).
            assets: vec![
                AssetCfg { symbol: "USTRY".into(), contract: "CBLV4ATSIWU67CFSQU2NVRKINQIKUZ2ODSZBUJTJ43VJVRSBTZYOPNUR".into(), sdex: "USTRY:GCRYUGD5NVARGXT56XEZI5CIFCQETYHAPQQTHO2O3IQZTHDH4LATMYWC".into() },
                AssetCfg { symbol: "XLM".into(), contract: "CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA".into(), sdex: "native".into() },
                AssetCfg { symbol: "USDC".into(), contract: "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75".into(), sdex: "USDC:GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN".into() },
            ],
        }
    }
}

impl Policy {
    pub fn load(path: Option<&str>) -> anyhow::Result<Policy> {
        Ok(match path {
            Some(p) => serde_json::from_str(&std::fs::read_to_string(p)?)?,
            None => Policy::default(),
        })
    }
}
