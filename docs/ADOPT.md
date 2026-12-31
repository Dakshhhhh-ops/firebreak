# Should my pool take the lock? A page for the pool's owner

You own a pool on Blend's code and want to decide. This page has the steps, the cost, what changes for each person, and how to leave. Each part links to the page with the detail. If you write the code, read [INTEGRATE.md](INTEGRATE.md) instead: three ways in, for developers.

**First the limits.** Test network only. Nobody outside the project has audited it. 0 outside users, and nobody has asked us for it. We have never sent these calls on the main network. `install-lock.ts` refuses any network but the test network. Don't put other people's money behind it before an audit.

## The steps

```sh
git clone https://github.com/Dakshhhhh-ops/firebreak && cd firebreak && npm ci --prefix packages/sdk
node scripts/install-lock.ts --pool <pool> --second <price source> --dry-run   # reads the pool, prints the 10 calls, sends nothing
node scripts/install-lock.ts --pool <pool> --second <price source>             # sends them, signed by the pool's admin
node scripts/install-lock.ts --pool <pool> --remove                            # takes the lock out again: one call
```

1. Run it with `--dry-run` and read every call.
2. Run it without. The pool's admin signs; it becomes the lock's owner.
3. To leave, run `--remove`.

The default build is lock v3, the current version; `--wasm <file>` puts in another build. [What each call does](NEW-POOL.md#what-the-command-does), and [our run on a test pool](NEW-POOL.md#our-run).

## What it costs, in XLM

| | |
|---|---|
| Uploading the code of both contracts, once | 76 XLM by our earlier estimate; 96.73 XLM simulated on mainnet on 31 December 2026 (`node scripts/mainnet-prepare.ts --source <your account>` prints it for today). All pools share the code, so only the first one pays. Have 110 XLM ready |
| Uploading lock v3's code alone, as mainnet quoted it earlier | 48.19 XLM |
| Storing it, every year | 230 XLM |
| Your settings, every year | 2.5 XLM |
| A borrower, for each loan | 0.0019 XLM more |
| Our install on a test pool, code already there | 0.21 test XLM for the 8 transactions |

About 235 XLM ($27) in the first year and 233 in a later one, for a new pool. A pool like Fixed v2.1, with three assets, pays about 282 in the first year ([the bill](WHO-NEEDS-IT.md)). Fees change with the network's prices. Sources: [NEW-POOL.md, "What it costs"](NEW-POOL.md#what-it-costs), [the mainnet dry run](MAINNET-DRYRUN.md#the-answers). A pool that is already open pays more, because it needs a third contract: [the bill](../eval/lock-bill.md).

## What changes for whom

| Who | What changes |
|---|---|
| Depositors | Nothing. Deposits, repayments and withdrawing a deposit that isn't collateral work as before |
| Borrowers | A loan, or taking collateral out while in debt, goes through the lock and passes only if the prices pass. Repaying everything and leaving work at any price |
| Liquidators | A fill that repays in the same request works at any price. One that keeps the debt goes through the lock, and in v3 passes in a real crash when every second source agrees, if the debt is covered at the worst recent prices. A false price can still start a liquidation, as at every Blend pool |
| Apps | No app can lend from your pool until it calls the lock, also not Blend's own page. A loan can succeed and lend nothing (`Refused`). Ask the apps you count on first |

Sources: [DOOR.md, the table](DOOR.md#how-it-works), [NEW-POOL.md, "What apps must change"](NEW-POOL.md#what-apps-must-change), [DOOR.md, for an app](DOOR.md#for-an-app).

## What breaks for each caller, and the change

After the install Blend refuses, by its own `min_collateral` check, every request that leaves a debt and doesn't come through the lock.

| Caller | What fails after the install | The change |
|---|---|---|
| A script or bot on Blend's toolkit | `submit` to the pool with a loan, or with collateral out while in debt | The same `submit` arguments to the lock's address, and read `Done` or `Refused` instead of Blend's answer: [two lines and one new case](../examples/borrow-through-the-door.ts) |
| A web app, Blend's own page too | The same | Blend's web app took 120 added lines in five files, 8 with [our library](../packages/adapter/README.md) ([the change](../examples/blend-ui/README.md)) |
| A contract that borrows | Its `submit` to the pool | Call the lock's `submit` with the same arguments, and handle `Refused`. Our library doesn't help here |
| A flash loan not repaid in the same transaction | `flash_loan` to the pool | The lock's `flash_loan`, same arguments |
| A liquidator that keeps the debt | Its fill to the pool | The lock's `submit`, as for a loan |
| Deposits, repayments, a fill that repays in the same request, reads of positions | Nothing | None |

## What you keep, and how to take it out

You own the lock and its engine. We hold no key to the lock, the engine or the pool. With one signature each, and no delay, you can run the pool as before through the lock, change the ceiling, change the price rule, and take the lock out: `give_back(to)` hands the pool back and puts its own `min_collateral` back. It asks no price. **So your key is what the lock can't protect against.** Give the role to an account with several signers. [What the owner keeps](NEW-POOL.md#what-the-owner-keeps), [how to take the lock out](NEW-POOL.md#how-to-take-the-lock-out).

## Which price sources

- The pool's own price stays. A Blend pool keeps its source for good.
- For XLM, USDC and EURC we tested RedStone and Chainlink as second sources. Name both, so that one that falls silent doesn't stop loans. The cost: one that agrees is then enough, so a cheat can choose the weaker one. For any other asset you have to find a second one yourself.
- All three most likely read the same large exchanges. If they lie together, only the hourly ceiling is left.
- `require_ref` is a real choice: on refuses fewer honest loans, off costs lenders less when both sources lie.

Sources: [SOURCES.md](SOURCES.md), [eval/second-sources](../eval/second-sources/README.md), [NEW-POOL.md, "Which price sources"](NEW-POOL.md#which-price-sources), [which ceiling](NEW-POOL.md#which-ceiling).

## The pools that lend today

At the two pools that lend today, the admin can only set the status. There the lock can't go in by itself. It goes in through the [switch](SWITCH.md), for new loans only: collateral can still leave at a false price. For a pool with three assets that makes 8 calls, and the way out is one, `give_back`.

On real mainnet data, read-only, simulated, nothing sent: mainnet accepted the hand-over that the switch needs at both. At 4 of the 12 other pools we asked, it accepted both install calls that can be simulated. Which pools stays private, and no owner has been asked. [The dry run](MAINNET-DRYRUN.md).

## Is a better feed enough?

Maybe. A feed of three sources costs less and no app has to change. Take it alone if every app must work with your pool unchanged. [WHY-NOT-A-FEED.md](WHY-NOT-A-FEED.md).
