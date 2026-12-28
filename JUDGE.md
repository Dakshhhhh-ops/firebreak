# Judge guide

**Thieves fake a price to borrow millions. Firebreak checks it before the money leaves.**

Firebreak is a lock for lending pools built with Blend on Stellar. It uses the pool's own minimum-collateral setting as a switch. While that minimum is out of reach, the pool refuses every loan. The lock lowers it for one loan at a time, after two checks:

1. Do two price sources agree?
2. Would the collateral cover the loan at the worst of the feed's last 20 prices?

So a running pool gets a price check it was never built for, and Blend's code stays as it is. The lock runs on the test network, unaudited, and no pool uses it.

## The proof: a full lie

<!-- pair:start (scripts/proof-table.ts) -->
On 28 December 2026, 11:41:56 UTC, two equal test pools got the same request in the same second: 612.49 XLM ($98.57) for collateral worth $1.62. Both price sources, which are ours, said $106.74 for a token worth $1.057.

- **Our old lock [paid](https://stellar.expert/explorer/testnet/tx/bdefbda7e2a2f066fe9924cbac849ed11f0d011bcd45f1802ed5354aa5f75e5f).** It has the first check only, and the two sources agreed.
- **The lock [refused](https://stellar.expert/explorer/testnet/tx/cdccba06465bc77434c38d345cdb8fee49ad70efec9aca6395652b47176fd533)** with error 8, "not covered".

Ten seconds later, while the lie went on, the refused person [got an honest loan](https://stellar.expert/explorer/testnet/tx/5c73f780cd243191d6391957c250d7d24ac38dc05d8bfffabb98efdb8594c34f) of 5 XLM from the same lock. That lock wanted at least 9 earlier prices. Since then the setting is 18.

In our test, with a complete price history, the lock held until every price had been false for 95 minutes. It can give way sooner when a price has been missing for long, or right after a real, hard price move.
<!-- pair:end -->

## Three minutes in your browser

Start at [Run it yourself](https://firebreak-stellar.vercel.app/#/run): no wallet, no install, five steps, about two minutes. One of them shows [what gets through](https://firebreak-stellar.vercel.app/#/limits). The others:

| | Do this | What you see |
|---|---|---|
| 1 | Open [this page](https://firebreak-stellar.vercel.app/#/rob) and choose a lie. A minute | One source lies, or every source suddenly lies: the lock refuses. Every source has lied for the whole price history: it pays |
| 2 | Open [the proof page](https://firebreak-stellar.vercel.app/#/proof) and press the "Check all" button. Half a minute | "0 failed", about both versions of the lock and older tools. Two of the claims are our known losses. Your browser asks Stellar's servers, not us |
| 3 | Open [Fixed v2.1](https://firebreak-stellar.vercel.app/#/check/CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO), a real pool. 10 to 20 seconds | "Our lock fits this pool, with a small contract in between", and what it would not check there. Its owners haven't agreed to anything, and we tell them to wait for an audit |

You can also [attack a copy of a real pool](https://firebreak-stellar.vercel.app/#/copy) in your browser, with and without our lock: the false price is assumed, the pool's team had no part in it, and two of the four lies get past the lock. In 52 stories with 919 calls [Stellar's own host gave the same answers](eval/browser-tests/README.md#the-copy-of-a-real-pool), with prices, signatures and the insurance fund simulated on both sides, and without comparing fees or limits.

Everybody shares the test pools, so a page may wait. If one stops, press again. [This picture](docs/img/dry-run.gif) works offline.

## Claims to check

The commands need Git and Node 22.18 or newer, on Windows also Git Bash.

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
| Our records match the network | 1667 ok, 0 failed | `bash scripts/verify.sh` |

[More commands](docs/VERIFICATION.md#more-commands)

## Where it loses

- When the false price filled the feed's whole history, the lock [paid too](https://stellar.expert/explorer/testnet/tx/434620f3166db46c70635432839d88005c714161e9f06f06ff9c461a9dff55d3). We wrote those rounds seconds apart. Then only a ceiling is left: how much may leave the pool in an hour, set by its owners.
- Whoever controls the first source can fake its history. Then, if the second agrees, the lock pays at once.
- At a pool built like the two that lend today, somebody in debt [took collateral out](https://stellar.expert/explorer/testnet/tx/22afc3a18155221133a864e61d705b907412e2a27cdd862a523af6aab3554588) at a false price. There the lock checks new loans only.

[What gets through](https://firebreak-stellar.vercel.app/#/limits) · [What the lock can't do](README.md#what-it-cant-do) · [Every way we know to beat it](docs/HOW-TO-BEAT-FIREBREAK.md)

## The four criteria

| | Where to look | Check it | What is missing |
|---|---|---|---|
| **Working product** | The full lie, paid by one pool and refused by the other in the same second. A copy of Blend's own web app [borrows through the lock](packages/adapter/README.md) | `bash scripts/try-worst-price.sh`, with new wallets of your own | It runs on the test network only, and nobody has audited it |
| **Innovation** | [The switch](docs/DOOR.md#how-it-works) gives a running pool a check, though it has [no place for one](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/submit.rs). [The look back](docs/WORST-PRICE.md) at the feed's last 20 prices happens inside the loan | [The lock's code](contracts/firebreak-door/src/lib.rs), called `door` there | A full lie that lasts gets through |
| **Market fit** | [The first market](docs/FIRST-MARKET.md), and [pool by pool](docs/WHO-NEEDS-IT.md) | [Any pool on our site](https://firebreak-stellar.vercel.app/#/check) | Nobody uses it or has asked for it. At the two pools that lend today it checks new loans only |
| **Code quality** | [Tests](contracts/firebreak-door/src/test) on Blend's own pool code. GitHub [builds and signs the contracts](docs/OUTSIDE-CHECKS.md#check-that-the-contracts-were-built-from-this-code) | `bash scripts/verify.sh` | An audit, and a review by Blend. [Open risks](SECURITY.md) |

## Market fit

| | Checked on 28 December 2026 |
|---|---|
| Who needs it first | Teams about to open a pool on Blend v2 or BLNT V3. Four such pools opened in 2026 |
| Is there money for this kind of check | Stellar's community fund [awarded Nectar](https://communityfund.stellar.org/submissions/recwkEB0Fv7b0cGv2) $75,000, with $8,000 of it for a stop against February's kind of attack. Nectar built its own |
| The way in | [One page with every call](docs/NEW-POOL.md) for a new pool with the lock, on the test network |
| Best argument against us | They can put the check [into their price source](docs/WHY-NOT-A-FEED.md) instead |

## What others do

Venus on BNB Chain and Inverse's FiRM have rules like our second check, built into their own code. Other entries here have price sources that compare several feeds, such as [Price Guard](https://github.com/Plutoski/price-guard), which we only read. For a new pool such a source can be [better](docs/WHY-NOT-A-FEED.md#with-three-sources). A running pool [can't change its source](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/config.rs).

New here, as far as we found: at a Blend pool, each new loan is checked against the lowest and highest of the feed's last 20 prices, inside the loan itself, with no change to the pool's code.

[Every claim with its source](CLAIMS.md)
