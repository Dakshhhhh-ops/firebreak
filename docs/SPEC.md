# Firebreak specification

**Firebreak lets a DAO decide in advance what happens in an emergency, and gives nobody new power to do anything else.**

A DAO writes a policy for its Blend v2 pool: the evidence that counts, the one protective action allowed, and what recovery needs. Anyone can submit the pool for evaluation. The contract reads the evidence on-chain itself. In Shadow mode it only records what it would have done. In Active mode it stops new borrowing. There are no operators, keepers, tokens or privileged keys.

**This document is about the emergency stop,** for pools that are already open. The other part of Firebreak, the price door, is a separate contract. It checks the prices inside each loan and takes over the pool's admin, so a pool can have one of the two. By itself it needs the full admin role. Where the owners can only set the status, a second contract goes in between, and it stops less. It is specified in [DOOR.md](DOOR.md).

## 1. Why

The emergency stop works on Blend v2 pools. It is for whoever controls a pool, now or before it opens: an account key, a multisig, a governor, or the owner of a pool-status-admin contract. It is not a way to reopen a frozen pool.

It is meant to work together with a price check inside the pool. The check refuses a big jump for one round, and Firebreak uses that round to stop borrowing. On its own it doesn't reliably beat a prepared attacker (section 4, limit 1).

### Where Blend's pools stand

From the mainnet census of 27 Dec 2026, read at 15:17 to 15:20 UTC, ledgers 66218633 to 66218675 (`packages/census/snapshots/census-2026-12-27.md`):

- Six of the pools we found have been opened. Five could install the stop: FixedV2.1 through the owner of its admin contract (4 of 7 signatures), YieldBloxV2 through a governor vote of about 168 h, and Orbit, Forex and Etherfuse through admin accounts with enough signer weight. That does not show anyone still holds the keys, or that any owner wants it.
- FixedV2.1 is the largest of the six and the only one with borrowing on: $108,251,347 supplied and $23,912,416 borrowed. Most of that is one position: one account holds 99.7% of the XLM and owes 99.8% of the USDC debt. Nobody who runs it has agreed to Firebreak. Our study of it recommends Shadow only (`eval/fixed-v2.1-example.md`), and level 4 if it is ever switched on (section 3.3).
- FixedV2 can't install it, because its admin key is locked.
- Blend would refuse Active for the five other than FixedV2.1, for now, because their insurance doesn't meet its rules.
- So for the four with borrowing off, the use is that when borrowing comes back, it comes back with an emergency stop. A new pool can hand its admin to the guardian at setup, or to the price door, which has no race to win.

The list may be incomplete. The census also found four pools that were never opened and one on ice whose contract admin we did not analyse.

### Two ways to install it

1. **The guardian becomes the pool's admin.** For a pool whose admin can hand the role over: an account, a multisig or a governor.
2. **The guardian becomes the owner of the pool's admin contract.** For a pool whose admin is a pool-status-admin contract, as at FixedV2.1. That contract can set the pool's status and can't hand the pool over, but its owner can change. The old owner becomes the guardian's DAO and can take the ownership back.

The steps, the way back and the limits of the second route are in `docs/handoff/contracts.md`, "A pool whose admin is a status-admin contract". In both, a policy can be watched in Shadow mode first. Shadow needs no authority over the pool.

### The incident: YieldBlox, 22 Feb 2026 (UTC)

| Time | Ledger | Event |
|---|---|---|
| 00:10:21 | 61340263 | 0.05 USTRY bought at 106.74 USDC on SDEX (previous trade 1.057) |
| 00:15:22 | 61340315 | Reflector publishes 106.74. The pool's adapter **rejects** it against the previous round |
| 00:20:27 | 61340367 | Reflector repeats 106.74. The adapter **accepts** it: it equals the previous round |
| 00:20:50 | 61340371 | Borrow 1: 14,000 USDC |
| 00:22:09 | 61340384 | Borrow 2: 1,000,196 USDC |
| 00:24:27 | 61340408 | Borrow 3: 61,249,278 XLM |
| 01:35:38 | 61341144 | Pool goes on ice through backstop state, not through the admin |

