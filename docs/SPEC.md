# Firebreak specification

**Firebreak lets a DAO decide in advance what happens in an emergency, and gives nobody new power to do anything else.**

A DAO writes a policy for its Blend v2 pool: the evidence that counts, the one protective action allowed, and what recovery needs. Anyone can submit the pool for evaluation. The contract reads the evidence on-chain itself. In Shadow mode it only records what it would have done. In Active mode it stops new borrowing. There are no operators, keepers, tokens or privileged keys.

## 1. Why

Firebreak is an emergency brake a Blend pool can install from day one. It is for teams and DAOs that run a Blend v2 pool, or are about to open one, and still control its admin: an account key, a multisig or a governor. It is not a way to reopen a frozen pool.

### Where Blend's pools stand

From the mainnet census of 22 Dec 2026, ledger 66134335 (`packages/census/snapshots/census-2026-12-22.md`):

- Six of the pools we found have been opened. Four could install Firebreak: YieldBloxV2 through a governor vote of about 168 h, and Orbit, Forex and Etherfuse through admin accounts with enough signer weight. That does not show anyone still holds the keys.
- FixedV2 and FixedV2.1 can never install it. The first has a locked admin key. The second has an admin contract with no way to hand the pool over.
- Blend would refuse Active for five of the six, because the old v2 backstop's LP token holds only 11.5 BLND and 0.019 USDC. For Orbit and Forex, with 75.21% and 94.98% of the backstop queued for withdrawal, it would accept only Frozen.
- So for the four, the use is that when borrowing comes back, it comes back with a brake. A new pool can hand its admin to the guardian at setup.

The list may be incomplete. The census also found four pools that were never opened and one on ice whose contract admin we did not analyse.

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

**In:** Blend v2, policy engine, Shadow and Active modes, evidence-based recovery, on-chain incident records, replay with a response-time slider, evaluation on a holdout after the calibration window (the incident is inside it and is not unseen data), live mainnet shadow run, permissionless trigger bot, dashboard, testnet deployment.

**Out:** keeper quorum, multisig account variant, registry, MCP server, AI narrator, tokens, insurance, cross-chain. DeFindex is future work: the vault role exists, but one integration done fully comes first.

## 3. Contracts (soroban-sdk 30, no upgrade function in any of them)

### 3.1 `firebreak-core` (no_std library)
Status severity and `lane_allows`, plus the **pure decision functions** `decide(now, rounds, refs, cfg) -> Verdict` and `recovered(now, rounds, refs, baseline, rcfg, cfg) -> bool`. They take no `Env`. The contract, the bot, the backtest and the replay all call these functions, so results can't drift apart.

**Unchanged since the freeze.** `decide`, `recovered` and `eval/thresholds.json` are as committed in `f97b9de`, before the holdout was run. The security fixes below are all in the guardian and the engine, not in this crate.

### 3.2 `firebreak-guardian` (the pool's admin)
- **DAO lane:** one typed wrapper for each of the six Blend admin functions, `accept_pool_admin`, `return_admin` (exit), `set_target`, `set_policy_engine`. Every one requires the DAO's auth. There is no generic call.
- **Policy lane:** `policy_freeze(pool, level)` and `policy_restore(pool)`. Only the configured engine, as direct invoker, may call them.
  - Freeze: level 2 or 4, never 3 (anyone can undo 3 through `update_status`), never lowers severity, status read back after setting.
  - **Level 2 falls back to 4, not to Blend's own 5**, when 75% of the backstop is queued, when the pool is at 5, or when it has left the status Firebreak set. Depositors can't lift 4.
  - Restore: only for a freeze this lane made (a `Hold`), only if the status is still the one it set. It returns the pool to its previous state under Blend's own backstop rules.
  - A pool in setup (status 6) is never touched.
- There is no keeper lane, DeFindex lane, policy expiry or policy cooldown.

**Why there is no cooldown.** With a cooldown, an attacker forces a cheap false freeze, lets it lapse, and attacks while trips are blocked. A trip must be possible whenever the evidence holds. A regression test covers this.

