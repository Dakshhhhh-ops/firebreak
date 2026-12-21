# Firebreak specification

**Firebreak lets a DAO decide in advance what happens in an emergency, and gives nobody new power to do anything else.**

A DAO writes a policy for its Blend v2 pool: the evidence that counts, the one protective action allowed, and what recovery needs. Anyone can submit the pool for evaluation. The contract reads the evidence on-chain itself. In Shadow mode it only records what it would have done. In Active mode it stops new borrowing. There are no operators, keepers, tokens or privileged keys.

## 1. Why: YieldBlox, 22 Feb 2026 (UTC)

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
- On the recorded feed, a 12-round median flags ledger 61340315. That is 328 s before borrow 1, 407 s before borrow 2 and 545 s before borrow 3.
- From the accepted price, the windows are 23 s, 102 s and 240 s. Always say which start point a number uses.
- The pool admin is a governor whose settings, read on 16 Dec 2026, add up to 120,960 ledgers (about 7 days). This is separate from Blend's own 7-day queue for reserve changes. Blend's `set_status` has no delay; the delay is the governor's.

## 2. Scope

**In:** Blend v2, policy engine, Shadow and Active modes, evidence-based recovery, on-chain incident records, replay with a response-time slider, evaluation on unseen data, live mainnet shadow run, permissionless trigger bot, dashboard, testnet deployment.

**Out:** keeper quorum, multisig account variant, registry, MCP server, AI narrator, tokens, insurance, cross-chain. DeFindex is future work: the vault role exists, but one integration done fully comes first.

## 3. Contracts (soroban-sdk 30, no upgrade function in any of them)

### 3.1 `firebreak-core` (no_std library)
Status severity and `lane_allows`, plus the **pure decision function** `decide(rounds, refs, cfg) -> Verdict`. It takes no `Env`. The contract, the bot, the backtest and the replay all call this one function, so results can't drift apart.

### 3.2 `firebreak-guardian` (the pool's admin)
- **DAO lane:** one typed wrapper for each of the six Blend admin functions, `accept_pool_admin`, `return_admin` (exit), `set_target`, `set_policy_engine`. Every one requires the DAO's auth. There is no generic call.
- **Policy lane:** `policy_freeze(pool, level)` and `policy_restore(pool)`. Only the configured engine, as direct invoker, may call them.
  - Freeze: level 2 or 4, never 3 (anyone can undo 3 through `update_status`), never lowers severity, status read back after setting.
  - Restore: only for a freeze this lane made, only if the status is still the one it set. It returns the pool to its previous state under Blend's own backstop rules.
- Remove the keeper lane, DeFindex lane, `policy_expiry_ledgers` and `policy_cooldown_ledgers` completely.

**Why there is no cooldown.** With a cooldown, an attacker forces a cheap false freeze, lets it lapse, and attacks while trips are blocked. A trip must be possible whenever the evidence holds. A regression test covers this.

### 3.3 `firebreak-policy` (the engine; renamed from `firebreak-policy-oracle`)
Policy per (pool, asset), set by the DAO:
- **Evidence:** the raw feed (not the pool's adapter), `records` N, `min_history`, `max_dev_bps`, `max_age`, optional independent references with `ref_max_dev_bps`, and `require_ref` (deviation alone is not enough; a fresh reference must also disagree).
- **Action:** level 2 (default) or 4.
- **Mode:** `Shadow` or `Active`. A new policy always starts in Shadow; only the DAO promotes it.
- **Recovery:** `min_hold_ledgers`, `normal_rounds` K, `band_bps`.

Functions:
- `check(pool, asset)`: read-only verdict.
- `trigger(pool, asset)`: anyone. Re-checks. Shadow: records the incident and never touches the pool. Active: freezes and records. Not tripped: error, nothing stored.
- `recover(pool, asset)`: anyone. Closes the incident only if the minimum hold has passed **and** the last K rounds are all fresh and within `band_bps` of the **baseline stored at the trip**, and any fresh reference agrees. The stored baseline means an attacker can't drag it. A price that settles at a new level (a real crash) does not recover by itself; the DAO decides.
- `resolve(pool, asset)`: DAO closes an incident by hand. It never changes pool status; the DAO uses the guardian for that.
- With several open incidents on one pool, the pool is restored only when the last one closes.
- A Shadow incident must never block a later Active trip.

`Incident { id, pool, asset, mode, reason, price, baseline, dev_bps, refs, opened_ledger, opened_ts, prev_status, new_status, closed_ledger, outcome }`, readable by id and emitted as events.

### 3.4 What Firebreak can't do, even if every caller is hostile
Move funds, change collateral factors, change the admin, set status 0/1/3 directly, block the DAO, or stop withdrawals and repayments (level 2). Tests prove each line against the real Blend WASM.

## 4. Limits, stated openly
1. **Reactive.** Nothing guarantees a trigger lands before a borrow in the same ledger. We report response time, never "guaranteed prevention".
2. **Griefing is cheap on thin markets.** The bad print in February cost about 5 USDC. The same trade can force a false freeze. Cost to users: no new borrows until recovery. Withdraw and repay stay open. `require_ref` raises the attacker's cost when a reference exists.
3. **Slow drift** moves the median and is missed.
4. **A feed poisoned for more than half the window** is missed without a reference.
5. **Liquidations continue** at level 2 with the pool's own price. Firebreak can't stop liquidations against a manipulated *low* price. Blend has no status that does.
6. **Locked admins can't adopt it.** The census lists them.
7. **Unaudited.** Shadow mode needs no authority; use that first.

## 5. Evaluation (answers "you built it knowing the attack")
- **Calibrate** thresholds only on rounds before 21 Feb 2026 00:00 UTC. Write them to `eval/thresholds.json` and commit that before running anything else.
- **Holdout:** every asset and round after that, incident included. Report false freezes per asset-month and list each one with its price.
- **Attack corpus:** at least 8 generated shapes the rule was not tuned on (single spike, double print, ramp, staircase, oscillation, long poison, low spike, stale-then-jump). Publish the full matrix, misses included.
- **Baseline:** Blend's oracle-aggregator rule (compare with one previous round) on the same data, side by side.
- **Live shadow run:** the bot evaluates real mainnet feeds until submission and appends to `eval/live-shadow.jsonl`. This data did not exist when the rule was frozen.

## 6. Replay
Two identical pools from the real Blend v2 WASM with the real recorded prices and request amounts, one with Firebreak. A response-time slider (seconds after the first bad round **or** after the accepted one) shows which borrows would have been blocked. Everything runs offline with `cargo test`. State what is real, what is reconstructed and what is assumed (unchanged attacker timing and ordering).

## 7. Judges' path
`make demo` (offline, no keys), `make test`, `make verify` (checks every testnet ID and hash). Every README claim maps to a command or hash in `CLAIMS.md`.
