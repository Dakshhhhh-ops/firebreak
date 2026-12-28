# The first market

**For developers whose Stellar contract pays out by a price, before they trust that price.**

Looking, testing and asking are free: no wallet, no sign-up, no real money. The call in your contract is free too, but on the test network only. The code is open.

| Who | When | What you get alone, today |
|---|---|---|
| Your contract pays out by a price | Before release | [Is this price fit to use now?](https://firebreak-stellar.vercel.app/#/price) |
| Your contract pays out by a price | In each payment | [One line that refuses if the price looks wrong](ANY-APP.md). Test network only, unaudited |
| You plan a lending pool | Before you create it. It keeps its price source for good | [Which false prices would empty it](https://firebreak-stellar.vercel.app/#/plan) |
| Your app lends into a Blend pool, or shows one | Before each payment | [What our rule says about the pool's prices now](#ask-from-your-app) |
| You lend | Before a deposit | [Which pools hold your money, and how each checks a price](https://firebreak-stellar.vercel.app/#/check) |
| You own a pool on Blend's or BLNT's code | If you fear two false sources at once | [The lock](#the-lock), on the test network. Unaudited |

**Nobody outside uses any of this yet, as far as we know, and nobody has asked for the lock.**

## The need

| What | Where it comes from |
|---|---|
| 116 awake contracts on Stellar's main network rely on a price feed. 41 were used in the 7 days before 28 December 2026, 89 get their prices from one company only, and 74 are no lending pools | [Our count](WHO-READS-PRICES.md). It says who reads a price, not who wants our work. By their feeds, [46 of the 116 could use](WHO-READS-PRICES.md#how-many-could-use-the-check) our check: a second company has a price for every token we could see. We didn't check the 46 by hand |
| One false price took about $10.87 million from a pool on Stellar in February 2026. On all chains wrong prices took $582.7 million from lending protocols since 2020 | [February](DETAILS.md), [every case](../eval/attacks-elsewhere/README.md) |
| Whoever uses price feeds should have guards such as "multi-source consensus, and circuit breakers" | [General advice of the Stellar Development Foundation](https://stellar.org/blog/ecosystem/stellar-defi-security-standards-and-best-practices), not about us |
| Before anybody can borrow, a pool team should "test outage, stale-price, depeg, and manipulated-market scenarios" | [The draft of BLNT's guide](https://github.com/BLNT-Protocol/blnt-contracts-v3/blob/e4d32d2b3b4aaaf8012198c0e606707742228c0a/docs/POOL_DEPLOYMENT.md#3-pool-oracle). It doesn't name our test |

One team has set money aside for such protection: $8,000 of [Nectar's grant](https://communityfund.stellar.org/submissions/recwkEB0Fv7b0cGv2) from Stellar's community fund is for a stop of its own.

## Test a pool before you open it

[In the browser](https://firebreak-stellar.vercel.app/#/plan) it takes seconds, simulated on real prices. On the test network [one command](TEST-YOUR-POOL.md) opens a copy of the pool and plays bad prices against it, in 8 to 11 minutes. Three lines make [GitHub check your settings on every pull request](TEST-YOUR-POOL.md#check-it-on-every-pull-request), simulated.

Do it early: 10 of the 15 opened pools were open within 90 minutes of being created.

## Ask from your app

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

## The lock

It fits pools on Blend's or BLNT's code only. No real money has gone through it. It refuses some honest loans, and a false price that lasts gets through. [All limits](DOOR.md#limits)

Of the 15 opened pools it fits nine in full, four of them opened in 2026. The six on Precept's code it doesn't fit.

The four of 2026 hold $107.6 million, $107.0 million of it in one ([28 December 2026](../packages/census/demand/demand-2026-12-28.md)).

At the two pools that lend today it would check new loans only, and [we tell their owners to wait for an audit](WHY-SIGN.md).

## Hard questions

**Why not a better price feed?** Take one first. A feed that reads three sources is cheaper, works with every app, and stops one false source. Two at once get past it. Lost in [our own simulation](WHY-NOT-A-FEED.md), on Blend's pool code with made-up people:

| Who lies | One source | A feed that reads three | Our lock, first version |
|---|---:|---:|---:|
| One source, 10 minutes | $11.30M | $0, and $138,500 lent on enough collateral | $40,000, no loan |
| Two at once, two hours | $11.46M | $11.46M | $1.34M |

**Doesn't Reflector limit jumps now?** Yes. Since 22 December 2026, by its public code, a price moves [by at most 10% a round](https://github.com/reflector-network/reflector-node/commit/cb138a3). So February's single jump is less likely, though we don't know if every feed has that limit. In [our test](../eval/second-sources/README.md#a-feed-that-climbs-and-two-that-climb-together) a false price climbed at that pace, and a pool without the lock still paid too much after 10 to 20 minutes. The lock with an honest second price refused all 69 rounds. If both sources climb together, it pays too, up to its limit per hour.

**Who pays?** Nobody yet. For the lock of a new pool the network would keep [about 235 XLM, or $27](NEW-POOL.md#what-it-costs), in the first year. Blend's insurance and an audit come on top. Nobody has paid for the audit.

**What comes before real money?** The owner's agreement, because the lock needs the pool's admin role. An outside audit, a second price for each token, and a change in every app that borrows there.
