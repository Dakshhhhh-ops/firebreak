# @firebreak/census

Read-only studies of Blend v2 pools on real mainnet data: which pools exist, who controls them, who reads price feeds, what the pools hold, and what the lock would cost a pool. Nothing is signed and nothing is sent; every read is a simulation or a public API call. Not published.

Each study is one `npm run` script in [package.json](package.json), and the first lines of each file in `src/` say how to call it. Their outputs are the dated files in `snapshots/`, `demand/`, `depositors/`, `dollars/` and `readers/`, which the docs link to.

## What other packages use from it, and why

The site, the CLI and the MCP server read the network through this package, so every answer comes from the same reads:

| File                                     | Used for                                                                                          |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------- |
| [src/chain.ts](src/chain.ts)             | `Chain`: simulated contract calls, contract storage and code, accounts. The mainnet server URLs   |
| [src/transport.ts](src/transport.ts)     | `liveTransport` and `replayTransport`: the network, or a recording of it, so tests run offline    |
| [src/pool.ts](src/pool.ts), [src/prices.ts](src/prices.ts), [src/account.ts](src/account.ts) | A pool's status and admin, its price sources, and one account's position in it |
| [readers/feeds.json](readers/feeds.json) | The price feeds on mainnet, by address, with their operator; the site's price check reads its feeds' names from it |

`packages/web` and `packages/cli` import these files by relative path. `chain.ts` and `transport.ts` are also inside the price package that the site serves (`firebreak-price`), so a change to them must keep `node scripts/build-package.mjs --check` in `packages/web` at `ok`. How one price check runs through them: [docs/CODE-MAP.md](../../docs/CODE-MAP.md).

The files in that table import nothing outside this folder except the Stellar SDK. Two study scripts do reach out: [src/bill.ts](src/bill.ts) reads saved transactions with `scripts/evidence.ts`, and [src/capture-risk.mjs](src/capture-risk.mjs) uses the site's order-book reader.

## Test

```sh
cd packages/census && npm ci
npm test            # offline, on recorded answers in test/fixtures
npm run typecheck
```
