# @firebreak/sdk

TypeScript helpers that the repo's scripts, examples and website use to talk to Firebreak's contracts. It is also the source of the [`firebreak-sdk`](../sdk-dist/README.md) package: `packages/sdk-dist/build.mjs` builds that from `src/`.

It holds no key. Reads are simulations. A write signs only with a `Keypair` you pass in, and `Chain.assertTestnet()` stops it if the node is not Stellar's test network.

## Files

| File | What it does |
| --- | --- |
| [src/chain.ts](src/chain.ts) | `Chain`: calls a contract by function name with plain JS arguments, encoded with the spec the contract carries on-chain. Retries a busy RPC node and sends a lost transaction again. Also `envelopeMatches`, `onChainError`, `evidenceHash`, `deployOp`. |
| [src/firebreak.ts](src/firebreak.ts) | Error codes, types and read calls of the policy engine and the guardian, plus `lockDone` and `RefusedError` for the lock's answer. |
| [src/policy.ts](src/policy.ts) | `policyProblems`: the engine's own checks on a policy, in plain words, before you send it. |
| [src/evidence.ts](src/evidence.ts) | `evidenceBytes`: the bytes the engine hashes when it opens an incident. No Node imports, so the website uses it too. |
| [src/proposal.ts](src/proposal.ts) | `handOverSteps`: governor calldata that hands a Blend v2 pool to the guardian. Signs and sends nothing. |
| [src/proposal-cli.ts](src/proposal-cli.ts) | `npm run proposal`: writes that calldata as an example file. |
| [src/index.ts](src/index.ts) | Exports all of the above, and the parts of `@stellar/stellar-sdk` the scripts need. |

## Main calls

```ts
import { Chain, Keypair, lockDone, policyProblems, readOpenIncident } from '@firebreak/sdk';

const chain = new Chain();                                         // Stellar's test network
const open = await readOpenIncident(chain, engine, { pool, asset }); // a read: a simulation, nothing signed

await chain.assertTestnet();
const sent = await chain.invoke(signer, lock, 'submit', args);     // signs with your key and waits for the ledger
lockDone(sent.value);                                              // throws RefusedError if the lock said Refused

policyProblems(policy);                                            // [] means the engine would take it
```

- **`lockDone(value)`:** the network counts the lock's `Refused` as a successful transaction, so an app that sends a request through the lock must check the answer. `lockDone` throws `RefusedError` (with `asset` and `why`) on `Refused` and returns on `Done`. See [examples/borrow-through-the-door.ts](../../examples/borrow-through-the-door.ts).
- **`Chain.view` / `Chain.invoke`:** read or write a contract by function name. A failed simulation throws `SimulationError`, whose `code` is the contract's error number.
- **`Chain.submit`:** a transaction that fails on-chain comes back with `ok: false` and its hash, not as an error. `deliver` builds a transaction again only once the last one has expired, so nothing is applied twice.
- **`policyErrorName(13)`** gives `"DaoOnly (13)"`.

## Tests

```sh
npm ci
npm test          # vitest, offline: the network is mocked or read from saved records
npm run typecheck                 # src and test
npm run typecheck:scripts         # ../../scripts, except the browser robots
npm run format:check              # Prettier, for src, test and ../../scripts
```

The browser robots (`scripts/ten-visitors`, `newcomer.ts`, `site-check.ts`) need Playwright's types: run `npm ci --ignore-scripts --prefix ../../scripts/ten-visitors`, then `npm run typecheck:browser-robots`.

`test/` also holds the tests of `scripts/` and `eval/` code: those folders have no `node_modules` of their own, so their tests run with this package's vitest. CI runs `npm test` here through `make test-js`, and each type check and the format check as their own steps.

Some tests read committed records on purpose (`deployments/testnet.json`, `deployments/evidence/`, the contract sources): they check the SDK against what the network and the contracts really say, not against a copy.
