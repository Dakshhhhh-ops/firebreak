# The test network's records and tools

[The long version](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/docs/handoff/chain-tools.md), as of 28 December 2026.

## `deployments/testnet.json`

- `contracts.<name>`: `{ id, wasm_sha256, tx, note? }`. Tokens are Stellar Asset Contracts, so their hash is null. IDs change on every `deploy-testnet.sh --fresh`, so read them from the file.
- `accounts.<role>`: `deployer` (issues the test tokens, writes the test feed), `dao`, `supplier`, `borrower`, `anyone` (the outsider).
- `transactions.<step>` and `scenario.steps[]`: what was expected, what came, and the transaction. Each has `call` and `on`, and `verify.sh` checks both.
- `scenario.bot[]`: runs of the real bot. Seconds are between ledger close times, so they come in steps of about 5.
- `deployments/evidence/`: what the network returned for each transaction.

## The sandbox: a second pool anyone can attack

Under `sandbox`: the same Blend factory, with its own guardian, engine and feed, and an Active policy. A wallet funded by friendbot is enough. The steps, with `submit(from, spender, to, requests)` and all three addresses the visitor's:

| Step | Call | Result |
|---|---|---|
| 1. Reset | `feed.stage(false)` | 20 normal rounds, ending now |
| 2. Collateral | `pool.submit([{token_xlm, 100 XLM, 2}])` | works in any status |
| 3. Not an emergency | `policy_engine.trigger(pool, token_xlm)` | refused: NotTripped (3) |
| 4. Attack | `feed.stage(true)` | the newest round is 106.74 instead of 1.057 |
| 5. The hole is real | simulate `pool.submit([{token_usd, 5,000, 4}])` | would succeed. At the normal price it fails with 1205 |
| 6. Defend | `policy_engine.trigger(...)` | pool goes to status 2 |
| 7. Borrow | the same borrow | refused: 1206 |
| 8. Price is back | `feed.stage(false)` | |
| 9. Recover | `policy_engine.recover(...)`, at least 3 ledgers after step 6 | pool goes back to status 1 |
| 10. Borrow again | `pool.submit([{token_usd, 10, 4}])` | works |

- **Recovery is shortened here:** a hold of 3 ledgers instead of 360. On the main pool it takes at least 30 minutes. The prices are invented.
- Everyone shares the pool and sees each other's prices. If someone left it frozen, start at step 8. Prices are fresh for 10 minutes after `stage`.
- Strangers can't break it for good: `stage` rewrites the whole history, `recover` is open to anyone, and only our DAO key can change the policy, mode or guardian. They can change the price while someone else is in the middle of it.

## A pool controlled like Fixed v2.1

Under `status_admin`: a `pool-status-admin` contract is the pool's admin, and a 4-of-7 multisig owns it.

- **This policy freezes to level 4, not 2,** because Blend's own rule can lift level 2.
- **From the setup before to an Active policy takes 11 multisig transactions:** 5 for the hand-over, 2 for the policy, 4 for the rehearsal. Overruling takes 3, and so does taking it back.
- A guardian that belongs to another DAO tries to accept the admin contract and fails with WrongOwner (8). Three signatures fail in two ways, before any ledger and on one.
- Different from mainnet: test tokens and a test feed anyone can stage, one person holds all seven keys, and the recovery hold is 3 ledgers.

## Twins: two equal pools, one with Firebreak

Under `twins`, recorded on 24 Dec 2026, at 1/1000 of February's amounts. **In the story the trigger is sent before the first loan.** It shows what Firebreak does once triggered, not that it is always in time, so never show the summary without [the counted races](../RACE.md). In the first small trial the attacker won 4 of 5.

## Races

`scripts/race-lab.ts` runs the rounds. Its `race-lab.json` holds test keys: never commit it. `scripts/race-report.ts` checks `eval/race.json` and prints the tables, and `scripts/apply-order.ts testnet|mainnet <first ledger> <count>` recomputes the order of real ledgers.

## How often pools use their stop, and what installing costs

In `packages/census`. Both only read, and need no key.

- **`npm run demand -- --out demand`** reads every status change of the opened Blend-type pools, about 15 minutes. `-- --replay demand/<file>.json` prints the tables again without a network. Keep these files out of `snapshots/`: the site's build takes the newest file there for the census.
- It follows the chain of writes back through the network's public ledger files, and stops with an error if a link is missing. After an archived and restored entry, `node src/last-write.ts <pool> <ledger of the restore>` finds the write before (up to about 5 GB), which goes into `BEFORE_RESTORE` in `src/history.ts`.
- **A new pool** has to be added to the list in `src/demand.ts` by hand.
- **`npm run bill`** prints the cost table of `docs/INSTALL.md`, and with `-- --dry-run` asks the networks for today's prices first. A test compares the two.

## Facts to quote

- Testnet was not reset on 16 Dec 2026. On 21 Dec 2026 the [Stellar docs](https://developers.stellar.org/docs/networks) said no more resets are scheduled for 2026, dates for 2027 are not announced, and resets are announced at least two weeks ahead.
- `deploy-testnet.sh` builds the contracts and stops if `deployments/wasm` holds other bytes. It first asks what each upload costs and stops above 100 XLM: on 22 Dec 2026 testnet quoted about 3,868 XLM for a new file.
- After a reset: `bash scripts/deploy-testnet.sh --fresh && bash scripts/scenario-testnet.sh`, about an hour. The old hashes are then gone from the network; `bash scripts/verify.sh --offline` still checks the saved envelopes.
- Test feed prices go stale for Blend after 24 hours (error 1210). `bash scripts/scenario-testnet.sh price` publishes normal ones, as `.github/workflows/evidence-test-pools.yml` does.
- Keep `vendor/soroban-governor/governor.wasm`: the proposal generator and its test read it.
