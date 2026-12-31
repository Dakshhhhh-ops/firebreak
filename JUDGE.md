# Judge guide

<!-- read:start (scripts/proof-table.ts) -->
**What to read, 6 of the repo's 1229 files:**

1. [README.md](README.md): what it is, how to run it, where it loses
2. [CLAIMS.md](CLAIMS.md): each claim with the link or command that proves it
3. [contracts/firebreak-door/src/lib.rs](contracts/firebreak-door/src/lib.rs): the lock
4. [contracts/owner-delay/src/lib.rs](contracts/owner-delay/src/lib.rs): the contract that makes the owner's changes wait
5. [eval/mainnet-replay/replay.ts](eval/mainnet-replay/replay.ts): the replay on real mainnet prices, read-only
6. [docs/ADOPT.md](docs/ADOPT.md): what a pool's owner does and pays, and what breaks for each caller

The rest: the website (279 files), the evidence (270 files in eval/, and 1576 saved copies of test-network transactions in deployments/evidence/), the other contracts and tools, and 50 GitHub workflows that check it again.
<!-- read:end -->

## Start here

- **What it is:** a lock in front of a Blend pool's loans. When someone fakes a sudden price jump, it refuses the loan, and no money leaves the pool.
- **Check it in three minutes, on the test network:** first [try to steal from the test pool](https://firebreak-stellar.vercel.app/#/rob): the pool without the lock pays, the pool with lock v3 refuses, an honest loan goes through; then on [the proof page](https://firebreak-stellar.vercel.app/#/proof) press "Check all": your browser reads each claim back from the test network; last, in a clone, `node scripts/verify-claims.ts` (Node 22.18+), no install, ends in one line, `N/N PASS`, N being every claim it checks. [What is working now](https://firebreak-stellar.vercel.app/#/status) shows every part's last result and its age.
- **Re-run the whole install yourself:** Actions, [full-install](.github/workflows/full-install.yml), Run workflow (a fork works, fresh test keys only), about four minutes: a new pool from our copy of Blend's factory and code, the lock installed, a loan straight to the pool refused by Blend, one through the lock Done ([a passed run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52940673203)).
- **On real mainnet data, read-only:** `node eval/mainnet-replay/replay.ts`. On real mainnet data, read-only, the lock's loan rule refuses all three loans of the 22 February 2026 attack.
- **Claims and proofs:** [CLAIMS.md](CLAIMS.md), one proving link for each claim. Where it loses: [Limits](README.md#limits).
- **Risk:** by default one owner key can switch the lock off or change its settings at once. On testnet the owner is also run as a [multisig that needs two of three signatures](deployments/testnet-multisig-owner.json) and as [the newest owner delay](deployments/testnet-owner-delay-v4.json), a contract that makes every change but a freeze wait ([Limits](README.md#limits)).
- **Real:** the transactions on the test network, lock v3's deployed file built from this code ([the rebuild](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52482353253)), and the replay, on real mainnet data, read-only.
- **Not real:** the money (test tokens) and the test price sources (both ours). 0 outside users, no audit, one owner key by default.
- **Since the film:** the film shows the earlier lock; lock v3 has the same loan rule. The multisig owner and the owner delay came after it.

**Words used here, in plain terms**

- **Pool:** a Blend lending market: people deposit tokens, others borrow against collateral.
- **Pool admin:** the one account that may change a pool's settings. The lock takes this role.
- **`min_collateral`:** a Blend setting; the lock sets it so high that Blend refuses every loan that does not come through the lock.
- **Lock:** our contract in front of the pool's loans; it lends only when the prices pass its check.
- **Owner-delay:** a contract that owns the lock and makes every change wait, except a freeze.
- **Keeper:** a scheduled job that keeps our test price sources' prices recent.
- **Testnet:** Stellar's test network; its money is pretend.
- **Reflector, RedStone:** price sources on Stellar run by other people; Reflector feeds Blend's pools, RedStone is a second source.
- **Kani:** a tool that proves a piece of code right for every input, not just tested ones.
- **Mutants:** copies of our code with planted bugs; the tests must catch each one.

> **Why a pool owner would install it**
>
> - Since 2020 wrong prices took $582.7 million from 57 lending protocols ([every case](eval/attacks-elsewhere/README.md)).
> - On 22 February 2026 one false price let an attacker borrow $10.87 million from one pool on Stellar ([what happened](docs/DETAILS.md#the-incident-22-feb-2026-utc)).
> - On 27 February 2026 one account paid YieldBlox's lenders back 59,619,554.85 XLM, 982,541.44 USDC and 13,323.03 EURC. The day before, 59,329,560.1 XLM had reached it from an account that stellar.expert's directory calls "SDF Product and Innovation Hot". No pool can count on that ([how February ended](docs/WHO-NEEDS-IT.md#how-february-ended)).
> - The two pools that lend today hold $105,250,645 of deposits at ledger 66250524, on real mainnet data, read-only ([the data](packages/census/dollars/dollars-2026-12-29.json)). The lock fits both, for new loans, at about 282 XLM a year and 8 transactions ([the bill](eval/lock-bill.md)).
> - On real mainnet data, read-only, the lock's loan rule refused an honest price at 11 of 88,958 rounds (0.012%) ([the replay](docs/MAINNET-REPLAY.md)). Blend's code stays as it is.

**What the judges asked for, and where it is**

| Criterion | Where to look |
|---|---|
| Working product (thirty) | [Rob the test pool](https://firebreak-stellar.vercel.app/#/rob) · `node eval/mainnet-replay/replay.ts` · ["Check all"](https://firebreak-stellar.vercel.app/#/proof) · [v3 on a copy of mainnet state, read-only](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52800406920) |
| Innovation (twenty-five) | [The lock's code](contracts/firebreak-door/src/lib.rs#L635-L708) · [The same false price, N times](#the-same-false-price-stored-n-times) · [Kani proofs](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52850641421) · ["Fake the price"](https://firebreak-stellar.vercel.app/#/copy) |
| Market fit (twenty-five) | [Market fit](docs/JUDGE-MORE.md#market-fit) · [Pool deposits](packages/census/dollars/dollars-2026-12-29.json) · [For a pool's owner](docs/ADOPT.md) · [Add it to your protocol](docs/INTEGRATE.md) · [Test your plan](https://firebreak-stellar.vercel.app/#/plan) |
| Code quality (twenty) | [Planted bugs](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52715820198) · [Coverage](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52706071710) · [Byte-for-byte rebuild](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52482353253) · [CLAIMS.md](CLAIMS.md) · `node scripts/proof-table.ts --check` |

## What a pool can do today

| Option | Fits a pool already open? | Needs a bot or a key in time? | February's lie | Where it stops |
|---|---|---|---|---|
| Its own price check | Yes, it is there | No | Paid once the lie was stored twice ([the table](#the-same-false-price-stored-n-times)) | Chosen when the pool opens |
| A feed of two or three sources | Never: a Blend pool keeps its feed | No | Stopped | Follows two sources that lie together, and nothing limits the loss ([the comparison](docs/WHY-NOT-A-FEED.md)) |
| Stop new loans by hand | Yes | A person or a bot with the admin key | Too late: YieldBlox stopped [71 minutes after the last](https://stellar.expert/explorer/public/tx/e351d036a15a91b5de3d5d2f8717a82adfffe171ce147398c1d44a56ee3e4a88) of the attacker's three loans | A race |
| Firebreak | Yes, for new loans | No bot. The owner's key only to install | Its loan rule refused all three loans (the replay) | Beaten by a lie that lasts 95 minutes. Then only the hourly ceiling is left |
| A lender's or app's own check, no owner needed: [check any pool](https://firebreak-stellar.vercel.app/#/), `npx firebreak-check XLM`, [`firebreak-mcp`](https://www.npmjs.com/package/firebreak-mcp) | Yes, today | No | Would have warned (the same rule refused all three loans in the replay) | Warns only, stops nothing |

## Hard questions

**Why would a pool's owner install it?** The cost is known before: for a pool like Fixed v2.1, about 282 XLM a year and 8 transactions; a new pool pays a little less ([the bill](docs/ADOPT.md#what-it-costs-in-xlm)). Blend has nothing to accept, because Blend's code stays as it is. And the lock does not count on somebody paying lenders back afterwards.

**What if the lock is wrong?** On real mainnet data, read-only, it refused an honest price at 11 of 88,958 rounds (0.012%). The bigger cost is a late feed: with no fresh round for 14.18 hours, 0.19% of the time, every request with a price was refused. Liquidators who finish in one request go through at any price. The owner takes the lock out with one call, `give_back`, which asks no price ([how to leave](docs/ADOPT.md#what-you-keep-and-how-to-take-it-out)).

**Is it ready for real money?** No. "No owner has said yes, and it isn't ready for real money. An outside audit comes before that." ([Who needs it](docs/WHO-NEEDS-IT.md))

**Why not just use two or three oracles?** Do, if you open a new pool. A feed that takes the price two of three sources agree on is cheaper, needs no app change, and stops a false loan when one source is wrong. But when two sources are wrong together, it follows them, and nothing limits the loss. The lock's hourly ceiling still does. And a Blend pool can never change its feed, so a pool that is already open can only add the lock. [The comparison](docs/WHY-NOT-A-FEED.md).

**Why refuse withdrawals of collateral while in debt?** Because at a false high price that is a loan in another form: somebody in debt takes out collateral their debt still needs, and the lenders lose the rest. So the lock checks it like a loan. It never gates the exit: deposits, repaying, and leaving without debt work at any price ([the table](docs/DOOR.md#how-it-works)). Behind the switch, this withdrawal stays open ([what it leaves open](docs/SWITCH.md#what-the-switch-leaves-open)).

**What happens to liquidations?** A liquidator who repays and finishes in one request goes through at any price, also while the lock refuses loans. One who keeps the debt goes through the lock. In v3 that passes in a real crash, when every second source agrees, if the debt is covered at the worst recent prices: [passed](https://stellar.expert/explorer/testnet/tx/464c1dddd8402351c988af5c8223292e7e419521a70ec54558f13d517eeda35f) · [refused](https://stellar.expert/explorer/testnet/tx/ee40b6a4e8abe42b5929747e313a377aac7e9ad42f3e54f990f9b8fa765684c7). A false price can still start a liquidation, as at every Blend pool. [More](README.md#liquidations).

**What can the owner do to depositors?** By default, with one signature and no delay: send the pool's own admin calls through the lock, change the ceiling and the price rule, and take the lock out with `give_back`, which hands the pool back at once ([the list](docs/ADOPT.md#what-you-keep-and-how-to-take-it-out)). With [the delay contract](contracts/owner-delay/src/lib.rs) as owner, freezing is at once; every other change, including any that lifts a freeze, waits the delay. We recommend a day or more ([ADOPT](docs/ADOPT.md)); `install-lock.ts` has no default delay.

**Can one borrower block the pool by using up the hourly ceiling?** Yes, for one to two hours, for little more than fees: borrow up to the ceiling and repay in the same transaction. Raising the ceiling with `set_rule` ends it at once; with the delay contract as owner, that raise waits the delay too. Test [`a_blocker_pays_almost_nothing_and_the_owner_can_end_it`](contracts/firebreak-door/src/test/ceiling.rs), and [the attack table](docs/DOOR-ATTACKS.md).

**How does an app know it was refused?** The transaction succeeds and lends nothing; the lock returns `Refused` with the asset and why. Read the return value, not the status ([INTEGRATE](docs/INTEGRATE.md), test `a_fill_is_judged_by_what_it_brings`).

## When something breaks

| What breaks | What the lock does |
|---|---|
| A price is too old | Refuses loans, and collateral taken out while in debt. Deposits, repaying and leaving work at any price |
| No second source answers | Refuses (`NoSecondSource`) |
| One source lies | Refuses ([the table](#the-same-false-price-stored-n-times)) |
| Both sources lie | Refuses, until a lie that lasts 95 minutes. Then only the hourly ceiling is left |
| A real crash | Liquidators who finish in one request go through at any price ([liquidations](README.md#liquidations)) |
| The owner key is lost, or hostile | Lost: nobody can take the pool back. Hostile: `give_back` hands the pool to any address, with no delay, unless the owner is [a contract that makes changes wait](contracts/owner-delay/src/lib.rs). Use a multisig ([Limits](README.md#limits)) |
| A bug in the lock | The owner takes it out with one call. Blend's code was never changed |

## Take it, it is yours

| You are | Start with |
|---|---|
| A pool's owner | [ADOPT.md](docs/ADOPT.md), then `install-lock.ts --dry-run`, which sends nothing |
| Opening the next pool | [NEW-POOL.md](docs/NEW-POOL.md) |
| An app or a wallet | [`firebreak-sdk`](https://www.npmjs.com/package/firebreak-sdk), or `npx firebreak-check XLM` |
| An AI agent | [`firebreak-mcp`](https://www.npmjs.com/package/firebreak-mcp) |
| A price feed's operator | [Shadow watch](https://firebreak-stellar.vercel.app/#/watch): the frozen rule on real mainnet data, read-only |

[MIT](LICENSE). "We have no user and no income, and we name no price" ([what would prove us wrong](docs/FIRST-MARKET.md#what-would-prove-us-wrong)).

<!-- top:start (scripts/proof-table.ts) -->
Every price source lied to two equal test pools in the same second. The pool that only compares its two sources [paid](https://stellar.expert/explorer/testnet/tx/7139586def1cd33dc9b9e6991872ff6e423422fae18d3cbbf07139ba12bc6841); the pool with lock v3, the current version, [refused](https://stellar.expert/explorer/testnet/tx/9fe30926188dca037cbe87bdf2382873708066a37224ad992839eb2ce94ed14e). The lock refuses in one of two ways. A loan not covered at the worst recent price fails, and nothing moves (error #8, as here). A price that jumped, is too old or has no second source that agrees is refused inside a transaction that succeeds, answers `Refused` (`Abnormal`) and lends nothing.
<!-- top:end -->

## More to run

**First, replay the real attack** (Git, Node 22.18 or newer, no key, about a minute):

```sh
git clone https://github.com/Dakshhhhh-ops/firebreak && cd firebreak
node eval/mainnet-replay/replay.ts
```

On real prices from Stellar's main network, read-only: the lock's loan rule refuses all three loans of the 22 February 2026 attack, and since then it refused an honest price at 11 of 88,958 rounds (0.012%). It covers the loan rule, not v3's liquidation change.

**Second, try to steal from it:** open https://firebreak-stellar.vercel.app/#/rob. Pretend money, no wallet. Two equal test pools get your false price: the one without the lock pays, the one with it refuses.

**Third, ask the lock's price check about XLM:**

```sh
npx firebreak-check XLM
```

## If you want more

**No wallet, no install:**

- ["Play it all for me"](https://firebreak-stellar.vercel.app/#/rob/play): the second step, played for you. Both pools still pay an honest loan afterwards.
- [Stellar Lab](https://lab.stellar.org/smart-contracts/contract-explorer?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&smartContracts$explorer$contractId=CCQLTOYU4SFDXSCOEI7EHPMBRAY5NZRIIERUHCLP2JEYQNFUTNCPUE3Z;;) marks lock v3 "Verified Build": the deployed file matches GitHub's signed build of our code. It says nothing about whether the code is right.
- ["Check all"](https://firebreak-stellar.vercel.app/#/proof): your browser asks Stellar whether the transactions behind our claims exist and ended as we say.
- ["Fake the price"](https://firebreak-stellar.vercel.app/#/copy): a copy of a real pool, asked for the same loan with and without the lock, at an assumed price. Two of the four lies get past the lock: every source lying for the whole window, and somebody in debt taking their security out straight at the pool, past the switch (the lock's version for open pools), which checks new loans only. v3 changes liquidations, and adds a strict mode that is off by default, not how loans are judged, so it stays two of the four.

**Run more, on Windows Git Bash:**

```sh
npm ci --prefix packages/sdk
node scripts/worst-price-log.ts check story   # the paid and the refused request, read from the network again
bash scripts/verify.sh                         # every recorded transaction against the network
node scripts/verify-claims.ts                  # every transaction and contract on these pages and in CLAIMS.md, read again from the network, no install
node scripts/proof-table.ts --check            # every number on these pages against its source
gh attestation verify deployments/wasm/firebreak_door_v3.wasm --repo Dakshhhhh-ops/firebreak   # GitHub's signature: who built the lock's file, from which commit
```

**Coverage:** the contract tests reach 98.6% of lock v3's lines and 97.7% of its regions, and CI fails under 96.6% ([the run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52706071710); every contract in [CLAIMS.md](CLAIMS.md#the-lock)).

**Proofs** ([kani.yml](.github/workflows/kani.yml), Kani on the lock's checks around the frozen math; bounds in [crates/firebreak-proofs](crates/firebreak-proofs/README.md#the-lock)). All proven [on main](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52850641421), after two earlier runs there were stopped before the covered proof finished, likely out of memory; this run had more swap:

- `the_range_is_the_lowest_and_highest_price`: the worst prices are the lowest and the highest real price of the rounds the policy judges. Not proven: more rounds than a feed returns.
- `covered_at_the_worst_prices_means_covered_at_any`: covered at the worst prices means covered at every mix of prices inside the ranges. Not proven: more than two assets, and exact products of Blend's amounts and prices, which the proof replaces by their rules (sign, growth).
- `two_clock_hours_never_pass_more_than_the_cap`: no sixty minutes let more than the ceiling out, as the lock counts it. Not proven: turning Blend's shares into tokens.
- `sixty_minutes_touch_two_clock_hours_at_most`: any sixty minutes fall in at most two of the lock's clock hours, which the proof above needs.
- `the_door_is_closed_after_every_request`: `forward()` leaves `min_collateral` at `CLOSED` whenever it ends well. Not proven: the pool, engine and feeds themselves, which may answer anything here.

**Read:** [Limits](README.md#limits), where it loses · [Liquidations](README.md#liquidations) · [More for judges](docs/JUDGE-MORE.md): the four criteria, claims to check, market fit · [Price sources](docs/SOURCES.md): independence, what fails, false alarms, EURC · [Add it to your protocol](docs/INTEGRATE.md): a Blend pool, your own contract or your app, without reading the repo · [For a pool's owner](docs/ADOPT.md): steps, cost, what changes, how to leave

## The same false price, stored N times

The February lie, 100 times the price, stored again in every round. When a loan that only the lie covers is first paid:

| Setup | Paid at |
|---|---|
| The YieldBlox pool's setup: Blend's checks alone, with its price adapter's 10% check | N=2 |
| Lock v3, both sources lying | N=20, 95 minutes after the first |
| Lock v3, one honest source | Never: refused at every N up to 60 |

The slowest way up: two lying sources that the jump check never refuses need about 54 hours to walk the price up to 100 times, and the hourly ceiling caps each of those hours. Tests in [the replay](crates/replay-lab/src/lib.rs) and [worst.rs](contracts/firebreak-door/src/test/worst.rs), numbers in [CLAIMS](CLAIMS.md#the-worst-price-rule).
