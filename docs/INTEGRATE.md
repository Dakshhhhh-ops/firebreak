# Add Firebreak to your protocol, without reading this repo

Three ways in, by what you run. Each needs one file of ours or one command, and each has a run on the test network that you can check. You don't need the rest of the repo. If you own the pool and are still deciding, read [ADOPT.md](ADOPT.md) first.

**First the limits.** Test network only. Nobody outside the project has audited it. No pool or app uses it, and nobody has asked us for it.

| You run | You add | Sample that does it | Guide |
|---|---|---|---|
| A pool on Blend's code | Our lock in front of it, one command | Our own test pool, [its record](../deployments/testnet-test-pool.json) | [NEW-POOL](NEW-POOL.md) |
| Your own Soroban contract that lends or pays out by a price | One call before the payment | A sample lending vault, [code](../contracts/fixtures/sample-vault/src/lib.rs), [record](../deployments/testnet-any-app.json) | [ANY-APP](ANY-APP.md) |
| An app or a bot that borrows from a pool with the lock | The lock's address in place of the pool's | [borrow-through-the-door.ts](../examples/borrow-through-the-door.ts) | below |

## 1. A pool on Blend's code: one command

```sh
git clone https://github.com/Dakshhhhh-ops/firebreak && cd firebreak && npm ci --prefix packages/sdk
node scripts/install-lock.ts --pool <pool> --second <price source> --dry-run   # prints every call, sends nothing
node scripts/install-lock.ts --pool <pool> --second <price source>             # sends them, signed by the pool's admin
node scripts/install-lock.ts --pool <pool> --remove                            # takes the lock out again
```

It creates the lock and its policy engine, sets a price rule and an hourly ceiling for each asset, and hands the lock the pool's admin role. Blend's code is not changed: from then on the pool refuses a loan, or a withdrawal of collateral while in debt, that doesn't come through the lock with checked prices. Deposits and repayments work as before ([the full table](DOOR.md)). The owner can take the lock out with one call, `give_back` ([what the owner keeps](NEW-POOL.md#what-the-owner-keeps)). [What it does, call by call](NEW-POOL.md#what-the-command-does).

A pool that is already lending, whose admin can only set the status (as at the two that lend today), takes the lock through the [switch](SWITCH.md) instead, for new loans only. Simulated on real mainnet data, read-only, nothing sent: [the dry run](MAINNET-DRYRUN.md).

## 2. Your own contract: a sample lending protocol

The [sample vault](../contracts/fixtures/sample-vault/src/lib.rs) is a small lending protocol: it lends one token against another, up to half of the collateral's value. Everything Firebreak adds to it is these lines.

In `Cargo.toml`:

```toml
firebreak-check = { git = "https://github.com/Dakshhhhh-ops/firebreak", rev = "1b19c0d2c02008dad84b224f7d9434d86872deac" }
```

Once, in the constructor:

```rust
let engine = firebreak_check::own_engine(&e);
let rule = firebreak_check::tested_rule(&e, feed, name, second);
firebreak_check::set_rule(&e, &engine, &collateral, &rule);
```

In the function that lends:

```rust
let price = firebreak_check::price(&e, &engine, &collateral); // fails the whole call on a price that just jumped, is too old, or has no second source that agrees
let value = amount * price.low;                               // count collateral at the low of recent prices, debt at the high
```

Try it before you copy it:

- `cargo test -p sample-vault` runs its tests: the same loans with the check and without it.
- [Rob two sample vaults](https://firebreak-stellar.vercel.app/#/app) in the browser, without a wallet: the same loan at a false price, at a vault with the check and at one without it.
- [Start your own](ANY-APP.md#start-your-own): your own vault on the test network, with its own copy of the check.

It is a sample, not for real money: no interest and no liquidation.

## 3. Your app: borrow through the lock

An app or a bot changes one address: it sends the same Blend request to the lock instead of to the pool. [borrow-through-the-door.ts](../examples/borrow-through-the-door.ts) does it with Blend's own toolkit, on two equal pools, one with the lock and one without:

```sh
cd examples && npm ci && node borrow-through-the-door.ts   # needs Node 22.18 or newer, no key: a new testnet wallet from friendbot
```

To read the lock from your own code:

```sh
npm install firebreak-sdk
```

```ts
import { Chain, readAssets } from "firebreak-sdk";

const c = new Chain(); // Stellar's test network, read-only
console.log(await readAssets(c, "C...engine", "C...pool")); // the assets the lock has a rule for
```

Reads are simulations: nothing is signed. The [SDK on npm](https://www.npmjs.com/package/firebreak-sdk); its code is [packages/sdk](../packages/sdk/src). For a web app: [what Blend's own web app has to change](../examples/blend-ui/README.md), and [our adapter library](../packages/adapter/README.md) that makes it a few lines.

## Where to ask

Open an [issue](https://github.com/Dakshhhhh-ops/firebreak/issues). All code is MIT.
