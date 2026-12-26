# Firebreak operations and evidence

## What changed

| ID | Implementation | Demonstration and limit |
|---|---|---|
| F01 | [SQLite journal](../crates/watcher/src/journal.rs) | Close and reopen the database. Incident identity is scoped to testnet, policy and ID. |
| F02 | Read the policy’s incident sequence and reconcile open rows | Includes incidents that closed during downtime. Missing IDs stop the checkpoint. |
| F03 | [Historical replay](../packages/web/src/pages/Measured.tsx) | Select one of 133 saved delay runs, or inspect the historical per-asset restrictions. |
| F04 | [Local performance measurement](../scripts/measure-watcher.mjs) | The saved run measures successful local watcher steps with real Blend bytecode. |
| F05 | [Watcher heartbeat](../crates/watcher/src/bot.rs) | Per-target JSON health, errors, progress and recent poll latency. |
| F06 | [Independent watcher state test](../crates/watcher/src/local.rs) | Alternate the unavailable operator over 20 full incident cycles. Both instances run in one test process. |
| F07 | [Market evidence](RISK-AND-NATIVE.md) | Two on-chain quotes, an external trade and recorded order book. Shared source risk remains. |
| F08 | Durable time-based and repeat notices | Review flags go to stdout. Operators control forwarding. No automated pool change. |
| F09 | [DAO review book](../contracts/firebreak-review/src/lib.rs) | A governance decision is bound to the original evidence. No automatic repricing. |
| F10–F11 | [Local native integration and oracle adapter](../contracts/firebreak-native) | A newly configured pool asks the adapter for prices. Existing pools keep their own oracle. |
| F12 | [Separate collateral paths](../contracts/firebreak-native/src/test.rs) | An unrelated borrower can borrow against XLM while the USTRY-backed loan fails in the same test pool. Existing Blend pools gain no new admin controls. |

## Inspect testnet without a signing key

Use the pinned Rust toolchain. SQLite is bundled with the watcher. The database is local to this operator. In PowerShell at the repository root:

```powershell
$policy = (Get-Content deployments/testnet.json -Raw | ConvertFrom-Json).contracts.policy_engine.id
$db = Join-Path $HOME "firebreak-testnet.sqlite3"
cargo run --locked -p firebreak-watcher -- reconcile --policy $policy --db $db
cargo run --locked -p firebreak-watcher -- incident-report --policy $policy --db $db
```

Run reconcile twice. The first pass emits previously unseen openings, closures and reviews. A second pass against unchanged chain state prints just journal_sync. The report reads SQLite without a network call and lists the 20 most recent rows with all their notice states. It reports totals for the entire policy. For a longer history query the incidents and notices tables. The journal includes shadow rows (mode 0) and active rows (mode 1). Outcome 0 is open, 1 recovered, 2 resolved and 3 superseded.

**Read-only check during development.** The configured testnet policy returned seven IDs. The first process stored them, the second returned checkpoint 7 with no new notices, and incident-report showed zero open rows and zero pending notices. These are observations, not target counts. The testnet may reset.

## Live operation

The existing testnet run command now accepts `--db`. The default file is firebreak.sqlite3 in the current directory. Prefer a private, stable absolute path on local storage. The read-only journal worker starts immediately. It polls the entire configured policy, while the signing loop acts only on the supplied watch pairs. It receives a coalesced wake-up after a successful trigger or recovery. A new signing key is not needed for journaling.

For independent operators use separate keys, database paths, processes and providers. A single run process polls watch pairs serially. Repeat `--rpc` to configure RPC fallback. Keep secrets outside the repo. Running the signing loop requires a funded testnet key and may submit transactions. The two commands above never sign.

### Storage and restart behavior

1. Confirm the RPC network passphrase, read incident_count and use the corresponding ledger close time for incident age.
2. Refresh all previously open IDs. Read at most 32 additional IDs in order, starting immediately after the highest committed ID. The contract guarantees contiguous IDs starting at one.
3. Check identity, evidence hash format, timestamps and outcome consistency. Store the complete contract response, repeat-review state and pending notices in the same SQLite transaction. A crash cannot advance the ID without its record.
4. When a previously open incident closes, retain the immutable opening evidence. Store the closing ledger. A missing historical ledger time leaves closed_ts null. Never substitute the catch-up time.
5. After a completed scan, update last_complete_ledger and last_complete_ts. The background worker waits 30 seconds after catch-up, one second between batches and 15 seconds after errors. Signing does not depend on a working database.

This indexes the contract's retained incident records instead of depending on the shorter RPC event history. It does not reconstruct intermediate status transitions, transaction hashes or refreeze events absent from those records. A missing or inconsistent ID, decreasing count or regressing completed ledger raises an error. Check the RPC and archive availability. After a confirmed testnet reset archive the old database and start a separate one. A reset with identical addresses and nondecreasing counters cannot always be inferred.

