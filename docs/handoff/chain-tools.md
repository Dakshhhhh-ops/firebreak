# Chain-tools handoff

## `deployments/testnet.json`

- `contracts.<name>`: `{ id, wasm_sha256, tx, note? }`. Names: `pool`, `guardian`, `policy_engine`, `test_feed`, `backstop`, `pool_factory`, `emitter`, `comet`, `token_blnd`, `token_usdc`, `token_ustry`. Tokens are Stellar Asset Contracts, so their `wasm_sha256` is null.
- `accounts.<role>`: `deployer` (issues the test tokens, writes the test feed), `dao`, `supplier`, `borrower`, `anyone` (the outsider).
- `transactions.<step>`: `{ hash, ledger, closed_at, ok, error?, note? }`.
- `scenario.steps[]`: `{ step, expected, observed, pool_status, tx }`. `scenario.setup[]`: supporting transactions.
- `scenario.bot[]`: runs of the real bot against the main pool, `{ price, trigger, response_seconds, bot_reported_seconds }`. Seconds are between ledger close times, so they come in steps of about 5.
- `accounts.multisig` and the seven signer keys belong to `status_admin`, described below.
- `sandbox.walkthrough[]`: a recorded visitor run, same shape as `scenario.steps`.
- `deployments/evidence/<first character of its hash>.jsonl`, one line each: what the RPC returned for each one (envelope, result, meta, diagnostic events).

IDs change on every `deploy-testnet.sh --fresh`. Read them from the file.

## The sandbox: a second pool anyone can attack

Same Blend factory, its own guardian, engine and feed, policy already Active. A judge needs only a wallet funded by friendbot: no trustline, no token claim, no key of ours. The whole table was run on a trial deployment with a fresh friendbot wallet. Its contract IDs are under `sandbox` in `deployments/testnet.json`.

`deployments/testnet.json` → `sandbox`:

```
contracts: { pool, guardian, policy_engine, feed, token_xlm, token_usd }   // each { id, wasm_sha256, tx, note? }
attack:    { collateral: "1000000000", borrow: "50000000000", small_borrow: "100000000" }   // 100 XLM, 5,000 sUSD, 10 sUSD (7 decimals)
policy:    { ... }                                       // as written on-chain
```

`asset` for Firebreak calls is `token_xlm`. `submit` takes `(from, spender, to, requests)`, all three addresses the visitor's; request types: 2 supply collateral, 4 borrow, 5 repay, 3 withdraw collateral.

| Step | Call | Result |
|---|---|---|
| 1. Reset | `feed.stage(false)` | 20 normal rounds, ending now. No auth needed beyond the fee |
| 2. Collateral | `pool.submit([{token_xlm, 100 XLM, 2}])` | works in any status |
| 3. Not an emergency | `policy_engine.trigger(pool, token_xlm)` | refused: NotTripped (3) |
| 4. Attack | `feed.stage(true)` | the newest round is 106.74 instead of 1.057 |
| 5. The hole is real | simulate `pool.submit([{token_usd, 5,000, 4}])` | would succeed. At the normal price it fails with InvalidHf (1205) |
| 6. Defend | `policy_engine.trigger(...)` | pool goes to status 2 |
| 7. Borrow | the same borrow | refused: InvalidPoolStatus (1206) |
| 8. Price is back | `feed.stage(false)` | |
| 9. Recover | `policy_engine.recover(...)`, at least 3 ledgers after step 6 | pool goes back to status 1. Before that: HoldNotElapsed (6) |
| 10. Borrow again | `pool.submit([{token_usd, 10, 4}])` | works |

What to tell the visitor:
- **Recovery is shortened here.** The hold is 3 ledgers instead of 360, and `stage(false)` writes all the normal rounds at once. On the main pool, recovery takes at least 30 minutes.
- The prices are invented. The feed calls XLM 1.057 USD, the last real USTRY price before the February incident.
- Everyone shares the pool. If someone left it frozen, start at step 8. If two people play at once, they see each other's prices.
- Prices are fresh for 10 minutes after a `stage` call. After that `trigger` says the price is stale; call `stage` again.
- Anyone who actually takes the 5,000 at the bad price is insolvent once the price is back, and can't borrow again until they repay (type 5). They still hold the 5,000.

Why strangers can't break it for good (tested on the trial deployment by leaving it frozen at the bad price with an insolvent loan open, then repairing it as another wallet):
- `stage` rewrites the whole history, so no earlier price survives it.
- `recover` is open to anyone, and only our DAO key can change the policy, mode or guardian.
- The pool holds 1 trillion sUSD and 1 billion backstop LP tokens. 100 XLM borrows at most about 9,100 sUSD at the bad price, so visitors can't use up either in practice.
- sUSD can't be collateral, so stolen sUSD can't be turned into the XLM others supplied.

