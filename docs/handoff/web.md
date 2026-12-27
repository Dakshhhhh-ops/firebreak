# Web handoff

Ten pages: Overview (`#/replay`: the recorded attack on two pools, the replay with its slider, how it works, the pool table), Price door (`#/door`), Check a pool (`#/check`), Live, Policy, Evidence, Proof (`#/proof`), Limits. Two more are not in the menu and are linked from Evidence: Risk (`#/risk`) and Resilience Lab (`#/resilience`). And one endpoint, `/api/verdict`.

## Run

```sh
cd packages/web
npm ci
npm run dev                         # or: npm run build && npm run preview
npm test                            # the recorded attack, slider money and time, the rule against eval/results.json, install steps and policy files
npm run screenshots                 # needs `npm run preview` running
```

Everything works offline except the live state, the wallet, Check a pool, Proof, a visitor's attack and the newest attack log on Price door, and the endpoint.

## Price door

`#/door` shows the contract in `docs/DOOR.md` next to an equal pool without it. Wording and layout are in `src/pages/Door.tsx`.

- **The record** is `deployments/testnet-door.json`, written by `scripts/door.ts`. All addresses, amounts and transactions on the page come from it. After a new deployment, rebuild. Without the file the page only explains the door and its limits. If the story in it isn't finished, the visitor's attack still works and the recorded loans are left out.
- **"Try to rob the pool yourself"** is `src/lib/rob.ts`. It makes a key in the browser and sends real testnet transactions in about a minute: a loan of $10 through the door, a wrong price, the same loan of $1,000 at both pools, and the normal price again. If a visitor closes the page in the middle, the next one waits until the wrong price is 40 seconds old and then writes the normal one.
- **What counts as refused:** only the door's `Abnormal` and Blend's error 1224, because both need a wrong price. Every other failure is shown as unclear. What was lent is read from the wallet's balance, not from the answer.
- **The attack log** is `summary.json` on the branch `attack-log`, read in the browser. If it can't be read, a copy in `eval/attack-log/summary.json` is shown with its date. Without either, the section is absent.

## Check a pool

`#/check` takes the address of a Blend v2 pool, and `#/check/<pool address>` links straight to a result. The page reads the pool from mainnet in the browser. It needs no wallet and sends nothing. It shows:

- whether the pool could install Firebreak, by which route, who has to sign, and whether borrowing is on
- the money in the pool, and each asset's price source with the pool's own check on it
- how to watch the pool today, without asking anyone
- the install steps, how to overrule Firebreak, how to take control back, and what the owners keep and give up
- a policy file to download, checked with the contract's own limits. Every policy in it starts in Shadow

"Could" means the signatures on-chain allow it. The page says so, and that it doesn't mean the owners know of Firebreak or want it. Keep that sentence.

- **Code:** the page is `src/pages/Check.tsx` and its wording is `src/lib/install.ts`. The logic is shared with the census (`packages/census/src/pool.ts`, `prices.ts`, `signers.ts`) and the SDK (`packages/sdk/src/policy.ts`), so there is no second copy.
- **The install steps repeat `docs/handoff/contracts.md`.** If the steps change there, change `install.ts` too.
- **Fixed v2.1** gets an extra section (`src/pages/FixedExample.tsx`) with the study's result and the live watch. Live and backfilled rounds are counted apart, as they were when the site was built.
- **Mainnet reads** are shared between two public RPC servers. After 5 tries the page says it couldn't read mainnet and offers a retry.

## Proof

`#/proof` rechecks 13 claims, 5 on mainnet and 8 on testnet, in the visitor's browser. It asks Stellar's public servers, one claim after another, in about 30 seconds. The claims are in `src/lib/proof.ts` and read the committed record, so a redeploy changes them at the next build. "Couldn't check" means a server didn't answer. It never counts as passed.

## `/api/verdict`

`GET /api/verdict?pool=C...` says `ok`, `would_stop` or `cannot_judge` for each asset of a Blend v2 pool, by the frozen rule. Without `pool` it answers for FixedV2.1. It only reads, needs no key and stops nothing, and every answer says so. Good answers are cached for a minute, failures never. Code: `src/api/verdict.ts`, packed for Vercel by `scripts/build-output.mjs`.

## Data

`scripts/build-data.mjs` runs before dev, test and build. It reads `eval/`, `deployments/testnet.json`, `packages/census/snapshots/` (newest) and `crates/backfill/data/`, and writes `src/generated/` and `public/history/`, which are not committed. A missing file shows as an empty state. New data appears after a rebuild.

The Policy page runs `firebreak-core` itself, compiled to `packages/web/rule/rule.wasm` (6 KB, committed). If `contracts/firebreak-core` changes, run `npm run rule`. The tests check that it finds exactly the freezes in `eval/results.json`.

## Requests

**Integrator**
- Vercel: root directory `packages/web`, and leave "Include source files outside of the Root Directory" on. The build reads the rest of the repo.
- CI: `npm ci && npm test && npm run build` in `packages/web`.
- Rebuild the site shortly before submission so both shadow logs are current.

**Chain-tools**
- When the test feed is older than the policy's `max_age`, the contract refuses because the price is stale. Publishing a normal price now and then during judging would show the clearer reason, "the price is normal".

## "Run the attack yourself"

The section on the Live page shows once `deployments/testnet.json` has a `sandbox` entry. It reads `sandbox.contracts` (`pool`, `policy_engine`, `feed`, `token_xlm`, `token_usd`) and `sandbox.attack` (`collateral`, `borrow`), and calls `stage(bad)` on the feed, as written by `scripts/deploy.ts`. The policy has to be Active. The waiting time is read from the policy.

## Wallet test

`npm run test:wallet` signs real testnet transactions with a throwaway key made in memory. A stand-in for the Rabet extension answers the wallet list, so everything except the extension itself is the code visitors run. It deploys its own feed and policy engine and leaves the shared pools alone, except that it runs the whole visitor attack when the `sandbox` entry exists.