Use one writer per file. SQLite uses WAL and FULL synchronous commits. Back up through SQLite’s online backup mechanism or stop the writer before copying the database and any WAL sidecar. Monitor free disk space. Historical data is not automatically pruned. No private key is stored.

### Notices and escalation

A notice is identified by (scope, incident_id, event). The worker prints JSON before marking delivery, so a crash at that boundary can repeat a line. A downstream consumer should use that identity for deduplication. A delivered flag records a successful local output write, not proof that a human saw the alert. Relay stdout through the operator's monitoring service. The existing shadow-pool notification channels remain separate.

| Age of an observed open Active incident | Event | Operator response |
|---|---|---|
| Immediate if DAO only | dao_only | Assemble original evidence for governance. |
| 15 minutes | recheck_evidence | Verify price freshness, contract status and the stored baseline. |
| 30 minutes | confirm_sources | Cross-check independent providers and available market depth. |
| 1 hour | notify_governance | Route the evidence to owners. |
| 6 hours | incident_assessment | Assess downtime and affected positions. |
| 24 hours | formal_review | Request a recorded governance decision. |

Only the highest overdue timed stage is generated on restart. Each stage is emitted once per incident in normal operation. Closed and Shadow rows do not receive timed escalations. Three distinct openings within one hour on the same policy, pool, asset and mode create a repeated_incidents notice. The flag rearms after an hour with no openings. Review does not suppress triggers. Always check the latest on-chain status before acting on a delayed notice.

### Health and response

The signing loop emits watcher_health on its first completed poll and about every 30 seconds thereafter for each target. polls, failed_polls, consecutive_failures, triggers and recoveries are process counters. Latency is measured around the complete poll, including RPC and any transaction wait. poll_p50_us and poll_p95_us are nearest-rank percentiles over at most 128 samples. The loop reports degraded on a failed poll, absent ledger progress or 30 seconds of stalled progress. A normal contract refusal is not a transport failure. A missing heartbeat needs an external monitor since a stopped process cannot report itself.

Watch journal_sync separately. A stale last_complete_ts or journal_error means the incident history may be incomplete even if transactions still work. Conversely a healthy journal says nothing about signing account balances.

## Reproduce historical and local evidence

Run `node scripts/measure-watcher.mjs` from the repository root. It executes the named Rust test and replaces [the sample](../eval/watcher-benchmark.json) only after it passes. Run `npm run dev --prefix packages/web` and open /#/resilience. The page distinguishes synthetic experiments, reconstructed history and a local measurement. The browser tests run after the production build with `npm run test:resilience --prefix packages/web`.

- **Historical replay** selects saved runs from [replay-yieldblox.json](../eval/replay-yieldblox.json). The first loan was 328 seconds after the first abnormal round and 23 seconds after the accepted round. Ties lose. The historical restrictions list comes from [results.json](../eval/results.json). Per-asset durations can overlap and must not be presented as unique pool downtime.
- **Local failover** uses two separate Watch objects and transport adapters against one local policy and guardian with Blend pool WASM. Each cycle forces one operator offline, confirms the other triggers, checks borrowing is refused and verifies that rejoining creates no duplicate. Recovery must fail at five clean rounds and succeed at six. A subsequent loan must succeed. The next cycle swaps roles.
- **Scope** covers local contract calls, not independent hosts, transaction fees, production RPC throughput, signed transaction confirmation or network failover time. The checked-in debug run recorded 20 cycles with trigger p50/p95 of 50.565/81.064 ms and recovery p50/p95 of 90.357/132.893 ms. Use the timestamp and host in the JSON. A refreshed run will have different numbers.

## Governance and isolation experiments

The review book is initialized with a policy address. A caller supplies the pool, asset, original incident ID, original evidence hash and baseline, proposed positive baseline in the same feed units, endorsement choice and a nonzero report hash. Store the underlying report externally with exact bytes and provenance. The contract asks the policy's DAO for authorization, checks the current incident and records a single decision with the ledger and DAO address. It cannot change the policy, release the hold, replace the original baseline or prove that an external report is truthful. The test uses a real local policy in Shadow mode. Normal Soroban archival and restoration requirements apply.

The isolation experiment supplies XLM for a second borrower in a three-reserve test pool. With USTRY price disagreement the first loan fails, while the second borrower receives 10 USDC. Pool status stays 1. This is evidence for separate positions in an adapter-configured pool. Mixed collateral or a shared bad debt asset can still affect more than one position. Native changes to reserve permissions on existing pools require Blend support.

Build and verify both experiments locally with Stellar CLI 30.0.1:

```powershell
stellar contract build --locked --package firebreak-review
stellar contract build --locked --package firebreak-native
stellar contract build --locked --package thin-market-oracle
$env:FIREBREAK_WASM_DIR = (Resolve-Path target/wasm32v1-none/release).Path
try { cargo test --locked -p firebreak-review -p firebreak-native } finally { Remove-Item Env:FIREBREAK_WASM_DIR }
```

The tests use local fixtures. No adapter, reviewer, market-depth reporter or pool change was deployed.
