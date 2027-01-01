# More

The lock ([firebreak-door](../contracts/firebreak-door)) is the product. Everything else we built is here, and nothing was deleted.

- **The switch** ([firebreak-switch](../contracts/firebreak-switch)): lets a pool whose admin can only set the status use the lock, for new loans only. [SWITCH.md](SWITCH.md). At some other pools on Blend's code, mainnet accepted the full install's calls as their admin, simulated, nothing sent ([how many, in the dry run](MAINNET-DRYRUN.md)).
- **The guardian, or emergency stop** ([firebreak-guardian](../contracts/firebreak-guardian)): an older, separate tool that ends new loans after a bad price. A prepared attacker [can be faster](RACE.md). [INSTALL.md](INSTALL.md)
- **The policy engine** ([firebreak-policy](../contracts/firebreak-policy)): holds each asset's price rule, which the lock asks. [Where everything is](README.md#where-everything-is)
- **The memory feed** ([firebreak-feed](../contracts/firebreak-feed)): below.
- **The earlier lock**, which still runs its pools and log: [what left the main branch](README.md#what-left-the-main-branch), [ATTACK-LOG.md](ATTACK-LOG.md)
- **The archive on the site**, with the census and other tries: [#/archive](https://firebreak-stellar.vercel.app/#/archive)
- **The shadow watch**, what lock v3's frozen rule would have said each round on real mainnet data, read-only, counts only: [#/watch](https://firebreak-stellar.vercel.app/#/watch)

## The memory feed

**Why not just a better price feed?** A feed that reads three sources follows two that lie. In [our simulation](WHY-NOT-A-FEED.md#with-three-sources) of two such hours, a pool lost $11.46 million with such a feed and $1.34 million with the lock, there without its second check. The lock's hourly ceiling kept the loss smaller. Same lie, no app changed: a new pool whose price feed is [a price feed of ours that remembers its last prices](../deployments/testnet-memory-feed.json). It gives no price when the check refuses or prices moved over 15% in about 95 minutes. A real move over 15% silences it too, and while it is silent nobody can borrow, take out security or start a liquidation. A slow lie, one under 15%, or one that outlasts the window passes. Only new pools can use it. Testnet only, unaudited, nobody uses it.

## From the front page

These parts were on the front page ([README](../README.md)), word for word.

One press on our page, on Stellar's test network, 28 Dec 2026, with the earlier lock (the same loan rule as lock v3, the current version). Waiting sped up 8 times.

<!-- top:start (scripts/proof-table.ts) -->
Every price source lied to two equal test pools in the same second. The pool that only compares its two sources [paid](https://stellar.expert/explorer/testnet/tx/7139586def1cd33dc9b9e6991872ff6e423422fae18d3cbbf07139ba12bc6841); the pool with lock v3, the current version, [refused](https://stellar.expert/explorer/testnet/tx/9fe30926188dca037cbe87bdf2382873708066a37224ad992839eb2ce94ed14e). The lock refuses in one of two ways. A loan not covered at the worst recent price fails, and nothing moves (error #8, as here). A price that jumped, is too old or has no second source that agrees is refused inside a transaction that succeeds, answers `Refused` (`Abnormal`) and lends nothing.
<!-- top:end -->

**With a real price feed:** a new test pool on Blend's code and lock v3 both read Reflector's real test-network feed. The loan at our false second price was [refused](https://stellar.expert/explorer/testnet/tx/319e4f112d3af6e9f0b81e09f67cc1eb2b2fba0e6adca2816487f9bb7e166a90); honest loans before and after it were paid.

**How:** the lock becomes the pool's admin and sets one Blend setting, `min_collateral`, so high that Blend itself refuses every loan, and every withdrawal of collateral while in debt, that doesn't come through the lock. For a request whose prices pass, the lock lowers it inside the same transaction and raises it again. Blend's code stays as it is, no bot has to watch, and the pool keeps its price feed ([the code](../contracts/firebreak-door/src/lib.rs#L635-L708)).

**Who pays, and what:** the pool's owner, about 282 XLM a year for a pool like Fixed v2.1 ([the bill](ADOPT.md#what-it-costs-in-xlm)), against [what one false price took](DETAILS.md#the-incident-22-feb-2026-utc) from one pool on 22 February 2026. Step one is free: `npx firebreak-check` with the pool's address reads the pool on real mainnet data, read-only.

**Who installs it:** first, a team about to open a pool on Blend's code, because the whole lock fits there and a pool keeps its price feed for good ([why that pool first](FIRST-MARKET.md)).

**What anyone can use on the main network today, read-only, no owner needed:** the lock's price check on a Blend pool's real prices, as `npx firebreak-check` with the pool's address, as the MCP server `npx -y firebreak-mcp`, or [on our page](https://firebreak-stellar.vercel.app/#/price).

**Why not just use more price sources?** A pool that is already open can never change its feed. And a feed that takes the price two of three sources agree on follows them when two lie together, with no limit on the loss; the lock's hourly ceiling still sets one ([the comparison](WHY-NOT-A-FEED.md)).

**Doesn't Reflector cap jumps now?** Since 22 December 2026 its code moves a price by at most 2% for each minute of the feed's timeframe, 10% a round on its 5-minute feeds ([the commit](https://github.com/reflector-network/reflector-node/commit/cb138a3)); we don't know if every feed has it. A false price that climbs at that pace was still paid at a pool without the lock after 10 to 20 minutes. The lock with an honest second price refused all 69 rounds; if both sources climb together it pays too, up to its hourly ceiling ([the test](../eval/second-sources/README.md#a-feed-that-climbs-and-two-that-climb-together)).

**The same false price, stored N times:** the YieldBlox pool's setup paid at N=2, lock v3 at N=20 when both sources lie, and never with one honest source ([the table](JUDGE-MORE.md#the-same-false-price-stored-n-times)).

Check it yourself: `npm run proof` asks the chain for every transaction and contract on this page. The deployed lock is [this code, byte for byte](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52482353253). Check who built it, without trusting us: `gh attestation verify deployments/wasm/firebreak_door_v3.wasm --repo Dakshhhhh-ops/firebreak`. GitHub's signature says this exact file was built from commit [`7f3cb44`](https://github.com/Dakshhhhh-ops/firebreak/commit/7f3cb44863ea8cb26b3a190495a55ab2a51f4490) by our [same-code workflow](../.github/workflows/evidence-same-code.yml), and [the chain runs this exact file](https://api.stellar.expert/explorer/testnet/contract/CCQLTOYU4SFDXSCOEI7EHPMBRAY5NZRIIERUHCLP2JEYQNFUTNCPUE3Z). The earlier lock can't be checked this way by an explorer, because its file has no `source_repo` entry. Live counts: `node scripts/worst-price-log.ts count`, `node scripts/attack-log.ts count`, `bash scripts/verify.sh`, `node scripts/planted-bugs/count.ts check`.

**On real main-network prices, read only:** the lock would have refused all three loans of the 22 February 2026 attack, and since then it refused an honest price at 11 of 88,958 rounds (0.012%) at the two Blend pools that lend today. This is the loan rule, the same in the earlier lock and v3; the replay does not cover v3's liquidation change. The rule was made after February was public, so February is not unseen data. [The replay](MAINNET-REPLAY.md), `node eval/mainnet-replay/replay.ts`.

How it works on one page: [DOOR.md](DOOR.md#how-it-works-line-by-line) · Honest loans it refuses, each number with its data: [REHEARSAL.md](REHEARSAL.md#how-many-honest-loans-the-lock-refuses) · Put it in front of a pool, and take it out, with one command: [NEW-POOL.md](NEW-POOL.md) (it installs the earlier lock, `3e0ff529`)

## Limits

- **Test network only, unaudited, nobody outside uses it.** Both price sources in the proof above are ours. The runs with a real outside feed are the three with Reflector: [on its own](../deployments/testnet-reflector.json), [with the earlier lock in front](../deployments/testnet-reflector-lock.json) and [with lock v3 in front](../deployments/testnet-reflector-lock-v3.json).
- **It is beaten by a lie that lasts 95 minutes, and by two price sources that lie together from the start.** In our test, with a complete price history, the lock held until every price had been false for 95 minutes. It can give way sooner when a price has been missing for long, or right after a real, hard price move. Then only the hourly ceiling is left. On the network, with every price in the window false, the lock [paid](https://stellar.expert/explorer/testnet/tx/80aeaca816d2f586fcab50236c59a315d83f8a648f7f0c24bf8e7559e8c90f30), and then the ceiling [refused](https://stellar.expert/explorer/testnet/tx/4a4a37f0bac38c6446caf59679c37cd1bfdd8b43c1e2dfc424659e2cd3938b9e) a second wallet. [Why sooner](WORST-PRICE.md#what-it-doesnt-stop)
- **An owner that is one key can switch the lock off or change its settings at once. A real install with `install-lock.ts` needs `--owner-delay`; `--no-owner-protection-test-only` lets one key own the lock at once on test pools, with a loud warning. We recommend a multisig as the delay's admin.** With that signature alone and no delay, [`give_back`](../contracts/firebreak-door/src/lib.rs) hands the pool to any address as a plain Blend pool, `set_rule` changes an asset's ceiling and allowed gap, and the owner runs Blend's admin calls (status, reserves, `min_collateral`) through the lock. No call changes the owner.
- **A false price can still start a liquidation,** as at every Blend pool, and a liquidator who repays at once can fill it. If every source lies together, a liquidator who keeps the debt gets past the price check too, as in a real crash. Then only the worst-price rule and the ceiling stand.
- **In a real crash a liquidator who keeps the debt gets through only if every second source is fresh and agrees.** If a second source is missing or stale, that liquidator is refused until the price settles ([`confirmed`](../contracts/firebreak-door/src/lib.rs)). A Chainlink second source counts as missing there. Filling and repaying in one request is not affected. [What the lock does with liquidations](#liquidations)
- **One agreeing second source is enough to pass the check.** It trips only if every fresh second source disagrees, so that one broken source can't freeze a pool. The owner can switch on a strict mode, `set_require_all_refs`: then a loan, or collateral that leaves a debt, needs every second source fresh and close to the price. It refuses more honest loans when a feed is slow or noisy, so it is off by default.
- **It refuses honest loans.** Of 100 real ones at the two pools that lend today, from 17 to 27 December 2026, it refuses 12: six by [a ceiling of 5%](REHEARSAL.md) of the deposits, [six by the second check](../eval/worst-price/README.md). That check refused 6.4% of what it saw, and our target was 5%.
- **The two pools that lend today could only take it through [the switch](SWITCH.md), and the switch checks new loans only.** There, people in debt can [take collateral out](DOOR.md#what-the-switch-leaves-open) at a false price. The lock on its own checks those withdrawals as well.
- There is a way around it with a collateral factor of 100%, and at those two pools [if they are kept "on ice"](DOOR.md#a-pool-whose-admin-can-only-set-the-status), not frozen.

| | What it is |
|---|---|
| **Real** | Blend's pool code from the main network ([vendor](../vendor/README.md)), Reflector's test-network feed in three runs ([alone](../deployments/testnet-reflector.json), [with the earlier lock](../deployments/testnet-reflector-lock.json), [with lock v3](../deployments/testnet-reflector-lock-v3.json)), the census of pools on the main network and the real loans we replayed ([real loans](../eval/real-loans/README.md)) |
| **Made for the demo** | The test pools, their tokens and money, both price sources in the main proof, and every attacker: all ours, on the test network |
| **Missing** | Outside users ([none](FIRST-MARKET.md#users)), an audit, a deployment on the main network, a yes from any pool's owners |

[All limits on the site](https://firebreak-stellar.vercel.app/#/limits) · [Every limit](DOOR.md#limits) · [How to beat it](HOW-TO-BEAT-FIREBREAK.md) · **[Judge guide](../JUDGE.md)**

## What is new

A running pool built with Blend has [no place to add an outside check](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/submit.rs) to its loans. Two things here are ours, on [Blend's pool code as it is](../vendor/README.md):

1. **Blend's own minimum-collateral setting used as a lock.** The lock holds the pool's `min_collateral` out of reach, so the pool refuses every loan. For a request that passes, it lowers the number, passes the request on and raises it again, all in one transaction ([`forward`](../contracts/firebreak-door/src/lib.rs)).
2. **Collateral counted at the worst of the last 20 prices, with an hourly ceiling behind it.** The loan passes only if the collateral would still cover it at the lowest of the feed's last 20 prices ([the rule](WORST-PRICE.md)). The ceiling caps what may leave the pool in an hour, whatever the prices say.

Before both, the lock asks whether two price sources agree. That first check is not new: others compare or combine sources, and Venus on BNB Chain already checks prices inside the loan (its owners' votes [for one asset](https://api.venus.io/governance/proposals/617) and [for the rest](https://api.venus.io/governance/proposals/630)).

<picture><source media="(prefers-color-scheme: dark)" srcset="img/inside-dark.svg"><img src="img/inside-light.svg" width="340" alt="One refused loan in five steps. Two price sources agree, both lie. Our lock opens the pool, the pool sends 612.49 XLM, our lock closes the pool. The loan is not covered at the lowest of the last 20 prices, so all of it is undone and the thief gets $0."></picture>

[Every step](DOOR.md#how-it-works)

## Liquidations

Liquidators who fill and repay in one request go through. A liquidator who keeps the debt goes through in a real crash, when every second source is fresh and agrees with the new price, and the debt taken over must still be covered at the worst recent prices. A pushed price that one source contradicts is still refused.

- **Starting a liquidation** is the pool's own call, not the lock's. A false price at the pool can start one, as at every Blend pool.
- **A liquidator who fills and repays in the same request goes through at any price,** also while the lock refuses loans. Blend lets a request through when it ends without debt, even while the lock holds the pool shut ([`forward`](../contracts/firebreak-door/src/lib.rs)).
- **A liquidator who keeps the debt goes through the lock.** The lock judges the price of every asset in the auction, counts the debt taken over against the hourly ceiling like a loan, and refuses a fill mixed with a loan or a withdrawal (test `a_liquidator_who_keeps_the_debt_needs_the_door`).
- **In a real crash it is not held up.** In our test USTRY falls 20% in one round, for real, on both sources. When the check calls a price abnormal, a fill alone still goes on if every second source is fresh and agrees with that price. What it takes over must still be covered at the worst of the last 20 prices. Debt alongside the fill waits until the new price counts as normal, 50 minutes after the first round in that test (test `in_a_crash_a_liquidator_who_keeps_the_debt_gets_through`).
- **A pushed price is still refused** when a second source contradicts it (test `a_fill_is_judged_by_what_it_brings`, all three in [blend.rs](../contracts/firebreak-door/src/test/blend.rs)).
- **On the network,** at the deployed lock and its own test pool: when both test sources fell together, a liquidator who kept the debt [went through](https://stellar.expert/explorer/testnet/tx/464c1dddd8402351c988af5c8223292e7e419521a70ec54558f13d517eeda35f). When only one fell and the other contradicted it, the same fill was [refused](https://stellar.expert/explorer/testnet/tx/ee40b6a4e8abe42b5929747e313a377aac7e9ad42f3e54f990f9b8fa765684c7) ([record](../deployments/testnet-liquidation-v3.json)).
- **What it can't tell apart:** if every source lies together, the lock sees the same thing as a real crash. Then only the worst-price rule and the ceiling stand.
- **Collateral that leaves a debt** meets the same price check and worst-price rule as a loan (test `collateral_leaves_a_debt_only_at_honest_prices`, in [worst.rs](../contracts/firebreak-door/src/test/worst.rs)). On the network the lock refused it at the false price, above.

## Borrowers in a false crash

Lock v3 partly protects borrowers. We tried it on Stellar's test network with two new pools on Blend's code. They are the same in everything but the lock: one factory, the same assets, loan rules and price sources. Every wallet and every price source is new ([script](../scripts/borrower-crash.ts), [record](../deployments/testnet-borrower-crash.json)).

- A borrower took the same healthy loan in each pool: sUSDC against XLM.
- We made only the pools' own price source say XLM fell 20%. The two second sources kept the true price.
- **Without the lock,** a liquidator started a liquidation, took over the borrower's debt, and [took 48% of the borrower's XLM](https://stellar.expert/explorer/testnet/tx/23b82a1c943d68726f020e6db6e91b7aba5ee8b330188c5f35d6ad497238af9d).
- **With lock v3,** the liquidation started too, because starting one is the pool's own call. When the liquidator tried to take over the debt through the lock, the lock [refused](https://stellar.expert/explorer/testnet/tx/8a7a5a4c281897fd9889677ca405bec7fba08e21b4b6b8a2a3f6997c19dd8457). The borrower kept all of the XLM, and still had it when the price came back.

What it does not stop:

- **A liquidator who repays the debt in the same request goes through at any price.** Blend lets a request that ends without debt through, even while the lock holds the pool shut, so a false price can still sell a borrower's collateral that way (see [Liquidations](#liquidations)). Our February simulation puts the worst case at this, in [CLAIMS.md](../CLAIMS.md)'s words: "The lock paid no loan, but **$40,000 left through a false liquidation** in the worst case."
- **The auction stays open after the price comes back.** Blend doesn't look at the borrower's health again when someone fills it, and lets anyone close it only after a while. We asked lock v3 about the same fill once every source agreed again, with the auction still open, and did not send it: the dry run answered Done (`later` in the record). So whoever fills then takes the collateral at the true price, from a borrower who was healthy at that price.

## Who could take it first

On 22 February 2026 one false price let an attacker borrow $10.87 million from one pool on Stellar: YieldBlox, a lending pool on Blend's code. The pool's own price check refused the bad price once, then accepted it when it came again ([what happened](DETAILS.md#the-incident-22-feb-2026-utc)).

<!-- numbers:start (scripts/proof-table.ts) -->
[![$582.7 million taken by wrong prices since 2020. 57 lending protocols. $216.2 million came back](img/number-1.svg)](../eval/attacks-elsewhere/README.md)
[![$10.87 million of it from YieldBlox on Stellar. One false price on 22 February 2026](img/number-2.svg)](DETAILS.md#the-incident-22-feb-2026-utc)
[![$6,749 to $67 lent on $100 while all sources lie. Without and with our second check, in our test](img/number-3.svg)](WORST-PRICE.md#what-it-stops)

[![Live count: thefts our test pool paid. With the lock, while every source lies](https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/worst-price-log/badge.svg)](https://github.com/Dakshhhhh-ops/firebreak/tree/worst-price-log)
<!-- numbers:end -->

**Fixed v2.1**, a pool on Blend's code that lends today and holds $107.0 million, could install the lock through its status admin, with 4 of 7 signatures. One account holds 99.7% of the XLM there, so its owner would have a say too. Our advice to its owners is not to install it yet, before an audit ([why](WHO-NEEDS-IT.md#the-way-to-a-real-pool)). They have not agreed to anything. [The testnet copy of exactly that setup](../deployments/testnet-switch.json): the false loan was [refused through the lock](https://stellar.expert/explorer/testnet/tx/03cdf0c67a6f34cfdddb93de13750b14bc2ea6565b3112a83545dc2df2017781), the owners went in with [one call](https://stellar.expert/explorer/testnet/tx/e919a35085def9a350f254f6d86717684883be875402e1f0ab37789696f3b055) and [a second](https://stellar.expert/explorer/testnet/tx/7284cfffe0fa51a8e5fa4a44fc1fb7c82792f76b57668ce0c91c0e182b03022b), and out with [one](https://stellar.expert/explorer/testnet/tx/0197421aa4848cb55c69b4d910a3cd8c2820a7522fb02bd61844fcdfbd186290).

- **The pool census, on 28 December 2026:** 10 of the 15 opened pools were open [within 90 minutes](../packages/census/demand/demand-2026-12-28.md) of being created, on Blend's code or a copy of it. 21 of 42 awake lending pools with a price feed [rely on one company's](WHO-READS-PRICES.md). That alone doesn't make a pool weak.
- **How Blend's pools get their prices,** on real mainnet data, read-only, at ledger 66262701: 11 pools from Blend's pool factories, with 41 collateral assets. 24 of the assets sit behind one oracle with a price-jump limit, 8 behind one oracle with no limit, 0 behind two oracles, and the other 9 have a fixed price, a limit we can't see or a source we couldn't read ([counts only](../eval/census/RESULT.md), and why the dry run counts other pools: it adds forks of Blend with factories of their own, and leaves out pools never opened).
- **Why now:** a Blend pool [keeps its price source for good](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/config.rs), so you choose before opening. The [four pools that opened in 2026](WHO-NEEDS-IT.md#which-lock-fits-which-pool) on code that the whole lock fits hold $107.6 million, $107.0 million of it in one.
- **Others say it too,** though not about us. [Stellar's foundation and BLNT's draft guide](FIRST-MARKET.md#the-need).
- **Beyond lending:** [116 awake contracts](WHO-READS-PRICES.md) rely on a price feed, 89 on one company's (28 December 2026). None asked us.

| Who | When | What you get | Free, no wallet |
|---|---|---|---|
| **Your contract pays out by a price** | Before you trust it | If that price is fit to use now | [Check it](https://firebreak-stellar.vercel.app/#/price) |
| You open a pool on Blend's code | Before you create it | Which false prices would empty it, simulated | [Test your plan](https://firebreak-stellar.vercel.app/#/plan) |
| You lend | Before a deposit | Which pools hold your money, and how each checks a price | [Look it up](https://firebreak-stellar.vercel.app/#/check) |

**Who pays?** Nobody yet. On the main network lock v3 would cost about 282 XLM in the first year for a pool like Fixed v2.1, and less for a new pool, without insurance and audit ([the bill](ADOPT.md#what-it-costs-in-xlm)). A loan costs [about 0.02 US cents more](../eval/lock-bill.md), measured on the test network. [Why not wait for an audit?](FIRST-MARKET.md#hard-questions)

## The full lie: every price source is false

A borrower leaves something valuable as security, called collateral. If its price is faked, the pool lends far more than it is worth. [Set up as we describe](DOOR.md#limits), a pool refuses loans [around the lock](DOOR-ATTACKS.md#past-the-lock).

<!-- pair:start (scripts/proof-table.ts) -->
Two equal test pools got the same request in the same second: 612.49 XLM ($98.57) for collateral worth $1.62. Every price source lied. Both locks want at least 18 of the 19 earlier prices.

- **The pool that only compares its two sources [paid](https://stellar.expert/explorer/testnet/tx/7139586def1cd33dc9b9e6991872ff6e423422fae18d3cbbf07139ba12bc6841).**
- **The pool with our lock [refused](https://stellar.expert/explorer/testnet/tx/9fe30926188dca037cbe87bdf2382873708066a37224ad992839eb2ce94ed14e).** The transaction fails with error 8 (NotCovered), so nothing moves.
- **A borrower in debt asked to take collateral out at that price:** the first [let it out](https://stellar.expert/explorer/testnet/tx/49ba4025ae22b6bf579c551d4b2f003fe24e7c7c8498a39ee01f8d7ba786b48c), our lock [refused](https://stellar.expert/explorer/testnet/tx/4ed6cde84ff29778e0023d894e13233be8bacd0564db2cb1b027994de58d3f5d). A failed transaction here is the lock refusing (error #8); nothing moved.

| With a complete price history, the lie has lasted | The lock lends on $100 | Comparing two sources alone lends |
|---|---|---|
| up to 90 minutes | $67, the honest limit | $6,749 |
| 95 minutes | $6,749 | $6,749 |
| 95 minutes, with a ceiling of $500 an hour | $499 | $499 |
<!-- pair:end -->

<!-- build:start (scripts/proof-table.ts) -->
The deployed lock is v3, the current default build: [`CCQLTOYU4SFDXSCOEI7EHPMBRAY5NZRIIERUHCLP2JEYQNFUTNCPUE3Z`](https://stellar.expert/explorer/testnet/contract/CCQLTOYU4SFDXSCOEI7EHPMBRAY5NZRIIERUHCLP2JEYQNFUTNCPUE3Z), [built again byte for byte](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52482353253) on Linux ([record](../deployments/testnet-lock-v3.json)). The 28 December lock [`CCANNQ2T2MVGUECRWHTW5DVNBUA3MQVW27JS74OMSSHKXWIW2HIWQR6B`](https://stellar.expert/explorer/testnet/contract/CCANNQ2T2MVGUECRWHTW5DVNBUA3MQVW27JS74OMSSHKXWIW2HIWQR6B): earlier lock, still running.
<!-- build:end -->

## More proof

**On a real feed as well:** in [one recorded run](../deployments/testnet-reflector.json), the first source is Reflector's real test-network feed; the second is ours, and we made it lie. The honest loan went through, the loan at our false price was [refused](https://stellar.expert/explorer/testnet/tx/b60a2c451d36596b79a8d939a9c3b61878937d18dbdf745dfdc536d8187d9843) with `Abnormal`, and the next honest one went through. `node scripts/reflector-testnet.ts` does it again.

**Reflector with the lock in front:** a new instance of the earlier lock's code is the admin of a new pool on Blend's code whose oracle, and the lock's first source, is Reflector's real test-network feed through our translator. The pool has one reserve: XLM lent against XLM. Twice, an honest loan was paid, the loan at our false second price was [refused](https://stellar.expert/explorer/testnet/tx/f300308b889bbe68515d719412958246452b2939213e2351452a816461f99179) with `Abnormal`, and the next honest one was paid. [Record](../deployments/testnet-reflector-lock.json); `node scripts/reflector-lock.ts` does it again.

**Reflector's real feed, with lock v3 in front:** a new test pool on Blend's code reads Reflector's real test-network feed, and so does the lock as its first source. An honest loan was [paid](https://stellar.expert/explorer/testnet/tx/95fdb60ade9f2f7c63f7a4c9f7fb6538b28aad11045bfc59815e2c75be143dad), the loan at our false second price was [refused](https://stellar.expert/explorer/testnet/tx/319e4f112d3af6e9f0b81e09f67cc1eb2b2fba0e6adca2816487f9bb7e166a90) (`Abnormal`, a successful transaction that lends nothing), and the next honest one was [paid](https://stellar.expert/explorer/testnet/tx/82cb5755587e4c3f5816ecea8206bc15ae08ade90ccadc0ce38d2427fe182718) ([record](../deployments/testnet-reflector-lock-v3.json)).

**On a copy of the main network's state:** the earlier lock's exact code (`3e0ff529`) ran against a copy of main-network state at ledger 66249727, read-only, nothing sent: an honest loan passed and a false price was refused ([workflow](../.github/workflows/mainnet-copy.yml), [run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52501220335)). Lock v3's exact code (`5b65c0b3`) ran the same way at ledger 66250751: honest loans and withdrawals passed; a false-price loan, and a withdrawal only a false price covers, were refused ([run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52515280334)). Does that test ledger behave like mainnet? Without the lock, it replays 58 of 58 real mainnet requests at Fixed v2.1 with mainnet's results, byte for byte. 2 of the first 60 are left out, because the state before them could not be read ([how](../eval/mainnet-copy/README.md), `cargo test -p firebreak-replay-lab --test mainnet_fidelity`).

**Other contracts can ask the same check, with one line, after a short setup.** Where it pays out, it [asks our check first](ANY-APP.md). If the price has just jumped, is too old, or has no second source that agrees, the payment fails. [Look at a price now](https://firebreak-stellar.vercel.app/#/price), without a wallet: that page only reads and warns. On [a copy of the main network's real feeds](ANY-APP.md#on-a-copy-of-the-real-feeds), our sample vault with the check lent at the real XLM prices and refused when one source was false. When both had lied long enough, it paid too much.

**Our tests catch planted mistakes.** A free tool, cargo-mutants, made every mistake it could in our five contracts, one at a time: the two locks with v3 in [one run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52715820198), the other four contracts in earlier runs ([the switch and the rule](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52306856905), [the policy engine and the guardian](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52379989870)) on code unchanged since, which `node scripts/planted-bugs/count.ts check` confirms (GitHub shows some of these runs as cancelled because other parts were stopped; the parts counted here finished). Of the 815 that compiled, our tests caught 807, and we proved that the other 8 change nothing. Both locks count, so the code they share is in twice; the earlier lock compiles 156 of the 224 in the locks' code, the 68 others sit in v3-only code. [The count](../eval/planted-bugs/README.md). In an earlier run on just the code that v3 changed, it planted 23 more: 1 did not compile, and our tests caught all 22 ([run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52482386638), `cargo mutants -p firebreak-door --in-diff v3.diff`).

- The full lie runs again [about every ten minutes](https://github.com/Dakshhhhh-ops/firebreak/tree/worst-price-log), at the earlier lock, which has the same rule for loans. Those lies are all sudden.
- In [one run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52287590101) five made-up people who choose every price made 171,691 random calls on Blend's pool code. Every loan that passed was covered at the worst of the last 20 prices.
- In [one night run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52296674900) 14 jobs made 22,417,075 random calls on 3,698 seeds. In six jobs both price sources lied at once, or climbed slowly, after two honest hours. No call there opened more debt than the ceiling counted. In six other jobs a second program, written apart, checked every step on recorded prices with false ones mixed in. They agreed every time. There the lock also passed 63,660 debts that nobody could pay any more to the pool's backstop, after price moves and liquidations. That loss falls on the people with money in the backstop. The lock does not stop bad debt, it only hands it on. `node scripts/worst-price-night.ts all 14 <folder>`

Blend's [code](../vendor/README.md) is real, the test [prices and money](DETAILS.md#testnet) are ours. [Every test, also what went wrong](VERIFICATION.md#what-we-tested)

## Try it

[Run it yourself](https://firebreak-stellar.vercel.app/#/run): no install, 4 steps, about 2 minutes of waiting. The last attacks [a copy of a real pool](https://firebreak-stellar.vercel.app/#/copy), without its team and at an assumed price. Two of its four lies get past the lock. [Run our tests](https://firebreak-stellar.vercel.app/#/test): your own browser makes 10,000 random tries at the lock's real contract file.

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

**On npm, read-only, nothing signed:** [`firebreak-check`](https://www.npmjs.com/package/firebreak-check), a command (`npx firebreak-check XLM`); [`firebreak-mcp`](https://www.npmjs.com/package/firebreak-mcp), a server for AI clients with `check_price`, `would_lock_refuse` and `explain_refusal`; [`firebreak-sdk`](https://www.npmjs.com/package/firebreak-sdk), the library in TypeScript. They warn only: a price can change between an answer and a payment, so a contract uses [the check itself](ANY-APP.md). Source: [packages/cli](../packages/cli), [packages/mcp](../packages/mcp), [packages/sdk-dist](../packages/sdk-dist).

No `make` on Windows? Each target is these plain commands, copied from the [Makefile](../Makefile):

| Target | Plain commands |
|---|---|
| `make demo` | `cargo run --locked -q -p firebreak-watcher -- replay-feed` |
| `make test-rust` | `cargo test --locked --release -p firebreak-watcher -p firebreak-backfill -p firebreak-replay-lab -p firebreak-compare` |
| `make verify` | `bash scripts/verify.sh` |
| `make eval` | `cargo run --locked --release -p firebreak-backfill --bin evaluate` |
| `make replay` | `cargo run --locked --release -p firebreak-replay-lab` |
| `make census` | `cd packages/census && npm ci && npm run census` |
| `make web` | `cd packages/web && npm ci && npm run dev` |

`make test-contracts`, `make test-js`, `make lock` and the `compare` targets are longer: copy them from the [Makefile](../Makefile) as they stand, in Git Bash.

[Which rule is in which file](README.md#where-everything-is) · [All pages](README.md) · [Earlier versions](README.md#earlier-versions) · [Every claim with its source](../CLAIMS.md) · Built for [Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit), [first commit](https://github.com/Dakshhhhh-ops/firebreak/compare/76d0d49...main) 15 December 2026, 22:51 UTC · MIT licence, except other teams' files in [vendor/](../vendor) and eval/

## From the README

These parts were in [the README](../README.md) before its last cut, word for word; only the links start from this folder now.

**Blend's own web app:** [examples/blend-ui](../examples/blend-ui/README.md) is our patch to it. The changed app sends each request to the lock instead of the pool, reads the lock's answer, `Done` or `Refused`, and shows the reason below the form; everything it reads stays at the pool. It is our work, and nobody at Blend has reviewed it.

### Who would pay

A team opening a new pool on Blend's code, about 282 XLM a year ([the bill](ADOPT.md#what-it-costs-in-xlm)), against one false price on 22 February 2026 that let an attacker borrow $10.87 million from one pool on Stellar ([what happened](DETAILS.md#the-incident-22-feb-2026-utc)). We charge no fee, and no pool runs it yet. A new pool gets the whole lock. At the two pools that lend today it can check new loans only, and collateral can still leave at a false price ([why](ADOPT.md)).

[What is working now](https://firebreak-stellar.vercel.app/#/status): every part's last result and how old it is, read live.

<picture><source media="(prefers-reduced-motion: reduce)" srcset="img/press-still.png"><img src="img/press.gif" width="560" alt="Every price source lies, and two equal test pools get the same request. $98.57 is taken from the pool without a lock, and $0 from the pool with it. Afterwards both pay an honest loan of 5 XLM."></picture>

How it works, the run with a real price feed, who pays, and Reflector's cap: [docs/MORE.md](MORE.md#from-the-front-page).

Where it loses, and the hard questions: [JUDGE-MORE.md](JUDGE-MORE.md#hard-questions).

[![Try to steal from it](img/button.svg)](https://firebreak-stellar.vercel.app/#/rob)

### How to run, in full

On real prices from Stellar's main network, read-only:

```sh
node eval/mainnet-replay/replay.ts
```

The same rule in TypeScript, checked against the Rust by `packages/web/src/frozen.test.ts`. No key, no install, under a minute, Node 22.18+. No environment variables either. In the browser: [try to rob the test pool](https://firebreak-stellar.vercel.app/#/rob). The lock's price check, from npm: `npx firebreak-check XLM`. Building, tests and everything else: [AGENTS.md](../AGENTS.md).

**Tested on data the rule wasn't built on:** the rule [was public first](../eval/forward/RULE.md), then 49 hours on live prices: 1,176 of 1,176 rounds, 6,468 prices judged, 0 alarms ([result](../eval/forward/RESULT.md); `node scripts/forward-score.ts`).

The replay: The lock's loan rule refuses all three loans of the 22 February 2026 attack, and since then it refused an honest price at 11 of 88,958 rounds (0.012%) of the feed that the two Blend pools that lend today read. [The replay](MAINNET-REPLAY.md)

Those two pools hold $105,250,645 of deposits at ledger 66250524, at Reflector's prices, read-only. [The data](../packages/census/dollars/dollars-2026-12-29.json); rebuild the sum offline with `cd packages/census && npm install && npm run verify`.

Lock v3's exact code (`5b65c0b3`) also ran on a copy of mainnet state at ledger 66250751, read-only, nothing sent: honest loans and withdrawals passed; a false-price loan, and a withdrawal only a false price covers, were refused ([run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52515280334)).

**Live checks:**

- [![ci](https://github.com/Dakshhhhh-ops/firebreak/actions/workflows/ci.yml/badge.svg)](https://github.com/Dakshhhhh-ops/firebreak/actions/workflows/ci.yml) the tests
- [![kani](https://github.com/Dakshhhhh-ops/firebreak/actions/workflows/kani.yml/badge.svg)](https://github.com/Dakshhhhh-ops/firebreak/actions/workflows/kani.yml) the machine-checked proofs
- [Every part's last result](https://firebreak-stellar.vercel.app/#/status), and how old it is, read live

The jobs' public logs, each a branch: [attack-log](https://github.com/Dakshhhhh-ops/firebreak/tree/attack-log), [worst-price-log](https://github.com/Dakshhhhh-ops/firebreak/tree/worst-price-log), [mainnet-replay-log](https://github.com/Dakshhhhh-ops/firebreak/tree/mainnet-replay-log), [proof-live](https://github.com/Dakshhhhh-ops/firebreak/tree/proof-live), [test-count](https://github.com/Dakshhhhh-ops/firebreak/tree/test-count).

GitHub starts scheduled runs when it can, sometimes hours late, so a badge can lag behind: [every workflow](https://github.com/Dakshhhhh-ops/firebreak/actions).

### Liquidations, as the README had it

A liquidator repays a failing loan and takes its collateral. Liquidators who repay and finish in one request go through, at any price, also while the lock refuses loans. A liquidator who keeps the debt goes through the lock. In a crash it passes only when every second source is fresh and agrees, and its debt must be covered at the worst recent prices. A false price can still start a liquidation, as at every Blend pool; that is the pool's own call. [passed](https://stellar.expert/explorer/testnet/tx/464c1dddd8402351c988af5c8223292e7e419521a70ec54558f13d517eeda35f) · [refused](https://stellar.expert/explorer/testnet/tx/ee40b6a4e8abe42b5929747e313a377aac7e9ad42f3e54f990f9b8fa765684c7) · [in full](MORE.md#liquidations)

### Every other limit

- **An owner that is one key can switch the lock off or change its settings at once. A real install with `install-lock.ts` needs `--owner-delay`; `--no-owner-protection-test-only` lets one key own the lock at once on test pools, with a loud warning. We recommend a multisig as the delay's admin.** No call changes the owner. So `give_back` hands the pool back at once, and a lost owner key means the lock can never be changed or taken out.
- **With [`contracts/owner-delay`](../contracts/owner-delay/src/lib.rs) as the owner, freezing is at once; every other change, including any that lifts a freeze, waits the delay**, and installing waits too. Its newest version also owns the policy engine and is its guardian, so the price rules wait too; a queued call expires after a grace the deployer picks (a week by default; nothing stops a deployer from picking a very long one), and a change of the delay's own admin waits too. On testnet, `node scripts/install-lock.ts --owner-delay <seconds>` installs it that way.
- **Tested on testnet** with a fresh lock v3 that belongs to a 2-of-3 multisig account, and with a delay contract whose admin is a 2-of-3 multisig account: one signature failed, two passed, a call run before the delay failed, and one run after its grace failed ([every transaction](../CLAIMS.md), rows on the owner). The delay is 300 s here, a test value, and a minute in the newest run; we recommend a day or more ([ADOPT](ADOPT.md)), and `install-lock.ts` has no default.
- **It is beaten by a lie that lasts 95 minutes,** and by two price sources that lie together from the start. With every price in the window false, lock v3 [paid](https://stellar.expert/explorer/testnet/tx/80aeaca816d2f586fcab50236c59a315d83f8a648f7f0c24bf8e7559e8c90f30). Then only the hourly ceiling is left.
- **At the two pools that lend today the lock checks new loans only:** their admin can only set the status, so it goes in through [the switch](SWITCH.md), and collateral can still leave at a false price ([ADOPT](ADOPT.md)).
- **Apps and liquidator bots must send their calls through the lock,** not straight to the pool; a liquidator who keeps the debt is refused there otherwise ([`examples/blend-ui`](../examples/blend-ui), test `a_liquidator_who_keeps_the_debt_needs_the_door`).
- **Apps must read the answer, not only the transaction status.** A refused request succeeds, lends nothing and returns `Refused` with the reason ([INTEGRATE](INTEGRATE.md), test `a_fill_is_judged_by_what_it_brings`).
- **A false crash can still cost a borrower.** A liquidator who repays the debt in the same request goes through at any price. And the auction a false price starts stays open after the price comes back: once the sources agree again, a fill through the lock passes (a dry run answered Done), at the true price, from a borrower who was healthy at that price ([Borrowers in a false crash](MORE.md#borrowers-in-a-false-crash)).
- **In a crash, a liquidator who keeps the debt waits until the second sources agree** ([`confirmed`](../contracts/firebreak-door/src/lib.rs)). A Chainlink second source counts as missing there, so a pool whose second source is Chainlink keeps such a liquidator waiting: `confirmed` reads Chainlink as no second source, so the answer stays `Abnormal` until the price settles. Loans are not affected, the loan check reads Chainlink. Today `confirmed` reads only [second sources](SOURCES.md) that answer like Stellar's standard price feeds, such as RedStone's.
- **The replay covers the loan rule,** the same in both locks, not v3's liquidation change. The rule was made after February was public, so February is not unseen data.
- **The sample vault's ten-minute rule refuses everybody with EURC,** on a copy of the main network's real feeds: RedStone writes EURC only after it moves by a tenth of a percent, or after half a day. The lock's own [EURC policy](SOURCES.md) is made for that source, and refused none of the real requests we replayed.
- **Unaudited, test network only. 0 outside users.** In the proof above both price sources are ours, our two test feeds on testnet; the read-only runs on real mainnet data read Reflector and RedStone.
