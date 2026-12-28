# Experiments

Earlier ideas, kept because their tests still pass. **None of this is deployed, and none of it is part of the lock or of this entry.** GitHub runs the tests with every push, together with all others.

| What | Idea |
|---|---|
| [firebreak-native](firebreak-native/src/lib.rs) | A price source for a new Blend pool. It gives no price when two feeds disagree or when too little can be sold. [Six tests](firebreak-native/src/test.rs) with Blend's own pool code. |
| [firebreak-review](firebreak-review/src/lib.rs) | A book in which a pool's owners record their decision about one incident, tied to the original evidence. |
| [not_a_pool](firebreak-native/tests/not_a_pool.rs) | A test with a toy contract that is no lending pool and asks our price rule before it creates tokens. It is the example for [who reads prices](../docs/WHO-READS-PRICES.md). |
| [RISK-AND-NATIVE.md](RISK-AND-NATIVE.md) | The data and the reasoning behind the first one, and the [Risk page](https://firebreak-stellar.vercel.app/#/risk) that shows it. |

What we use instead is the [lock](../docs/DOOR.md): it checks the price inside the loan and needs no price source of its own.

## How they work, and how to run them

The review book is initialized with a policy address. A caller supplies the pool, asset, original incident ID, original evidence hash and baseline, proposed positive baseline in the same feed units, endorsement choice and a nonzero report hash. Store the underlying report externally with exact bytes and provenance. The contract asks the policy's DAO for authorization, checks the current incident and records a single decision with the ledger and DAO address. It cannot change the policy, release the hold, replace the original baseline or prove that an external report is truthful. The test uses a real local policy in Shadow mode. Normal Soroban archival and restoration requirements apply.

The isolation experiment supplies XLM for a second borrower in a three-reserve test pool. With USTRY price disagreement the first loan fails, while the second borrower receives 10 USDC. Pool status stays 1. This is evidence for separate positions in an adapter-configured pool. Mixed collateral or a shared bad debt asset can still affect more than one position. Native changes to reserve permissions on existing pools require Blend support.

Build and verify both experiments locally with Stellar CLI 30.0.1:

```powershell
stellar contract build --locked --package firebreak-review
stellar contract build --locked --package firebreak-native
stellar contract build --locked --package thin-market-oracle
$env:FIREBREAK_WASM_DIR = (Resolve-Path target/wasm32v1-none/release).Path
try { cargo test --locked -p firebreak-review -p firebreak-native } finally { Remove-Item Env:FIREBREAK_WASM_DIR }
```

The tests use local fixtures. No adapter, reviewer, market-depth reporter or pool change was deployed.
