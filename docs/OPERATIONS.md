# Firebreak operations and evidence

This page is about the watcher: the bot that reads the policy engine's incident records, keeps a local journal of them, and calls `trigger` and `recover`. The lock (a contract the pool's admin is set to, which checks prices before passing a request on to the pool) needs no bot; see [DOOR.md](DOOR.md).

## What changed

| ID | Implementation | Demonstration and limit |
|---|---|---|
| F01 | [SQLite journal](../crates/watcher/src/journal.rs) | Close and reopen the database. An incident is identified by testnet, policy and ID. |
| F02 | The watcher reads the policy's incident sequence and updates its open rows to match | This includes incidents that closed while the watcher was down. A missing ID stops the checkpoint. |
| F03 | [Historical replay](../packages/web/src/experiments/Measured.tsx) | Pick one of 133 saved delay runs, or look at the historical restrictions per asset. |
| F04 | [Local performance measurement](../scripts/measure-watcher.mjs) | The saved run times successful local watcher steps against real Blend bytecode. |
| F05 | [Watcher heartbeat](../crates/watcher/src/bot.rs) | JSON health for each target: errors, progress and recent poll latency. |
| F06 | [Independent watcher state test](../crates/watcher/src/local.rs) | The test takes one operator offline, then the other, over 20 full incident cycles. Both instances run in one test process. |
| F08 | Lasting notices, by time and for repeats | Review flags go to stdout. The operator decides where they are forwarded. Nothing changes the pool automatically. |

## Inspect testnet without a signing key

Use the pinned Rust toolchain. SQLite comes bundled with the watcher. The database is local to the operator who runs it. In PowerShell at the repository root:

```powershell
$policy = (Get-Content deployments/testnet.json -Raw | ConvertFrom-Json).contracts.policy_engine.id
$db = Join-Path $HOME "firebreak-testnet.sqlite3"
cargo run --locked -p firebreak-watcher -- reconcile --policy $policy --db $db
cargo run --locked -p firebreak-watcher -- incident-report --policy $policy --db $db
```

Run reconcile twice. The first run prints every opening, closure and review it hasn't seen before. A second run against the same chain state prints only journal_sync. The report reads SQLite without calling the network and lists the 20 most recent rows with the state of every notice. Its totals cover the whole policy. For a longer history, query the incidents and notices tables. The journal holds shadow rows (mode 0) and active rows (mode 1). Outcome 0 means open, 1 recovered, 2 resolved and 3 superseded.

**Read-only check during development.** The configured testnet policy returned seven IDs. The first process stored them. The second returned checkpoint 7 with no new notices, and incident-report showed zero open rows and zero pending notices. These are what we saw, not target counts. The testnet may reset.

## Live operation

The testnet run command now takes `--db`. The default file is firebreak.sqlite3 in the current directory. Use a private, fixed absolute path on local storage instead. The read-only journal worker starts at once. It polls the whole configured policy, while the signing loop acts only on the watch pairs you give it. The journal worker is woken once after each successful trigger or recovery, even if several happen together. Journaling needs no new signing key.

For independent operators, use separate keys, database paths, processes and providers. One run process polls its watch pairs one after another. Give `--rpc` more than once to set up RPC fallback. Keep secrets outside the repo. The signing loop needs a funded testnet key and may send transactions. The two commands above never sign.

### Storage and restart behavior

1. Check the RPC's network passphrase, read incident_count, and use that ledger's close time to work out each incident's age.
2. Refresh every ID that was open before. Read at most 32 more IDs in order, starting right after the highest committed ID. The contract guarantees that IDs start at one and have no gaps.
3. Check the identity, the format of the evidence hash, the timestamps and that the outcome is consistent. Store the full contract response, the repeat-review state and pending notices in the same SQLite transaction. So a crash can't move the ID forward without its record.
4. When an incident that was open closes, keep its opening evidence unchanged and store the closing ledger. If the ledger's time is no longer available, closed_ts stays null. The catch-up time is never used in its place.
5. After a full scan, update last_complete_ledger and last_complete_ts. The background worker waits 30 seconds after catching up, one second between batches and 15 seconds after an error. Signing works even if the database doesn't.

