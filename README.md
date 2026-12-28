# Firebreak

**Thieves fake a price to borrow millions. Firebreak checks it before the money leaves.**

<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/img/press-still.png"><img src="docs/img/press.gif" width="560" alt="Every price source lies, and two equal test pools get the same request. $98.57 is taken from the pool without a lock, and $0 from the pool with it. Afterwards both pay an honest loan of 5 XLM."></picture>

One press on our own page, on Stellar's test network, 28 Dec 2026. Waiting sped up 8 times.

To borrow from a lending pool, you leave something valuable as security, called collateral. If its price is faked, the pool lends far more than it is worth. In February that took $10.87 million from one pool on Stellar.

Firebreak is a lock for such pools. Inside each loan it compares two price sources and looks at the last 20 prices. [Set up as we describe](docs/DOOR.md#limits), the pool refuses any loan that goes [around the lock](docs/DOOR-ATTACKS.md#past-the-lock).

It can't freeze a pool in a crash: [repaying and liquidations go on](docs/DOOR.md#when-a-price-really-crashes), also at a false price.

Against one wrong price source, a feed that reads three is enough. It is cheaper, and no app has to change. The lock is for the day two are wrong at once. In [our simulation](docs/WHY-NOT-A-FEED.md#with-three-sources) of two such hours, a pool lost $11.46 million with such a feed and $1.34 million with the lock, there without its second check.

**Test network only, unaudited, used by no pool, and [some lies get through](https://firebreak-stellar.vercel.app/#/limits).**

[![Try to steal from it](docs/img/button.svg)](https://firebreak-stellar.vercel.app/#/rob)

Pretend money, no wallet. One lie beats the lock. Or [watch it play](https://firebreak-stellar.vercel.app/#/rob/play). [Judge guide](JUDGE.md)

<!-- numbers:start (scripts/proof-table.ts) -->
[![$582.7 million taken by wrong prices since 2020. 57 lending protocols. $216.2 million came back](docs/img/number-1.svg)](eval/attacks-elsewhere/README.md)
[![$10.87 million of it from YieldBlox on Stellar. One false price on 22 February 2026](docs/img/number-2.svg)](docs/DETAILS.md#the-incident-22-feb-2026-utc)
[![$6,749 to $67 lent on $100 while all sources lie. Without and with our second check, in our test](docs/img/number-3.svg)](docs/WORST-PRICE.md#what-it-stops)

[![Live count: thefts our test pool paid. With the lock, while every source lies](https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/worst-price-log/badge.svg)](https://github.com/Dakshhhhh-ops/firebreak/tree/worst-price-log)

In our test, with a complete price history, the lock held until every price had been false for [95 minutes](docs/WORST-PRICE.md#what-it-stops). It can give way sooner when a price has been missing for long, or right after a real, hard price move.

The same attacks on an equal pool that only compares its two price sources were all paid.
<!-- numbers:end -->

**What is new:** a running pool built with Blend has [no place to add an outside check](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/submit.rs) to its loans. Firebreak uses the pool's own minimum-collateral setting as a switch. Set out of reach, it makes the pool refuse every loan. For a loan that passes both checks it goes down and up in one transaction.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/img/inside-dark.svg"><img src="docs/img/inside-light.svg" width="340" alt="One refused loan in five steps. Two price sources agree, both lie. Our lock opens the pool, the pool sends 612.49 XLM, our lock closes the pool. The loan is not covered at the lowest of the last 20 prices, so all of it is undone and the thief gets $0."></picture>

In [this refused loan](https://stellar.expert/explorer/testnet/tx/9fd322c7c6a81a630dfb8b6a34ad2e586e2efb334a7118d40993a1914d5e491e) Blend's pool had already sent 612.49 XLM. Then our lock looked at the lowest of the last 20 prices, and the whole transaction was undone.

## Who it is for

**For developers whose Stellar contract pays out by a price, before they trust that price.** [116 awake contracts](docs/WHO-READS-PRICES.md) rely on a price feed, 89 on one company's (28 December 2026). None asked us.

- **Reading a price?** [Check it now](https://firebreak-stellar.vercel.app/#/price), or [ask from your app](docs/FIRST-MARKET.md#ask-from-your-app).
- **Planning a pool?** [Test it](https://firebreak-stellar.vercel.app/#/plan).
- **Lending?** [See where your money is](https://firebreak-stellar.vercel.app/#/check).

Three lines on GitHub [check your pool's settings](docs/TEST-YOUR-POOL.md#check-it-on-every-pull-request) in every pull request, simulated. Nobody outside uses it yet.

All free: no wallet, no sign-up, no real money, open code. [The lock](docs/FIRST-MARKET.md#the-lock) comes after: for Blend's and BLNT's code, unaudited, test network only, used by no pool.

## How it works

```mermaid
flowchart LR
  B[Borrower] -- asks for a loan --> L{The lock: do both checks pass?}
  L -- yes, it opens for this loan --> P[Blend pool]
  P -- money --> B
  L -- no --> N[No loan]
  B -. straight to the pool .-> R[Refused]
```

1. Do two price sources agree?
2. Would the collateral cover the loan at the worst of the feed's last 20 prices?

Behind both stands a ceiling: how much may leave the pool in an hour, whatever the prices say. A loan costs [about 0.02 US cents more](eval/lock-bill.md). The code calls the lock `door`. [Every step](docs/DOOR.md#how-it-works)

## The full lie: every price source is false

<!-- pair:start (scripts/proof-table.ts) -->
Two equal test pools got the same request in the same second: 612.49 XLM ($98.57) for collateral worth $1.62. Every price source lied. This is the first recorded round after we set both locks to want at least 18 of the 19 earlier prices.

- **The pool with only the first check [paid](https://stellar.expert/explorer/testnet/tx/b26e44930513c435e0aecd574f53bfd38be869d59c7c5268b34dd751ed038b36).**
- **The pool with our lock [refused](https://stellar.expert/explorer/testnet/tx/9fd322c7c6a81a630dfb8b6a34ad2e586e2efb334a7118d40993a1914d5e491e).**

| With a complete price history, the lie has lasted | The lock lends on $100 | The first check alone lends |
|---|---|---|
| up to 90 minutes | $67, the honest limit | $6,749 |
| 95 minutes | $6,749 | $6,749 |
| 95 minutes, with a ceiling of $500 an hour | $499 | $499 |

In February the false price stood for 10 minutes. Had every source shown it, this lock would by our calculation have lent [1.0% of what was taken](eval/worst-price/README.md).
<!-- pair:end -->

## Try it

[Run it yourself](https://firebreak-stellar.vercel.app/#/run): no wallet, no install, 4 steps, about 2 minutes of waiting.

The last step attacks [a copy of a real pool](https://firebreak-stellar.vercel.app/#/copy). The false price there is assumed, the pool's team had no part in it, and two of the four lies get past the lock.

[Run our tests](https://firebreak-stellar.vercel.app/#/test): your own browser makes 10,000 random tries at the lock's real contract file. In [our run](https://firebreak-stellar.vercel.app/#/test/2026-10000) none of 4,545 lies that the lock should stop got through. At its known limits 598 of 1,364 did, and it refused 94 of 4,091 honest loans.

From a terminal, with Node 22.18 or newer:

```sh
git clone https://github.com/Dakshhhhh-ops/firebreak && cd firebreak
bash scripts/try-worst-price.sh   # the full lie, with new wallets of your own
bash scripts/verify.sh            # our records against the network: 1737 ok, 0 failed
```

## What it can't do

- A full lie that lasts gets past it, and so does a slow climb. Then only the ceiling is left. [What makes it give way sooner](docs/WORST-PRICE.md#what-it-doesnt-stop)
- It refuses honest loans. Of 100 real ones at the two pools that lend today, from 17 to 27 December 2026, it refuses 12: six by [a ceiling of 5%](docs/REHEARSAL.md) of the deposits, [six by the second check](eval/worst-price/README.md). That check refused 6.4% of what it saw, and our target was 5%.
- **At those two pools it checks new loans only. People already in debt can [take collateral out](docs/DOOR.md#what-the-switch-leaves-open) at a false price.**
- It doesn't see liquidations. A false price can still sell somebody's collateral.
- There is a way around it with a collateral factor of 100%, and at those two pools [if they are kept "on ice"](docs/DOOR.md#a-pool-whose-admin-can-only-set-the-status), not frozen.

[Every limit](docs/DOOR.md#limits) · [How to beat it](docs/HOW-TO-BEAT-FIREBREAK.md)

## What we tested

- The full lie runs again [about every ten minutes](https://github.com/Dakshhhhh-ops/firebreak/tree/worst-price-log). Those lies are all sudden.
- In [one run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52287590101) five made-up people who choose every price made 171,691 random calls, on Blend's own pool code. No loan passed that its collateral doesn't cover at the worst of the last 20 prices.
- The browser test gave the same answers as [Stellar's own host](eval/browser-tests/README.md) in 102,000 random cases. Fees and limits weren't compared.
- We [planted](docs/WORST-PRICE.md#how-we-tested-it) 94 mistakes in its code by hand, and our tests caught all 94.
- [Big tests](eval/big-tests/README.md): 3,511,634 simulated loan requests, and every answer was the one our arithmetic had predicted. That shows that contract and arithmetic agree. It is not that many different attacks, and the new lock ran from its source, not from the built file.
- [Famous thefts, run again](https://firebreak-stellar.vercel.app/#/famous): 16 of the 20 largest have prices to replay. The contract that judges prices, not the whole lock, refuses 14, 4 of them only in part, and lets 2 through.
- Every few hours [a robot of ours](https://github.com/Dakshhhhh-ops/firebreak/tree/newcomer) tries the site as a newcomer would. We never count it as a visitor.

Blend's [code](vendor/README.md) is real, the test [prices and money](docs/DETAILS.md#testnet) are ours. [Every test, also what went wrong](docs/VERIFICATION.md#what-we-tested)

[All pages](docs/README.md) · [Earlier versions](docs/README.md#earlier-versions) · Built for [Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit), [first commit](https://github.com/Dakshhhhh-ops/firebreak/compare/76d0d49...main) 15 December 2026, 22:51 UTC · MIT licence, except other teams' files in [vendor/](vendor) and eval/
