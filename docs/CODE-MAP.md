# Code map

Which part does what, and how one price check runs through the code. [CORE.md](../CORE.md) says which folders are the product; this page says how they fit together.

## The parts

| Folder | What it is | Product or evidence |
|---|---|---|
| [contracts/](../contracts) | The Soroban contracts. The lock is [firebreak-door](../contracts/firebreak-door/src/lib.rs); it asks the policy engine [firebreak-policy](../contracts/firebreak-policy/src/lib.rs), which runs the rule in [firebreak-core](../contracts/firebreak-core/src/decide.rs). The rest are listed in [CORE.md](../CORE.md#the-other-contracts). | Product |
| [packages/web](../packages/web/README.md) | The site and its API functions ([src/api](../packages/web/src/api)). It also holds the TypeScript copy of the rule, [src/lib/decide.ts](../packages/web/src/lib/decide.ts). | Product |
| [packages/cli](../packages/cli/README.md) | `firebreak-check` on npm: the site's price and pool checks, run on your own computer. | Product |
| [packages/mcp](../packages/mcp/README.md) | `firebreak-mcp` on npm: the same checks as tools for an AI client. | Product |
| [packages/adapter](../packages/adapter/README.md) | A library that lets an app built on Blend's toolkit borrow through the lock. | Product, not on npm |
| [packages/sdk](../packages/sdk/README.md) | Helpers to call our contracts on the test network; the scripts, the examples and the site use it. [packages/sdk-dist](../packages/sdk-dist/README.md) publishes it. | Tooling |
| [packages/census](../packages/census) | Read-only studies of Blend pools on real mainnet data. Two of its files, `chain.ts` and `transport.ts`, are also how the site, the CLI and the MCP server read the network. | Evidence, plus that shared reader |
| [crates/](../crates) | Rust programs off the chain: the watcher bot, the replay and comparison labs, the threshold runs and the Kani proofs. Each has a README. | Evidence (the watcher is a tool) |
| [eval/](../eval/README.md) | The studies' inputs and outputs. The rule's frozen numbers are in [eval/thresholds.json](../eval/thresholds.json). | Evidence |
| [deployments/](../deployments) | What we deployed on the test network, and the saved transactions. | Evidence |
| [scripts/](../scripts/README.md) | One runner per study, plus [verify-claims.ts](../scripts/verify-claims.ts), which checks [CLAIMS.md](../CLAIMS.md). | Evidence |
| [examples/](../examples) | Short programs that borrow or liquidate through the lock on the test network, and a workflow that runs the lender alarm. | How to use it |
| [vendor/](../vendor/README.md) | Other teams' contract files (Blend's pool and others), unchanged, for the tests. | Test input |

```mermaid
flowchart LR
  core[contracts/firebreak-core<br/>decide] --> policy[contracts/firebreak-policy<br/>check]
  policy --> door[contracts/firebreak-door<br/>submit, judge]
  core -. "ported to TS, checked by decide.test.ts" .-> decide[web/src/lib/decide.ts]
  decide --> api[web/src/api<br/>price, verdict]
  census[census/src<br/>chain, transport, pool, prices] --> api
  api --> cli[packages/cli<br/>firebreak-check]
  census --> cli
  cli --> mcp[packages/mcp<br/>firebreak-mcp]
  api -- "fetch /api/*" --> site[the site's pages]
```

## One price check, file by file

`npx firebreak-check XLM`, a request to `/api/price?asset=XLM` and the MCP tool `check_price` all end up in the same function, so they give the same answer.

1. **Where it comes in.**
   - The site: Vercel runs [web/src/api/price.ts](../packages/web/src/api/price.ts), packed by [web/scripts/build-output.mjs](../packages/web/scripts/build-output.mjs). `serve` in [api/serve.ts](../packages/web/src/api/serve.ts) adds the time limit, the headers and the cache.
   - The CLI: [cli/src/bin.ts](../packages/cli/src/bin.ts) calls `run` in [main.ts](../packages/cli/src/main.ts), which calls `check` in [check.ts](../packages/cli/src/check.ts).
   - The MCP server: [mcp/src/bin.ts](../packages/mcp/src/bin.ts) calls `serve` in [server.ts](../packages/mcp/src/server.ts); `handle` reads the JSON-RPC message and `call` passes the tool's input to the same `check`.
