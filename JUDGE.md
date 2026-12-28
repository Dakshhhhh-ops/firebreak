# Judge guide

**Thieves fake a price to borrow millions. Firebreak checks it before the money leaves.**

In February a false price took $10.87 million from one pool on Stellar.

Firebreak is a lock for pools built with Blend. It uses the pool's own minimum-collateral setting as a switch. While that minimum is out of reach, the pool refuses every loan. The lock lowers it for one loan at a time, after two checks:

1. Do two price sources agree?
2. Would the collateral cover the loan at the worst of the feed's last 20 prices?

Blend's code stays as it is. The lock can't freeze a pool in a crash: [repaying and liquidations go on](docs/DOOR.md#when-a-price-really-crashes), also at a false price.

Against one wrong price source, a feed that reads three is enough. It is cheaper, and no app has to change. The lock is for the day two are wrong at once. In [our simulation](docs/WHY-NOT-A-FEED.md#with-three-sources) of two such hours, a pool lost $11.46 million with such a feed and $1.34 million with the lock, there without its second check.

It runs on the test network, unaudited, and no pool uses it.

## Three minutes, three presses

No wallet, no install. [Run it yourself](https://firebreak-stellar.vercel.app/#/run) has the same in 4 steps, about 2 minutes of waiting.

| | Press | What you see | What it proves |
|---|---|---|---|
| 1 | ["Play it all for me"](https://firebreak-stellar.vercel.app/#/rob/play) | Two test pools. Every price source suddenly lies: the pool without a lock pays, ours refuses, both pay an honest loan. Then the sources have lied all along, and ours pays, too | The lock stops a sudden lie inside the loan, and honest people still borrow. A lie that lasts beats it |
| 2 | ["Check all"](https://firebreak-stellar.vercel.app/#/proof) | "0 failed". Your browser asks Stellar | The transactions behind our claims exist, and ended as we say |
| 3 | ["Fake the price"](https://firebreak-stellar.vercel.app/#/copy) | A copy of a real pool, asked for the same loan with and without our lock. Two of the four lies get past the lock | What it would do there. The false price is assumed, and the pool's team had no part in it |

The test pools are shared, so a page may wait. If it stops, press again.

## The proof: a full lie

<!-- pair:start (scripts/proof-table.ts) -->
On 28 December 2026, 12:54:56 UTC, two equal test pools got the same request in the same second: 612.49 XLM ($98.57) for collateral worth $1.62. Both price sources, which are ours, said $106.74 for a token worth $1.057.

- **The pool with only the first check [paid](https://stellar.expert/explorer/testnet/tx/b26e44930513c435e0aecd574f53bfd38be869d59c7c5268b34dd751ed038b36),** because the two sources agreed.
- **The pool with our lock [refused](https://stellar.expert/explorer/testnet/tx/9fd322c7c6a81a630dfb8b6a34ad2e586e2efb334a7118d40993a1914d5e491e)** with error 8, "not covered".

15 seconds later, while the lie went on, the refused person [got an honest loan](https://stellar.expert/explorer/testnet/tx/5d84e6ed8801ca738c5ae03cc7d64139c9039bc7e673eaead5e0b0cacd3f445f) of 5 XLM from the same lock. This is the first recorded round after we set both locks to want at least 18 of the 19 earlier prices.

In our test, with a complete price history, the lock held until every price had been false for 95 minutes. It can give way sooner when a price has been missing for long, or right after a real, hard price move.
<!-- pair:end -->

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

- When the false price filled the feed's whole history, the lock [paid too](https://stellar.expert/explorer/testnet/tx/434620f3166db46c70635432839d88005c714161e9f06f06ff9c461a9dff55d3). We wrote those rounds seconds apart. That lock wanted at least 9 earlier prices, today it wants 18. Then only the hourly ceiling is left.
- Whoever controls the first source can fake its history. Then, if the second agrees, the lock pays at once.
- At a pool built like the two that lend today, somebody in debt [took collateral out](https://stellar.expert/explorer/testnet/tx/22afc3a18155221133a864e61d705b907412e2a27cdd862a523af6aab3554588) at a false price.

[What gets through](https://firebreak-stellar.vercel.app/#/limits) · [What the lock can't do](README.md#what-it-cant-do) · [Every way we know to beat it](docs/HOW-TO-BEAT-FIREBREAK.md)

## The four criteria

| | Where to look | Check it | What is missing |
|---|---|---|---|
| **Working product** | The full lie, paid by one pool and refused by the other in the same second. A copy of Blend's own web app [borrows through the lock](packages/adapter/README.md) | `bash scripts/try-worst-price.sh` | It runs on the test network only, and nobody has audited it |
| **Innovation** | [The switch](docs/DOOR.md#how-it-works) gives a running pool a check, though it has [no place for one](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/submit.rs). [The look back](docs/WORST-PRICE.md) at the feed's last 20 prices happens inside the loan. In [this refused loan](https://stellar.expert/explorer/testnet/tx/9fd322c7c6a81a630dfb8b6a34ad2e586e2efb334a7118d40993a1914d5e491e) Blend's pool had already sent 612.49 XLM. Then our lock looked at the lowest of the last 20 prices, and the whole transaction was undone. | [The lock's code](contracts/firebreak-door/src/lib.rs), called `door` there | A full lie that lasts gets through |
| **Market fit** | [Below](#market-fit), and [pool by pool](docs/WHO-NEEDS-IT.md) | [Use it](https://firebreak-stellar.vercel.app/#/check) on any pool | Users. At the two pools that lend today it checks new loans only |
| **Code quality** | [Tests](contracts/firebreak-door/src/test) on Blend's own pool code. GitHub [builds and signs the contracts](docs/OUTSIDE-CHECKS.md#check-that-the-contracts-were-built-from-this-code) | `bash scripts/verify.sh` | An audit. [Open risks](SECURITY.md) |

## Market fit

For developers whose Stellar contract pays out by a price, before they trust that price. [116 awake mainnet contracts](docs/WHO-READS-PRICES.md) rely on a price feed, 89 on one company's (28 December 2026). None asked us. Alone and free, without a wallet, sign-up or real money, anybody can [test a planned pool](https://firebreak-stellar.vercel.app/#/plan), [check an open one](https://firebreak-stellar.vercel.app/#/check) or [ask from an app](docs/FIRST-MARKET.md#ask-from-your-app). The lock is second: unaudited, test network, used by nobody. [Hard questions: better feeds, Reflector's limit, who pays](docs/FIRST-MARKET.md#hard-questions)

## What others do

Venus on BNB Chain and Inverse's FiRM have rules like our second check, built into their own code. Other entries here compare several feeds in a price source, such as [Price Guard](https://github.com/Plutoski/price-guard), which we only read.

New here, as far as we found: at a Blend pool, each new loan is checked against the lowest and highest of the feed's last 20 prices, inside the loan, with no change to the pool's code.

[Every claim with its source](CLAIMS.md)
