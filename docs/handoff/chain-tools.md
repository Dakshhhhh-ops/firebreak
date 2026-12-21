# Chain-tools handoff

## `deployments/testnet.json`

- `contracts.<name>`: `{ id, wasm_sha256, tx, note? }`. Names: `pool`, `guardian`, `policy_engine`, `test_feed`, `backstop`, `pool_factory`, `emitter`, `comet`, `token_blnd`, `token_usdc`, `token_ustry`. Tokens are Stellar Asset Contracts, so their `wasm_sha256` is null.
- `accounts.<role>`: `deployer` (issues the test tokens, writes the test feed), `dao`, `supplier`, `borrower`, `anyone` (the outsider).
- `transactions.<step>`: `{ hash, ledger, closed_at, ok, error?, note? }`.
- `scenario.steps[]`: `{ step, expected, observed, pool_status, tx }`. `scenario.setup[]`: supporting transactions.
- `deployments/evidence/<hash>.json`: what the RPC returned for each one (envelope, result, meta, diagnostic events).

IDs change on every `deploy-testnet.sh --fresh`. Read them from the file.

## Requests

- **web**: read `contracts.pool`, `contracts.policy_engine` and `contracts.guardian`. `data/deployments.ts` still looks for `guarded_pool`, `policy_oracle` and a DeFindex vault. There is no second, unguarded pool on testnet. The census no longer has a `defindex` field.
- **contracts**: a DAO that votes through soroban-governor needs a separate vote for each guardian and engine call after the hand-over. Opening the policy lane inside `accept_pool_admin` would save a vote. If you change either contract, tell chain-tools: testnet has to be redeployed (`--fresh`).
- **integrator**: keep `vendor/soroban-governor/governor.wasm`; the proposal generator and its test read it. `make verify` is `scripts/verify.sh`. Say in the README that the pool is the mainnet Blend WASM in our own Blend deployment on testnet, that prices come from a test feed we write ourselves, and that the DAO there is a plain account.

## Facts to quote

- Testnet was not reset on 16 Dec 2026. Its first ledger closed on 17 Dec 2025. On 21 Dec 2026 the [Stellar docs](https://developers.stellar.org/docs/networks) said no more resets are scheduled for 2026, dates for 2027 are not announced, and resets are announced at least two weeks ahead.
- After a reset: `scripts/deploy-testnet.sh --fresh && scripts/scenario-testnet.sh`. The old hashes are then gone from the network; `scripts/verify.sh --offline` still checks the saved envelopes against them.
- Test feed prices go stale for Blend after 24 hours, and then borrows fail with error 1210. Run the scenario again to refresh them.
