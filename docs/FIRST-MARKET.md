# The first market

**First: a team about to open a lending pool on Blend's code.** The whole lock fits there, and a pool keeps its price feed for good, so the choice comes before opening. It isn't audited, so the first step is the [test of your plan](https://firebreak-stellar.vercel.app/#/plan): free, simulated, no wallet, no sign-up.

After that, any contract that pays out by a price can use the same check with [one line in its code](ANY-APP.md), after a short setup. Without any code you can [look at a price](https://firebreak-stellar.vercel.app/#/price) today.

**Nobody outside uses any of this yet, as far as we know, and nobody has asked for the lock.** It runs on the test network only, and some lies get through.

## The need

116 awake contracts on Stellar's main network rely on a price feed, and 89 of them get their prices from one company only. 74 are no lending pools. That is [our count](WHO-READS-PRICES.md) of 28 December 2026. It says who reads a price, not who wants our work. The rest of this part is about lending pools, where we know most.

**On 22 February 2026 one false price took $10.87 million from one pool on Stellar.** We sent a request like that to two equal test pools of ours, with every price source false: [the one that only compares its two sources paid $98.57, the one with our lock $0](MORE.md#the-full-lie-every-price-source-is-false).

| What | Where it comes from |
|---|---|
| 10 of the 15 opened pools on Blend's code or a copy of it were open within 90 minutes of being created. That leaves little time to test | [Our reading of all 15](../packages/census/demand/demand-2026-12-28.md), 28 December 2026 |
| 21 of 42 awake lending pools with a price feed get their prices from one company only. That alone doesn't make a pool weak: many have limits of their own | [Our count](WHO-READS-PRICES.md), 28 December 2026 |
| A Blend pool keeps its price source for good, so the choice comes before opening. The four pools that opened in 2026 on code that the whole lock fits hold $107.6 million, $107.0 million of it in one | [Blend's code](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/config.rs), [the same reading](../packages/census/demand/demand-2026-12-28.md) |
| Wrong prices took $582.7 million from 57 lending protocols since 2020, on all chains | [Every case](../eval/attacks-elsewhere/README.md) |
| Whoever uses price feeds should have guards such as "multi-source consensus, and circuit breakers" | [General advice of the Stellar Development Foundation](https://stellar.org/blog/ecosystem/stellar-defi-security-standards-and-best-practices), not about us |
| Before anybody can borrow, a pool team should "test outage, stale-price, depeg, and manipulated-market scenarios" | [The draft of BLNT's guide](https://github.com/BLNT-Protocol/blnt-contracts-v3/blob/e4d32d2b3b4aaaf8012198c0e606707742228c0a/docs/POOL_DEPLOYMENT.md#3-pool-oracle). It doesn't name our test |

One team has set money aside for such protection: $8,000 of [Nectar's grant](https://communityfund.stellar.org/submissions/recwkEB0Fv7b0cGv2) from Stellar's community fund is for a stop of its own.

## Who can use what

| Who | When | What you get alone, today | Free, no wallet |
|---|---|---|---|
| **Your contract or app pays out by a price** | Before you trust it | If that price is fit to use now | [Check it](https://firebreak-stellar.vercel.app/#/price) |
| You open a pool on Blend's code | Before you create it. It keeps its price source for good | Which false prices would empty it, simulated | [Test your plan](https://firebreak-stellar.vercel.app/#/plan) |
| You open a pool on Blend's code | Before you decide on the lock | A pool of your own behind the lock, on the test network | [Open one](https://firebreak-stellar.vercel.app/#/open) |
| You lend | Before a deposit | Which pools hold your money, and how each checks a price | [Look it up](https://firebreak-stellar.vercel.app/#/check) |

The code is open. The line for a contract runs on the test network only, and nobody has audited it.

## Test a pool before you open it

[In the browser](https://firebreak-stellar.vercel.app/#/plan) it takes seconds, simulated on real prices. On the test network [one command](TEST-YOUR-POOL.md) opens a copy of the pool and plays bad prices against it, in 8 to 11 minutes. Three lines make [GitHub check your settings on every pull request](TEST-YOUR-POOL.md#check-it-on-every-pull-request), simulated.

## The lock

It fits pools on Blend's or BLNT's code only. A loan costs the borrower [about 0.02 US cents more](../eval/lock-bill.md), measured on the test network. No real money has gone through it. It refuses some honest loans, and a false price that lasts gets through. [All limits](DOOR.md#limits)

Nine of the 15 opened pools run code that the whole lock fits, and four of those opened in 2026. The other six run Precept's code, which it doesn't fit whole.

The four of 2026 hold $107.6 million, $107.0 million of it in one ([28 December 2026](../packages/census/demand/demand-2026-12-28.md)).

At the two pools that lend today it would check new loans only, and [we tell their owners to wait for an audit](INSTALL.md#why-would-four-owners-sign-this).

## Hard questions

**Why not just a better price feed?** Because it follows two sources that lie at once. There the lock's hourly ceiling keeps the loss smaller. Use a feed with three sources as well: it stops one false source more cheaply, and works with every app. Lost in [our own simulation](WHY-NOT-A-FEED.md), on Blend's pool code with made-up people:

| Who lies | One source | A feed that reads three | Our lock, first version |
|---|---:|---:|---:|
| One source, 10 minutes | $11.30M | $0, and $138,500 lent on enough collateral | $40,000, no loan |
| Two at once, two hours | $11.46M | $11.46M | $1.34M |

**Doesn't Reflector limit jumps now?** Yes. Since 22 December 2026, by its public code, a price moves [by at most 2% for each minute of the feed's timeframe, 10% a round on its 5-minute feeds](https://github.com/reflector-network/reflector-node/commit/cb138a3). So February's single jump is less likely, though we don't know if every feed has that limit. In [our test](../eval/second-sources/README.md#a-feed-that-climbs-and-two-that-climb-together) a false price climbed at that pace, and a pool without the lock still paid too much after 10 to 20 minutes. The lock with an honest second price refused all 69 rounds. If both sources climb together, it pays too, up to its limit per hour.

**Who pays?** Nobody yet. For lock v3 the network would keep about 282 XLM ($32) in the first year for a pool like Fixed v2.1 ([the bill](ADOPT.md#what-it-costs-in-xlm)). A new pool needs one contract fewer, so it pays less ([NEW-POOL.md](NEW-POOL.md#what-it-costs)). Blend's insurance and an audit come on top. Nobody has paid for the audit.

**Why not wait for an audit?** Do wait, with real money. But test your plan now: that touches no pool, and the price source can't be changed later.

**What comes before real money?** The owner's agreement, because the lock needs the pool's admin role. An outside audit, a second price for each token, and a change in every app that borrows there.

## What would prove us wrong

We have no user and no income, and we name no price. This is what the choice looks like for the team that opens a pool:

| | Without the lock | With the lock |
|---|---|---|
| When every price source lies for a short time | The pool lends against the false price | It refuses, in our test with a complete price history |
| When the lie lasts, or climbs slowly | It lends too much | It lends too much too, up to its limit per hour |
| What the network keeps | Nothing more | About 282 XLM in the first year for a pool like Fixed v2.1 ([the bill](ADOPT.md#what-it-costs-in-xlm)), less for a new pool |
| Each loan | As now | About 0.02 US cents more, measured on the test network |
| What else it takes | Nothing | An audit, the pool's admin role, and a change in every app. Some honest loans are refused |

Any of these would prove us wrong:

- **Pool teams find a feed with three sources enough.** Then they need our test, not our lock.
- **Apps won't send their loans through the lock.** Then nobody can borrow at such a pool.
- **Nobody pays for the audit.** Then the lock stays on the test network.

We don't know yet which of these is true. We asked in public, and [by 01:14 UTC on 28 December 2026 nobody had answered](WHO-NEEDS-IT.md#what-nobody-has-said-yes-to).

## Ask from your app

This part needs no lock and no pool. 116 awake contracts on Stellar's main network rely on a price feed. 41 were used in the 7 days before 28 December 2026, 89 get their prices from one company only, and 74 are no lending pools. That is [our count](WHO-READS-PRICES.md) of who reads a price, not of who wants our work. By their feeds, [46 of the 116 could use](WHO-READS-PRICES.md#how-many-could-use-the-check) our check: a second company has a price for every token we could see. We didn't check the 46 by hand.

Three addresses answer in JSON, without a key, to any website. They read the main network and only warn. On our free plan they can be slow or down.

```sh
# Is this price fit to use now?
curl "https://firebreak-stellar.vercel.app/api/price?asset=XLM"
# Are the prices of this Blend pool normal now?
curl "https://firebreak-stellar.vercel.app/api/verdict?pool=CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO"
# Which opened pools hold this account's money, and how do they check a price?
curl "https://firebreak-stellar.vercel.app/api/account?address=CCSPXH3TNN72F5V6N44XT3BMGH6ZO7REUEJOFLFH6AGES2HGCGESW7YF"
```

The first two say `ok`, `would_stop`, or `cannot_judge`, which means unknown and not ok. The rule misses some attacks and gives false alarms. [All fields, one command for scripts, and the line for a contract](USE-IT.md)

## Users

**0 outside users.** No pool, app or team outside ours uses the lock, the switch or the check, on the main network or on the test network. Nobody has asked us for it or agreed to install it.

### Accounts outside our records that called our test contracts

**Unknown, not demand.** We don't count any of them as a user.

- **The site makes a new account for every visitor.** The steal page and the other pages with "no wallet" create a throwaway key in the browser and fund it with the test network's Friendbot ([`chain.ts`](../packages/web/src/lib/chain.ts), [`own.ts`](../packages/web/src/lib/own.ts)). So every press by a judge, by a stranger or by [our own robot visitors](../scripts/ten-visitors/README.md) comes from a fresh account that is in none of our records. These accounts can't be told apart, and a press on a demo is not a use.
- **The accounts in our records** are the 24 in [deployments/](../deployments), all ours.
- **We have no complete list of the others.** Horizon, the public Stellar API, doesn't list the calls to a contract. On 29 December 2026 we tried the explorer's filter by contract for our nine main test contracts: its answers were the same for all nine, so we don't trust them, and we print no list from them. Until such a list exists, this page says only what is above.