2. **Asset or pool.** `check` looks the target up in `KNOWN_V2_POOLS` ([census/src/pool.ts](../packages/census/src/pool.ts)). A pool's name or any contract address goes first to `answer` in [web/src/api/verdict.ts](../packages/web/src/api/verdict.ts); if that says it is not a pool, or the target is a name like `XLM`, it goes to `answer` in [web/src/api/price.ts](../packages/web/src/api/price.ts). These are the site's own functions, imported unchanged. The rest of this list follows the asset path.
3. **Check the request.** `judged` in price.ts takes one `asset`, turns it into a name or an address with `assetOf` ([web/src/lib/price-answer.ts](../packages/web/src/lib/price-answer.ts)), and applies the site's per-minute limit. The CLI turns that limit off, because it runs on the user's own computer.
4. **Read the network.** `priceAnswer` (price-answer.ts) makes a `Sources` ([web/src/lib/sources.ts](../packages/web/src/lib/sources.ts)). `Sources.check` asks Reflector's and RedStone's feeds (described in [census/readers/feeds.json](../packages/census/readers/feeds.json)) whether they list the asset, reads the first one's last prices and, for a dollar price, another company's newest price, then the ledger's time. Every read is a simulated call through `Chain` ([census/src/chain.ts](../packages/census/src/chain.ts)) over `liveTransport` ([census/src/transport.ts](../packages/census/src/transport.ts)). Nothing is signed.
5. **Run the rule.** `judge` in [web/src/lib/price.ts](../packages/web/src/lib/price.ts) sorts the prices and calls `decide` in [web/src/lib/decide.ts](../packages/web/src/lib/decide.ts), with the settings in [web/src/lab/settings.ts](../packages/web/src/lab/settings.ts) (copied from [deployments/testnet-worst-price.json](../deployments/testnet-worst-price.json)). It maps the verdict to one word: `ok`, `jumped`, `sources_differ`, `too_old`, `no_second_source` or `cannot_judge`. A pool's check in verdict.ts calls the same `decide`, with the frozen numbers in [eval/thresholds.json](../eval/thresholds.json).
6. **Write the answer.** `answerFor` (price-answer.ts) builds the JSON. The site sends it as it is. The CLI's `assetResult` (check.ts) turns it into one line and a refusal code (`REFUSALS`: 7302, 7303, 7304), and the MCP server sends the line plus the JSON as `structuredContent`.

On the chain, the same rule runs in Rust: the lock's `judge` ([firebreak-door/src/lib.rs](../contracts/firebreak-door/src/lib.rs)) asks the engine's `check` ([firebreak-policy/src/lib.rs](../contracts/firebreak-policy/src/lib.rs)), which calls `decide` ([firebreak-core/src/decide.rs](../contracts/firebreak-core/src/decide.rs)). The TypeScript copy is kept equal by [web/src/lib/decide.test.ts](../packages/web/src/lib/decide.test.ts): it runs the Rust rule compiled to WebAssembly ([web/rule](../packages/web/rule)) and the TypeScript copy on the same recorded prices, and checks that both trip on exactly the same ones.

## Why the packages import each other by path

The CLI imports `packages/web/src/api/*` and `packages/census/src/*` with relative paths, and the MCP server imports `packages/cli/src/check.ts` the same way. There is no workspace link and no shared npm package between them on purpose: the site, the CLI and the MCP server run one copy of the rule and the reads, so they can't disagree. The build ([cli/build.mjs](../packages/cli/build.mjs), `bundle`) copies that code into one file, so the published packages need nothing installed and depend on nothing in this repo.

There are two commands:

- `firebreak-check` ([packages/cli](../packages/cli/README.md), on npm): assets and pools, the lender alarm, and exit code 0 on any answer.
- `firebreak-price` ([packages/web/src/cli](../packages/web/src/cli/README.md), served by the site as a `.tgz`): assets only, and exit code 1 on a refusal, so a shell script can stop before it pays. Its README is packed inside that file and [web/scripts/build-package.mjs](../packages/web/scripts/build-package.mjs) checks that the file is unchanged, so the comparison is written in the cli README.

## Tests that read the evidence on purpose

Some tests in [packages/sdk/test](../packages/sdk/test) import code from `eval/` and read files in `deployments/` and `eval/` (for example [live-loans.test.ts](../packages/sdk/test/live-loans.test.ts) and [forward.test.ts](../packages/sdk/test/forward.test.ts)). They check the recorded evidence on purpose: that the saved records still match what the contracts and the network say, not a copy of them. `eval/` and `scripts/` have no `node_modules` of their own, so their tests run with the sdk's test runner ([packages/sdk/README.md](../packages/sdk/README.md#tests)).
