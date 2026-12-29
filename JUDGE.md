# Judge guide

On 22 February 2026 one false price let an attacker borrow $10.87 million from one pool on Stellar: YieldBlox, a lending pool on Blend's code. The pool's own price check refused the bad price once, then accepted it when it came again ([what happened](docs/DETAILS.md#the-incident-22-feb-2026-utc)).

<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/img/press-still.png"><img src="docs/img/press.gif" width="560" alt="Every price source lies, and two equal test pools get the same request. $98.57 is taken from the pool without a lock, and $0 from the pool with it. Afterwards both pay an honest loan of 5 XLM."></picture>

One press on our page, on Stellar's test network, 28 Dec 2026. Waiting sped up 8 times.

**Firebreak is a lock that a lending pool on Blend's code puts in front of its loans: when a price is pushed, the check inside it refuses the loan, and no money leaves the pool.**

<!-- top:start (scripts/proof-table.ts) -->
Every price source lied, at two equal test pools in the same second: the pool that only compares its two sources [paid](https://stellar.expert/explorer/testnet/tx/b26e44930513c435e0aecd574f53bfd38be869d59c7c5268b34dd751ed038b36), the pool with the lock [refused](https://stellar.expert/explorer/testnet/tx/9fd322c7c6a81a630dfb8b6a34ad2e586e2efb334a7118d40993a1914d5e491e).

The deployed lock is the current default build: [`CCANNQ2T2MVGUECRWHTW5DVNBUA3MQVW27JS74OMSSHKXWIW2HIWQR6B`](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52399536091), built again byte for byte. The earlier lock still runs its pools and log.
<!-- top:end -->

**Who could take it first:** Fixed v2.1, a pool on Blend's code that lends today and holds $107.0 million, could install the lock through its status admin, with 4 of 7 signatures. One account holds 99.7% of the XLM there, so its owner would have a say too. Our advice to its owners is not to install it yet, before an audit ([why](docs/WHO-NEEDS-IT.md#the-way-to-a-real-pool)). They have not agreed to anything. [The testnet copy of exactly that setup](deployments/testnet-switch.json): the false loan was [refused through the lock](https://stellar.expert/explorer/testnet/tx/03cdf0c67a6f34cfdddb93de13750b14bc2ea6565b3112a83545dc2df2017781), the owners went in with [one call](https://stellar.expert/explorer/testnet/tx/e919a35085def9a350f254f6d86717684883be875402e1f0ab37789696f3b055) and [a second](https://stellar.expert/explorer/testnet/tx/7284cfffe0fa51a8e5fa4a44fc1fb7c82792f76b57668ce0c91c0e182b03022b), and out with [one](https://stellar.expert/explorer/testnet/tx/0197421aa4848cb55c69b4d910a3cd8c2820a7522fb02bd61844fcdfbd186290).

**What it stops:** a price lie of up to an hour and a half, in our test with a full price history. The lock then lends only the honest limit, while a pool that only compares two sources lends about a hundred times more ([the table](#the-proof-a-full-lie)).

[![Try to steal from it](docs/img/button.svg)](https://firebreak-stellar.vercel.app/#/rob) **[Claims to check](#claims-to-check)** · [Where it loses](#where-it-loses)

## The lock and the check inside it

**The lock** ([firebreak-door](contracts/firebreak-door), the current build) sits in a lending pool on Blend's code. In **the check inside it** ([firebreak-core](contracts/firebreak-core)), two price sources must agree, and the price must be fresh and without a sudden jump. The pool pays a loan only after the check passes. When the price is false, the loan is refused. [Try it in the browser](https://firebreak-stellar.vercel.app/), with pretend money and no wallet.

[More](https://firebreak-stellar.vercel.app/#/archive): the switch, guardian, policy, memory feed, earlier lock, census and other tries. Nothing was deleted.

## In short

**The way in is one line in your contract, after a short setup.** Where it pays out, it [asks our check first](docs/ANY-APP.md). If the price has just jumped, is too old, or has no second source that agrees, the payment fails. [Look at a price now](https://firebreak-stellar.vercel.app/#/price), without a wallet: that page only reads and warns.

**The strongest example is the lock for lending pools.** The lock asks the same check inside each loan, and counts at the worst of the last 20 prices. [Test your pool plan](https://firebreak-stellar.vercel.app/#/plan): free, simulated, no wallet.

**For whoever writes a contract that pays out by a price.** A team that opens a lending pool is the example we built out furthest.

## Three minutes, three presses

No wallet, no install. [Run it yourself](https://firebreak-stellar.vercel.app/#/run) has the same in 4 steps, about 2 minutes of waiting.

| | Press | What you see | What it proves | Time | You need |
|---|---|---|---|---|---|
| 1 | ["Play it all for me"](https://firebreak-stellar.vercel.app/#/rob/play) | Two test pools. Every price source suddenly lies: the pool without a lock pays, ours refuses, both pay an honest loan. Then the sources have lied all along, and ours pays, too | The lock stops a sudden lie inside the loan, and honest people still borrow. A lie that lasts beats it | About a minute, at most about three | Nothing |
| 2 | ["Check all"](https://firebreak-stellar.vercel.app/#/proof) | "0 failed". Your browser asks Stellar | The transactions behind our claims exist, and ended as we say | About 55 seconds | Nothing |
| 3 | ["Fake the price"](https://firebreak-stellar.vercel.app/#/copy) | A copy of a real pool, asked for the same loan with and without our lock. Two of the four lies get past the lock | What it would do there. The false price is assumed, and the pool's team had no part in it | About 5 seconds | Nothing |

The test pools are shared, so a page may wait. If it stops, press again.

## How the lock works

It uses the pool's own minimum-collateral setting to open and close it. While that minimum is out of reach, the pool refuses every loan. The lock lowers it for one loan at a time, after two checks:

1. Do two price sources agree?
2. Would the collateral cover the loan at the worst of the feed's last 20 prices?

Blend's code stays as it is. The lock can't freeze a pool in a crash: [repaying and liquidations go on](docs/DOOR.md#when-a-price-really-crashes), also at a false price.

## The proof: a full lie

<!-- pair:start (scripts/proof-table.ts) -->
On 28 December 2026, 12:54:56 UTC, two equal test pools got the same request in the same second: 612.49 XLM ($98.57) for collateral worth $1.62. Both price sources, which are ours, said $106.74 for a token worth $1.057.

- **The pool that only compares its two sources [paid](https://stellar.expert/explorer/testnet/tx/b26e44930513c435e0aecd574f53bfd38be869d59c7c5268b34dd751ed038b36),** because the two sources agreed.
- **The pool with our lock [refused](https://stellar.expert/explorer/testnet/tx/9fd322c7c6a81a630dfb8b6a34ad2e586e2efb334a7118d40993a1914d5e491e)** with error 8, "not covered".

15 seconds later, while the lie went on, the refused person [got an honest loan](https://stellar.expert/explorer/testnet/tx/5d84e6ed8801ca738c5ae03cc7d64139c9039bc7e673eaead5e0b0cacd3f445f) of 5 XLM from the same lock. This is the first recorded round after we set both locks to want at least 18 of the 19 earlier prices.

In our test, with a complete price history, the lock held until every price had been false for 95 minutes. It can give way sooner when a price has been missing for long, or right after a real, hard price move.
<!-- pair:end -->

## Market fit

**For whoever writes a contract that pays out by a price.** [116 awake contracts](docs/WHO-READS-PRICES.md) rely on a price feed, 89 on one company's (28 December 2026). None asked us. [Look at a price](https://firebreak-stellar.vercel.app/#/price), or [rob two sample vaults](https://firebreak-stellar.vercel.app/#/app) that differ by one line of code.

On [a copy of the main network's real feeds](docs/ANY-APP.md#on-a-copy-of-the-real-feeds), our sample vault with the check lent at the real XLM prices and refused when one source was false. When both had lied long enough, it paid too much. With EURC it refuses everybody.

The team about to open a pool on Blend's code is the example we built out furthest. The whole lock fits there, and its first step works today: [test your plan](https://firebreak-stellar.vercel.app/#/plan).

- **We found on 28 December 2026:** 10 of the 15 opened pools were open [within 90 minutes](packages/census/demand/demand-2026-12-28.md) of being created, on Blend's code or a copy of it. 21 of 42 awake lending pools with a price feed [rely on one company's](docs/WHO-READS-PRICES.md). That alone doesn't make a pool weak.
- **How often:** Since 2020 wrong prices took [$582.7 million from 57 lending protocols](eval/attacks-elsewhere/README.md).
- **Why now:** a Blend pool keeps its price source for good, so you choose before opening. The [four pools that opened in 2026](docs/WHO-NEEDS-IT.md#which-lock-fits-which-pool) on code that the whole lock fits hold $107.6 million, $107.0 million of it in one.
- **Others say it too,** though not about us: [Stellar's foundation and BLNT's draft guide](docs/FIRST-MARKET.md#the-need).
- **What a loan costs more:** [about 0.02 US cents more](eval/lock-bill.md), measured on the test network.

**Why not just a better price feed?** A feed that reads three sources follows two that lie. In [our simulation](docs/WHY-NOT-A-FEED.md#with-three-sources) of two such hours, a pool lost $11.46 million with such a feed and $1.34 million with the lock, there without its second check. The lock's hourly ceiling kept the loss smaller. Same lie, no app changed: a new pool whose price feed is [a price feed of ours that remembers its last prices](deployments/testnet-memory-feed.json). It gives no price when the check refuses or prices moved over 15% in about 95 minutes. A real move over 15% silences it too, and while it is silent nobody can borrow, take out security or start a liquidation. A slow lie, one under 15%, or one that outlasts the window passes. Only new pools can use it. Testnet only, unaudited, nobody uses it.

[A look](https://firebreak-stellar.vercel.app/#/check) at an open pool · [Who pays, and why not wait for an audit](docs/FIRST-MARKET.md#hard-questions)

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
| Our tests notice mistakes | We planted 94 in the lock by hand, and they caught all 94 | [The list](scripts/mutants/worst-price.ts), [the run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52287590101) |
| Our records match the network | 1737 ok, 0 failed | `bash scripts/verify.sh` |

[More commands](docs/VERIFICATION.md#more-commands)

## Where it loses

- It is beaten by a lie that lasts 95 minutes, and by two price sources that lie together from the start. Test network only, unaudited, nobody outside uses it.
- One lie beats the lock on [the steal page](https://firebreak-stellar.vercel.app/#/rob), with pretend money and no wallet. Or [watch it play](https://firebreak-stellar.vercel.app/#/rob/play).
- Two of the four lies get past the lock on [a copy of a real pool](https://firebreak-stellar.vercel.app/#/copy), without its team and at an assumed price.
- The lock takes the pool's admin role: [what it can do with it, and what it can't](docs/DOOR.md#handing-it-the-admin-role).
- When the false price filled the feed's whole history, the lock [paid too](https://stellar.expert/explorer/testnet/tx/434620f3166db46c70635432839d88005c714161e9f06f06ff9c461a9dff55d3). We wrote those rounds seconds apart. That lock wanted at least 9 earlier prices, today it wants 18. Then only the hourly ceiling is left.
- Whoever controls the first source can fake its history. Then, if the second agrees, the lock pays at once.
- At a pool built like the two that lend today, somebody in debt [took collateral out](https://stellar.expert/explorer/testnet/tx/22afc3a18155221133a864e61d705b907412e2a27cdd862a523af6aab3554588) at a false price.

[What gets through](https://firebreak-stellar.vercel.app/#/limits) · [What the lock can't do](README.md#where-it-loses) · [Every way we know to beat it](docs/HOW-TO-BEAT-FIREBREAK.md)

## The four criteria

| | Where to look | Check it | What is missing |
|---|---|---|---|
| **Working product** | The full lie, paid by one pool and refused by the other in the same second. A copy of Blend's own web app [borrows through the lock](packages/adapter/README.md) | `bash scripts/try-worst-price.sh` | It runs on the test network only, and nobody has audited it |
| **Innovation** | [The lock](docs/DOOR.md#how-it-works) gives a running pool a check, though it has [no place for one](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/submit.rs). [The look back](docs/WORST-PRICE.md) at the feed's last 20 prices happens inside the loan. In [this refused loan](https://stellar.expert/explorer/testnet/tx/9fd322c7c6a81a630dfb8b6a34ad2e586e2efb334a7118d40993a1914d5e491e) Blend's pool had already sent 612.49 XLM. Then our lock looked at the lowest of the last 20 prices, and the whole transaction was undone. | [The lock's code](contracts/firebreak-door/src/lib.rs) | A full lie that lasts gets through |
| **Market fit** | [Below](#market-fit), and [pool by pool](docs/WHO-NEEDS-IT.md) | [Check a price](https://firebreak-stellar.vercel.app/#/price), [test a plan](https://firebreak-stellar.vercel.app/#/plan) | Users: nobody outside. At the two pools that lend today it checks new loans only |
| **Code quality** | [Tests](contracts/firebreak-door/src/test) on Blend's own pool code. GitHub [builds and signs the contracts](docs/OUTSIDE-CHECKS.md#check-that-the-contracts-were-built-from-this-code) | `bash scripts/verify.sh` | An audit. [Open risks](SECURITY.md) |

## What others do

Venus on BNB Chain and Inverse's FiRM have rules like our second check, built into their own code.

New here, as far as we found: at a Blend pool, each new loan is checked against the lowest and highest of the feed's last 20 prices, inside the loan, with no change to the pool's code.

[Every claim with its source](CLAIMS.md)
