//! Firebreak off-chain library.
//!
//! - [`types`]: normalized observations (what the watcher ingests) and signal hits.
//! - [`signal`]: the `Signal` trait protocol teams implement to add invariants, plus the shared [`signal::PriceBook`].
//! - [`policy`]: per-pool detection policy (thresholds, lookback, levels).
//! - [`rpc`] / [`horizon`]: Soroban RPC and Horizon clients.
//! - [`xdr`]: ScVal builders, invoke-tx build / assemble / sign, event decoding.
//! - [`client`]: simulate-then-send contract calls (guardian, policy oracle, pool reads).

pub mod client;
pub mod horizon;
pub mod policy;
pub mod rpc;
pub mod signal;
pub mod types;
pub mod xdr;

pub use policy::Policy;
pub use signal::{PriceBook, Signal};
pub use types::{Class, DataSource, Hit, Observation};

pub const MAINNET_PASSPHRASE: &str = "Public Global Stellar Network ; September 2015";
pub const TESTNET_PASSPHRASE: &str = "Test SDF Network ; September 2015";
pub const MAINNET_RPC: &str = "https://mainnet.sorobanrpc.com";
pub const TESTNET_RPC: &str = "https://soroban-testnet.stellar.org";
pub const MAINNET_HORIZON: &str = "https://horizon.stellar.org";
/// Reflector Pulse SDEX feed on mainnet (SPEC F7: version 7, resolution 300, decimals 14, base USDC SAC).
pub const REFLECTOR_MAINNET: &str = "CALI2BYU2JE6WVRUFYTS6MSBNEHGJ35P4AVCZYF3B6QOE3QKOB2PLE6M";
pub const YIELDBLOX_POOL: &str = "CCCCIQSDILITHMM7PBSLVDT5MISSY7R26MNZXCX4H7J5JQ5FPIYOGYFS";
