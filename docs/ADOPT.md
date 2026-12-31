# Should my pool take the lock? A page for the pool's owner

You own a pool that runs Blend's code, and you want to decide. The lock is a contract that you set as your pool's admin. It checks the prices of each request before it passes the request on to the pool. This page has the steps, the cost, what changes for each person, and how to take the lock out again. Each part links to the page with the detail. If you write the code, read [INTEGRATE.md](INTEGRATE.md) instead: it shows developers three ways to connect.

**First the limits.** Test network only. Nobody outside the project has audited it. 0 outside users, and nobody has asked us for it. We have never sent these calls on the main network. `install-lock.ts` refuses to run on any network but the test network. Don't put other people's money behind it before an audit.

## Who installs this first, and why

A team opening a new pool on Blend's code.

- **The cost is known up front:** about 282 XLM in the first year, and less for a new pool, which needs two contracts, not three ([what it costs](#what-it-costs-in-xlm), [NEW-POOL.md](NEW-POOL.md#what-it-costs)).
- **Blend's code does not change,** so Blend has nothing to approve. The pool runs the same wasm as Blend's published code ([BLEND-HASHES](BLEND-HASHES.md)).
- **The lock goes in when the pool is created,** before any app or bot uses it. So every app starts with the lock's address, and none has to switch later ([NEW-POOL.md](NEW-POOL.md), and the [full-install](../.github/workflows/full-install.yml) workflow, which opens a new pool from our copy of Blend's factory and installs the lock).

A pool that already lends can't take the whole lock: at the two that lend today it checks new loans only ([the pools that lend today](#the-pools-that-lend-today)).

## The steps

```sh
git clone https://github.com/Dakshhhhh-ops/firebreak && cd firebreak && npm ci --prefix packages/sdk
node scripts/install-lock.ts --pool <pool> --second <price source> --dry-run --owner-delay 86400  # reads the pool, prints every call, sends nothing
node scripts/install-lock.ts --pool <pool> --second <price source> --owner-delay 86400 # sends them, signed by the pool's admin
node scripts/install-lock.ts --pool <pool> --remove                            # takes the lock out again: one call
```

1. Run it with `--dry-run` and read every call.
2. Run it without `--dry-run`. The pool's admin signs, and becomes the lock's owner.
3. To take the lock out, run `--remove`.

The default build is lock v3, the current version. `--wasm <file>` installs another build. [What each call does](NEW-POOL.md#what-the-command-does), and [our run on a test pool](NEW-POOL.md#our-run).

## What it costs, in XLM

| | |
|---|---|
| Uploading the code of lock v3 and its policy engine, once | 96.73 XLM: 48.1876906 for the lock ([mainnet dry run, 29 December 2026](../eval/mainnet-dryrun/66250607/results.json)) and 48.5455632 for the engine ([eval/lock-costs.json](../eval/lock-costs.json)). Simulated on real mainnet data, read-only. This is what a dry run asks for, 15% more than the network keeps. `node scripts/mainnet-prepare.ts --source <your account>` asks again at today's prices. All pools share the code, so only the first pool pays. The 90.8 XLM in [eval/lock-bill.md](../eval/lock-bill.md) is from an earlier dry run, for three contracts, with the lock before the worst-price rule |
| Storing it, every year | 276.2 XLM for the code, which all pools share ([lock v3's bill](../eval/lock-bill.md)) |
| Your settings, every year | 2.5 XLM |
| A borrower, for each loan | 0.0019 XLM more |
| Our install on a test pool, code already there | 0.21 test XLM for the 8 transactions |

**10 calls in 8 transactions.** The dry run lists 10 calls. Calls 1 and 2 upload the code. Where the network already has the code, as the test network does, the script skips them and sends 8 transactions. That is why [NEW-POOL.md](NEW-POOL.md#our-run) shows "10 calls" for the dry run and "8 transactions" for the install.

**Lock v3's bill: about 282 XLM ($32) in the first year and 279 XLM in a later one** ([eval/lock-bill.md](../eval/lock-bill.md), for a pool like Fixed v2.1 with three assets and three contracts). The first year includes uploading the code to mainnet, which only the first pool pays for, and creating the contracts. A new pool needs two contracts, not three, so it pays less ([NEW-POOL.md](NEW-POOL.md#what-it-costs)). Fees change with the network's prices. Sources: [NEW-POOL.md, "What it costs"](NEW-POOL.md#what-it-costs), [the mainnet dry run](MAINNET-DRYRUN.md#the-answers).

## What it costs lenders and borrowers

| Who | What it costs |
|---|---|
| Lenders | When every price source lies, what a lie can take in an hour is bounded by the hourly ceiling you set ([which ceiling](NEW-POOL.md#which-ceiling)). A higher ceiling lets more out |
| Borrowers, honest loans | Of 100 real loans that stayed open at the two pools that lend today, the worst-price rule refused 6 of the 94 that the hourly ceiling let through, and the ceiling refused 6 others ([README.md](../README.md), [CLAIMS.md](../CLAIMS.md#real-loans), [REHEARSAL.md](REHEARSAL.md)) |
| Borrowers, honest prices | False refusals at 11 of 88,958 rounds (0.012%) ([MAINNET-REPLAY.md](MAINNET-REPLAY.md)) |
| Borrowers, a late feed | Borrowing pauses 0.19% of the time, longest 35.7 minutes ([MAINNET-REPLAY.md](MAINNET-REPLAY.md), [CLAIMS.md](../CLAIMS.md)) |
| Callers that must change | Apps and liquidator bots: they send loans, and fills that keep the debt, through the lock. Deposits and repayments do not change ([what breaks for each caller](#what-breaks-for-each-caller-and-the-change)) |

All on real mainnet data, read-only.

## What changes for whom

| Who | What changes |
|---|---|
| Depositors | Nothing. Deposits, repayments and withdrawals of deposits that aren't collateral work as before |
| Borrowers | A new loan, or a collateral withdrawal while in debt, goes through the lock and passes only if the prices pass. Repaying everything and leaving works at any price |
| Liquidators | A liquidation that repays the debt in the same request works at any price. A liquidator who takes over the debt must go through the lock. In v3 that liquidation passes in a real crash when every second source agrees, if the debt is covered at the worst recent prices. A false price can still start a liquidation, as at every Blend pool |
| Apps | No app can borrow from your pool until it calls the lock, and that includes Blend's own web app. A loan request can succeed and lend nothing (`Refused`), so apps must read the return value ([how](INTEGRATE.md)). Ask the apps you rely on first |
| Everybody in debt, when someone uses up the ceiling | Anybody can borrow up to the hourly ceiling on purpose, for little more than fees, and so keep other borrowers out for one to two hours. Raising the ceiling with `set_rule` ends it ([DOOR.md](DOOR.md#using-it-up-on-purpose)) |
| Everybody in debt, when the price feed is late | If no price round is younger than 10 minutes, the lock refuses every request that needs a price. On the feed that Fixed v2.1 and BLNT Fixed read, from 2026-02-21 to 2026-12-29, that was 14.18 hours, 0.19% of the time, and the longest gap was 35.7 minutes (`node eval/mainnet-replay/replay.ts`, on real mainnet data, read-only) |
| A liquidator who takes over the debt, with Chainlink as second source | In a real crash that liquidation passes only if every second source is fresh and agrees, and in that check the lock counts a Chainlink source as missing. So with Chainlink the lock refuses the liquidation until the price settles. Liquidations that repay at once, and loans, are not affected ([MORE.md](MORE.md), `all_refs_agree` in [lib.rs](../contracts/firebreak-door/src/lib.rs)) |

Sources: [DOOR.md, the table](DOOR.md#how-it-works), [NEW-POOL.md, "What apps must change"](NEW-POOL.md#what-apps-must-change), [DOOR.md, for an app](DOOR.md#for-an-app).

## What breaks for each caller, and the change

After the install, Blend's own `min_collateral` check refuses every request that leaves a debt and doesn't come through the lock.

| Caller | What fails after the install | The change | The test, in [blend.rs](../contracts/firebreak-door/src/test/blend.rs) |
|---|---|---| --- |
| A script or bot on Blend's toolkit | `submit` to the pool with a loan, or with a collateral withdrawal while in debt | Send the same `submit` arguments to the lock's address, and read `Done` or `Refused` instead of Blend's answer: [two lines and one new case](../examples/borrow-through-the-door.ts) | `at_the_maximum_debt_cannot_grow_and_collateral_cannot_leave` |
| A web app, Blend's own too | The same | Blend's web app needed 120 added lines in five files, or 8 with [our library](../packages/adapter/README.md) ([the change](../examples/blend-ui/README.md)) | none in blend.rs; [20 browser steps on the test network](../examples/blend-ui/README.md#what-happened-on-the-test-network) |
| A contract that borrows | Its `submit` to the pool | Call the lock's `submit` with the same arguments, and handle `Refused`. Our library doesn't help here | `at_the_maximum_debt_cannot_grow_and_collateral_cannot_leave` |
| A flash loan not repaid in the same transaction | `flash_loan` to the pool | The lock's `flash_loan`, with the same arguments | `at_the_maximum_debt_cannot_grow_and_collateral_cannot_leave` |
| A caller of Blend's `submit_with_allowance` | `submit_with_allowance` to the pool, with a loan or with a collateral withdrawal while in debt. The lock closes it as it closes `submit` | The lock's `submit`, as for a loan | `submit_with_allowance_is_closed_too` |
| A liquidator who takes over the debt | Its liquidation sent to the pool | The lock's `submit`, as for a loan | `a_liquidator_who_keeps_the_debt_needs_the_door` |
| Deposits, repayments, a liquidation that repays in the same request, reads of positions | Nothing | None | `at_the_maximum_everything_that_ends_without_debt_works`, `a_liquidator_who_repays_at_once_is_not_held_up` |

## For liquidator bots

| Fill | Where to send it | The lock needed? |
|---|---|---|
| Start an auction | The pool, as today | No |
| Fill and repay the debt in the same request, owing nothing after | The pool or the lock: it works at either address, at any price | No |
| Fill and keep the debt (Blend's request type 6, `FillUserLiquidationAuction`, without repaying) | The lock | Yes. In a real crash it passes when every second source is fresh and agrees, and the debt is covered at the worst recent prices |

The call: `submit` to the lock's address, with the same `from`, `spender`, `to` and `requests` you send to the pool. Then read the return value: `Done`, or `Refused` with the asset and the reason. A refused fill is a transaction that succeeds and moves nothing, so don't count a successful transaction as a fill. Ask first with a dry run, as [INTEGRATE.md](INTEGRATE.md#for-liquidator-bots) shows, and send only a fill that answers `Done`.

On testnet, lock v3: a fill that kept the debt in a real crash, [Done](https://stellar.expert/explorer/testnet/tx/464c1dddd8402351c988af5c8223292e7e419521a70ec54558f13d517eeda35f); the same kind of fill at a price only one source pushed, [Refused: Abnormal](https://stellar.expert/explorer/testnet/tx/ee40b6a4e8abe42b5929747e313a377aac7e9ad42f3e54f990f9b8fa765684c7) ([record](../deployments/testnet-liquidation-v3.json)). Tests in [blend.rs](../contracts/firebreak-door/src/test/blend.rs): `a_liquidator_who_repays_at_once_is_not_held_up`, `a_liquidator_who_keeps_the_debt_needs_the_door`, `a_fill_is_judged_by_what_it_brings`.

## What you keep, and how to take it out

You own the lock and its engine. We hold no key to the lock, the engine or the pool. If one key owns them, which `install-lock.ts` allows only on test pools with `--no-owner-protection-test-only` and a loud warning, then with one signature each and no delay it can run the pool as before through the lock, change the ceiling, change the price rule, and take the lock out. `give_back(to)` hands the pool back and restores its own `min_collateral`. It asks for no price. **So the lock can't protect the pool against your own key.** Give the role to an account with several signers.

**The lock's owner can never change after the install.** The lock sets its owner once, when it is created, and has no call that changes it and no upgrade ([lib.rs](../contracts/firebreak-door/src/lib.rs), `__constructor`). So choose the owner before you install.

On testnet we also ran the owner in two other ways:

- **A 2-of-3 multisig account.** Its own key has weight 0, three signers have weight 1 each, and every threshold is 2 ([record](../deployments/testnet-multisig-owner.json)).
- **An owner delay, version 4** ([contracts/owner-delay](../contracts/owner-delay/src/lib.rs), [record](../deployments/testnet-owner-delay-v4.json)). This contract owns the lock and is the engine's DAO and guardian. With it, freezing is at once; every other change, including any that lifts a freeze, waits the delay. Its admin was a 2-of-3 multisig. [CLAIMS.md](../CLAIMS.md) lists every transaction. [What the owner keeps](NEW-POOL.md#what-the-owner-keeps), [how to take the lock out](NEW-POOL.md#how-to-take-the-lock-out).

**The delay we recommend: at least 24 hours.** Anyone can see a queued change from the moment it is queued. 24 hours is far longer than a watcher or a liquidator needs to react: in our five testnet runs the stop bot's call landed 5 seconds after the price ([INSTALL.md](INSTALL.md#why-would-four-owners-sign-this)). It also leaves time for a freeze to land, and a freeze needs the admin's signers. When Fixed v2.1 was stopped on 3 and 10 Nov 2026, its owners' call with four signatures came 4 h 9 min and 5 h 19 min later ([the data](../packages/census/demand/demand-2026-12-28.md)). This is guidance for the test network. Our own runs used 60 s and 300 s as test values. `install-lock.ts` has no default delay: pass `--owner-delay 86400`. A real run without it is refused; `--no-owner-protection-test-only` allows it on test pools, with a warning.

## Someone using up the hourly ceiling

This is for an owner behind the owner delay.

- **What happens.** Any borrower can borrow up to the hourly ceiling and repay in the same transaction. The lock counts what left the pool, not what came back, so loans are blocked for one to two hours. It costs the blocker little more than fees, and they must come back about once every two clock hours ([DOOR.md](DOOR.md#using-it-up-on-purpose), [JUDGE-MORE.md](JUDGE-MORE.md), test [`a_blocker_pays_almost_nothing_and_the_owner_can_end_it`](../contracts/firebreak-door/src/test/ceiling.rs)).
- **Raising the ceiling ends it, but not at once here.** `set_rule` raises the ceiling. When the delay contract is the owner, that raise waits the delay like every other change.
- **Freezing stops all borrowing at once.** With the delay contract as owner, freezing is at once; every other change, including any that lifts a freeze, waits the delay.
- **How to size the ceiling.** High enough for the pool's honest borrowing in an hour, so that honest loans rarely meet it. Low enough to bound what a lie can take in an hour. The data on honest hourly borrowing at real pools: [NEW-POOL.md, "Which ceiling"](NEW-POOL.md#which-ceiling), [eval/real-loans, "A limit per hour"](../eval/real-loans/README.md#a-limit-per-hour), and [REHEARSAL.md](REHEARSAL.md) (`node eval/real-loans/recompute.ts` counts it again).

## Go or no-go: a checklist for the pool's owner

- [ ] The apps you rely on can call the lock. Until they do, none of them can borrow from your pool, and that includes Blend's own web app ([what breaks for each caller](#what-breaks-for-each-caller-and-the-change), [NEW-POOL.md](NEW-POOL.md#what-apps-must-change)).
- [ ] You can pay about 282 XLM in the first year, the upload included, and 279 XLM in a later one ([what it costs](#what-it-costs-in-xlm)).
- [ ] You know the way out: `give_back(to)`, one call, `--remove` ([NEW-POOL.md](NEW-POOL.md#how-to-take-the-lock-out)).
- [ ] You chose the owner. It can't change after the install. A real install with `install-lock.ts` needs `--owner-delay`; `--no-owner-protection-test-only` lets one key own the lock at once on test pools, with a loud warning. We recommend a multisig as the delay's admin. A multisig account and the owner delay have run on testnet only ([what you keep](#what-you-keep-and-how-to-take-it-out)).
- [ ] You have a second price source for every asset ([which price sources](#which-price-sources)).
- [ ] An audit. Nobody outside the project has done one.

## Which price sources

- The pool keeps its own price source. A Blend pool can never change it.
- For XLM, USDC and EURC we tested RedStone and Chainlink as second sources. Name both, so that loans don't stop when one falls silent. The cost: then one source that agrees is enough, so an attacker can pick the weaker one. For any other asset you have to find a second source yourself.
- All three most likely read the same large exchanges. If they lie together, only the hourly ceiling is left.
- `require_ref` is a real trade-off. On, it refuses fewer honest loans. Off, lenders lose less when both sources lie.

Sources: [SOURCES.md](SOURCES.md), [eval/second-sources](../eval/second-sources/README.md), [NEW-POOL.md, "Which price sources"](NEW-POOL.md#which-price-sources), [which ceiling](NEW-POOL.md#which-ceiling).

## The pools that lend today

At the two pools that lend today, the admin can only set the pool's status. There the lock can't take over the pool on its own. It goes in through the [switch](SWITCH.md) and checks new loans only, so collateral can still leave at a false price. For a pool with three assets that takes 8 calls, and the way out is one call, `give_back`.

On real mainnet data, read-only, simulated, nothing sent: mainnet accepted the hand-over that the switch needs at both pools. At 4 of the 12 other pools we asked, it accepted both install calls that can be simulated. Which pools those are stays private, and we have asked no owner. [The dry run](MAINNET-DRYRUN.md).

## Is a better feed enough?

Maybe. A feed of three sources costs less, and no app has to change. Take it alone if every app must keep working with your pool unchanged. [WHY-NOT-A-FEED.md](WHY-NOT-A-FEED.md).