### 3.3 `firebreak-policy` (the engine; renamed from `firebreak-policy-oracle`)
Policy per (pool, asset), set by the DAO:
- **Evidence:** the raw feed (not the pool's adapter), `records` N, `min_history`, `max_dev_bps`, `max_age`, optional independent references with `ref_max_dev_bps`, and `require_ref` (deviation alone is not enough; a fresh reference must also disagree).
- **Reference rules, checked by `set_policy`:** a reference can't be the feed itself. Two references can't be the same SEP-40 contract (whatever asset they name) or the same Chainlink contract and id, because one party would then count as two that agree. `band_bps` can't exceed `max_dev_bps`. With references, `(ref_max_dev_bps + 1) * (10001 + band_bps) <= (band_bps + 1) * 10000`, so at most 697 at a band of 750. Otherwise one step down could lock a pool even with honest references.
- **At most 8 policies per pool**, so the costliest `recover` fits in one transaction (`TooManyPolicies`).
- **Action:** level 2 (default) or 4.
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

`Incident { id, pool, asset, mode, reason, price, baseline, dev_bps, refs, opened_ledger, opened_ts, prev_status, new_status, closed_ledger, outcome, hold, dao_only }`, readable by id and emitted as events. Outcome: Open, Recovered, Resolved, Superseded. The exact types are in `contracts/firebreak-policy/src/types.rs`; `docs/handoff/contracts.md` lists functions, errors and events.

### 3.4 What Firebreak can't do, even if every caller is hostile
Move funds, change collateral factors, change the admin, set status 0/1/3 directly, block the DAO, or stop withdrawals and repayments (level 2). Tests prove each line against the real Blend WASM.

## 4. Limits, stated openly
1. **Reactive.** Nothing guarantees a trigger lands before a borrow in the same ledger. We report response time, never "guaranteed prevention".
2. **Griefing is cheap on thin markets.** The bad print in February cost about 5 USDC. The same trade can force a false freeze. Cost to users: no new borrows until recovery. Withdraw and repay stay open. `require_ref` raises the attacker's cost when a reference exists.
3. **Slow drift** moves the median and is missed.
4. **A feed poisoned for more than half the window** is missed without a reference.
5. **Liquidations continue** at level 2 with the pool's own price. Firebreak can't stop liquidations against a manipulated *low* price. Blend has no status that does.
6. **Locked admins can't adopt it**, and neither can a pool whose admin contract has no way to hand it over. Two of the six opened pools, FixedV2 and FixedV2.1, can never install it. The census lists them.
7. **Unaudited.** Shadow mode needs no authority; use that first.
8. **Level 2 can be lifted once per incident** by backstop depositors who can bring the withdrawal queue to 75%. The next `trigger` freezes at 4. A borrow made in between has happened.
9. **It does not reopen a frozen pool.** The engine lifts only its own freeze. A pool that was frozen before Firebreak was installed is reopened by the DAO through `set_status`, and only to a status Blend accepts at that moment, or by Blend's own `update_status` when the backstop recovers (statuses 3 and 5).
10. More limits, with numbers, are in `docs/handoff/contracts.md` and `SECURITY.md`.

## 5. Evaluation (answers "you built it knowing the attack")
- **Calibrate** thresholds only on rounds before 21 Feb 2026 00:00 UTC. Write them to `eval/thresholds.json` and commit that before running anything else.
- **Holdout:** every asset and round after that, incident included. Report false freezes per asset-month and list each one with its price.
- **Attack corpus:** at least 8 generated shapes the rule was not tuned on (single spike, double print, ramp, staircase, oscillation, long poison, low spike, stale-then-jump). Publish the full matrix, misses included.
- **Baseline:** Blend's oracle-aggregator rule (compare with one previous round) on the same data, side by side.
- **Live shadow run:** the bot evaluates real mainnet feeds until submission and appends to `eval/live-shadow.jsonl`. This data did not exist when the rule was frozen.

## 6. Replay
Two identical pools from the real Blend v2 WASM with the real recorded prices and request amounts, one with Firebreak. A response-time slider (seconds after the first bad round **or** after the accepted one) shows which borrows would have been blocked. Everything runs offline with `cargo test`. State what is real, what is reconstructed and what is assumed (unchanged attacker timing and ordering).

## 7. Judges' path
Start with the pool table in the README: who can install Firebreak, who can't, and why. It comes from `packages/census/snapshots/census-2026-12-22.json`. `cd packages/census && npm ci && npm test` tests the census code, and `npm run census -- --out snapshots` reads mainnet again.

`make demo` (offline, no keys), `make test`, `make verify` (checks every testnet ID and hash). Every README claim maps to a command or hash in `CLAIMS.md`.
