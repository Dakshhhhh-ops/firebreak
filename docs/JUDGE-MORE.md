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

Blend's code stays as it is. The lock can't freeze a pool in a crash: repaying goes on at any price, and so do liquidators who fill and repay in one request. Liquidators who keep the debt get through when every second source agrees with the new price, and the debt must still be covered at the worst recent prices ([liquidations](../README.md#liquidations)).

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
