# Add Firebreak to your protocol, without reading this repo

There are three ways to add it, depending on what you run. Each one needs a single file of ours or a single command, and each has a test-network run you can check. You don't need the rest of the repo. If you own a pool and haven't decided yet, read [ADOPT.md](ADOPT.md) first.

The lock is a contract. The pool's admin is set to it, and it checks prices before it passes a request on to the pool.

**First the limits.** It runs on the test network only. Nobody outside the project has audited it. No pool or app uses it, and nobody has asked us for it.

| You run | You add | Sample that does it | Guide |
|---|---|---|---|
| A pool on Blend's code | Our lock in front of it, one command | Our own test pool, [its record](../deployments/testnet-test-pool.json) | [NEW-POOL](NEW-POOL.md) |
| Your own Soroban contract that lends or pays out by a price | One call before the payment | A sample lending vault, [code](../contracts/fixtures/sample-vault/src/lib.rs), [record](../deployments/testnet-any-app.json) | [ANY-APP](ANY-APP.md) |
| An app or a bot that borrows from a pool with the lock | The lock's address in place of the pool's | [borrow-through-the-door.ts](../examples/borrow-through-the-door.ts) | below |

## 1. A pool on Blend's code: one command

```sh
git clone https://github.com/Dakshhhhh-ops/firebreak && cd firebreak && npm ci --prefix packages/sdk
node scripts/install-lock.ts --pool <pool> --second <price source> --dry-run --owner-delay 86400  # prints every call, sends nothing
node scripts/install-lock.ts --pool <pool> --second <price source> --owner-delay 86400 # sends them, signed by the pool's admin
node scripts/install-lock.ts --pool <pool> --remove                            # takes the lock out again
```

