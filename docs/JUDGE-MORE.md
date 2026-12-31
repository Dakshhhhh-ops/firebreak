# More for judges

The short guide is [JUDGE.md](../JUDGE.md). This page holds the rest of what used to be there. Nothing was cut.

## The proof: a full lie

<!-- pair:start (scripts/proof-table.ts) -->
On 29 December 2026, 09:08:06 UTC, two equal test pools got the same request in the same second: 612.49 XLM ($98.57) for collateral worth $1.62. Both price sources, which are ours, said $106.74 for a token worth $1.057.

- **The pool that only compares its two sources [paid](https://stellar.expert/explorer/testnet/tx/7139586def1cd33dc9b9e6991872ff6e423422fae18d3cbbf07139ba12bc6841),** because the two sources agreed.
- **The pool with our lock [refused](https://stellar.expert/explorer/testnet/tx/9fe30926188dca037cbe87bdf2382873708066a37224ad992839eb2ce94ed14e):** the transaction fails with error 8 (NotCovered), so nothing moves.
- **A borrower in debt asked both to take collateral out at that price.** The first [let it out](https://stellar.expert/explorer/testnet/tx/49ba4025ae22b6bf579c551d4b2f003fe24e7c7c8498a39ee01f8d7ba786b48c), our lock [refused](https://stellar.expert/explorer/testnet/tx/4ed6cde84ff29778e0023d894e13233be8bacd0564db2cb1b027994de58d3f5d). A failed transaction here is the lock refusing (error #8); nothing moved.

20 seconds later, while the lie went on, the refused person [got an honest loan](https://stellar.expert/explorer/testnet/tx/d9b01e8e4b458413632dd34587be04a49b7e831e9ea00ec4619e8a3b1bb5ada6) of 5 XLM from the same lock. Both locks want at least 18 of the 19 earlier prices.

In our test, with a complete price history, the lock held until every price had been false for 95 minutes. It can give way sooner when a price has been missing for long, or right after a real, hard price move.
With every price in the window false, the lock [paid](https://stellar.expert/explorer/testnet/tx/80aeaca816d2f586fcab50236c59a315d83f8a648f7f0c24bf8e7559e8c90f30) too, and then the ceiling [refused](https://stellar.expert/explorer/testnet/tx/4a4a37f0bac38c6446caf59679c37cd1bfdd8b43c1e2dfc424659e2cd3938b9e) a second wallet.
<!-- pair:end -->

## Three minutes, three presses

No wallet, no install. [Run it yourself](https://firebreak-stellar.vercel.app/#/run) has the same in 4 steps, about 2 minutes of waiting.

| | Press | What you see | What it proves | Time | You need |
|---|---|---|---|---|---|
| 1 | ["Play it all for me"](https://firebreak-stellar.vercel.app/#/rob/play) | Two test pools. Every price source suddenly lies: the pool without a lock pays, ours refuses, both pay an honest loan. Then the sources have lied all along, and ours pays, too | The lock stops a sudden lie inside the loan, and honest people still borrow. A lie that lasts beats it | The answer in about eleven seconds, all of it in about twenty, at most a minute and a half | Nothing |
| 2 | ["Check all"](https://firebreak-stellar.vercel.app/#/proof) | "0 failed". Your browser asks Stellar | The transactions behind our claims exist, and ended as we say | About 55 seconds | Nothing |
| 3 | ["Fake the price"](https://firebreak-stellar.vercel.app/#/copy) | A copy of a real pool, asked for the same loan with and without our lock. Two of the four lies get past the lock: every source lying for the whole window, and somebody in debt taking their security out straight at the pool, past the switch, which checks new loans only. v3 changes liquidations, and adds a strict mode that is off by default, not how loans are judged, so it stays two of the four | What it would do there. The false price is assumed, and the pool's team had no part in it | About 5 seconds | Nothing |

The test pools are shared, so a page may wait. If it stops, press again.

## How the lock works

It uses the pool's own minimum-collateral setting to open and close it. While that minimum is out of reach, the pool refuses every loan. The lock lowers it for one loan at a time, after two checks:

1. Do two price sources agree?
2. Would the collateral cover the loan at the worst of the feed's last 20 prices?

Blend's code stays as it is. The lock can't freeze a pool in a crash: repaying goes on at any price, and so do liquidators who fill and repay in one request. Liquidators who keep the debt get through when every second source agrees with the new price, and the debt must still be covered at the worst recent prices ([liquidations](MORE.md#liquidations)).

## Market fit

**For whoever writes a contract that pays out by a price.** [116 awake contracts](WHO-READS-PRICES.md) rely on a price feed, 89 on one company's (28 December 2026). None asked us. [Look at a price](https://firebreak-stellar.vercel.app/#/price), or [rob two sample vaults](https://firebreak-stellar.vercel.app/#/app) that differ by one line of code.

On [a copy of the main network's real feeds](ANY-APP.md#on-a-copy-of-the-real-feeds), our sample vault with the check lent at the real XLM prices and refused when one source was false. When both had lied long enough, it paid too much. With EURC it refuses everybody.

The team about to open a pool on Blend's code is the example we built out furthest. The whole lock fits there, and its first step works today: [test your plan](https://firebreak-stellar.vercel.app/#/plan).

- **We found on 28 December 2026:** 10 of the 15 opened pools were open [within 90 minutes](../packages/census/demand/demand-2026-12-28.md) of being created, on Blend's code or a copy of it. 21 of 42 awake lending pools with a price feed [rely on one company's](WHO-READS-PRICES.md). That alone doesn't make a pool weak.
- **How often:** Since 2020 wrong prices took [$582.7 million from 57 lending protocols](../eval/attacks-elsewhere/README.md).
- **Why now:** a Blend pool keeps its price source for good, so you choose before opening. The [four pools that opened in 2026](WHO-NEEDS-IT.md#which-lock-fits-which-pool) on code that the whole lock fits hold $107.6 million, $107.0 million of it in one.
- **Others say it too,** though not about us: [Stellar's foundation and BLNT's draft guide](FIRST-MARKET.md#the-need).
- **What a loan costs more:** [about 0.02 US cents more](../eval/lock-bill.md), measured on the test network.

**Why not just a better price feed?** [Our answer](WHY-NOT-A-FEED.md), and the [memory feed](MORE.md#the-memory-feed) we built to try it.

[A look](https://firebreak-stellar.vercel.app/#/check) at an open pool · [Who pays, and why not wait for an audit](FIRST-MARKET.md#hard-questions)

## Claims to check

You need Git and Node 22.18 or newer, on Windows also Git Bash.

```sh
git clone https://github.com/Dakshhhhh-ops/firebreak && cd firebreak
npm ci --prefix packages/sdk
```

| Claim | Measured result | Check it yourself |
|---|---|---|
| The lock refuses the full lie | The two requests above, read from the network again | `node scripts/worst-price-log.ts check story` |
| It goes on refusing it | ![Attacks with every price source false that the lock has paid so far](https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/worst-price-log/badge.svg) | `node scripts/worst-price-log.ts check` |
| It costs honest people something | Of 100 real loans it refuses 12: six by a ceiling of 5%, six by the second check. That check refused 6.4% of what it saw, and our target was 5% | `node eval/worst-price/worst-price.ts` |
| Our tests notice mistakes | We planted 94 in the lock before v3 by hand, in its worst-price rule, and they caught all 94 | [The list](../scripts/mutants/worst-price.ts), [the run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52287590101) |
| Our records match the network | 1737 ok, 0 failed | `bash scripts/verify.sh` |

[More commands](VERIFICATION.md#more-commands)

## Where it loses

- It is beaten by a lie that lasts 95 minutes, and by two price sources that lie together from the start. Test network only, unaudited, nobody outside uses it.
- One lie beats the lock on [the steal page](https://firebreak-stellar.vercel.app/#/rob), with pretend money and no wallet. Or [watch it play](https://firebreak-stellar.vercel.app/#/rob/play).
- On [a copy of a real pool](https://firebreak-stellar.vercel.app/#/copy), without its team and at an assumed price: two of the four lies get past the lock: every source lying for the whole window, and somebody in debt taking their security out straight at the pool, past the switch, which checks new loans only. v3 changes liquidations, and adds a strict mode that is off by default, not how loans are judged, so it stays two of the four.
- The lock takes the pool's admin role: [what it can do with it, and what it can't](DOOR.md#handing-it-the-admin-role).
- When the false price filled the feed's whole history, the lock [paid too](https://stellar.expert/explorer/testnet/tx/434620f3166db46c70635432839d88005c714161e9f06f06ff9c461a9dff55d3). We wrote those rounds seconds apart. That lock wanted at least 9 earlier prices, today it wants 18. Then only the hourly ceiling is left.
- Whoever controls the first source can fake its history. Then, if the second agrees, the lock pays at once.
- Through the switch, at a pool built like the two that lend today, somebody in debt [took collateral out](https://stellar.expert/explorer/testnet/tx/22afc3a18155221133a864e61d705b907412e2a27cdd862a523af6aab3554588) at a false price. The lock on its own checks such withdrawals.
- One owner key can switch all protection off with `give_back`, with no delay ([Limits](../README.md#limits)).

[What gets through](https://firebreak-stellar.vercel.app/#/limits) · [What the lock can't do](../README.md#limits) · [Every way we know to beat it](HOW-TO-BEAT-FIREBREAK.md)

## The four criteria

| | Where to look | Check it | What is missing |
|---|---|---|---|
| **Working product** | The full lie, paid by one pool and refused by the other in the same second. A copy of Blend's own web app [borrows through the lock](../packages/adapter/README.md) | `bash scripts/try-worst-price.sh` | It runs on the test network only, and nobody has audited it |
| **Innovation** | [The lock](DOOR.md#how-it-works) gives a running pool a check, though it has [no place for one](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/submit.rs). [The look back](WORST-PRICE.md) at the feed's last 20 prices happens inside the loan. In [this refused loan](https://stellar.expert/explorer/testnet/tx/9fd322c7c6a81a630dfb8b6a34ad2e586e2efb334a7118d40993a1914d5e491e), at the earlier lock, which has the same rule for loans, Blend's pool had already sent 612.49 XLM. Then our lock looked at the lowest of the last 20 prices, and the whole transaction was undone. | [The lock's code](../contracts/firebreak-door/src/lib.rs) | A full lie that lasts gets through |
| **Market fit** | [Below](#market-fit), and [pool by pool](WHO-NEEDS-IT.md) | [Check a price](https://firebreak-stellar.vercel.app/#/price), [test a plan](https://firebreak-stellar.vercel.app/#/plan) | Users: nobody outside. At the two pools that lend today it checks new loans only |
| **Code quality** | [Tests](../contracts/firebreak-door/src/test) on Blend's own pool code. GitHub [builds and signs the contracts](OUTSIDE-CHECKS.md#check-that-the-contracts-were-built-from-this-code) | `bash scripts/verify.sh` | An audit. [Open risks](../SECURITY.md) |

## What others do

Venus on BNB Chain and Inverse's FiRM have rules like our second check, built into their own code.

New here, as far as we found: at a Blend pool, each new loan is checked against the lowest and highest of the feed's last 20 prices, inside the loan, with no change to the pool's code.

[Every claim with its source](../CLAIMS.md)

## From the judge guide

These parts were in [JUDGE.md](../JUDGE.md), word for word, before it was cut to one page.

### Start here

- **What it is:** a lock in front of a Blend pool's loans. When someone fakes a sudden price jump, it refuses the loan, and no money leaves the pool.
- **Check it in three minutes, on the test network:** first [try to steal from the test pool](https://firebreak-stellar.vercel.app/#/rob): the pool without the lock pays, the pool with lock v3 refuses, an honest loan goes through; then on [the proof page](https://firebreak-stellar.vercel.app/#/proof) press "Check all": your browser reads each claim back from the test network; last, in a clone, `node scripts/verify-claims.ts` (Node 22.18+), no install, ends in one line, `N/N PASS`, N being every claim it checks. [What is working now](https://firebreak-stellar.vercel.app/#/status) shows every part's last result and its age.
- **Re-run the whole install yourself:** Actions, [full-install](../.github/workflows/full-install.yml), Run workflow (a fork works, fresh test keys only), about four minutes: a new pool from our copy of Blend's factory and code, the lock installed, a loan straight to the pool refused by Blend, one through the lock Done ([a passed run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52940673203)).
- **On real mainnet data, read-only:** `node eval/mainnet-replay/replay.ts`. On real mainnet data, read-only, the lock's loan rule refuses all three loans of the 22 February 2026 attack.
- **Claims and proofs:** [CLAIMS.md](../CLAIMS.md), one proving link for each claim. Where it loses: [Limits](../README.md#limits).
- **Risk:** by default one owner key can switch the lock off or change its settings at once. On testnet the owner is also run as a [multisig that needs two of three signatures](../deployments/testnet-multisig-owner.json) and as [the newest owner delay](../deployments/testnet-owner-delay-v4.json), a contract that makes every change but a freeze wait ([Limits](../README.md#limits)).
- **Real:** the transactions on the test network, lock v3's deployed file built from this code ([the rebuild](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52482353253)), and the replay, on real mainnet data, read-only.
- **Not real:** the money (test tokens) and the test price sources (both ours). 0 outside users, no audit, one owner key by default.


> **Why a pool owner would install it**
>
> - Since 2020 wrong prices took $582.7 million from 57 lending protocols ([every case](../eval/attacks-elsewhere/README.md)).
> - On 22 February 2026 one false price let an attacker borrow $10.87 million from one pool on Stellar ([what happened](DETAILS.md#the-incident-22-feb-2026-utc)).
> - On 27 February 2026 one account paid YieldBlox's lenders back 59,619,554.85 XLM, 982,541.44 USDC and 13,323.03 EURC. The day before, 59,329,560.1 XLM had reached it from an account that stellar.expert's directory calls "SDF Product and Innovation Hot". No pool can count on that ([how February ended](WHO-NEEDS-IT.md#how-february-ended)).
> - The two pools that lend today hold $105,250,645 of deposits at ledger 66250524, on real mainnet data, read-only ([the data](../packages/census/dollars/dollars-2026-12-29.json)). The lock fits both, for new loans, at about 282 XLM a year and 8 transactions ([the bill](../eval/lock-bill.md)).
> - On real mainnet data, read-only, the lock's loan rule refused an honest price at 11 of 88,958 rounds (0.012%) ([the replay](MAINNET-REPLAY.md)). Blend's code stays as it is.

**What the judges asked for, and where it is**

| Criterion | Where to look |
|---|---|
| Working product (thirty) | [Rob the test pool](https://firebreak-stellar.vercel.app/#/rob) · `node eval/mainnet-replay/replay.ts` · ["Check all"](https://firebreak-stellar.vercel.app/#/proof) · [v3 on a copy of mainnet state, read-only](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52800406920) |
| Innovation (twenty-five) | [The lock's code](../contracts/firebreak-door/src/lib.rs#L635-L708) · [The same false price, N times](#the-same-false-price-stored-n-times) · [Kani proofs](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52850641421) · ["Fake the price"](https://firebreak-stellar.vercel.app/#/copy) |
| Market fit (twenty-five) | [Market fit](#market-fit) · [Pool deposits](../packages/census/dollars/dollars-2026-12-29.json) · [For a pool's owner](ADOPT.md) · [Add it to your protocol](INTEGRATE.md) · [Test your plan](https://firebreak-stellar.vercel.app/#/plan) |
| Code quality (twenty) | [Planted bugs](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52715820198) · [Coverage](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52706071710) · [Byte-for-byte rebuild](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52482353253) · [CLAIMS.md](../CLAIMS.md) · `node scripts/proof-table.ts --check` |

### What a pool can do today

| Option | Fits a pool already open? | Needs a bot or a key in time? | February's lie | Where it stops |
|---|---|---|---|---|
| Its own price check | Yes, it is there | No | Paid once the lie was stored twice ([the table](#the-same-false-price-stored-n-times)) | Chosen when the pool opens |
| A feed of two or three sources | Never: a Blend pool keeps its feed | No | Stopped | Follows two sources that lie together, and nothing limits the loss ([the comparison](WHY-NOT-A-FEED.md)) |
| Stop new loans by hand | Yes | A person or a bot with the admin key | Too late: YieldBlox stopped [71 minutes after the last](https://stellar.expert/explorer/public/tx/e351d036a15a91b5de3d5d2f8717a82adfffe171ce147398c1d44a56ee3e4a88) of the attacker's three loans | A race |
| Firebreak | Yes, for new loans | No bot. The owner's key only to install | Its loan rule refused all three loans (the replay) | Beaten by a lie that lasts 95 minutes. Then only the hourly ceiling is left |
| A lender's or app's own check, no owner needed: [check any pool](https://firebreak-stellar.vercel.app/#/), `npx firebreak-check XLM`, [`firebreak-mcp`](https://www.npmjs.com/package/firebreak-mcp) | Yes, today | No | Would have warned (the same rule refused all three loans in the replay) | Warns only, stops nothing |

### Hard questions

**Why would a pool's owner install it?** The cost is known before: for a pool like Fixed v2.1, about 282 XLM a year and 8 transactions; a new pool pays a little less ([the bill](ADOPT.md#what-it-costs-in-xlm)). Blend has nothing to accept, because Blend's code stays as it is. And the lock does not count on somebody paying lenders back afterwards.

**What if the lock is wrong?** On real mainnet data, read-only, it refused an honest price at 11 of 88,958 rounds (0.012%). Liquidators who finish in one request go through at any price. The owner takes the lock out with one call, `give_back`, which asks no price ([how to leave](ADOPT.md#what-you-keep-and-how-to-take-it-out)).

**Is it ready for real money?** No. "No owner has said yes, and it isn't ready for real money. An outside audit comes before that." ([Who needs it](WHO-NEEDS-IT.md))

**Why not just use two or three oracles?** Do, if you open a new pool. A feed that takes the price two of three sources agree on is cheaper, needs no app change, and stops a false loan when one source is wrong. But when two sources are wrong together, it follows them, and nothing limits the loss. The lock's hourly ceiling still does. And a Blend pool can never change its feed, so a pool that is already open can only add the lock. [The comparison](WHY-NOT-A-FEED.md).

**Why refuse withdrawals of collateral while in debt?** Because at a false high price that is a loan in another form: somebody in debt takes out collateral their debt still needs, and the lenders lose the rest. So the lock checks it like a loan. It never gates the exit: deposits, repaying, and leaving without debt work at any price ([the table](DOOR.md#how-it-works)). Behind the switch, this withdrawal stays open ([what it leaves open](SWITCH.md#what-the-switch-leaves-open)).

**What happens to liquidations?** A liquidator who repays and finishes in one request goes through at any price, also while the lock refuses loans. One who keeps the debt goes through the lock. In v3 that passes in a real crash, when every second source agrees, if the debt is covered at the worst recent prices: [passed](https://stellar.expert/explorer/testnet/tx/464c1dddd8402351c988af5c8223292e7e419521a70ec54558f13d517eeda35f) · [refused](https://stellar.expert/explorer/testnet/tx/ee40b6a4e8abe42b5929747e313a377aac7e9ad42f3e54f990f9b8fa765684c7). A false price can still start a liquidation, as at every Blend pool. [More](MORE.md#liquidations).

### When something breaks

| What breaks | What the lock does |
|---|---|
| A price is too old | Refuses loans, and collateral taken out while in debt. Deposits, repaying and leaving work at any price |
| No second source answers | Refuses (`NoSecondSource`) |
| One source lies | Refuses ([the table](#the-same-false-price-stored-n-times)) |
| Both sources lie | Refuses, until a lie that lasts 95 minutes. Then only the hourly ceiling is left |
| A real crash | Liquidators who finish in one request go through at any price ([liquidations](MORE.md#liquidations)) |
| The owner key is lost, or hostile | Lost: nobody can take the pool back. Hostile: `give_back` hands the pool to any address, with no delay, unless the owner is [a contract that makes changes wait](../contracts/owner-delay/src/lib.rs). Use a multisig ([Limits](../README.md#limits)) |
| A bug in the lock | The owner takes it out with one call. Blend's code was never changed |

### Take it, it is yours

| You are | Start with |
|---|---|
| A pool's owner | [ADOPT.md](ADOPT.md), then `install-lock.ts --dry-run`, which sends nothing |
| Opening the next pool | [NEW-POOL.md](NEW-POOL.md) |
| An app or a wallet | [`firebreak-sdk`](https://www.npmjs.com/package/firebreak-sdk), or `npx firebreak-check XLM` |
| An AI agent | [`firebreak-mcp`](https://www.npmjs.com/package/firebreak-mcp) |
| A price feed's operator | [Shadow watch](https://firebreak-stellar.vercel.app/#/watch): the frozen rule on real mainnet data, read-only |

[MIT](../LICENSE). "We have no user and no income, and we name no price" ([what would prove us wrong](FIRST-MARKET.md#what-would-prove-us-wrong)).

### More to run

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

### If you want more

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

**Coverage:** the contract tests reach 98.6% of lock v3's lines and 97.7% of its regions, and CI fails under 96.6% ([the run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52706071710); every contract in [CLAIMS.md](../CLAIMS.md#the-lock)).

**Proofs** ([kani.yml](../.github/workflows/kani.yml), Kani on the lock's checks around the frozen math; bounds in [crates/firebreak-proofs](../crates/firebreak-proofs/README.md#the-lock)). All proven [on main](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52850641421), after two earlier runs there were stopped before the covered proof finished, likely out of memory; this run had more swap:

- `the_range_is_the_lowest_and_highest_price`: the worst prices are the lowest and the highest real price of the rounds the policy judges. Not proven: more rounds than a feed returns.
- `covered_at_the_worst_prices_means_covered_at_any`: covered at the worst prices means covered at every mix of prices inside the ranges. Not proven: more than two assets, and exact products of Blend's amounts and prices, which the proof replaces by their rules (sign, growth).
- `two_clock_hours_never_pass_more_than_the_cap`: no sixty minutes let more than the ceiling out, as the lock counts it. Not proven: turning Blend's shares into tokens.
- `sixty_minutes_touch_two_clock_hours_at_most`: any sixty minutes fall in at most two of the lock's clock hours, which the proof above needs.
- `the_door_is_closed_after_every_request`: `forward()` leaves `min_collateral` at `CLOSED` whenever it ends well. Not proven: the pool, engine and feeds themselves, which may answer anything here.

**Read:** [Limits](../README.md#limits), where it loses · [Liquidations](MORE.md#liquidations) · [More for judges](#more-for-judges): the four criteria, claims to check, market fit · [Price sources](SOURCES.md): independence, what fails, false alarms, EURC · [Add it to your protocol](INTEGRATE.md): a Blend pool, your own contract or your app, without reading the repo · [For a pool's owner](ADOPT.md): steps, cost, what changes, how to leave

### The same false price, stored N times

The February lie, 100 times the price, stored again in every round. When a loan that only the lie covers is first paid:

| Setup | Paid at |
|---|---|
| The YieldBlox pool's setup: Blend's checks alone, with its price adapter's 10% check | N=2 |
| Lock v3, both sources lying | N=20, 95 minutes after the first |
| Lock v3, one honest source | Never: refused at every N up to 60 |

The slowest way up: two lying sources that the jump check never refuses need about 54 hours to walk the price up to 100 times, and the hourly ceiling caps each of those hours. Tests in [the replay](../crates/replay-lab/src/lib.rs) and [worst.rs](../contracts/firebreak-door/src/test/worst.rs), numbers in [CLAIMS](../CLAIMS.md#the-worst-price-rule).
