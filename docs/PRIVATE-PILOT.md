# Private trial and audit handoff

This branch is a candidate for local review. The [existing deployment records](PROOF.md) describe earlier binaries. They do not attest to this build. No fund movement, production signing keys or RPC access are needed for the rehearsal.

## Reproduce a trial

With the pinned Rust toolchain, Stellar CLI 30, Node 22.18 or newer, and the repository dependencies installed, run these commands at the repository root.

```sh
node scripts/pilot.ts
npm run build --prefix packages/web
npm run test:theme --prefix packages/web
```

The first command checks the default WASM against the deployed V2 bytes on Windows, builds the candidate separately, runs five named checks against compiled contracts and writes `target/pilot/report.json`. Keep its revision, dirty flag, timestamp, hashes, tool versions and results together. Stop if a test fails or the working tree contains contract edits. Use Playwright Chromium for the last command or set BROWSER_CHANNEL to chrome.

On **Check a pool**, open **Review trial plan**. The default example is a recorded census snapshot. A live read of a pool replaces it with that pool's permissions and sources. Download the JSON and give each reserve an operator for the following checks. This draft is deliberately incomplete and cannot authorize a transaction.

1. Match the pool code, admin rights, oracle, and asset addresses to a fresh snapshot. An unknown code hash blocks approval. Confirm the rights of every borrower integration. If the admin controls only status, direct withdrawals by a borrower in debt remain possible.
2. Verify the underlying providers, markets, issuer dependence and quote currency. Separate contract IDs cannot prove independence. For a constant adapter quote, supply a raw history feed for the same asset through the engine's policy. Never manufacture history or infer a peg. Compare the raw feed, reference and witness against the pool's actual valuation. Stop on missing or stale evidence.
3. Simulate the observed loan sizes and denomination with the operator. Leave financial limits blank until governance approves them. Check both expected traffic and one outsized borrower. Review any legitimate request that fails. Keep repayments and debt-free exits available.
4. Require a clean external scan, independent contract review, an approved rollback rehearsal and explicit pool-owner consent before a separate testnet trial. Funding, signatures and public deployment are outside this local exercise.

## Configure the candidate in a private copy

The default build remains V2. For the candidate, use `stellar contract build --locked --package firebreak-door --features candidate --out-dir target/candidate`. The trial script handles this selection automatically. Use a separate deployment for the candidate. The original V2 deployment has no guard methods. After setting the engine policy and the asset rule, the lock owner calls `set_guard(asset, guard)`. The rule's cap and both new limits use the reserve's smallest token unit. Use exact integers, never floating point.

| Field | Meaning |
|---|---|
| five_minutes | Maximum charged across all borrowers in the current and preceding five-minute buckets. Positive and smaller than the hourly cap. |
| per_borrower | Maximum charged to one debtor account in the current and preceding clock hours. Positive and smaller than the hourly cap. |
| witness | Additional SEP-40 contract, queried by Stellar asset address. It must differ from the pool oracle, primary and every configured reference. |
| max_age | Maximum witness age in seconds, positive and no greater than the policy age. Future timestamps fail. |
| gap_bps | Allowed primary-to-witness gap in basis points, bounded by the policy reference limit. |

The [app adapter](../packages/adapter/README.md) recognizes the hashes of two deployed locks, without and with [the worst-price rule](WORST-PRICE.md). Keep that allowlist unchanged for public traffic. Before a separate adapter trial, verify the candidate binary independently, add it only in the isolated trial build and test the error messages for limits and rollback. The current adapter cannot discover the candidate automatically.

Read back `guard(asset)` for each reserve. An unconfigured asset retains the original pricing and pacing rules. Changing the guard preserves recent usage. An owner may set the global cap to zero. Replace incompatible sublimits before lowering a positive cap. There is no unguard call in this candidate.

Use `headroom(asset, from)` before preparing a loan. It returns the smallest remaining allowance across the asset, burst and account counters. It neither reserves space nor predicts share rounding. Simulate the exact transaction again before signing. When a ceiling is exceeded, the entire transaction rolls back with error 2. Capacity returns gradually as buckets expire. A borrower can still consume a whole short interval, accounts can be split and repeated demand can exhaust the hourly cap.

A failed price check leaves the pool closed. If a status-only pool nevertheless accepts a routed request that increases debt or reduces collateral while leaving debt, the lock rolls it back with error 8. A direct request bypasses this protection. A debt-free exit is still allowed. Liquidations remain outside the lock.

## Independent review scope

Give the reviewer the exact commit, local trial report, [baseline findings](READINESS-REVIEW.md), new scanner artifacts, contract sources and the proposed pool configuration. Request separate conclusions for authorization, bucket rollover and storage lifetime, rounding and overflow, witness freshness and upstream independence, status-only direct exits, callback atomicity and integration compatibility. Check resource consumption on the actual target pool before any rollout. Review contract size, fees and the additional calls per guarded reserve.

Require a signed issue list with severity, fixes, retest results and residual risk. The operator should record any unjudgeable loans, refused valid loans, unexplained transfers and missing evidence. Stop the trial on unexpected state, missing proof or a disputed price. Test rollback to owner control on the private copy, verify the restored pool configuration and check repayment and withdrawal behavior before leaving the copy. Neither an independent report nor a pool's agreement is included in this branch.