What they can do: change the price while someone else is in the middle of the walkthrough. Calling `stage` again fixes that too.

## A pool controlled like Fixed v2.1

Blend's Fixed v2.1 has a `pool-status-admin` contract as its admin, and a 4-of-7 multisig owns that contract. Our copy is under `status_admin` in `deployments/testnet.json`.

```
copies:      { pool, status_admin, owner }                                  // the mainnet addresses, only read
contracts:   { pool, status_admin, rehearsal, guardian, policy_engine, feed } // each { id, wasm_sha256, tx, note? }
multisig:    { account, signers[7], threshold: 4 }
multisig_transactions: { before: 1, hand_over: 5, policy: 2, rehearsal: 4, override_lane_open: 1, override: 3, take_back: 3, after: 2 }
checks[]:    { when, ledger, read, value, ok }                              // dao(), code hashes, routes, owners, is_ready
three_signature_envelope: "tx_bad_auth, ..."                                // never reaches a ledger, so it has no hash
steps[], setup[]                                                            // same shape as scenario.steps and scenario.setup
foreign_guardian                                                            // a guardian that belongs to another DAO
```

- **This policy freezes to level 4, not 2.** Blend's own rule can lift level 2 when most of those who insure the pool queue to leave. It can't lift level 4. At level 4 borrowing and new supply are refused, repaying and withdrawing work.
- **A guardian with the wrong owner can't take the pool.** The multisig offers the admin contract to `foreign_guardian`, its DAO tries to accept, and the call fails on the ledger with WrongOwner (8). The multisig then withdraws the offer (`multisig_transactions.wrong_guardian`: 2).

- **From today's setup to an Active policy takes 11 multisig transactions**: 5 for the hand-over, 2 for the policy, 4 for the rehearsal. Without the rehearsal it would be 7. The order is the one in contracts.md. A Soroban transaction carries one contract call, so they can't be combined without another contract.
- The Shadow record comes before the hand-over, while Firebreak still has no power over the pool.
- Overruling takes 3: close the lane, set the status, open the lane. The record also shows what happens without closing it: an outsider freezes the pool again.
- Taking it back takes 3: `guardian.set_policy_engine(None)`, `guardian.return_status_admin`, `status_admin.accept_ownership`.
- Three signatures are shown to fail in two ways. Sent by the multisig itself, the network refuses the transaction before any ledger. Sent by an outsider with three signatures inside it, it fails on the ledger and has a hash.
- `scenario-testnet.sh status-admin` can be run again. It ends with the multisig in charge and Firebreak out.

Different from mainnet: test tokens and a test feed anyone can stage, one person holds all seven keys, a plain account created the pool before the status-admin got it, the recovery hold is 3 ledgers, and normal rounds are staged at once.

## Twins: two equal pools, one with Firebreak

Under `twins` in the record. Recorded on 24 Dec 2026 (UTC).

```
contracts: { collateral, token_usdc, token_xlm, feed, control_pool, protected_pool, protected_guardian, protected_policy_engine }
scale:     "..."                                             // show this text next to any number
loans[]:   { symbol, token, amount, usd, february_amount, february_tx }
steps[]:   { part: "attack" | "honest", pool: "control" | "protected" | "both", step, expected, observed, pool_status, tx, loan? }
summary:   { control, protected }                            // each { lent_usd, refused_usd, lent[], refused[] }, the lists are hashes
race:      { rules, rounds[], firebreak_won, attacker_won, lent_usd }
rounds[]:  { price, borrow, trigger, winner, lent_usd, borrow_seconds, trigger_seconds, borrow_order, trigger_order }
```

- One bad price, on one feed that both pools read. Amounts are 1/1000 of February.
- **In the story the trigger is sent before the first loan.** It shows what Firebreak does once triggered, not that it is always in time. Never show the summary without the race.
- **The counted races are in `docs/RACE.md`, 20 rounds per setup.** In the first small trial the attacker won 4 of 5. Attack and trigger landed in the same ledger every time, one after the price, and their place inside the ledger decided. Say so. In February there were 328 seconds between the bad price and the first loan.
- Strangers can use these pools too. `bash scripts/try-twins.sh` runs the attack on both with two new friendbot wallets in about 75 seconds.
- Every transaction in the record now has `call` and `on` (function and contract). `verify.sh` checks both and the returned error, and works out the table from the signed transactions.

