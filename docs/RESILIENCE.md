# Firebreak resilience and recovery

## Scope and trust

Pool owners authorize a policy and guardian. Anyone may call trigger or recover.
Only the contract judges evidence and controls its own hold. Treat the watcher,
RPC responses, alert destinations and the browser as fallible. An authenticated
owner can change the policy. A lost admin key or compromised owner quorum is
outside these guarantees.

## Threat model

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

## Safety invariants and regression coverage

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

## Operator response

The testnet run command keeps polling every configured pair. It reuses a known
idle trigger refusal only within the same poll and ledger. It does not cache
authorization, failed requests or a successful transaction across polls.

An independent read-only worker checks open_incident after successful triggers
and periodically while AlreadyOpen persists (12 ledgers between queued reads).
Its queue holds one slot per configured unique target in aggregate. On overload
it reports deferral and can retry on a later ledger. Look for incident_observed
JSON on stdout. review_repeated_incidents is true when a third distinct opening
for that pool and asset is observed in a rolling hour. It rearms after one
hour with no new opening. The hour is measured from
on-chain opening times. History is local to a running process. A restart,
slow RPC or rapidly closed incident can cause undercounting. Check mode before
interpreting a shadow observation as an actual restriction.

1. Verify incident IDs, opening times, price history and the current pool status on chain.
2. Check independent sources, asset liquidity, other open incidents and provider health.
3. For dao_only or persistent repricing, send the evidence to the pool owners for a policy review.
4. Keep protection running during review. Never reset the baseline or lift a hold solely because time passed.

For shadow-pool each destination has at most 32 outstanding notifications.
The existing JSONL log holds overflow. Workers drain in order as deliveries settle,
including after restart. Keep one writer per log, monitor free space and preserve
the log. Startup still reads historical records into memory. Delivery remains
at least once until the retry deadline, so receivers should deduplicate message IDs.

## Reproduce locally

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
