# Governor calldata (example)

`example-yieldblox-guardian.json` holds the calldata that would make a Firebreak guardian the admin of the YieldBlox v2 pool. **It is an example. It was never submitted, and no Firebreak guardian exists on mainnet**, so the file uses the testnet guardian's ID as a stand-in.

- Blend hands a pool over in two steps, so it takes two governor votes: the pool's `propose_admin`, then the guardian's `accept_pool_admin`.
- The governor runs one call per proposal and allows one open proposal per creator. Setting the engine, opening the policy lane, writing the policy and promoting it are further votes for a DAO that uses the governor as the guardian's DAO.
- `action_xdr` is encoded with the types in `vendor/soroban-governor/governor.wasm`, the WASM the YieldBlox governor runs (hash read from mainnet on 21 Dec 2026).
- A read-only simulation of `propose` on the mainnet governor with each `action_xdr` stopped at error 208, `InsufficientVotingUnitsError`: the governor could read the calldata and refused only because the caller had no votes. Nothing was sent.

For a real guardian: `cd packages/sdk && npm run proposal -- --guardian <C...>`