Source: https://stellarindex.io/incidents/2026-02-22-yieldblox-pool-oracle-exploit/ and the transactions in `fixtures/yieldblox-2026-02`.

- The adapter compares with **one** previous round, so a rejected price becomes the next baseline.
- On the recorded feed, the frozen rule (19 rounds, 7.5%, `eval/thresholds.json`) flags ledger 61340315. That is 328 s before borrow 1, 407 s before borrow 2 and 545 s before borrow 3.
- From the accepted price, the windows are 23 s, 102 s and 240 s. Always say which start point a number uses.
- The pool admin is a governor whose settings, read on 16 Dec 2026, add up to 120,960 ledgers (about 7 days). This is separate from Blend's own 7-day queue for reserve changes. Blend's `set_status` has no delay; the delay is the governor's.

## 2. Scope

**In:** Blend v2, policy engine, Shadow and Active modes, evidence-based recovery, on-chain incident records, replay with a response-time slider, evaluation on a holdout after the calibration window (the incident is inside it and is not unseen data), live mainnet shadow run, permissionless trigger bot, dashboard, testnet deployment. Added on 27 Dec 2026: the price door ([DOOR.md](DOOR.md)).

**Out:** keeper quorum, multisig account variant, registry, MCP server, AI narrator, tokens, insurance, cross-chain. DeFindex is future work: the vault role exists, but one integration done fully comes first.

## 3. Contracts (soroban-sdk 30, no upgrade function in any of them)

### 3.1 `firebreak-core` (no_std library)
Status severity and `lane_allows`, plus the **pure decision functions** `decide(now, rounds, refs, cfg) -> Verdict` and `recovered(now, rounds, refs, baseline, rcfg, cfg) -> bool`. They take no `Env`. The contract, the bot, the backtest and the replay all call these functions, so results can't drift apart.

**Unchanged since the freeze.** `decide`, `recovered` and `eval/thresholds.json` are as committed in `f97b9de`, before the holdout was run. The security fixes below are all in the guardian and the engine, not in this crate.

### 3.2 `firebreak-guardian` (the pool's admin, or the owner of its admin contract)
- **DAO lane:** one typed wrapper for each of the six Blend admin functions, `accept_pool_admin`, `return_admin` (exit), `set_target`, `set_policy_engine`. Every one requires the DAO's auth. There is no generic call.
- **DAO lane, ownership route:** `set_status_admin` stores which pool-status-admin contract sets a pool's status, and every status write for that pool then goes through it. `accept_status_admin` takes that contract's ownership, `return_status_admin` offers it to any address, and `status_admin_accept_pool` takes on another pool. Only one exact code hash is accepted (`UnknownStatusAdmin` otherwise). On this route the guardian has the status and nothing else: Blend's other admin functions fail, because the guardian isn't the pool's admin.
- **Policy lane:** `policy_freeze(pool, level)` and `policy_restore(pool)`. Only the configured engine, as direct invoker, may call them.
  - Freeze: level 2 or 4, never 3 (anyone can undo 3 through `update_status`), never lowers severity, status read back after setting.
  - **Level 2 falls back to 4, not to Blend's own 5**, when most of those who insure the pool queue to leave, when the pool is at 5, or when it has left the status Firebreak set. Depositors can't lift 4.
  - Restore: only for a freeze this lane made (a `Hold`), only if the status is still the one it set. It returns the pool to its previous state under Blend's own backstop rules.
  - A pool in setup (status 6) is never touched.
- There is no keeper lane, DeFindex lane, policy expiry or policy cooldown.

**Why there is no cooldown.** With a cooldown, an attacker forces a cheap false freeze, lets it lapse, and attacks while trips are blocked. A trip must be possible whenever the evidence holds. A regression test covers this.

