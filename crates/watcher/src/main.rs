//! The Firebreak bot. Anyone can run it: it holds no authority over any pool.

mod alerts;
mod bot;
mod feed;
mod journal;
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
/// For one request. A page of events can be slow.
const RECORDER_TIMEOUT: Duration = Duration::from_secs(20);
/// A request of the bot takes about half a second, and a ledger five.
const BOT_TIMEOUT: Duration = Duration::from_secs(3);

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
        /// Tried in order, from the one that answered last. Repeat for more than one.
        #[arg(long, default_values = MAINNET_RPC)]
        rpc: Vec<String>,
        /// Seconds between polls.
        #[arg(long, default_value_t = 20)]
        interval: u64,
    },
    /// Record what a config's policies would do to one real mainnet pool, on the feed it reads. Read-only.
    ///
    /// Sends alerts if FIREBREAK_ALERT_WEBHOOK, FIREBREAK_ALERT_DISCORD, or
    /// FIREBREAK_ALERT_TELEGRAM_TOKEN and FIREBREAK_ALERT_TELEGRAM_CHAT are set. See docs/ALERTS.md.
    ShadowPool {
        /// Send one labelled test message to every alert target, then stop. Records nothing.
        #[arg(long)]
        test_alert: bool,
        /// Alert when a price could not be judged, or no round came, for this many minutes.
        #[arg(long, default_value_t = 30, value_parser = clap::value_parser!(u64).range(10..))]
        blind_minutes: u64,
        /// Alert when the pool's own price and the feed differ by more than this, in hundredths of a percent.
        #[arg(long, default_value_t = 10)]
        drift_bps: u32,
        /// Catch up and stop. Safe to run as often as you like.
        #[arg(long)]
        once: bool,
        #[arg(long, default_value = "crates/watcher/policies/fixed-v2.1.json")]
        config: PathBuf,
        #[arg(long, default_value = POOL_LOG)]
        out: PathBuf,
        /// Tried in order, from the one that answered last. Repeat for more than one.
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
        #[arg(long, default_value = "firebreak.sqlite3")]
        db: PathBuf,
        /// The Firebreak policy contract.
        #[arg(long, env = "FIREBREAK_POLICY")]
        policy: String,
        /// POOL:ASSET. Repeat for more than one.
        #[arg(long = "watch", required = true)]
        targets: Vec<bot::Target>,
        #[arg(long, default_value = "https://soroban-testnet.stellar.org")]
        rpc: Vec<String>,
        /// Seconds between polls. A ledger closes about every 5 s.
        #[arg(long, default_value_t = 0.25)]
        interval: f64,
    },
    /// Backfill the testnet incident journal without a signing key.
    Reconcile {
        #[arg(long, env = "FIREBREAK_POLICY")]
        policy: String,
        #[arg(long, default_value = "firebreak.sqlite3")]
        db: PathBuf,
        #[arg(long, default_value = "https://soroban-testnet.stellar.org")]
        rpc: Vec<String>,
    },
    /// Read a local incident journal without contacting the network.
    IncidentReport {
        #[arg(long, env = "FIREBREAK_POLICY")]
        policy: String,
        #[arg(long, default_value = "firebreak.sqlite3")]
        db: PathBuf,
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
            rpc: rpc::Rpc::new(rpc, RECORDER_TIMEOUT),
            feed,
            out,
            thresholds,
        }
        .run(once, Duration::from_secs(interval)),
        Command::ShadowPool {
            test_alert,
            blind_minutes,
            drift_bps,
            once,
            config,
            out,
            rpc,
            interval,
        } => {
            let targets = alerts::targets(&|k| std::env::var(k).ok())?;
            if test_alert {
                return alerts::test_alert(&targets, pool::Config::load(&config)?.name());
            }
            if targets.is_empty() {
                println!("no alert target is set, so this only records");
            }
            pool::PoolShadow {
                rpc: rpc::Rpc::new(rpc, RECORDER_TIMEOUT),
                config,
                out,
                targets,
                rules: pool::Rules {
                    blind_secs: blind_minutes * 60,
                    drift_bps,
                },
            }
            .run(once, Duration::from_secs(interval))
        }
        Command::Summary { log } => {
            let s = pool::summary(&log, shadow::unix_now())?;
            println!("{}", serde_json::to_string_pretty(&s)?);
            Ok(())
        }
        Command::IncidentReport { policy, db } => {
            rpc::address(&policy)?;
            anyhow::ensure!(db.is_file(), "missing incident database");
            println!("{}", journal::Journal::open(&db, &policy)?.report()?);
            Ok(())
        }
        Command::Reconcile { policy, db, rpc } => {
            rpc::address(&policy)?;
            let mut journal = journal::Journal::open(&db, &policy)?;
            let client = rpc::Rpc::new(rpc, RECORDER_TIMEOUT);
            while !journal::sync(&mut journal, &client, &policy)? {}
            Ok(())
        }
        Command::Run {
            db,
            policy,
            targets,
            rpc,
            interval,
        } => {
            let seed = std::env::var("FIREBREAK_BOT_SECRET").context(
                "set FIREBREAK_BOT_SECRET to a funded testnet key; it needs no authority. \
                 Several keys, separated by commas, send one trigger each",
            )?;
            bot::Live {
                rpc: rpc::Rpc::new(rpc, BOT_TIMEOUT),
                policy,
                volley: rpc::volley::Volley::new(&seed)?,
                shot: None,
            }
            .run(targets, Duration::try_from_secs_f64(interval)?, db)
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

#[cfg(test)]
mod local;
