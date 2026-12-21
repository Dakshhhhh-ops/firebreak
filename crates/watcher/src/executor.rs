//! On-chain actions. Calls match `contracts/firebreak-guardian` and `contracts/firebreak-policy-oracle`
//! as of docs/handoff/contracts.md (16 Dec 2026):
//!   policy_oracle.check(pool, Asset::Stellar(asset)) -> CheckResult   (read, simulated)
//!   policy_oracle.permissionless_trip(pool, Asset::Stellar(asset))     (anyone)
//!   guardian.emergency_freeze(keeper, pool, level)                     (keeper vote, k-of-n)
//!   guardian.confirm_trip(keeper, pool)                                (keeper confirms an active policy trip)
//! Keys: FIREBREAK_KEEPER_SECRET (env only). No key or no contract ids -> dry-run, nothing is sent.
use anyhow::Result;
use firebreak_rs::client::{self, CallOutcome};
use firebreak_rs::rpc::SorobanRpc;
use firebreak_rs::xdr::{self, Keypair};
use serde_json::{json, Value};

pub struct Live {
    pub rpc: SorobanRpc,
    pub passphrase: String,
    pub keeper: Keypair,
    pub guardian: Option<String>,
    pub oracle: Option<String>,
    /// Simulate only; never send (`--dry-run`).
    pub simulate_only: bool,
}

pub enum Executor {
    /// No network at all (mock replay). Records what would be sent.
    Offline,
    Live(Box<Live>),
}

fn would(contract: &str, function: &str, args: Value, why: &str) -> Value {
    json!({"contract": contract, "function": function, "args": args, "status": "dry-run", "note": why})
}

impl Executor {
    pub fn from_env(rpc_urls: Vec<String>, passphrase: &str, simulate_only: bool) -> Result<Executor> {
        let Ok(secret) = std::env::var("FIREBREAK_KEEPER_SECRET") else { return Ok(Executor::Offline) };
        Ok(Executor::Live(Box::new(Live {
            rpc: SorobanRpc::new(rpc_urls),
            passphrase: passphrase.into(),
            keeper: Keypair::from_secret(&secret)?,
            guardian: std::env::var("FIREBREAK_GUARDIAN").ok().filter(|s| !s.is_empty()),
            oracle: std::env::var("FIREBREAK_POLICY_ORACLE").ok().filter(|s| !s.is_empty()),
            simulate_only,
        })))
    }

    pub fn mode(&self) -> &'static str {
        match self {
            Executor::Offline => "mock",
            Executor::Live(l) if l.simulate_only => "shadow",
            Executor::Live(_) => "live",
        }
    }

    /// Permissionless lane: re-check on-chain first, then call `permissionless_trip` only if it trips.
    pub async fn permissionless(&self, pool: &str, asset: &str) -> Value {
        let args = json!([pool, {"Stellar": asset}]);
        let Executor::Live(l) = self else { return would("policy-oracle", "permissionless_trip", args, "offline replay: nothing sent") };
        let Some(oracle) = &l.oracle else { return would("policy-oracle", "permissionless_trip", args, "FIREBREAK_POLICY_ORACLE unset") };
        let run = async {
            let a = || -> Result<Vec<xdr::ScVal>> { Ok(vec![xdr::addr(pool)?, xdr::asset_stellar(asset)?]) };
            let check = client::read(&l.rpc, &l.passphrase, oracle, "check", a()?).await?;
            if check["tripped"] != json!(true) {
                return Ok(json!({"contract": oracle, "function": "check", "simulated": check, "status": "not-tripped-on-chain"}));
            }
            let out = client::invoke(&l.rpc, &l.passphrase, &l.keeper, oracle, "permissionless_trip", a()?, !l.simulate_only).await?;
            Ok::<Value, anyhow::Error>(json!({"check": check, "call": out}))
        };
        run.await.unwrap_or_else(|e| json!({"contract": oracle, "function": "permissionless_trip", "status": "error", "error": e.to_string()}))
    }

    /// Keeper lane: confirm an active policy trip if `confirm`, else vote `emergency_freeze(level)`.
    pub async fn keeper_vote(&self, pool: &str, level: u32, confirm: bool) -> Value {
        let (function, keeper) = match self {
            Executor::Live(l) => (if confirm { "confirm_trip" } else { "emergency_freeze" }, l.keeper.public_key()),
            Executor::Offline => (if confirm { "confirm_trip" } else { "emergency_freeze" }, "<keeper>".into()),
        };
        let args = if confirm { json!([keeper, pool]) } else { json!([keeper, pool, level]) };
        let Executor::Live(l) = self else { return would("guardian", function, args, "offline replay: nothing sent") };
        let Some(guardian) = &l.guardian else { return would("guardian", function, args, "FIREBREAK_GUARDIAN unset") };
        let run = async {
            let mut a = vec![xdr::addr(&keeper)?, xdr::addr(pool)?];
            if !confirm {
                a.push(xdr::u32v(level));
            }
            let out: CallOutcome = client::invoke(&l.rpc, &l.passphrase, &l.keeper, guardian, function, a, !l.simulate_only).await?;
            Ok::<Value, anyhow::Error>(serde_json::to_value(out)?)
        };
        run.await.unwrap_or_else(|e| json!({"contract": guardian, "function": function, "status": "error", "error": e.to_string()}))
    }
}