### 3.3 `firebreak-policy` (the engine; renamed from `firebreak-policy-oracle`)
Policy per (pool, asset), set by the DAO:
- **Evidence:** the raw feed (not the pool's adapter), `records` N, `min_history`, `max_dev_bps`, `max_age`, optional independent references with `ref_max_dev_bps`, and `require_ref` (deviation alone is not enough; a fresh reference must also disagree).
- **Reference rules, checked by `set_policy`:** a reference can't be the feed itself. Two references can't be the same SEP-40 contract (whatever asset they name) or the same Chainlink contract and id, because one party would then count as two that agree. `band_bps` can't exceed `max_dev_bps`. With references, `(ref_max_dev_bps + 1) * (10001 + band_bps) <= (band_bps + 1) * 10000`, so at most 697 at a band of 750. Otherwise one step down could lock a pool even with honest references.
- **At most 8 policies per pool**, so the costliest `recover` fits in one transaction (`TooManyPolicies`).
- **Action:** level 2 (default) or 4. Level 4 also stops new deposits and added collateral. Blend's own rule can lift status 2 when most of those who insure the pool queue to leave, and somebody with enough money can bring that about. It can't lift level 4. For FixedV2.1 we suggest level 4 as the stricter choice.
- **Mode:** `Shadow` or `Active`. A new policy always starts in Shadow; only the DAO promotes it. `set_mode(Active)` fails unless the guardian wiring is done (`GuardianNotReady`) and the feed has enough fresh rounds and every reference gives a fresh price (`EvidenceUnusable`).
- **Recovery:** `min_hold_ledgers`, `normal_rounds` K, `band_bps`.

Functions:
- `check(pool, asset)`: read-only verdict.
- `trigger(pool, asset)`: anyone. Re-checks. Shadow: records the incident and never touches the pool. Active: freezes and records. Not tripped: error, nothing stored. While an Active incident is open, `trigger` freezes the pool again under the same incident if someone other than the DAO lifted it.
- `recover(pool, asset)`: anyone. Closes the incident only if the minimum hold has passed **and** the last K rounds are all fresh and within `band_bps` of the **baseline stored at the trip**, `decide` says Ok, and any fresh reference agrees. The stored baseline means an attacker can't drag it. A price that settles at a new level (a real crash) does not recover by itself; the DAO decides.
- **Recovery waits for neighbours.** `recover` reopens the pool only if no other Active policy on it trips right now, reported or not, and each of them can be judged (feed and references answer, verdict Ok, and with `require_ref` a fresh reference). Otherwise `OtherAssetTripping` or `EvidenceUnusable`.
- **`dao_only`.** When the baseline came from fewer than two agreeing references (every fresh reference disagreed with the feed's median at the trip), `recover` never closes the incident (`DaoOnly`). The DAO decides.
- `resolve(pool, asset)`: DAO closes an incident by hand and leaves the freeze to the DAO, which uses the guardian to change status. `set_policy`, `remove_policy` and `set_mode(Shadow)` do the same to an open Active incident.
- **A DAO decision ends the hold.** After the DAO's `set_status`, `set_target(false)`, a change of engine or a new hand-over, an open incident can neither freeze nor restore. The next `recover` closes it as Resolved without touching the pool, or the next trip replaces it (Superseded). Setting the same engine again doesn't bring the claim back. Closing such a dead incident never releases a freeze that another asset caused since.
- With several open incidents on one pool, the pool is restored only when the last one closes.
- A Shadow incident must never block a later Active trip.

`Incident { id, pool, asset, mode, reason, price, baseline, dev_bps, refs, opened_ledger, opened_ts, prev_status, new_status, closed_ledger, outcome, hold, dao_only, evidence_hash }`, readable by id and emitted as events. Outcome: Open, Recovered, Resolved, Superseded. The exact types are in `contracts/firebreak-policy/src/types.rs`; `docs/handoff/contracts.md` lists functions, errors and events.

### 3.4 What the stop can't do, even if every caller is hostile
Move funds, change collateral factors, change the admin, set status 0/1/3 directly, block the DAO, or stop withdrawals and repayments (at either level). Tests prove each line against the real Blend WASM. The door is different: in a pool with it, people in debt can't take collateral out without it.

## 4. Limits, stated openly
1. **Reactive.** Nothing guarantees a trigger lands before a borrow in the same ledger. In counted races on testnet, 20 rounds each, a prepared attacker won 10 and 16 with one trigger against one attack, 3 against four triggers, and 13 with four attacks against four triggers (`docs/RACE.md`). We report response time, never "guaranteed prevention".
2. **Griefing is cheap on thin markets.** The bad print in February cost about 5 USDC. The same trade can force a false freeze. Cost to users: no new borrows until recovery. Withdraw and repay stay open. `require_ref` raises the attacker's cost when a reference exists.
3. **Slow drift** moves the median and is missed.
4. **A feed poisoned for more than half the window** is missed without a reference.
5. **Liquidations and withdrawals continue** at both levels, with the pool's own price. Firebreak can't stop liquidations against a manipulated *low* price. Blend has no status that does. During a stop a borrower can't cancel a liquidation of their own loan either, because Blend blocks that together with new loans.
6. **Locked admins can't adopt it.** FixedV2 is one of the six opened pools and has a locked admin key. A pool whose admin is a contract needs one that can hand the role over, such as a governor, or the exact pool-status-admin code we support.
   - On the ownership route, the hand-over covers every pool behind that contract, the guardian's DAO can't be changed, the owner can't renounce while the guardian holds the ownership, and an offer to a wrong guardian can't be undone once it is accepted.
7. **Unaudited.** Shadow mode needs no authority; use that first.
8. **Level 2 can be lifted once per incident.** Blend's own rule can lift status 2 when most of those who insure the pool queue to leave, and somebody with enough money can bring that about. The next `trigger` freezes at 4. A borrow made in between has happened. Level 4 can't be lifted this way.
9. **It does not reopen a frozen pool.** The engine lifts only its own freeze. A pool that was frozen before Firebreak was installed is reopened by the DAO through `set_status`, and only to a status Blend accepts at that moment, or by Blend's own `update_status` when the backstop recovers (statuses 3 and 5).
10. More limits, with numbers, are in `docs/handoff/contracts.md` and `SECURITY.md`.

## 5. Evaluation (answers "you built it knowing the attack")
- **Calibrate** thresholds only on rounds before 21 Feb 2026 00:00 UTC. Write them to `eval/thresholds.json` and commit that before running anything else.
- **Holdout:** every asset and round after that, incident included. Report false freezes per asset-month and list each one with its price.
- **Attack corpus:** at least 8 generated shapes the rule was not tuned on (single spike, double print, ramp, staircase, oscillation, long poison, low spike, stale-then-jump). Publish the full matrix, misses included.
- **Baseline:** Blend's oracle-aggregator rule (compare with one previous round) on the same data, side by side.
- **Live shadow run:** the bot evaluates real mainnet feeds until submission and appends to `eval/live-shadow.jsonl`. This data did not exist when the rule was frozen.
- **Live watch of one pool:** `firebreak-watcher shadow-pool` does the same for the example policies of FixedV2.1, on the feed that pool reads, and appends to `eval/live-shadow-fixed-v2.1.jsonl`. `firebreak-watcher summary` counts live and backfilled rounds apart.

## 6. Replay
Two identical pools from the real Blend v2 WASM with the real recorded prices and request amounts, one with Firebreak. A response-time slider (seconds after the first bad round **or** after the accepted one) shows which borrows would have been blocked. Everything runs offline with `cargo test`. State what is real, what is reconstructed and what is assumed (unchanged attacker timing and ordering).

## 7. Judges' path
[JUDGE.md](../JUDGE.md) has a three-minute path and the commands for a terminal. After that, read about Fixed v2.1 in `docs/DETAILS.md`, then `packages/census/snapshots/census-2026-12-27.md`: who can install the stop, who can't, and why. The "Check a pool" page of the dashboard reads any Blend v2 pool the same way. `cd packages/census && npm ci && npm test` tests the census code, and `npm run census -- --out snapshots` reads mainnet again.

`make demo` (offline, no keys), `make test`, `make verify` (checks every testnet ID and hash). Every README claim maps to a command or hash in `CLAIMS.md`.