The journal indexes the incident records the contract keeps, so it doesn't depend on the RPC's shorter event history. It can't rebuild status changes in between, transaction hashes or refreeze events that those records don't hold. A missing or inconsistent ID, a count that goes down, or a completed ledger that goes backwards raises an error. Then check that the RPC and its archive are available. After a confirmed testnet reset, archive the old database and start a new one. A reset that keeps the same addresses and counters that don't go down can't always be detected.

Use one writer per file. SQLite runs with WAL and FULL synchronous commits. Back up with SQLite's online backup, or stop the writer before you copy the database and any WAL file next to it. Watch free disk space. Old data is never pruned automatically. No private key is stored.

### Notices and escalation

A notice is identified by (scope, incident_id, event). The worker prints the JSON before it marks the notice delivered, so a crash between the two can print a line twice. Whatever reads the output should use that identity to drop duplicates. The delivered flag only means the local write succeeded, not that a person saw the alert. Forward stdout through the operator's monitoring service. The shadow-pool notification channels stay separate.

| Age of an observed open Active incident | Event | What the operator does |
|---|---|---|
| At once, if only the DAO can act | dao_only | Collect the original evidence for governance. |
| 15 minutes | recheck_evidence | Check that the price is fresh, the contract's status and the stored baseline. |
| 30 minutes | confirm_sources | Compare independent providers and the market depth there is. |
| 1 hour | notify_governance | Send the evidence to the owners. |
| 6 hours | incident_assessment | Assess the downtime and which positions it affects. |
| 24 hours | formal_review | Ask for a recorded governance decision. |

After a restart the watcher sends only the latest timed stage that is overdue. In normal operation each stage is sent once per incident. Closed and Shadow rows get no timed escalations. Three separate openings within one hour on the same policy, pool, asset and mode create a repeated_incidents notice. The flag resets after an hour with no openings. A review doesn't stop triggers. Always check the latest status on chain before you act on a late notice.

### Health and response

The signing loop prints watcher_health after its first full poll and then about every 30 seconds for each target. polls, failed_polls, consecutive_failures, triggers and recoveries are counters for the running process. Latency is timed around the whole poll, including the RPC and any wait for a transaction. poll_p50_us and poll_p95_us are nearest-rank percentiles over at most 128 samples. The loop reports degraded after a failed poll, when the ledger doesn't move, or after 30 seconds without progress. A normal refusal by the contract is not a transport failure. A missing heartbeat needs an outside monitor, because a stopped process can't report itself.

Watch journal_sync on its own. A stale last_complete_ts or a journal_error means the incident history may be incomplete, even if transactions still go through. And a healthy journal says nothing about the balances of the signing accounts.

## Reproduce historical and local evidence

Run `node scripts/measure-watcher.mjs` from the repository root. It runs the named Rust test and replaces [the sample](../eval/watcher-benchmark.json) only if the test passes. Run `npm run dev --prefix packages/web` and open /#/resilience. The page keeps synthetic experiments, rebuilt history and the local measurement apart. The browser tests run after the production build with `npm run test:resilience --prefix packages/web`. [Resilience and recovery](#resilience-and-recovery) lists the threats and what the lab can't show.

- Historical replay picks saved runs from [replay-yieldblox.json](../eval/replay-yieldblox.json). The first loan came 328 seconds after the first abnormal round and 23 seconds after the accepted round. A tie counts as a loss. The list of historical restrictions comes from [results.json](../eval/results.json). The durations per asset can overlap, so don't present them as separate pool downtime.
- Local failover uses two separate Watch objects and transport adapters against one local policy and guardian, with Blend's pool WASM. Each cycle takes one operator offline, confirms that the other triggers, checks that borrowing is refused, and checks that the operator who comes back creates no duplicate. Recovery must fail at five clean rounds and succeed at six. A loan after that must succeed. The next cycle swaps the roles.
- Scope: this covers local contract calls. It doesn't cover separate hosts, transaction fees, production RPC throughput, confirmation of signed transactions or network failover time. The checked-in debug run recorded 20 cycles, with trigger p50/p95 of 50.565/81.064 ms and recovery p50/p95 of 90.357/132.893 ms. The JSON has the timestamp and host. A new run will give different numbers.

## Resilience and recovery

### Scope and trust

Pool owners authorize a policy and a guardian. Anyone may call trigger or recover.
Only the contract judges the evidence and controls its own hold. Assume the watcher,
RPC responses, alert destinations and the browser can all fail. An authenticated
owner can change the policy. These guarantees don't cover a lost admin key or a
compromised owner quorum.