The command creates the lock and its policy engine, sets a price rule and an hourly ceiling for each asset, and makes the lock the pool's admin. Blend's code stays the same. From then on, the pool refuses a borrow, or a collateral withdrawal by an account in debt, unless it comes through the lock with checked prices. Deposits and repayments work as before ([the full table](DOOR.md)). The owner can remove the lock with one call, `give_back` ([what the owner keeps](NEW-POOL.md#what-the-owner-keeps)). [What the command does, call by call](NEW-POOL.md#what-the-command-does).

Some pools already lend and have an admin that can only set the status, as at the two that lend today. Such a pool adds the lock through the [switch](SWITCH.md) instead, and the lock then covers new loans only. We simulated this on real mainnet data, read-only, with nothing sent: [the dry run](MAINNET-DRYRUN.md).

## 2. Your own contract: a sample lending protocol

The [sample vault](../contracts/fixtures/sample-vault/src/lib.rs) is a small lending protocol. It lends one token against another, up to half of the collateral's value. These lines are everything Firebreak adds to it.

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

- `cargo test -p sample-vault` runs its tests: the same loans with and without the check.
- [Rob two sample vaults](https://firebreak-stellar.vercel.app/#/app) in the browser, with no wallet. You take the same loan at a false price from a vault with the check and from one without it.
- [Start your own](ANY-APP.md#start-your-own): deploy your own vault on the test network, with its own copy of the check.

It is a sample and not for real money. It has no interest and no liquidation.

## 3. Your app: borrow through the lock

An app or a bot changes one address. It sends the same Blend request to the lock instead of the pool. [borrow-through-the-door.ts](../examples/borrow-through-the-door.ts) does this with Blend's own toolkit on two equal pools, one with the lock and one without:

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

Reads are simulations, so nothing is signed. The [SDK is on npm](https://www.npmjs.com/package/firebreak-sdk), and its code is in [packages/sdk](../packages/sdk/src). For a web app, see [what Blend's own web app has to change](../examples/blend-ui/README.md) and [our adapter library](../packages/adapter/README.md), which cuts that change to a few lines.

## 4. Sending requests through the lock

Borrowers, front-ends and liquidators send the same Blend `submit` arguments as today, but to the lock's address instead of the pool's. The lock checks the prices and then calls the pool's `submit` with those arguments ([`submit` in the lock](../contracts/firebreak-door/src/lib.rs)). A borrow sent straight to the pool fails with Blend's own error #1224 (`MinCollateralNotMet`), because the lock sets the pool's `min_collateral` to the largest possible number. This file is the whole change, and [through-the-lock.ts](../scripts/through-the-lock.ts) runs it on the test network:

```ts
import { Chain, Keypair, RequestType } from '../packages/sdk/src/index.ts'; // on npm: firebreak-sdk

/** Blend's own `submit` arguments: put collateral in, borrow against it. Nothing here knows about the lock. */
export const blendSubmit = (who: string, collateral: string, pledged: bigint, token: string, borrowed: bigint) => ({
  from: who, spender: who, to: who, requests: [
    { address: collateral, amount: pledged, request_type: RequestType.SupplyCollateral },
    { address: token, amount: borrowed, request_type: RequestType.Borrow },
  ],
});
/** The one change: the same arguments go to the lock's address, not the pool's. The lock answers ['Done'] or ['Refused', asset, why]. */
export const submitThroughTheLock = (chain: Chain, me: Keypair, lock: string, args: ReturnType<typeof blendSubmit>) => chain.invoke(me, lock, 'submit', args);
```

- **A borrower or a bot** changes only the address. One signature covers the lock's call and the pool's call inside it. `Refused` is an answer, not an error: the transaction succeeds and lends nothing, so your code has to read it. Deposits and repayments can still go straight to the pool ([the table](DOOR.md)).
- **A front-end** like Blend's web app sends the same requests to the lock and reads the lock's answer itself, because Blend's parser throws on it. Everything the front-end reads (positions, reserves, prices) stays at the pool. [What Blend's own web app has to change](../examples/blend-ui/README.md).
- **A liquidator** starts an auction at the pool, as before. A fill that repays the debt at once works at either address. A liquidator who takes over the debt (request type 6) sends the fill to the lock. In a real crash, when every second source agrees and the debt is covered at the worst recent prices, the fill passes ([Done](https://stellar.expert/explorer/testnet/tx/464c1dddd8402351c988af5c8223292e7e419521a70ec54558f13d517eeda35f)). At a price that only one source pushed, the lock refuses it and nothing moves ([Refused: Abnormal](https://stellar.expert/explorer/testnet/tx/ee40b6a4e8abe42b5929747e313a377aac7e9ad42f3e54f990f9b8fa765684c7)). [liquidation-pair.ts](../scripts/liquidation-pair.ts) sent both ([record](../deployments/testnet-liquidation-v3.json)).

**For bots and liquidators: a successful transaction can still lend nothing.** The lock answers `Refused` inside a transaction that succeeds. Code that checks only the transaction's status will count a refusal as done. Read the return value, `Done` or `Refused`. The test [`a_fill_is_judged_by_what_it_brings`](../contracts/firebreak-door/src/test/blend.rs) sends a fill signed with a real key, gets `Ok(Refused(.., Abnormal))` back, and checks that nothing moved to the liquidator.

For apps and liquidators, this file reads the answer. It also asks the lock before it sends a fill, so a fill the lock would refuse costs no fee:

```ts
import { Chain, Keypair, RequestType } from '../packages/sdk/src/index.ts'; // on npm: firebreak-sdk

/** Why the lock refused, by the number it returns: `Why` in contracts/firebreak-door/src/lib.rs. */
const WHY = ['', 'NoRule', 'Abnormal', 'CannotJudge', 'NoSecondSource', 'PoolPriceDiffers', 'EngineFailed'];

/** For an app: the lock answers `Done`, or `Refused` with the first asset whose price didn't pass. Refused is no error: nothing moved. */
export const lockAnswer = (value: unknown) =>
  Array.isArray(value) && value[0] === 'Refused' ? { done: false, asset: value[1] as string, why: WHY[Number(value[2])] } : { done: true };

/** For a liquidator who keeps the debt: the same fill as at the pool, sent to the lock. Ask first, send only a fill the lock lets through. */
export async function fillThroughTheLock(chain: Chain, me: Keypair, lock: string, borrower: string, percent: bigint) {
  const who = me.publicKey();
  const args = { from: who, spender: who, to: who, requests: [{ address: borrower, amount: percent, request_type: RequestType.FillUserLiquidationAuction }] };
  const asked = lockAnswer(await chain.view(lock, 'submit', args, who)); // a dry run: nothing is sent, no fee
  return asked.done ? { ...asked, sent: await chain.invoke(me, lock, 'submit', args) } : asked;
}
```

When the lock refuses a fill in a dry run, the dry run records no signature for the pool's call inside it. If you send that fill anyway, it fails on the ledger instead of answering `Refused`. Asking first avoids this. [through-the-lock.test.ts](../scripts/through-the-lock.test.ts) checks that this page quotes the file exactly. It also runs the file's logic against a stand-in chain: a refused fill is never sent, and a passing fill is sent with the same arguments. We have not run it against a real auction, because a crash on the test feeds needs the feeds' owner key.

We ran it on 2026-12-30 with a new wallet from friendbot, against lock v3 and its pool ([record](../deployments/testnet-through-the-lock.json), every transaction saved in [evidence](../deployments/evidence)). The wallet put in 1.5300323 sUSTRY and borrowed 5 test XLM. Through the lock the answer was **Done**, [63cfd28a](https://stellar.expert/explorer/testnet/tx/63cfd28a44c37847557bf5927f5d737f3473425251b15573c7e61ace6a4ecab6). The same request sent straight to the pool was **refused** with `contract #1224`, [f09ac998](https://stellar.expert/explorer/testnet/tx/f09ac9985d00c1183443798c6a3c3eecc758909c57d1dfe548f99ba362c19d0f), with `min_collateral` at 170141183460469231731687303715884105727. The test feeds were 2975 s old, so the run first wrote the fixed test price with `stage(false)`, as [keep-v3-fresh.ts](../scripts/keep-v3-fresh.ts) does. A GitHub run with a new wallet got the same result: Done through the lock and #1224 straight to the pool ([run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52816865625)). To run it again, use `node scripts/through-the-lock.ts`, or start the keep-v3-fresh workflow by hand.

## For liquidator bots

A fill that repays the debt in the same request, and leaves you owing nothing, needs no lock: it works at the pool's address and at the lock's, at any price. Starting an auction stays at the pool. A fill that keeps the debt goes to the lock:

- **The call:** `submit` to the lock's address, with the same `from`, `spender`, `to` and `requests` as at the pool. `fillThroughTheLock` above builds it.
- **The answer:** `Done`, or `Refused` with the asset and the reason. The transaction succeeds either way, so read the return value. Ask with a dry run first and send only a fill that answers `Done`.
- **On testnet:** [Done](https://stellar.expert/explorer/testnet/tx/464c1dddd8402351c988af5c8223292e7e419521a70ec54558f13d517eeda35f) in a real crash, [Refused: Abnormal](https://stellar.expert/explorer/testnet/tx/ee40b6a4e8abe42b5929747e313a377aac7e9ad42f3e54f990f9b8fa765684c7) at a price that only one source pushed ([record](../deployments/testnet-liquidation-v3.json)).

The same in short for a pool's owner: [ADOPT.md](ADOPT.md#for-liquidator-bots).

## Where to ask

Open an [issue](https://github.com/Dakshhhhh-ops/firebreak/issues). All code is MIT.
