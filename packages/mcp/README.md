# firebreak-mcp

An MCP server over stdio that answers one question for an AI client: would [Firebreak](https://github.com/Dakshhhhh-ops/firebreak)'s lock refuse a price on Stellar's main network right now, and why?

**Read-only, nothing signed.** No key, no account, nothing sent to us. It asks two public Stellar servers from your computer. It is the same code as the [`firebreak-check`](https://www.npmjs.com/package/firebreak-check) command, bundled into one file with no dependencies.

Add it to the settings of any client that starts MCP servers over stdio:

```json
{
  "mcpServers": {
    "firebreak": { "command": "npx", "args": ["-y", "firebreak-mcp"] }
  }
}
```

| Tool                | Input                                             | Answer                                                                                                         |
| ------------------- | ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `check_price`       | `asset`: `XLM`, `USDC`, `EURC`, `BTC`, or `C...`  | Whether the lock would let the newest price through, the price, its age, the last 20 prices, the second source |
| `would_lock_refuse` | `pool` (address or `FixedV2.1`), `asset`, or both | `refuses`, the refusal code and the reason, for each of a Blend v2 pool's prices or for one                    |
| `explain_refusal`   | `code`: `7302`, `7303`, `7304` or a reason word   | What it means. Works offline                                                                                   |

Every tool is marked read-only. Answers come as text and as `structuredContent` with the fields of the site's `/api/price` and `/api/verdict`. When the network can't be read, the tool says so and why, and never says the price is fine.

**What it isn't:** a guard. The price can change between an answer and a payment. The rule misses some attacks and gives false alarms. Unaudited, not advice. Node 22 or newer.

## From the source

```sh
cd packages/web && npm ci && npm run data   # once: the frozen rule's numbers, which the checks import
cd ../mcp && npm install --no-package-lock
npm test            # the protocol line by line, offline, on recorded mainnet answers
npm run typecheck
npm run build       # dist/server.mjs, with packages/cli/build.mjs
```

`src/server.ts` is the whole server: the three tools, one JSON-RPC message in and its answer out, and the stdio loop.

## What it uses from other packages, and why

Only `packages/cli/src/check.ts` (`check`, `explain`, `REFUSALS`), imported by relative path. That file runs the site's own `/api/price` and `/api/verdict` code, so the server, the command and the site can't disagree. `packages/cli/build.mjs` bundles all of it into `dist/server.mjs`. How one check runs through those files: [docs/CODE-MAP.md](https://github.com/Dakshhhhh-ops/firebreak/blob/main/docs/CODE-MAP.md).

[Code](https://github.com/Dakshhhhh-ops/firebreak/tree/main/packages/mcp) · MIT
