# Who needs it

**People who lend through Blend.** When a pool lends against a wrong price, its lenders lose the money. They can't install a lock themselves; only a pool's owners can. The lock is a contract that the pool's admin role is handed to. It checks the prices of each request before it passes the request on to the pool. Nobody has asked for ours, and no pool uses it.

**How many lenders that is.** In the two pools that lend today, 102 accounts have deposits of more than $1. An account isn't a person: 13 of them are contracts, and one vault can hold the money of many people. One account holds 73% of the deposits in the larger pool, and it has also borrowed most of the money lent there. In all 15 opened pools it is 4,448 accounts, but 4,210 of those are in Fixed V2, where new loans are off for good. [The count](../packages/census/depositors/README.md).

## How February ended

On 22 February 2026 the YieldBlox pool lent against a wrong price. New loans [stopped](https://stellar.expert/explorer/public/tx/e351d036a15a91b5de3d5d2f8717a82adfffe171ce147398c1d44a56ee3e4a88) 71 minutes after the last of the attacker's three.

On 27 February 2026, five days after the attack, one account sent 514 payments with the memo "YieldBlox Pool Remediation" to the accounts that had lent to YieldBlox: 59,619,554.85 XLM, 982,541.44 USDC and 13,323.03 EURC. [The list of payments](https://github.com/script3/yieldblox-incident-remediation) is public. This command reads them from the main network and adds them up again in a few seconds, with nothing to install:

```sh
node scripts/february-repaid.ts
```

The pool did not pay for this. The day before, 59,329,560.1 XLM had reached that account in [one payment](https://stellar.expert/explorer/public/tx/ea07a7f13e1d9f1fe11406dc7aeed41cc76d03b7943222c390225b005d94a4f5), from an account that stellar.expert's directory calls "SDF Product and Innovation Hot". SDF is the Stellar Development Foundation. No pool can count on that.

The payments covered the losses of 430 accounts. At that day's prices half of these losses were below $253, and one account got 80.7% of the money. Another 129 accounts had lost too little to be paid. An account isn't a person: one person can have several, and 14 of the 430 are contracts, some with many savers behind them.

**Few of them lend again.** On 28 December 2026 at most 63 of the 430, or 14.7%, lend in a pool other than YieldBlox, and 132 have $1 or more in any of the 15 opened pools, 59 of them only in YieldBlox itself. 63 is an upper limit, because an account's last deposit change can also be a withdrawal. We don't know why the others stay away, and people leave pools without an attack too. [The count and its rules](../eval/lenders/README.md); we published the rules before we counted.

## Who can put the lock in

**First, whoever opens the next pool on Blend's code or BLNT's.** A new pool can start with the whole lock. [One page](NEW-POOL.md) has the 22 calls, the price sources, the hourly ceiling, the costs and the way out, and says when a better price feed is enough. We ran every command on that page from a fresh copy, on the test network. **Then the two pools that lend today,** BLNT Fixed and Fixed v2.1. At these two, the lock (contract `firebreak-door`) needs a small helper contract between it and the pool (`firebreak-switch`), and it checks new loans only.

No pool uses Firebreak, nobody has asked us for it, and neither of those two teams has agreed to anything. This page covers how often wrong prices cost lenders their money, which pools on Stellar are exposed today, how to watch one, what the lock costs, and what nobody has agreed to.

**In one minute, on 28 December 2026:**

- Since 2020 wrong prices took $582.7 million from 57 lending protocols, in 62 cases, and $216.2 million came back. In hindsight our rule would have refused 16 of the 20 largest, if somebody had stored each price every five minutes. In the 30 days before each attack it gave no false alarm in 10 of the 16 cases with data. At Inverse it would have refused 4 of 131 real loans, and in LUNA's crash it was closed 4.9% of the time.
- Two of the 15 opened pools we found on Stellar, on Blend and its forks, lend today. They hold 88.1% of the money in all 15, and **the lock can go in at both, for new loans only**. 99.5% of that money is in Fixed v2.1. We tested this on copies, not on the real pools: on [the test network](SWITCH.md#costs-and-checks), and in [a rehearsal](REHEARSAL.md) with both pools' real settings. It repeated 842 real loans. 742 of them were repaid in the same transaction. Of the 100 that stayed open, the hourly ceiling of 5% refused six, five of 21 at BLNT Fixed. The other 836 ended as in reality. A ceiling of 10% would have refused four, and one of 20% one. But from 10% up the ceiling changed nothing in USDC and EURC that day, because the pool's own lending limit was reached first. [Why we recommend 5%](REHEARSAL.md#which-hourly-ceiling). All signatures were simulated, and neither team had a part in it.
- One command, with no key, runs the new loans of those two pools through the lock's price rule. The rule would have refused none of those 842 loans, which are from 17 to 27 December 2026. This command leaves out the ceiling.
- For a pool like Fixed v2.1 it would cost about 282 XLM a year and 8 transactions.
- No owner has agreed, and the lock isn't ready for real money. It needs an outside audit first.

## How often it happens

Since 2020 wrong prices took $582.7 million from 57 lending protocols, in 62 cases. The same rule would have refused 16 of the 20 largest, 14 of them judged at prices we read from the chains. [Every case, its source and its prices](../eval/attacks-elsewhere/README.md):

```sh
node eval/attacks-elsewhere/count.ts
```

What this number does not show:

- We worked it out in hindsight. None of our code ran there.
- The rule has false alarms too. [We counted them](../eval/attacks-elsewhere/README.md#false-alarms-in-the-30-days-before) in the 30 days before each attack: none in 10 of the 16 cases with data. At Tectonic, Moonwell, Inverse and Moola it would have been closed 0.1% to 0.8% of the time, at Venus and Blizz 4.9%, all of it in LUNA's crash. Of the real loans by people with that asset it would have refused 4 of 131 at Inverse, 1 of 216 at Moonwell and none of 676 at Tectonic. We didn't look up the loans at Moola, Venus and Blizz. We have no data for Mango, Pando Rings, Polter and Loopscale.
- It assumes that someone stored each price every five minutes. Outside Stellar, nobody did.
- Four of the 20 count against us. At Venus in May 2022 and at UwU Lend only a ceiling would have held money back. For Pando Rings and Loopscale we have no prices.
- The 42 smaller cases rest on DefiLlama's public list. We checked only the 20 largest against other sources. Three cases are more than 60% of the money, and $216.2 million came back.
- An attacker who knew the rule could have held the false price for an hour. After that, the rule treats it as the normal price and lets it pass.

YieldBlox in February 2026 is the one case on Stellar that we count. We designed the rule after that case. Leave it out and the count is 15 of 19.

## Which lock fits which pool

**Two sums that look alike.** The two pools that lend today hold $107.5 million. That figure is from our census, read at an earlier ledger than the $105,250,645 on our first page, which uses Reflector's prices at ledger 66250524 ([the data](../packages/census/dollars/dollars-2026-12-29.json)). The four pools that opened in 2026 on code that can take the whole lock hold $107.6 million. Fixed v2.1 is in both, with $107.0 million. [Why we start with the next such pool](FIRST-MARKET.md)

YieldBlox runs on Blend, a set of contracts for lending pools. We read the pools and their whole history on 2026-12-28 00:04 UTC. [Every pool, every reason, every change](../packages/census/demand/demand-2026-12-28.md).

<!-- pools:start (scripts/proof-table.ts) -->
| Pool | Lends today | Supplied | Borrowed | Lock that fits | Checks new loans | Checks collateral that people in debt take out | Who would sign |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Fixed v2.1 | **yes** | $107,051,948 | $23,913,140 | the lock, with a small contract in between | yes | **no** | 4 of 7 |
| BLNT Fixed | **yes** | $532,511 | $316,271 | the lock, with a small contract in between | yes | **no** | not listed |
| 3 of Precept | no | $6,288,000 | $2,747,304 | the lock, with a small contract in between | yes | **no** | not listed. This is no advice: they would first have to give up every right but the status, for good |
| YieldBloxV2 | no | $113,386 | $35,220 | the lock alone | yes | yes | not listed |
| Orbit, Forex, Etherfuse, YieldBlent, Spectra PTs | no | $241,615 | $12,525 | the lock alone | yes | yes | not listed |
| Fixed V2 and 3 of Precept | no | $7,892,277 | $56,407 | none: new loans are off for good, or nobody can sign any more | - | - | - |
<!-- pools:end -->

The whole lock must hold the pool's full admin role. At the two pools that lend, the admin role can only set the pool's status. There [a small contract in between](DOOR.md#a-pool-whose-admin-can-only-set-the-status) opens the pool for one checked loan and closes it again in the same transaction.

**What it can't do there:** borrowers who are already in debt can still withdraw collateral at a false price, because an admin that can only set the status has no way to stop that. The whole lock does stop it. It can go into new pools and into the 6 open ones marked "alone", and none of those lends today.

**Three of those six would first need a price feed.** YieldBloxV2 (for USDC, USDGLO and PYUSD), Orbit (for oUSD, the one token it lends) and YieldBlent (for USDC) use a fixed price of 1 with no feed behind it. The lock would refuse every loan that touches such a token until the owners name a feed for it.

**New pools.** 10 of the 15 opened in 2026, 9 of them since 30 September, and two of those were replaced a day later. 8 of the 10 run a fork's own code: 2 run BLNT's, and 6 run Precept's, where the whole lock doesn't fit.

## Check your own pool, or watch it

Put a pool's address into [the check page](https://firebreak-stellar.vercel.app/#/check). The page reads the pool from the main network and shows who would have to sign, where its prices come from and how they moved lately. It also says whether our lock can go in there, and what the lock would not check at that pool.

Anyone can watch the two pools that lend before anything is installed. It takes one command, no key and nothing but Node 22.18. The command reads the two pools' new loans from mainnet's public events and asks the lock's price rule about each one:

<!-- live:start (scripts/proof-table.ts) -->
```text
$ node eval/real-loans/live.ts --hours 168
Fixed v2.1: 434 loans, 434 allowed, 0 refused, 0 couldn't be judged
BLNT Fixed: 41 loans, 41 allowed, 0 refused, 0 couldn't be judged
From 2026-12-21 02:14 to 2026-12-28 00:06 UTC. Read from mainnet's public events, which go back about 7 days. The pools don't use the lock, and nothing was sent.
You asked for more. The server has no older events.
```
<!-- live:end -->

That took 11 seconds. Without `--hours` it reads the last day. The public server keeps about 7 days of events. If the server doesn't answer, the program says so.

The command asks only the price rule, not the lock's limit per hour. "Allowed" for ordinary loans in a quiet week means there was no false alarm. It doesn't show that the lock stops an attack. [Those tests are here](DOOR.md).

## What it asks of everyone

**The owners** of a pool with three assets, like Fixed v2.1:

| | |
|---|---|
| To put it in | 8 transactions, each with 4 of 7 signatures there |
| To take it out | one transaction with the same signatures. It asks no price |
| A year | about 282 XLM, $32 at the $0.1142 that an XLM cost on 27 December 2026. 276 of it stores code that all pools share, so one payer is enough for all of them. A new pool needs two contracts and not three, and [costs less](NEW-POOL.md#what-it-costs): about 235 XLM in the first year, measured with the earlier lock |
| Not in it | an outside audit, somebody who watches the price sources, and the changes in the apps |

[The bill, line by line](../eval/lock-bill.md), from our recorded run on the test network and from dry runs. Anybody can pay for the storage, and its price can rise.

**A borrower** pays about the same. The same loan of 10 test dollars cost 0.0112 XLM straight at a pool and 0.0131 XLM through the lock, which is 0.02 US cents more. It is one transaction with one signature either way. In [the rehearsal](REHEARSAL.md) the heaviest real transaction would have needed 122.7 of the 400 million instructions and 35.5 of the 41.9 MB of memory that the network allows.

**Apps and bots** must send a loan to the lock instead of the pool, and read the lock's answer. In a small script that is [two changed lines](DOOR.md#for-an-app). Blend's own web app needed [120 lines in 5 files](../examples/blend-ui/README.md), 92 of them code, or 8 added lines with [our library of 201 lines](../packages/adapter/README.md). Both changed copies work on the test network. The library doesn't find a lock behind the small contract in between, so it doesn't help at the two pools that lend today. A contract that borrows for its users makes the same call and must read the answer too, because a refusal is not an error. For such contracts we only read the code. At the two pools that lend, 787 of the 842 loans came through 17 other contracts, and 55 came straight from 16 accounts. So 17 contracts would have to change, and so would every web page that borrows straight from the pool. [The count](../eval/real-loans/README.md#who-borrowed-and-through-what).

**Most of these loans are bots:** 742 of the 842 were paid back in the same transaction, and 100 stayed open. The lock would check all of them.

## What nobody has said yes to

- No owner wants it yet. We found no owner of an open pool asking in public for a lock like ours.
- No firm has audited it, and nobody has paid for that.
- Nobody has answered us. We asked in public on 24 December 2026: [Reflector](https://github.com/reflector-network/reflector-node/issues/13), [the author of blend-utils](https://github.com/ddombrowsky/blend-utils/issues/4) and [BLNT](https://github.com/BLNT-Protocol/blnt-contracts-v3/issues/22). On 27 December 2026 we asked [on Blend's own board](https://github.com/blend-capital/blend-contracts-v2/discussions/69) what the lock misses, and [wrote there again](https://github.com/blend-capital/blend-contracts-v2/discussions/69#discussioncomment-20811939) that evening. We [asked BLNT again](https://github.com/BLNT-Protocol/blnt-contracts-v3/issues/22#issuecomment-8135253034) on 28 December 2026, now with the rehearsal and with what the lock doesn't stop there. By 01:14 UTC that day nobody had answered.

## Who builds or pays for the same thing

None of them asked for Firebreak or endorses it.

**Venus, a large lender on BNB Chain, checks the price inside each loan's own transaction, as our lock does.** Its contract keeps the lowest and highest price of about the last 15 minutes. When a new price strays too far from them, collateral counts at the low one and debt at the high one. Liquidations still use the plain price. Its owners [voted this in](https://api.venus.io/governance/proposals/617) in May 2026 for one asset, and a month later for [every remaining asset of its main pool](https://api.venus.io/governance/proposals/630). [Three firms audited it](https://github.com/VenusProtocol/oracle/tree/14d62541f1c80957494650e230c629190d71b3fe/audits).

Venus also has a stop. A [trusted program](https://docs-v4.venus.io/technical-reference/reference-periphery/deviation-sentinel) compares the price with the one on an exchange and stops new loans of an asset when the two are too far apart. That was [voted in](https://api.venus.io/governance/proposals/590) in February, ten days before the attack at YieldBlox, and [on Ethereum, Arbitrum and Base](https://api.venus.io/governance/proposals/616) in May. It has a cost: thin trading in DAI tripped it by mistake again and again, so [a vote of July 2026](https://api.venus.io/governance/proposals/644) switched it off there.

Where ours differs: Venus built this into its own code, by its own vote. A Blend pool can't change its code, so we put the check outside. Venus goes on lending at the worse price, ours refuses. Theirs is audited, ours isn't. So a large lender wanted this kind of check and paid for its audits. **That doesn't show that any Blend pool wants ours.**

| Who | What they did |
|---|---|
| Templar, whose code runs in 6 of the 15 pools | Built a price feed for Stellar that stops at sudden steps, and says February worked because of a single source, a weak check, and "no circuit breaker or kill switch". [Its own page](https://github.com/Templar-Protocol/contracts/blob/d5ebee0008a5eafc9b2f440e61952db9acef7142/contract/proxy-oracle/soroban/PROOF.md), since June 2026 |
| Reflector, the feed that was wrong in February | Since 22 December 2026, by its public code, it [limits each step](https://github.com/reflector-network/reflector-node/commit/cb138a3) of a price to 2% a minute, 10% a round. We [asked](https://github.com/reflector-network/reflector-node/issues/13) if that is on at every feed, and have no answer |
| Parallel, which issues the dollar token USDp | [Voted](https://gov.parallel.best/t/pip-62-l-use-hypernative-for-real-time-protocol-security-monitoring/518) $42,500 for a year of automatic monitoring and pausing. The seller wrote the proposal |
| Stellar Community Fund | Awarded $120,000 to [Stellar Oracle Shield](https://communityfund.stellar.org/project/stellar-oracle-shield-by-sun-zu-lab-vh0), which watches price feeds |
| Nectar, on Stellar | Budgeted $8,000 for a stop, in [a grant](https://communityfund.stellar.org/submissions/recwkEB0Fv7b0cGv2) of $75,000 from the same fund, against "the oracle manipulation attack vector from the Feb 2026 YieldBlox exploit". It stops Nectar's own liquidations, not a pool's loans. [The code](https://github.com/NectarLabsio/nectar-contracts/pull/24) is from 29 November 2026 |
| Templar again | Added [a stop for one asset's price](https://github.com/Templar-Protocol/precept/pull/62) that an alert can set off. Its guide for owners of Blend pools says about a wrong price: ["Do not wait for confirmation."](https://github.com/Templar-Protocol/precept/blob/bd7739b23baac8be55d71f42ef288fbffd3a84f8/docs/emergency-runbooks/blend/02-blend-pool-admins.md) |
| BLNT | Built an admin contract with an operator that may only set the pool's status, ["e.g. a cron job"](https://github.com/BLNT-Protocol/pool-status-admin/pull/1) |

**Where they are better.** A stop inside the feed, like Templar's, covers every request at once and needs no admin role. A new pool that reads such a feed needs our lock less. Two other entries in this event read three sources and go on as long as more than half agree, so one wrong source doesn't silence them. One of them also has a breaker for open pools: like our emergency stop it ends new loans after a bad price, anybody can set it off, and its README calls it a race too. We read both and ran neither. But an open Blend pool [can never change its feed](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/config.rs), and while a feed gives no price, nobody can be liquidated either. [How others compare](DETAILS.md#how-this-compares).

## What people who run or build pools say

All public, all from 2026, after the attack.

| Who, and when | In their words |
|---|---|
| Templar, 22 June | "[Per-reserve staleness, market-depth awareness, and borrow caps are exactly the controls that would have blunted YieldBlox.](https://github.com/blend-capital/blend-contracts-v2/discussions/57#discussioncomment-17399018)" |
| Templar, 24 June | "[A base primitive that lets an operator trivially configure a spot-VWAP oracle on thin liquidity with no borrow cap and no circuit breaker, and lose $10M, has a protocol-design gap, not only an operator-discipline gap.](https://github.com/blend-capital/blend-contracts-v2/discussions/57#discussioncomment-17414817)" |
| Zenith, 29 June | "[Borrow caps, circuit breakers, better oracle configs, and hooks are coming as upgrades/hardening](https://github.com/blend-capital/blend-contracts-v2/discussions/57#discussioncomment-17476394)" |
| The Stellar Development Foundation, in general advice of July 2026 | "[price deviation guards, time-weighted averages, multi-source consensus, and circuit breakers](https://stellar.org/blog/ecosystem/stellar-defi-security-standards-and-best-practices)" for whoever uses price feeds |
| BLNT, 18 December 2026, to whoever opens a pool on its code | "[test outage, stale-price, depeg, and manipulated-market scenarios; and define monitoring and incident procedures before enabling borrowing](https://github.com/BLNT-Protocol/blnt-contracts-v3/blob/e4d32d2b3b4aaaf8012198c0e606707742228c0a/docs/POOL_DEPLOYMENT.md)" |

**The other side.** After the attack the company behind Blend said that no other pool was vulnerable ([quoted by rekt.news](https://rekt.news/yieldblox-rekt), we couldn't open the post itself). Zenith's [draft of the next Blend](https://github.com/zenith-protocols/blend-v3-proposal/blob/4e664fa5e6bcbf73d8e23f063885dc66bf305334/README.md) caps how much can be borrowed at once and leaves the price to the feed.

**What owners do today.** Since 22 February 2026 new loans were switched off 17 times in those pools: 12 times by a pool's admin and 5 times by Blend's own rule, which looks at the pool's insurance fund and not at prices. 8 of the 17 were on pools that hold less than $1,000 today. We don't know why anyone did it, because the ledger doesn't say.

## The way to a real pool

| | Step | Who | How long, what it costs |
|---|---|---|---|
| 1 | Watch: judge every new loan of the pool from public data, without touching it, with [the command above](#check-your-own-pool-or-watch-it) | anyone | nothing. It needs no key and no signature |
| 2 | Get an outside audit | an audit firm | The public contest for Blend v2 itself had [$125,000 in prizes](https://github.com/code-423n4/2025-02-blend). Stellar's [Audit Bank](https://stellar.gitbook.io/scf-handbook/supporting-programs/audit-bank/official-rules) asks a project to pay 5% for its first audit and names 7 to 21 weeks from readiness check to verified fixes. It takes only projects that the Stellar Community Fund has funded. It hasn't funded us, so that comes before it. We have no quote for our own code |
| 3 | Choose two price sources for each asset | the owners | [RedStone and Chainlink](../eval/second-sources/README.md) both have XLM, USDC and EURC on the main network. RedStone alone is not enough: between 22 September and 9 November 2026 it would have kept loans in USDC closed for 13,159 rounds of five minutes |
| 4 | Put the lock in with a small limit per hour, and raise it later | the owners | 8 transactions, about 282 XLM a year. One more for each asset raises its limit |
| 5 | Every program that borrows there changes its call | 17 contracts, and the pages | before the lock goes in, or they can't borrow |

**What we would tell the owners of Fixed v2.1 today: don't install it yet.** Our earlier reason was that they could only use the emergency stop, and a prepared attacker won 26 of 40 races against it. The lock does not depend on winning a race, so that reason is gone. Two reasons remain. The lock has no audit. And we found no bad price on their feed in 13 months, though [their own check lets XLM move 60% in one step](DETAILS.md#fixed-v21) and the lock, with [the numbers we propose](../eval/second-sources/README.md#the-numbers-we-propose), stops at 6.9% from a second price. So watching is right for now, and anyone can do it. An audit is what would change our answer. [Why four owners would sign, and the best reason not to](INSTALL.md#why-would-four-owners-sign-this). They have not agreed to anything.
