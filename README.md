# Firebreak

On 22 February 2026 one false price let an attacker borrow $10.87 million from one pool on Stellar: YieldBlox, a lending pool on Blend's code. The pool's own price check refused the bad price once, then accepted it when it came again ([what happened](docs/DETAILS.md#the-incident-22-feb-2026-utc)).

<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/img/press-still.png"><img src="docs/img/press.gif" width="560" alt="Every price source lies, and two equal test pools get the same request. $98.57 is taken from the pool without a lock, and $0 from the pool with it. Afterwards both pay an honest loan of 5 XLM."></picture>

One press on our page, on Stellar's test network, 28 Dec 2026. Waiting sped up 8 times.

**Firebreak is a lock that a lending pool on Blend's code puts in front of its loans: when a price is pushed, the check inside it refuses the loan, and no money leaves the pool.**

<!-- top:start (scripts/proof-table.ts) -->
Every price source lied, at two equal test pools in the same second: the pool that only compares its two sources [paid](https://stellar.expert/explorer/testnet/tx/b26e44930513c435e0aecd574f53bfd38be869d59c7c5268b34dd751ed038b36), the pool with the lock [refused](https://stellar.expert/explorer/testnet/tx/9fd322c7c6a81a630dfb8b6a34ad2e586e2efb334a7118d40993a1914d5e491e).

The deployed lock is the current default build: [`CCANNQ2T2MVGUECRWHTW5DVNBUA3MQVW27JS74OMSSHKXWIW2HIWQR6B`](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52399536091), built again byte for byte. The earlier lock still runs its pools and log.
<!-- top:end -->

**Who could take it first:** Fixed v2.1, a pool on Blend's code that lends today and holds $107.0 million, could install the lock through its status admin, with 4 of 7 signatures. One account holds 99.7% of the XLM there, so its owner would have a say too. Our advice to its owners is not to install it yet, before an audit ([why](docs/WHO-NEEDS-IT.md#the-way-to-a-real-pool)). They have not agreed to anything. [The testnet copy of exactly that setup](deployments/testnet-switch.json): the false loan was [refused through the lock](https://stellar.expert/explorer/testnet/tx/03cdf0c67a6f34cfdddb93de13750b14bc2ea6565b3112a83545dc2df2017781), the owners went in with [one call](https://stellar.expert/explorer/testnet/tx/e919a35085def9a350f254f6d86717684883be875402e1f0ab37789696f3b055) and [a second](https://stellar.expert/explorer/testnet/tx/7284cfffe0fa51a8e5fa4a44fc1fb7c82792f76b57668ce0c91c0e182b03022b), and out with [one](https://stellar.expert/explorer/testnet/tx/0197421aa4848cb55c69b4d910a3cd8c2820a7522fb02bd61844fcdfbd186290).

**What it stops:** a price lie of up to an hour and a half, in our test with a full price history. The lock then lends only the honest limit, while a pool that only compares two sources lends about a hundred times more ([the table](#the-full-lie-every-price-source-is-false)).

[![Try to steal from it](docs/img/button.svg)](https://firebreak-stellar.vercel.app/#/rob) **[Judge guide](JUDGE.md)** · [Where it loses](#where-it-loses)

## The lock and the check inside it

**The lock** ([firebreak-door](contracts/firebreak-door), the current build) sits in a lending pool on Blend's code. In **the check inside it** ([firebreak-core](contracts/firebreak-core)), two price sources must agree, and the price must be fresh and without a sudden jump. The pool pays a loan only after the check passes. When the price is false, the loan is refused. [Try it in the browser](https://firebreak-stellar.vercel.app/), with pretend money and no wallet.

[More](https://firebreak-stellar.vercel.app/#/archive): the switch, guardian, policy, memory feed, earlier lock, census and other tries. Nothing was deleted.

## In short

**On a real feed as well:** in [one recorded run](deployments/testnet-reflector.json), the first source is Reflector's real test-network feed; the second is ours, and we made it lie. The honest loan went through, the loan at our false price was [refused](https://stellar.expert/explorer/testnet/tx/b60a2c451d36596b79a8d939a9c3b61878937d18dbdf745dfdc536d8187d9843) with `Abnormal`, and the next honest one went through. `node scripts/reflector-testnet.ts` does it again.

**Reflector with the lock in front:** a new instance of the deployed lock's code is the admin of a new pool on Blend's code whose oracle, and the lock's first source, is Reflector's real test-network feed through our translator. The pool has one reserve: XLM lent against XLM. Twice, an honest loan was paid, the loan at our false second price was [refused](https://stellar.expert/explorer/testnet/tx/f300308b889bbe68515d719412958246452b2939213e2351452a816461f99179) with `Abnormal`, and the next honest one was paid. [Record](deployments/testnet-reflector-lock.json); `node scripts/reflector-lock.ts` does it again.

**The way in is one line in your contract, after a short setup.** Where it pays out, it [asks our check first](docs/ANY-APP.md). If the price has just jumped, is too old, or has no second source that agrees, the payment fails. [Look at a price now](https://firebreak-stellar.vercel.app/#/price), without a wallet: that page only reads and warns.

**The strongest example is the lock for lending pools.** The lock asks the same check inside each loan, and counts at the worst of the last 20 prices. [Test your pool plan](https://firebreak-stellar.vercel.app/#/plan): free, simulated, no wallet.

**Our tests catch planted mistakes.** A free tool, cargo-mutants, made every mistake it could in our five contracts, one at a time. Of the 794 that compiled, our tests caught 786, and we proved that the other 8 change nothing. Both locks count, so the code they share is in twice. [The count](eval/planted-bugs/README.md)

**For whoever writes a contract that pays out by a price.** A team that opens a lending pool is the example we built out furthest.

## The full lie: every price source is false

A borrower leaves something valuable as security, called collateral. If its price is faked, the pool lends far more than it is worth. [Set up as we describe](docs/DOOR.md#limits), a pool refuses loans [around the lock](docs/DOOR-ATTACKS.md#past-the-lock).

<!-- pair:start (scripts/proof-table.ts) -->
Two equal test pools got the same request in the same second: 612.49 XLM ($98.57) for collateral worth $1.62. Every price source lied. This is the first recorded round after we set both locks to want at least 18 of the 19 earlier prices.

- **The pool that only compares its two sources [paid](https://stellar.expert/explorer/testnet/tx/b26e44930513c435e0aecd574f53bfd38be869d59c7c5268b34dd751ed038b36).**
- **The pool with our lock [refused](https://stellar.expert/explorer/testnet/tx/9fd322c7c6a81a630dfb8b6a34ad2e586e2efb334a7118d40993a1914d5e491e).**

| With a complete price history, the lie has lasted | The lock lends on $100 | Comparing two sources alone lends |
|---|---|---|
| up to 90 minutes | $67, the honest limit | $6,749 |
| 95 minutes | $6,749 | $6,749 |
| 95 minutes, with a ceiling of $500 an hour | $499 | $499 |
<!-- pair:end -->

## What is new

A running pool built with Blend has [no place to add an outside check](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/submit.rs) to its loans. Firebreak uses the pool's own minimum-collateral setting to open and close it. Out of reach, it makes the pool refuse every loan. For a loan that passes two checks it goes down and up in one transaction:

1. Do two price sources agree?
2. Would the collateral cover the loan at the worst of the feed's last 20 prices?

Behind both stands a ceiling: how much may leave the pool in an hour, whatever the prices say.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/img/inside-dark.svg"><img src="docs/img/inside-light.svg" width="340" alt="One refused loan in five steps. Two price sources agree, both lie. Our lock opens the pool, the pool sends 612.49 XLM, our lock closes the pool. The loan is not covered at the lowest of the last 20 prices, so all of it is undone and the thief gets $0."></picture>

The lock can't freeze a pool in a crash: [repaying and liquidations go on](docs/DOOR.md#when-a-price-really-crashes), also at a false price. [Every step](docs/DOOR.md#how-it-works)

## Who it is for

[116 awake contracts](docs/WHO-READS-PRICES.md) rely on a price feed, 89 on one company's (28 December 2026). None asked us.

On [a copy of the main network's real feeds](docs/ANY-APP.md#on-a-copy-of-the-real-feeds), our sample vault with the check lent at the real XLM prices and refused when one source was false. When both had lied long enough, it paid too much. With EURC it refuses everybody.

The whole lock fits a new pool on Blend's code:

- **We found on 28 December 2026:** 10 of the 15 opened pools were open [within 90 minutes](packages/census/demand/demand-2026-12-28.md) of being created, on Blend's code or a copy of it. 21 of 42 awake lending pools with a price feed [rely on one company's](docs/WHO-READS-PRICES.md). That alone doesn't make a pool weak.
- **Why now:** a Blend pool [keeps its price source for good](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/config.rs), so you choose before opening. The [four pools that opened in 2026](docs/WHO-NEEDS-IT.md#which-lock-fits-which-pool) on code that the whole lock fits hold $107.6 million, $107.0 million of it in one.
- **Others say it too,** though not about us. [Stellar's foundation and BLNT's draft guide](docs/FIRST-MARKET.md#the-need).

<!-- numbers:start (scripts/proof-table.ts) -->
[![$582.7 million taken by wrong prices since 2020. 57 lending protocols. $216.2 million came back](docs/img/number-1.svg)](eval/attacks-elsewhere/README.md)
[![$10.87 million of it from YieldBlox on Stellar. One false price on 22 February 2026](docs/img/number-2.svg)](docs/DETAILS.md#the-incident-22-feb-2026-utc)
[![$6,749 to $67 lent on $100 while all sources lie. Without and with our second check, in our test](docs/img/number-3.svg)](docs/WORST-PRICE.md#what-it-stops)

[![Live count: thefts our test pool paid. With the lock, while every source lies](https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/worst-price-log/badge.svg)](https://github.com/Dakshhhhh-ops/firebreak/tree/worst-price-log)
<!-- numbers:end -->

| Who | When | What you get | Free, no wallet |
|---|---|---|---|
| **Your contract pays out by a price** | Before you trust it | If that price is fit to use now | [Check it](https://firebreak-stellar.vercel.app/#/price) |
| You open a pool on Blend's code | Before you create it | Which false prices would empty it, simulated | [Test your plan](https://firebreak-stellar.vercel.app/#/plan) |
| You lend | Before a deposit | Which pools hold your money, and how each checks a price | [Look it up](https://firebreak-stellar.vercel.app/#/check) |

## Hard questions

**Why not just a better price feed?** A feed that reads three sources follows two that lie. In [our simulation](docs/WHY-NOT-A-FEED.md#with-three-sources) of two such hours, a pool lost $11.46 million with such a feed and $1.34 million with the lock, there without its second check. The lock's hourly ceiling kept the loss smaller. Same lie, no app changed: a new pool whose price feed is [a price feed of ours that remembers its last prices](deployments/testnet-memory-feed.json). It gives no price when the check refuses or prices moved over 15% in about 95 minutes. A real move over 15% silences it too, and while it is silent nobody can borrow, take out security or start a liquidation. A slow lie, one under 15%, or one that outlasts the window passes. Only new pools can use it. Testnet only, unaudited, nobody uses it.

**Who pays?** Nobody yet. On the main network the lock would cost a new pool [about 235 XLM in the first year](docs/NEW-POOL.md#what-it-costs), without insurance and audit. A loan costs [about 0.02 US cents more](eval/lock-bill.md), measured on the test network.

[Why not wait for an audit?](docs/FIRST-MARKET.md#hard-questions)

## Try it

No `make` on Windows? Each target is these plain commands, copied from the [Makefile](Makefile):

| Target | Plain commands |
|---|---|
| `make demo` | `cargo run --locked -q -p firebreak-watcher -- replay-feed` |
| `make test-rust` | `cargo test --locked --release -p firebreak-watcher -p firebreak-backfill -p firebreak-replay-lab -p firebreak-compare` |
| `make verify` | `bash scripts/verify.sh` |
| `make eval` | `cargo run --locked --release -p firebreak-backfill --bin evaluate` |
| `make replay` | `cargo run --locked --release -p firebreak-replay-lab` |
| `make census` | `cd packages/census && npm ci && npm run census` |
| `make web` | `cd packages/web && npm ci && npm run dev` |

`make test-contracts`, `make test-js`, `make lock` and the `compare` targets are longer: copy them from the [Makefile](Makefile) as they stand, in Git Bash.

[Run it yourself](https://firebreak-stellar.vercel.app/#/run): no install, 4 steps, about 2 minutes of waiting. The last attacks [a copy of a real pool](https://firebreak-stellar.vercel.app/#/copy), without its team and at an assumed price. Two of its four lies get past the lock.

[Run our tests](https://firebreak-stellar.vercel.app/#/test): your own browser makes 10,000 random tries at the lock's real contract file. [What got through in ours](docs/VERIFICATION.md#what-we-tested)

From a terminal, with Node 22.18 or newer:

```sh
git clone https://github.com/Dakshhhhh-ops/firebreak && cd firebreak
npm ci --prefix packages/sdk
node scripts/new-pool.ts --plan   # your calls for a pool with the lock, nothing is sent
```

```text
[…]
22 calls: 15 by the owner, 1 by whoever pays the insurance, 6 that anyone may send. Nothing was sent. […]
[…]
22. Anyone: update_status on the pool
[…]
```

## Where it loses

- It is beaten by a lie that lasts 95 minutes, and by two price sources that lie together from the start. Test network only, unaudited, nobody outside uses it.
- One lie beats the lock on [the steal page](https://firebreak-stellar.vercel.app/#/rob), with pretend money and no wallet. Or [watch it play](https://firebreak-stellar.vercel.app/#/rob/play).
- Two of the four lies get past the lock on [a copy of a real pool](https://firebreak-stellar.vercel.app/#/copy), without its team and at an assumed price.
- A full lie that lasts gets past it, and so does a slow climb. In our test, with a complete price history, the lock held until every price had been false for 95 minutes. It can give way sooner when a price has been missing for long, or right after a real, hard price move. Then only the ceiling is left. [Why sooner](docs/WORST-PRICE.md#what-it-doesnt-stop)
- It refuses honest loans. Of 100 real ones at the two pools that lend today, from 17 to 27 December 2026, it refuses 12: six by [a ceiling of 5%](docs/REHEARSAL.md) of the deposits, [six by the second check](eval/worst-price/README.md). That check refused 6.4% of what it saw, and our target was 5%.
- **At those two pools it checks new loans only. People already in debt can [take collateral out](docs/DOOR.md#what-the-switch-leaves-open) at a false price.**
- It doesn't see liquidations. A false price can still sell somebody's collateral.
- There is a way around it with a collateral factor of 100%, and at those two pools [if they are kept "on ice"](docs/DOOR.md#a-pool-whose-admin-can-only-set-the-status), not frozen.

[All limits](https://firebreak-stellar.vercel.app/#/limits) · [Every limit](docs/DOOR.md#limits) · [How to beat it](docs/HOW-TO-BEAT-FIREBREAK.md)

## What we tested

- The full lie runs again [about every ten minutes](https://github.com/Dakshhhhh-ops/firebreak/tree/worst-price-log). Those lies are all sudden.
- In [one run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52287590101) five made-up people who choose every price made 171,691 random calls on Blend's pool code. Every loan that passed was covered at the worst of the last 20 prices.
- In [one night run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52296674900) 14 jobs made 22,417,075 random calls on 3,698 seeds. In six jobs both price sources lied at once, or climbed slowly, after two honest hours. No call there opened more debt than the ceiling counted. In six other jobs a second program, written apart, checked every step on recorded prices with false ones mixed in. They agreed every time. There the lock also passed 63,660 debts that nobody could pay any more to the pool's backstop, after price moves and liquidations. That loss falls on the people with money in the backstop. The lock does not stop bad debt, it only hands it on. `node scripts/worst-price-night.ts all 14 <folder>`

Blend's [code](vendor/README.md) is real, the test [prices and money](docs/DETAILS.md#testnet) are ours. [Every test, also what went wrong](docs/VERIFICATION.md#what-we-tested)

[Which rule is in which file](docs/ARCHITECTURE.md) · [All pages](docs/README.md) · [Earlier versions](docs/README.md#earlier-versions) · Built for [Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit), [first commit](https://github.com/Dakshhhhh-ops/firebreak/compare/76d0d49...main) 15 December 2026, 22:51 UTC · MIT licence, except other teams' files in [vendor/](vendor) and eval/
