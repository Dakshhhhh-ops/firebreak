# Firebreak

**Thieves fake a price to borrow millions. Firebreak checks it before the money leaves.**

<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/img/press-still.png"><img src="docs/img/press.gif" width="560" alt="Every price source lies, and two equal test pools get the same request. $98.57 is taken from the pool without a lock, and $0 from the pool with it. Afterwards both pay an honest loan of 5 XLM."></picture>

One press on our own page on Stellar's test network, 28 Dec 2026. Pretend money. The waiting is sped up 8 times.

To borrow from a lending pool, you leave something valuable as security, called collateral. If its price is faked, the pool lends far more than it is worth. In February that took $10.87 million from one pool on Stellar.

Firebreak is a lock for such pools. Inside each loan it compares two price sources and looks at the last 20 prices. [Set up as we describe](docs/DOOR.md#limits), the pool refuses any loan that goes [around the lock](docs/DOOR-ATTACKS.md#past-the-door).

**Test network only, unaudited, used by no pool, and [some lies get through](https://firebreak-stellar.vercel.app/#/limits).**

[![Try to steal from it](docs/img/button.svg)](https://firebreak-stellar.vercel.app/#/rob)

Pretend money, no wallet. One of the lies beats the lock. [Judge guide](JUDGE.md)

<!-- numbers:start (scripts/proof-table.ts) -->
[![$582.7 million taken by wrong prices since 2020. 57 lending protocols. $216.2 million came back](docs/img/number-1.svg)](eval/attacks-elsewhere/README.md)
[![$10.87 million of it from YieldBlox on Stellar. One false price on 22 February 2026](docs/img/number-2.svg)](docs/DETAILS.md#the-incident-22-feb-2026-utc)
[![$6,749 to $67 lent on $100 while all sources lie. Without and with our new check, in our test](docs/img/number-3.svg)](docs/WORST-PRICE.md#what-it-stops)

[![Live count: thefts paid by our test pool with the lock. One source faked, first version of the lock](https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/attack-log/badge.svg)](https://github.com/Dakshhhhh-ops/firebreak/tree/attack-log)

In our test, with a complete price history, the lock held until every price had been false for [95 minutes](docs/WORST-PRICE.md#what-it-stops). It can give way sooner when a price has been missing for long, or right after a real, hard price move.

The live count is from the first version of our lock, with only the first check below. The same attacks on the pool without a lock were paid.
<!-- numbers:end -->

**What is new:** a running pool built with Blend has [no place to add an outside check](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/submit.rs) to its loans. Firebreak uses the pool's own minimum-collateral setting as a switch. Set out of reach, it makes the pool refuse every loan. For a loan that passes both checks it goes down and up again in one transaction. Blend's code stays as it is.

## Who it is for

Teams about to open a lending pool on Blend v2 or BLNT V3, before the first loan, because a pool can't change its price source afterwards. Four such pools opened in 2026. They hold $107.6 million, nearly all of it in one.

After February, Stellar's community fund [awarded a grant](https://communityfund.stellar.org/submissions/recwkEB0Fv7b0cGv2) with $8,000 for one such stop. That team built its own, and nobody uses ours yet. The way in is [one page with every call](docs/NEW-POOL.md) for a new pool with the lock, on the test network. [How big this is, and the best argument against us](docs/FIRST-MARKET.md)

The Stellar Development Foundation [advises](https://stellar.org/blog/ecosystem/stellar-defi-security-standards-and-best-practices) such protocols in general to have "price deviation guards" and "circuit breakers". It doesn't mention or endorse us.

If you lend, [the check page](https://firebreak-stellar.vercel.app/#/check) shows which of the 15 opened pools hold your money and how each checks a price.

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

## One price source is false

<!-- attack:start (scripts/proof-table.ts) -->
<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/img/attack-still.svg"><img src="docs/img/attack.svg" width="700" alt="The same false price hits two equal lending pools. The one without Firebreak pays the attacker $10,871 in 3 loans, and the one with it pays $0."></picture>

[February's three loans](docs/PROOF.md#the-price-door) again, at 1/1000 of February's amounts, with test money. The first check is enough here.
<!-- attack:end -->

## The full lie: every price source is false

<!-- pair:start (scripts/proof-table.ts) -->
Two equal test pools got the same request in the same second: 612.49 XLM ($98.57) for collateral worth $1.62. Every price source lied.

- **Our old lock [paid](https://stellar.expert/explorer/testnet/tx/bdefbda7e2a2f066fe9924cbac849ed11f0d011bcd45f1802ed5354aa5f75e5f).** It has the first check only.
- **The lock [refused](https://stellar.expert/explorer/testnet/tx/cdccba06465bc77434c38d345cdb8fee49ad70efec9aca6395652b47176fd533).**

| With a complete price history, the lie has lasted | The lock lends on $100 | The old lock lends |
|---|---|---|
| up to 90 minutes | $67, the honest limit | $6,749 |
| 95 minutes | $6,749 | $6,749 |
| 95 minutes, with a ceiling of $500 an hour | $499 | $499 |

In February the false price stood for 10 minutes. Had every source shown it, this lock would by our calculation have lent [1.0% of what was taken](eval/worst-price/README.md).
<!-- pair:end -->

## Try it

[Run it yourself](https://firebreak-stellar.vercel.app/#/run): no wallet, no install, five steps, about two minutes of waiting.

[Attack a copy of a real pool](https://firebreak-stellar.vercel.app/#/copy) in your browser, with and without our lock: the false price is assumed, the pool's team had no part in it, and two of the four lies get past the lock. In 52 stories with 919 calls [Stellar's own host gave the same answers](eval/browser-tests/README.md#the-copy-of-a-real-pool) as our copy, with prices, signatures and the insurance fund simulated on both sides, and without comparing fees or limits.

Or with Node 22.18 or newer:

```sh
git clone https://github.com/Dakshhhhh-ops/firebreak && cd firebreak
bash scripts/try-worst-price.sh   # the full lie, with new wallets of your own
bash scripts/verify.sh            # our records against the network: 1667 ok, 0 failed
```

## What it can't do

- A full lie that lasts gets past it, and so does a slow climb. [What makes it give way sooner](docs/WORST-PRICE.md#what-it-doesnt-stop). Then only the ceiling is left.
- Whoever controls the first source can fake its history. Then, if the second agrees, the lock pays at once.
- **At the two pools that lend today, people already in debt can [take collateral out](docs/DOOR.md#what-the-switch-leaves-open) at a false price.**
- It refuses honest loans. Of 100 real ones there, from 17 to 27 December 2026, it refuses 12: six by [a ceiling of 5%](docs/REHEARSAL.md) of the deposits, [six by the second check](eval/worst-price/README.md). That check refused 6.4% of what it saw, and our target was 5%. It hits people who borrow all that the pool allows. Leaving a few per cent unused avoids most of it.
- With a collateral factor of 100% there is a way around it, and at those two pools [if they are kept "on ice"](docs/DOOR.md#a-pool-whose-admin-can-only-set-the-status), not frozen.
- With more than one of the 19 earlier prices missing, it lends nothing.
- Anybody can use up the ceiling. Then loans wait an hour or two.
- Collateral can be sold by force at a false price.
- If the lock breaks, nobody can borrow, and people in debt must repay in full to leave, until the pool's owners [take it out](docs/DOOR.md#for-the-pools-owner).
- Apps have to change: 8 added lines in Blend's own web app, with [our library](packages/adapter/README.md). Blend hasn't reviewed it, and it doesn't help at those two pools.

[Every limit](docs/DOOR.md#limits) · [How to beat it](docs/HOW-TO-BEAT-FIREBREAK.md)

## What we tested

- The full lie runs again [about every ten minutes](https://github.com/Dakshhhhh-ops/firebreak/tree/worst-price-log), in public. All lies there are sudden.
- In [one run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52287590101) five people who choose every price made 171,691 random calls to it, on Blend's own pool code. No loan passed that its collateral doesn't cover at the worst of the last 20 prices.
- We [planted](docs/WORST-PRICE.md#how-we-tested-it) 94 mistakes in its code by hand. Our tests caught all 94.

Blend's [code](vendor/README.md) is real, the [prices and money](docs/DETAILS.md#testnet) on the test network are ours. [Every test, also what went wrong](docs/VERIFICATION.md#what-we-tested)

[All pages](docs/README.md) · Built for [Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit), [first commit](https://github.com/Dakshhhhh-ops/firebreak/compare/76d0d49...main) 15 December 2026, 22:51 UTC · MIT licence, except other teams' files in [vendor/](vendor) and eval/
