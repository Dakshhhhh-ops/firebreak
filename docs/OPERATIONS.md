# Firebreak operations and evidence

## What changed

| ID | Implementation | Demonstration and limit |
|---|---|---|
| F01 | [SQLite journal](../crates/watcher/src/journal.rs) | Close and reopen the database. Incident identity is scoped to testnet, policy and ID. |
| F02 | Read the policy’s incident sequence and reconcile open rows | Includes incidents that closed during downtime. Missing IDs stop the checkpoint. |
| F03 | [Historical replay](../packages/web/src/experiments/Measured.tsx) | Select one of 133 saved delay runs, or inspect the historical per-asset restrictions. |
| F04 | [Local performance measurement](../scripts/measure-watcher.mjs) | The saved run measures successful local watcher steps with real Blend bytecode. |
| F05 | [Watcher heartbeat](../crates/watcher/src/bot.rs) | Per-target JSON health, errors, progress and recent poll latency. |
| F06 | [Independent watcher state test](../crates/watcher/src/local.rs) | Alternate the unavailable operator over 20 full incident cycles. Both instances run in one test process. |
| F08 | Durable time-based and repeat notices | Review flags go to stdout. Operators control forwarding. No automated pool change. |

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

Run `node scripts/measure-watcher.mjs` from the repository root. It executes the named Rust test and replaces [the sample](../eval/watcher-benchmark.json) only after it passes. Run `npm run dev --prefix packages/web` and open /#/resilience. The page distinguishes synthetic experiments, reconstructed history and a local measurement. The browser tests run after the production build with `npm run test:resilience --prefix packages/web`. [Resilience and recovery](#resilience-and-recovery) lists the threats and what the lab can't show.

- **Historical replay** selects saved runs from [replay-yieldblox.json](../eval/replay-yieldblox.json). The first loan was 328 seconds after the first abnormal round and 23 seconds after the accepted round. Ties lose. The historical restrictions list comes from [results.json](../eval/results.json). Per-asset durations can overlap and must not be presented as unique pool downtime.
- **Local failover** uses two separate Watch objects and transport adapters against one local policy and guardian with Blend pool WASM. Each cycle forces one operator offline, confirms the other triggers, checks borrowing is refused and verifies that rejoining creates no duplicate. Recovery must fail at five clean rounds and succeed at six. A subsequent loan must succeed. The next cycle swaps roles.
- **Scope** covers local contract calls, not independent hosts, transaction fees, production RPC throughput, signed transaction confirmation or network failover time. The checked-in debug run recorded 20 cycles with trigger p50/p95 of 50.565/81.064 ms and recovery p50/p95 of 90.357/132.893 ms. Use the timestamp and host in the JSON. A refreshed run will have different numbers.

## Resilience and recovery

### Scope and trust

Pool owners authorize a policy and guardian. Anyone may call trigger or recover.
Only the contract judges evidence and controls its own hold. Treat the watcher,
RPC responses, alert destinations and the browser as fallible. An authenticated
owner can change the policy. A lost admin key or compromised owner quorum is
outside these guarantees.

### Threat model

| Threat | Control and remaining risk |
|---|---|
| T01 Fake alarms | Normal evidence is refused. Public RPC saturation can still delay work. |
| T02 Duplicate observations | Coalesce duplicate targets and same-ledger work. The contract owns incident identity. Intentional multi-key submissions remain. |
| T03 Repeated real breaches | Flag distinct openings for review. Continued market disruption can still stop borrowing indefinitely. |
| T04 Transaction order | Simulate early and late restrictions. A separate transaction cannot reverse a loan. |
| T05 Sustained repricing | Preserve the original baseline and escalate to owners if it becomes obsolete. |
| T06 Missing prices | Require usable evidence for a normal recovery. A stale feed can leave a pool exposed or restricted. |
| T07 Watcher or provider outage | Configure separate operators and RPCs. One process still checks targets serially. |
| T08 Premature reopening | Require the hold, clean rounds and a normal verdict. |
| T09 Another reserve is unsafe | Check neighbouring active policies before restoring. The restriction is pool-wide. |
| T10 Unavailable governance | Record DAO-only cases. No timeout overrides the owners. |

### Safety invariants and regression coverage

Tests below live in contracts/firebreak-policy/src/test.rs unless marked watcher.

| Invariant | Regression |
|---|---|
| 01 Callers need valid evidence | normal_prices_store_nothing |
| 02 Duplicates preserve identity, original evidence and hold | duplicates_do_not_move_the_hold_and_a_new_bad_round_breaks_recovery |
| 03 Alert backlog cannot require a trigger cooldown | watcher backlog_spills_to_disk_and_drains_in_order and separate run / shadow-pool processes |
| 04 Unusable evidence cannot authorize automatic restoration | a_pool_stays_frozen_while_another_asset_cannot_be_judged |
| 05 Another incident retains its protection | a_pool_reopens_only_with_its_last_incident |
| 06 Restore only Firebreak's hold | closing_a_dead_incident_leaves_other_freezes_alone |
| 07 Transport errors leave work retryable | watcher a_network_failure_is_retried_at_the_same_ledger |
| 08 Incident evidence is independently reproducible | the_evidence_hash_can_be_rebuilt_from_public_data |
| 09 A previous incident buys no grace period | a_false_freeze_never_buys_a_trip_free_window |
| 10 Only governance grants authority | dao_functions_reject_everyone_else |

### Operator response

The testnet run command keeps polling every configured pair. It reuses a known
idle trigger refusal only within the same poll and ledger. It does not cache
authorization, failed requests or a successful transaction across polls.

The [incident journal](#firebreak-operations-and-evidence) reconciles the policy's numbered incident records on startup, after successful calls and every 30 seconds. SQLite preserves the history, including incidents closed during downtime. A third distinct opening in one hour emits repeated_incidents with review_repeated_incidents set to true. Counts are separate by policy, pool, asset and mode. A quiet hour rearms review. Missing contract records stop the checkpoint and raise a journal error. Mode 0 is Shadow and mode 1 is Active.

1. Verify incident IDs, opening times, price history and the current pool status on chain.
2. Check independent sources, asset liquidity, other open incidents and provider health.
3. For dao_only or persistent repricing, send the evidence to the pool owners for a policy review.
4. Keep protection running during review. Never reset the baseline or lift a hold solely because time passed.

For shadow-pool each destination has at most 32 outstanding notifications.
The existing JSONL log holds overflow. Workers drain in order as deliveries settle,
including after restart. Keep one writer per log, monitor free space and preserve
the log. Startup still reads historical records into memory. Delivery remains
at least once until the retry deadline, so receivers should deduplicate message IDs.

### Reproduce locally

From the repository root run:

```sh
cargo test --locked --release -p firebreak-watcher
cargo test --locked -p firebreak-policy
cd packages/web
npm ci
npm test
npm run build
npm run dev
```

Open the dev server at /#/resilience. The lab uses the web price verdict function
and an illustrative recovery model with three good rounds, a 5% recovery band
and a configurable wall-clock hold. Contract policies use ledger holds and
their own configured evidence. Lab counts are simulated. They cannot establish
RPC throughput, real transaction ordering, guaranteed availability or mainnet safety.

After building, run `npm run test:resilience` from packages/web for the browser
checks. Use Playwright Chromium or set `BROWSER_CHANNEL=chrome` for installed
Chrome. The script starts a loopback preview and blocks external requests.
