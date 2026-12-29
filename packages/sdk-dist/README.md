# firebreak-sdk

TypeScript helpers for [Firebreak](https://github.com/Dakshhhhh-ops/firebreak) on Stellar: contract calls by name with native arguments, read-only views of the lock's contracts, the evidence hash the engine stores, and the limits a price policy must keep.

```sh
npm install firebreak-sdk
```

```ts
import { Chain, readAssets, policyProblems } from "firebreak-sdk";

const c = new Chain(); // Stellar's test network
console.log(await readAssets(c, "C...engine", "C...pool"));
```

**Holds no key and signs nothing on its own.** Reads (`view`, `readAssets`, `readIncident` and the rest) are simulations: read-only, nothing signed. A write (`send`, `invoke`) signs only with a `Keypair` you pass in. A `Chain` talks to Stellar's test network unless you give it another node and passphrase; call `await chain.assertTestnet()` before writing if you want that checked.

This is `packages/sdk/src` of the repo, built to JavaScript with type files and the same exports. Node 22 or newer. One dependency, `@stellar/stellar-sdk`.

Unaudited. [Code](https://github.com/Dakshhhhh-ops/firebreak/tree/main/packages/sdk) · MIT
