# firebreak-check

Would [Firebreak](https://github.com/Dakshhhhh-ops/firebreak)'s lock refuse a price on Stellar's main network right now, and why?

```sh
npx firebreak-check XLM
npx firebreak-check FixedV2.1
```

**Read-only, nothing signed.** It needs no key and no account, and sends nothing to us. It asks two public Stellar servers from your computer.

Give it an asset (`XLM`, `USDC`, `EURC`, `BTC`, `EUR`, or a token's contract address `C...`) or a Blend v2 pool (its contract address, or `FixedV2.1`, `FixedV2`, `YieldBloxV2`, `Orbit`, `Forex`, `Etherfuse`). For an asset it reads the feed's last 20 prices and a second source if there is one. For a pool it reads each of the pool's prices the same way. Then it runs Firebreak's frozen rule on them, the same code and the same reads as the site's `/api/price` and `/api/verdict`.

```text
XLM: the lock would let it through now. It is fresh, close to the prices before it, and a second company shows about the same.
  Now 0.10938487134469 USD, 22 s old; lowest 0.10905951204857, highest 0.11042329631151 of the last 20. Reflector, prices from outside exchanges. Second source 0.10937762 USD, 62 s old, RedStone, all assets in one contract.
  Ledger 66250525, 2026-12-29T11:35:22.000Z.
```

A refusal names its code, as the check in a contract would return it:

| Code   | Name             | Meaning                                                                 |
| ------ | ---------------- | ----------------------------------------------------------------------- |
| `7302` | `Abnormal`       | The price has just jumped, or the second source shows another one       |
| `7303` | `CannotJudge`    | The feed is silent, its price is too old, or earlier prices are missing |
| `7304` | `NoSecondSource` | No second source has a fresh price                                      |

It ends with `0` when it answered, whether the answer is "let through" or "refuse", and `2` when it could not read the network or the command was wrong. It then says why. `--json` prints one object per line with `refuses`, `code` and every field of the site's answer, for scripts.

## Lender alarm

```sh
npx firebreak-check watch FixedV2.1 --address G... --webhook https://your.own/url
```

From a clone instead: `npm install && npm run build` in `packages/cli`, then `node dist/cli.mjs watch …`.

It reads the pool every 15 seconds (`--every`), prints a line for each new price round, and prints `ALERT` when the rule would refuse one of the pool's prices, once until the refusal changes. With `--address` it shows what that address has supplied to the pool and its dollar value at the pool's own prices. With `--webhook` it POSTs each alert as short JSON to your URL; nothing is sent anywhere else. `--once --json` reads once, for scheduled jobs: [examples/lender-alarm.yml](https://github.com/Dakshhhhh-ops/firebreak/blob/main/examples/lender-alarm.yml) runs it on GitHub Actions in your own repository and opens an issue there. It only warns.

**What it isn't:** a guard. The price can change between this answer and your payment. The rule misses some attacks and gives false alarms. Unaudited, not advice. Node 22 or newer.

## From the source

```sh
cd packages/web && npm ci && npm run data   # once: the frozen rule's numbers, which the checks import
cd ../cli && npm install --no-package-lock
npm test            # offline, on recorded mainnet answers in packages/web/test
npm run typecheck
npm run build       # dist/cli.mjs, one file with nothing to install
```

| File           | Its job                                                                               |
| -------------- | ------------------------------------------------------------------------------------- |
| `src/check.ts` | One asset or pool: runs the site's `/api/price` or `/api/verdict` code, the codes     |
| `src/alarm.ts` | The lender alarm's logic, shared with the site's `#/alarm` page                       |
| `src/watch.ts` | The `watch` command: its options, the loop, the webhook                               |
| `src/main.ts`  | The arguments, the help and the exit codes                                            |
| `build.mjs`    | Bundles an entry into one file and lists the licences inside; `firebreak-mcp` uses it |

## What it uses from other packages, and why

| From                                           | What                                                                       |
| ---------------------------------------------- | -------------------------------------------------------------------------- |
| `packages/web/src/api/price.ts`, `verdict.ts`  | The site's `/api/price` and `/api/verdict`, called as functions, unchanged |
| `packages/census/src/chain.ts`, `transport.ts` | How the site reads the network: simulated calls, nothing signed            |
| `packages/census/src/pool.ts`, `account.ts`    | The known pools' names, and one address's supply for the alarm             |

They are imported by relative path, with no workspace link, so the site, this command and `firebreak-mcp` run one copy of the rule and the reads and can't give different answers. The build puts that code inside `dist/cli.mjs`, so the published package depends on nothing in this repo. How one check runs through those files: [docs/CODE-MAP.md](https://github.com/Dakshhhhh-ops/firebreak/blob/main/docs/CODE-MAP.md).

**Why there are two commands:** `packages/web/src/cli` is a smaller one, `firebreak-price`, that the site serves as a file. It checks assets only and ends with `1` on a refusal, so a script can stop before it pays. This one ends with `0` on any answer and also reads pools and runs the alarm.

The MCP server [`firebreak-mcp`](https://www.npmjs.com/package/firebreak-mcp) gives the same answers to an AI client. [Code](https://github.com/Dakshhhhh-ops/firebreak/tree/main/packages/cli) · MIT