### Threat model

| Threat | Control and remaining risk |
|---|---|
| T01 Fake alarms | The contract refuses normal evidence. A saturated public RPC can still delay work. |
| T02 Duplicate observations | The watcher merges duplicate targets and work in the same ledger. The contract owns incident identity. Deliberate submissions from several keys can still happen. |
| T03 Repeated real breaches | Separate openings are flagged for review. Ongoing market disruption can still stop borrowing indefinitely. |
| T04 Transaction order | Tests simulate early and late restrictions. A separate transaction can't undo a loan. |
| T05 Lasting repricing | The original baseline is kept, and the watcher escalates to the owners if it becomes out of date. |
| T06 Missing prices | A normal recovery needs usable evidence. A stale feed can leave a pool exposed or restricted. |
| T07 Watcher or provider outage | Set up separate operators and RPCs. One process still checks its targets one after another. |
| T08 Reopening too early | Reopening needs the hold, clean rounds and a normal verdict. |
| T09 Another reserve is unsafe | Check the other active policies before restoring. The restriction covers the whole pool. |
| T10 Governance can't act | DAO-only cases are recorded. No timeout overrides the owners. |

### Safety invariants and regression coverage

The tests below are in contracts/firebreak-policy/src/test.rs unless marked watcher.

| Invariant | Regression |
|---|---|
| 01 Callers need valid evidence | normal_prices_store_nothing |
| 02 Duplicates keep the identity, the original evidence and the hold | duplicates_do_not_move_the_hold_and_a_new_bad_round_breaks_recovery |
| 03 An alert backlog can't force a trigger cooldown | watcher backlog_spills_to_disk_and_drains_in_order and separate run / shadow-pool processes |
| 04 Unusable evidence can't allow an automatic restore | a_pool_stays_frozen_while_another_asset_cannot_be_judged |
| 05 Another incident keeps its protection | a_pool_reopens_only_with_its_last_incident |
| 06 Restore only Firebreak's own hold | closing_a_dead_incident_leaves_other_freezes_alone |
| 07 Transport errors leave the work to retry | watcher a_network_failure_is_retried_at_the_same_ledger |
| 08 Anyone can rebuild an incident's evidence | the_evidence_hash_can_be_rebuilt_from_public_data |
| 09 An earlier incident gives no grace period | a_false_freeze_never_buys_a_trip_free_window |
| 10 Only governance grants authority | dao_functions_reject_everyone_else |

### Operator response

The testnet run command keeps polling every configured pair. It reuses a known
idle trigger refusal only within the same poll and ledger. It doesn't cache
authorization, failed requests or a successful transaction from one poll to the next.

The [incident journal](#firebreak-operations-and-evidence) matches the policy's numbered incident records on startup, after successful calls and every 30 seconds. SQLite keeps the history, including incidents that closed while the watcher was down. A third separate opening within one hour sends repeated_incidents with review_repeated_incidents set to true. Counts are kept separately by policy, pool, asset and mode. A quiet hour resets the review flag. Missing contract records stop the checkpoint and raise a journal error. Mode 0 is Shadow and mode 1 is Active.

1. Check the incident IDs, opening times, price history and the pool's current status on chain.
2. Check independent sources, the asset's liquidity, other open incidents and the providers' health.
3. For dao_only or lasting repricing, send the evidence to the pool owners for a policy review.
4. Keep protection running during the review. Never reset the baseline or lift a hold only because time has passed.

For shadow-pool, each destination has at most 32 notifications waiting.
The JSONL log holds the overflow. Workers send them in order as deliveries finish,
also after a restart. Keep one writer per log, watch free space and keep
the log. Startup still reads the old records into memory. Delivery is
at least once until the retry deadline, so receivers should drop duplicate message IDs.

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

Open the dev server at /#/resilience. The lab uses the web app's price verdict function
and a sample recovery model with three good rounds, a 5% recovery band
and a wall-clock hold you can set. Contract policies use holds counted in ledgers and
their own configured evidence. The lab's counts are simulated. They can't show
RPC throughput, real transaction order, guaranteed availability or mainnet safety.

After building, run `npm run test:resilience` from packages/web for the browser
checks. Use Playwright Chromium, or set `BROWSER_CHANNEL=chrome` to use an installed
Chrome. The script starts a local preview and blocks outside requests.