## Races

- `scripts/race-lab.ts` runs the rounds of `docs/RACE.md` on its own trial deployment. Its `race-lab.json` holds test keys: never commit it.
- `scripts/race-report.ts write` copies the rounds without the keys to `eval/race.json`. Without `write` it checks that file and prints the tables; `--february` also looks up every transaction of February's case.
- `scripts/apply-order.ts testnet|mainnet <first ledger> <count>` recomputes the order of real ledgers.

## How often pools use their stop, and what installing costs

In `packages/census`. Both only read, and need no key.

- **`npm run demand -- --out demand`** reads every status change of the opened Blend-type pools from mainnet, about 15 minutes, and writes `demand/demand-<date>.json` and `.md`. `npm run demand -- --replay demand/<file>.json` prints the tables again without a network.
- **Keep these files out of `snapshots/`.** The site's build takes the newest file there for the census.
- **How it gets the whole history:** public RPCs keep 7 days, and Horizon about a year. The network's public ledger files (one per ledger, on AWS) go back to the beginning. Each write of a pool's entry names the ledger of the write before, so the tool follows the chain and opens only the files it needs. If a link is missing, it stops with an error.
- **If a pool's entry was archived and restored,** the link is gone. `node src/last-write.ts <pool> <ledger of the restore>` finds the write before it in the network's saved states, up to about 5 GB of download. Add the answer to `BEFORE_RESTORE` in `src/history.ts`.
- **A new pool** has to be added to the list in `src/demand.ts` by hand. No factory of Blend lists its pools.
- **Signatures** are the different keys that signed.
- **`npm run bill`** prints the cost table of `docs/INSTALL.md` from the recorded hand-over and `eval/install-costs.json`. With `-- --dry-run` it asks the networks for today's prices first. If the numbers change, paste the table between the markers in `docs/INSTALL.md`; a test compares the two.

## What `verify.sh` checks about the code

- Each guardian and engine was created directly from the published WASM hash, with the right owner, in its creation transaction. Code borrowed through another contract is rejected.
- The evidence hash of the main pool's freeze is recomputed from the signed prices and policy and compared with the one on the ledger.

## Requests

- **web**: take the response time from `scenario.bot`, not from the gap between two scenario steps: the script that sends those steps knows the price is coming. The recovery step's name now begins `Recovery after 6 normal rounds`. The main pool now runs the tested policy.
- **contracts**: a DAO that votes through soroban-governor needs a separate vote for each guardian and engine call after the hand-over. Opening the policy lane inside `accept_pool_admin` would save a vote. If you change either contract, tell chain-tools: testnet has to be redeployed (`--fresh`).
- **integrator**: keep `vendor/soroban-governor/governor.wasm`; the proposal generator and its test read it. `make verify` is `scripts/verify.sh`. Say in the README that the pool is the mainnet Blend WASM in our own Blend deployment on testnet, that prices come from a test feed we write ourselves, and that the DAO there is a plain account.

## Facts to quote

- Testnet was not reset on 16 Dec 2026. Its first ledger closed on 17 Dec 2025. On 21 Dec 2026 the [Stellar docs](https://developers.stellar.org/docs/networks) said no more resets are scheduled for 2026, dates for 2027 are not announced, and resets are announced at least two weeks ahead.
- `deploy-testnet.sh` always builds the contracts (stellar-cli 30.0.1, rustc 1.100.1, `--locked`) and stops if `deployments/wasm` holds other bytes. After a contract change: `--fresh --update-wasm`, then commit the WASMs with the new record.
- Before it sends anything, `deploy-testnet.sh` asks testnet what each WASM upload costs and stops if one is above 100 XLM. On 22 Dec 2026 testnet quoted about 3,868 XLM for a new file. `node scripts/deploy.ts --quote` only asks.
- After a reset: `bash scripts/deploy-testnet.sh --fresh && bash scripts/scenario-testnet.sh`, about an hour, 30 minutes of it the real recovery. The old hashes are then gone from the network; `bash scripts/verify.sh --offline` still checks the saved envelopes against them.
- Test feed prices go stale for Blend after 24 hours, and then borrows fail with error 1210. `bash scripts/scenario-testnet.sh price` publishes normal ones on every test feed and simulates one loan per pool (no key needed; the jobs of the attack log start `.github/workflows/test-pools.yml`, which does the same), which also makes `trigger` answer NotTripped instead of refusing a stale price for the next 10 minutes. Nothing from it is recorded.
