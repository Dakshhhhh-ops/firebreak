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
| Uploading the code of lock v3 and its policy engine, once | 96.73 XLM: 48.1876906 for the lock ([mainnet dry run, 29 December 2026](../eval/mainnet-dryrun/66250607/results.json)) and 48.5455632 for the engine ([eval/lock-costs.json](../eval/lock-costs.json)). Simulated on real mainnet data, read-only; this is what a dry run asks, 15% more than the network keeps. `node scripts/mainnet-prepare.ts --source <your account>` asks again for today. All pools share the code, so only the first one pays; the 90.8 XLM in [eval/lock-bill.md](../eval/lock-bill.md) is an earlier dry run, for three contracts, with the lock before the worst-price rule |
| Storing it, every year | 276.2 XLM for the code, which all pools share ([lock v3's bill](../eval/lock-bill.md)) |
| Your settings, every year | 2.5 XLM |
| A borrower, for each loan | 0.0019 XLM more |
| Our install on a test pool, code already there | 0.21 test XLM for the 8 transactions |

**10 calls in 8 transactions.** The dry run lists 10 calls. Calls 1 and 2 upload the code. Where the network has it already, as the test network does, they are skipped, so the install sends 8 transactions. That is why [NEW-POOL.md](NEW-POOL.md#our-run) shows "10 calls" for the dry run and "8 transactions" for the install.

**Lock v3's bill: about 282 XLM ($32) in the first year and 279 XLM in a later one** ([eval/lock-bill.md](../eval/lock-bill.md), a pool like Fixed v2.1 with three assets and three contracts). The first year includes putting the code on mainnet, which only the first pool pays, and creating the contracts. A new pool needs two contracts and not three, so it pays less ([NEW-POOL.md](NEW-POOL.md#what-it-costs)). Fees change with the network's prices. Sources: [NEW-POOL.md, "What it costs"](NEW-POOL.md#what-it-costs), [the mainnet dry run](MAINNET-DRYRUN.md#the-answers).

## What changes for whom

| Who | What changes |
|---|---|
| Depositors | Nothing. Deposits, repayments and withdrawing a deposit that isn't collateral work as before |
| Borrowers | A loan, or taking collateral out while in debt, goes through the lock and passes only if the prices pass. Repaying everything and leaving work at any price |
| Liquidators | A fill that repays in the same request works at any price. One that keeps the debt goes through the lock, and in v3 passes in a real crash when every second source agrees, if the debt is covered at the worst recent prices. A false price can still start a liquidation, as at every Blend pool |
| Apps | No app can lend from your pool until it calls the lock, also not Blend's own page. A loan can succeed and lend nothing (`Refused`): apps must read the return value ([how](INTEGRATE.md)). Ask the apps you count on first |
| Everybody in debt, when someone uses up the ceiling | Anybody can borrow up to the hourly ceiling on purpose, for little more than fees, and so keep other borrowers out for one to two hours. Raising the ceiling with `set_rule` ends it ([DOOR.md](DOOR.md#using-it-up-on-purpose)) |
| Everybody in debt, when the price feed is late | With no round younger than 10 minutes, every request with a price is refused. On the feed that Fixed v2.1 and BLNT Fixed read, from 2026-02-21 to 2026-12-29, that was 14.18 hours, 0.19% of the time, longest 35.7 minutes (`node eval/mainnet-replay/replay.ts`, on real mainnet data, read-only) |
| A liquidator who keeps the debt, with Chainlink as second source | In a real crash that fill passes only if every second source is fresh and agrees, and the lock counts a Chainlink source as missing there. So with Chainlink the fill is refused until the price settles. Fills that repay at once, and loans, are not affected ([MORE.md](MORE.md), `all_refs_agree` in [lib.rs](../contracts/firebreak-door/src/lib.rs)) |

Sources: [DOOR.md, the table](DOOR.md#how-it-works), [NEW-POOL.md, "What apps must change"](NEW-POOL.md#what-apps-must-change), [DOOR.md, for an app](DOOR.md#for-an-app).

## What breaks for each caller, and the change

After the install Blend refuses, by its own `min_collateral` check, every request that leaves a debt and doesn't come through the lock.

| Caller | What fails after the install | The change | The test, in [blend.rs](../contracts/firebreak-door/src/test/blend.rs) |
|---|---|---| --- |
| A script or bot on Blend's toolkit | `submit` to the pool with a loan, or with collateral out while in debt | The same `submit` arguments to the lock's address, and read `Done` or `Refused` instead of Blend's answer: [two lines and one new case](../examples/borrow-through-the-door.ts) | `at_the_maximum_debt_cannot_grow_and_collateral_cannot_leave` |
| A web app, Blend's own page too | The same | Blend's web app took 120 added lines in five files, 8 with [our library](../packages/adapter/README.md) ([the change](../examples/blend-ui/README.md)) | none in blend.rs; [20 browser steps on the test network](../examples/blend-ui/README.md#what-happened-on-the-test-network) |
| A contract that borrows | Its `submit` to the pool | Call the lock's `submit` with the same arguments, and handle `Refused`. Our library doesn't help here | `at_the_maximum_debt_cannot_grow_and_collateral_cannot_leave` |
| A flash loan not repaid in the same transaction | `flash_loan` to the pool | The lock's `flash_loan`, same arguments | `at_the_maximum_debt_cannot_grow_and_collateral_cannot_leave` |
| A caller of Blend's `submit_with_allowance` | `submit_with_allowance` to the pool, with a loan or with collateral out while in debt. The lock closes it like `submit` | The lock's `submit`, as for a loan | `submit_with_allowance_is_closed_too` |
| A liquidator that keeps the debt | Its fill to the pool | The lock's `submit`, as for a loan | `a_liquidator_who_keeps_the_debt_needs_the_door` |
| Deposits, repayments, a fill that repays in the same request, reads of positions | Nothing | None | `at_the_maximum_everything_that_ends_without_debt_works`, `a_liquidator_who_repays_at_once_is_not_held_up` |

## What you keep, and how to take it out

You own the lock and its engine. We hold no key to the lock, the engine or the pool. By default, with one signature each, and no delay, you can run the pool as before through the lock, change the ceiling, change the price rule, and take the lock out: `give_back(to)` hands the pool back and puts its own `min_collateral` back. It asks no price. **So your key is what the lock can't protect against.** Give the role to an account with several signers.

**The lock's owner can never change after the install.** The lock sets it once, when it is made, and has no call that changes it and no upgrade ([lib.rs](../contracts/firebreak-door/src/lib.rs), `__constructor`). So choose the owner before you install.

On testnet we ran the owner two other ways too:

- **A 2-of-3 multisig account.** Its own key has weight 0, three signers have weight 1 each, and every threshold is 2 ([record](../deployments/testnet-multisig-owner.json)).
- **An owner delay, version 4** ([contracts/owner-delay](../contracts/owner-delay/src/lib.rs), [record](../deployments/testnet-owner-delay-v4.json)). It owns the lock and is the engine's DAO and guardian. Every change but a freeze waits the delay; a freeze runs at once. Its admin was a 2-of-3 multisig. [CLAIMS.md](../CLAIMS.md) lists every transaction. [What the owner keeps](NEW-POOL.md#what-the-owner-keeps), [how to take the lock out](NEW-POOL.md#how-to-take-the-lock-out).

**The delay we recommend: at least 24 hours.** A queued change is public from the moment it is queued. 24 hours is far longer than a watcher or a liquidator needs to react: in our five testnet runs the stop bot's call landed 5 seconds after the price ([INSTALL.md](INSTALL.md#why-would-four-owners-sign-this)). It also leaves time for a freeze to land, and a freeze needs the admin's signers: when Fixed v2.1 was stopped on 3 and 10 Nov 2026, its owners' call with four signatures came 4 h 9 min and 5 h 19 min later ([the data](../packages/census/demand/demand-2026-12-28.md)). This is guidance for the test network. Our own runs used 60 s and 300 s, as test values. `install-lock.ts` has no default delay: pass `--owner-delay 86400`.

## Go or no-go: a checklist for the pool's owner

- [ ] The apps you count on can call the lock. Until they do, none of them can lend from your pool, also not Blend's own page ([what breaks for each caller](#what-breaks-for-each-caller-and-the-change), [NEW-POOL.md](NEW-POOL.md#what-apps-must-change)).
- [ ] You can pay about 282 XLM in the first year, the upload included, and 279 XLM in a later one ([what it costs](#what-it-costs-in-xlm)).
- [ ] You know the way out: `give_back(to)`, one call, `--remove` ([NEW-POOL.md](NEW-POOL.md#how-to-take-the-lock-out)).
- [ ] You chose the owner. By default it is one key, with no delay, and it can't change after the install. A multisig account and the owner delay have run on testnet only ([what you keep](#what-you-keep-and-how-to-take-it-out)).
- [ ] You have a second price source for every asset ([which price sources](#which-price-sources)).
- [ ] An audit. Nobody outside the project has done one.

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
