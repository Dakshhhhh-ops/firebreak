# Web handoff

Five pages: Replay (with how it works and who is exposed today), Live, Policy, Evidence, Limits. The DeFindex page is gone.

## Run

```sh
cd packages/web
npm ci
npm run dev                         # or: npm run build && npm run preview
npm test                            # slider money and time, and the rule against eval/results.json
npm run screenshots                 # needs `npm run preview` running
```

Everything works offline except the live state and the wallet.

## Data

`scripts/build-data.mjs` runs before dev, test and build. It reads `eval/`, `deployments/testnet.json`, `packages/census/snapshots/` (newest) and `crates/backfill/data/`, and writes `src/generated/` and `public/history/`, which are not committed. A missing file shows as an empty state. New data appears after a rebuild.

The Policy page runs `firebreak-core` itself, compiled to `packages/web/rule/rule.wasm` (6 KB, committed). If `contracts/firebreak-core` changes, run `npm run rule`. The tests check that it finds exactly the freezes in `eval/results.json`.

## Requests

**Integrator**
- Vercel: root directory `packages/web`, and leave "Include source files outside of the Root Directory" on. The build reads the rest of the repo.
- CI: `npm ci && npm test && npm run build` in `packages/web`.
- Rebuild the site shortly before submission so the live shadow log is current.

**Chain-tools**
- Testnet runs 20% and 12 records, while the tested thresholds are 7.5% and 19. The Live page says so. Using the tested values would be better.
- The Live page finds steps by name for the response time: `Bad price...` and `Trigger in Shadow...`. Keep those beginnings.
- When the test feed is older than the policy's `max_age`, the contract refuses because the price is stale. Publishing a normal price now and then during judging would show the clearer reason, "the price is normal".

## "Run the attack yourself"

The section on the Live page shows once `deployments/testnet.json` has a `sandbox` entry. It reads `sandbox.contracts` (`pool`, `policy_engine`, `feed`, `token_xlm`, `token_usd`) and `sandbox.attack` (`collateral`, `borrow`), and calls `stage(bad)` on the feed, as written by `scripts/deploy.ts`. The policy has to be Active. The waiting time is read from the policy.

## Wallet test

`npm run test:wallet` signs real testnet transactions with a throwaway key made in memory. A stand-in for the Rabet extension answers the wallet list, so everything except the extension itself is the code visitors run. It deploys its own feed and policy engine and leaves the shared pools alone, except that it runs the whole visitor attack when the `sandbox` entry exists.
