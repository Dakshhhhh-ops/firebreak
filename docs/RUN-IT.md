# Run it yourself, step by step

This page is for someone who has never seen Firebreak. It lists what to install, each command, what it should print, and how long it took from a fresh clone on a slow Windows laptop (Git Bash). Each step stands alone: skip any you don't need.

**Nothing to install at all?** Use the site instead: [Run it yourself](https://firebreak-stellar.vercel.app/#/run) lists every feature that runs in the browser, with no wallet.

## What you need

| Tool | Version | Needed for |
|---|---|---|
| Git | any | the clone |
| Node.js | 22.18 or newer (it runs `.ts` files directly; older Node fails with `ERR_UNKNOWN_FILE_EXTENSION`) | every `node …` and `npx …` step |
| Rust, through [rustup](https://rustup.rs) | rustup reads [rust-toolchain.toml](../rust-toolchain.toml) and installs the right compiler and the `wasm32v1-none` target by itself | only the contract tests |
| GitHub CLI `gh`, logged in (`gh auth login`) | any recent | only the signature check |
| `make` | any | optional. Git Bash on Windows has no `make`: copy the command from the [Makefile](../Makefile) instead |

No wallet, no key and no account are needed for anything on this page. The test-network steps make their own throwaway wallets and fund them from Stellar's free faucet (Friendbot). Nothing here sends a transaction to Stellar's main network.

## 1. Clone

```sh
git clone https://github.com/Dakshhhhh-ops/firebreak && cd firebreak
```

About a minute. Every command below runs from this folder.

## 2. Replay February's attack on real mainnet prices (no install)

```sh
node eval/mainnet-replay/replay.ts
```

Well under a minute; it reads prices saved in the repo, so it needs no network. It should start like this:

```text
22 Feb 2026, YieldBlox: the lock refuses USTRY from the round of 2026-02-22 00:15:00 UTC (ledger 61340315) until 2026-02-22 00:25:00.
  2026-02-22 00:20:50  USDC loan, ledger 61340371: refused. …
  2026-02-22 00:22:09  USDC loan, ledger 61340384: refused. …
  2026-02-22 00:24:27  XLM loan, ledger 61340408: refused. …
  The three loans borrowed $10,871,337.
```

Then one line per asset counts how often the rule refused an honest price. It rewrites `eval/mainnet-replay/results.json` and `days.csv` with the same content, so `git status` stays clean. What each line means: [MAINNET-REPLAY.md](MAINNET-REPLAY.md).

## 3. Ask the lock's price check about a real price (no clone needed)

```sh
npx --yes firebreak-check XLM          # one token
npx --yes firebreak-check Etherfuse    # every price of one real Blend pool
```

Under half a minute each; the first run also downloads the package. `--yes` skips npm's "Ok to proceed?" question. It prints whether the lock would let the price through now, and why, then a line saying until when the test lock stays on the test network. What you can name: `npx --yes firebreak-check --help` (tokens such as `XLM`, `USDC`, `EURC`, `BTC`; pools such as `FixedV2.1`, `YieldBloxV2`, `Orbit`, `Forex`, `Etherfuse`; or any contract address starting with `C`). It ends with exit code `0` when it answered and `2` when it couldn't read the network.

The lender alarm keeps reading a pool and prints one line per price round. It never stops by itself: press Ctrl+C.

```sh
npx --yes firebreak-check watch FixedV2.1
```

## 4. Steal from a test pool, with and without the lock (testnet)

```sh
npm ci --prefix packages/sdk     # a few minutes the first time
node demo.ts                     # about a minute
```

It makes six throwaway wallets, fakes a price, asks two equal test pools for the same loan, and prints a link for every transaction. The last line should be:

```text
Result, from the transactions above (dollars at the XLM price the loan was sized with): $98.57 taken without the lock, $0 with it
```

**If it says "Somebody else is using the pools":** anyone may move these shared test prices, including our own scheduled jobs. Wait a few minutes and run it again, or press ["Watch it stop a theft"](https://firebreak-stellar.vercel.app/#/overview) on the site, which does the same in the browser.

## 5. Check every claim against the network

```sh
node scripts/verify-claims.ts
```

Under a minute, reads only. One `PASS` line per transaction or contract, and the last line `N/N PASS` with both numbers equal. Any `FAIL` line names the page and line of the claim. The same in the browser: [the proof page](https://firebreak-stellar.vercel.app/#/proof), which should end "… confirmed, 0 failed".

```sh
node scripts/proof-table.ts --check
```

Checks every number on the main pages against the file it comes from, and every link between pages. It is slow on a laptop, several minutes, and prints one line starting "README.md, docs/PROOF.md and the picture match the recorded runs".

## 6. Who built the deployed lock (needs `gh`)

```sh
gh attestation verify deployments/wasm/firebreak_door_v3.wasm --repo Dakshhhhh-ops/firebreak
```

Exit code `0` means GitHub signed this exact file as built by this repository's workflows. In a terminal it prints a short report; piped into a file it may print nothing, so check `echo $?`. The file was built more than once, so GitHub lists several signed builds; to see commit `7f3cb44` among them add `--format json` and look for `sourceRepositoryDigest`. What it proves and what it doesn't: [CLAIMS.md](../CLAIMS.md#the-lock).

## 7. The contract tests (needs Rust)

```sh
cargo test --locked -p firebreak-door -p firebreak-owner-delay
```

It is slow: on our laptop the first build took about ten minutes, and the lock's tests most of an hour after that. Some print "has been running for over 60 seconds": that is normal, they are large random tests. One test is `ignored`, because it needs a pool that only CI sets up (`FIREBREAK_POOL=blnt-v3`). It needs a few GB of free disk for `target/`. Every test should end `ok`, with a `test result: ok.` line per crate. If it stops with "memory allocation … failed", the machine ran out of memory: run fewer tests at once with `cargo test --locked -p firebreak-door -p firebreak-owner-delay -- --test-threads=2`. All the other test commands: [CONTRIBUTING.md](../CONTRIBUTING.md#test-a-change).

## 8. The example app (testnet)

```sh
cd examples && npm ci && node borrow-through-the-door.ts
```

Blend's own toolkit borrows from two equal test pools, one with the lock. The file says about 100 seconds for the run; with the first install and a busy laptop it took close to ten minutes. It should show the pool without the lock `paid` and the pool with it `REFUSED, nothing was lent`. The other examples: [examples/README.md](../examples/README.md).

## When something goes wrong

| What you see | Why, and what to do |
|---|---|
| `ERR_UNKNOWN_FILE_EXTENSION ".ts"` or a syntax error on a type | Node is older than 22.18. Install a newer one |
| `make: command not found` | Git Bash has no `make`. Copy the line from the [Makefile](../Makefile) |
| "Somebody else is using the pools" | Shared test pools, see step 4. Try again in a few minutes |
| `npx` asks "Ok to proceed?" | Answer `y`, or add `--yes` |
| A test-network step hangs or fails on `fetch` | Stellar's public test servers are busy or down. [Status of each part](https://firebreak-stellar.vercel.app/#/status) |
| `gh: To get started with GitHub CLI, please run: gh auth login` | The signature check needs a GitHub login. Everything else works without it |
