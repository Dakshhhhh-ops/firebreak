# Lock v3

Lock v3 is the current build of the lock in `contracts/firebreak-door`: the contract a Blend pool makes its admin, so that every loan passes the price check before the pool pays. It runs on the test network only. It has not been audited, and no pool on the main network uses it.

| | |
|---|---|
| Contract on testnet | `CCQLTOYU4SFDXSCOEI7EHPMBRAY5NZRIIERUHCLP2JEYQNFUTNCPUE3Z` |
| File | `firebreak_door_v3.wasm` (in this release, and in [deployments/wasm](../../deployments/wasm)) |
| SHA-256 | `5b65c0b38cb6a8053bf00974edab5f1e328bf99f46bbb6b398cb31006fa39142` |
| Built from | commit [`7f3cb44`](https://github.com/Dakshhhhh-ops/firebreak/commit/7f3cb44863ea8cb26b3a190495a55ab2a51f4490), on Linux, by the `linux` job of [evidence-same-code.yml](../../.github/workflows/evidence-same-code.yml), [run 52482353253](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52482353253) |
| Record of the deployment | [deployments/testnet-lock-v3.json](../../deployments/testnet-lock-v3.json) |

## What v3 changes

Compared with the lock of 28 December 2026 (`3e0ff529…`), which is still running:

- Collateral that leaves an account with debt now meets the price check, like a new loan.
- A liquidator who keeps the debt gets through in a real crash, but only when every second source is fresh and agrees with the new price, and the debt taken over is covered at the worst recent prices. A pushed price that one source contradicts is still refused.
- A strict mode for second sources, off by default.
- The file carries `source_repo=github:Dakshhhhh-ops/firebreak` in its metadata (SEP-55).

The rule for loans is the same as in the lock of 28 December. Where it loses: [README, Limits](../../README.md#limits). The full rules: [DOOR.md](../DOOR.md) and [WORST-PRICE.md](../WORST-PRICE.md). Every lock so far: [CHANGELOG.md](../../CHANGELOG.md).

## Check the file

Its hash, against the list in this release:

```sh
sha256sum -c SHA256SUMS --ignore-missing
```

GitHub's signature, which says which workflow built the file from which commit (needs the [GitHub command line tool](https://cli.github.com), signed in):

```sh
gh attestation verify firebreak_door_v3.wasm --repo Dakshhhhh-ops/firebreak
```

The same check on the code that runs on the network, fetched yourself:

```sh
stellar contract fetch --id CCQLTOYU4SFDXSCOEI7EHPMBRAY5NZRIIERUHCLP2JEYQNFUTNCPUE3Z --network testnet -o v3.wasm
sha256sum v3.wasm
gh attestation verify v3.wasm --repo Dakshhhhh-ops/firebreak
```

The signature says where the bytes come from, not that the code is good. What outside tools show for this contract: [OUTSIDE-CHECKS.md](../OUTSIDE-CHECKS.md).
