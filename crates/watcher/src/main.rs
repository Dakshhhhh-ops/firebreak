//! The Firebreak bot. Anyone can run it: it holds no authority over any pool.

mod bot;
mod feed;
mod pool;
mod replay;
mod rpc;
mod shadow;

use anyhow::{Context, Result};
use clap::Parser;
use std::{path::PathBuf, time::Duration};

/// Reflector's SDEX feed on mainnet.
const MAINNET_FEED: &str = "CALI2BYU2JE6WVRUFYTS6MSBNEHGJ35P4AVCZYF3B6QOE3QKOB2PLE6M";
const POOL_LOG: &str = "eval/live-shadow-fixed-v2.1.jsonl";
const MAINNET_RPC: [&str; 3] = [
    "https://mainnet.sorobanrpc.com",
    "https://rpc.lightsail.network",
    "https://soroban-rpc.mainnet.stellar.gateway.fm",
];

/// The Firebreak bot. It holds no authority over any pool.
#[derive(Parser)]
enum Command {
    /// Record every round of a live mainnet feed and what the rule says about it. Read-only.
    Shadow {
        /// Catch up and stop. Safe to run as often as you like.
        #[arg(long)]
        once: bool,
        #[arg(long, default_value = "eval/live-shadow.jsonl")]
        out: PathBuf,
        /// Prices are recorded without verdicts until this file exists.
        #[arg(long, default_value = "eval/thresholds.json")]
        thresholds: PathBuf,
        #[arg(long, default_value = MAINNET_FEED)]
        feed: String,
        /// Tried in order. Repeat for more than one.
        #[arg(long, default_values = MAINNET_RPC)]
        rpc: Vec<String>,
        /// Seconds between polls.
        #[arg(long, default_value_t = 20)]
        interval: u64,
    },
    /// Record what a config's policies would do to one real mainnet pool, on the feed it reads. Read-only.
    ShadowPool {
        /// Catch up and stop. Safe to run as often as you like.
        #[arg(long)]
        once: bool,
        #[arg(long, default_value = "crates/watcher/policies/fixed-v2.1.json")]
        config: PathBuf,
        #[arg(long, default_value = POOL_LOG)]
        out: PathBuf,
        /// Tried in order. Repeat for more than one.
        #[arg(long, default_values = MAINNET_RPC)]
        rpc: Vec<String>,
        /// Seconds between polls.
        #[arg(long, default_value_t = 20)]
        interval: u64,
    },
    /// Count what a `shadow-pool` log holds. Prints JSON.
    Summary {
        #[arg(default_value = POOL_LOG)]
        log: PathBuf,
    },
    /// Watch pools on testnet: call `trigger` when the check trips and `recover` when it can.
    Run {
        /// The Firebreak policy contract.
        #[arg(long, env = "FIREBREAK_POLICY")]
        policy: String,
        /// POOL:ASSET. Repeat for more than one.
        #[arg(long = "watch", required = true)]
        targets: Vec<bot::Target>,
        #[arg(long, default_value = "https://soroban-testnet.stellar.org")]
        rpc: Vec<String>,
        /// Seconds between polls. A ledger closes about every 5 s.
        #[arg(long, default_value_t = 1)]
        interval: u64,
    },
    /// Run the same loop over a recorded feed. No network, no key.
    ReplayFeed {
        #[arg(default_value = "fixtures/recorded-ledgers/yieldblox-2026-02-22.jsonl")]
        recording: PathBuf,
        #[arg(long, default_value = "USTRY")]
        asset: String,
        #[arg(long, default_value = "eval/thresholds.json")]
        thresholds: PathBuf,
    },
}

fn main() -> Result<()> {
    match Command::parse() {
        Command::Shadow {
            once,
            out,
            thresholds,
            feed,
            rpc,
            interval,
        } => shadow::Shadow {
            rpc: rpc::Rpc::new(rpc),
            feed,
            out,
            thresholds,
        }
        .run(once, Duration::from_secs(interval)),
        Command::ShadowPool {
            once,
            config,
            out,
            rpc,
            interval,
        } => pool::PoolShadow {
            rpc: rpc::Rpc::new(rpc),
            config,
            out,
        }
        .run(once, Duration::from_secs(interval)),
        Command::Summary { log } => {
            let s = pool::summary(&log, shadow::unix_now())?;
            println!("{}", serde_json::to_string_pretty(&s)?);
            Ok(())
        }
        Command::Run {
            policy,
            targets,
            rpc,
            interval,
        } => {
            let seed = std::env::var("FIREBREAK_BOT_SECRET").context(
                "set FIREBREAK_BOT_SECRET to a funded testnet key; it needs no authority",
            )?;
            bot::Live {
                rpc: rpc::Rpc::new(rpc),
                policy,
                key: rpc::secret_key(&seed)?,
            }
            .run(targets, Duration::from_secs(interval))
        }
        Command::ReplayFeed {
            recording,
            asset,
            thresholds,
        } => {
            let recording = replay::Recording::load(&recording, &asset)?;
            let t = feed::Thresholds::load(&thresholds)?
                .with_context(|| format!("{} does not exist", thresholds.display()))?;
            let resolution = recording.rounds[1..]
                .iter()
                .zip(&recording.rounds)
                .map(|(b, a)| b.ts - a.ts)
                .min()
                .context("a single round is not enough")?;
            replay::print(&recording, &t.decide_cfg(resolution))
        }
    }
}
