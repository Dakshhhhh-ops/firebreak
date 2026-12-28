# The first market

**For developers whose Stellar contract pays out by a price, before they trust that price.**

Everything in the first three rows is free: no wallet, no sign-up, no real money. The code is open, and nobody else has to join first.

| Who | When | What you get alone, today |
|---|---|---|
| You plan a lending pool | Before you create it. It keeps its price source for good | [Which false prices would empty it](https://firebreak-stellar.vercel.app/#/plan) |
| Your app lends into a Blend pool, or shows one | Before each payment | [What our rule says about the pool's prices now](#ask-from-your-app) |
| You lend | Before a deposit | [Which pools hold your money, and how each checks a price](https://firebreak-stellar.vercel.app/#/check) |
| You own a pool on Blend's or BLNT's code | If you fear two false sources at once | [The lock](#the-lock), on the test network. Unaudited |

**Nobody outside uses any of this yet, as far as we know, and nobody has asked for the lock.**

## The need

| What | Where it comes from |
|---|---|
| 116 awake contracts on Stellar's main network rely on a price feed. 41 were used in the 7 days before 28 December 2026. 89 get their prices from one company only, and 74 are no lending pools | [Our count](WHO-READS-PRICES.md). It says who reads a price, not who wants our work |
| One false price took about $10.87 million from a pool on Stellar in February 2026 | [What happened](DETAILS.md) |
| Since 2020 wrong prices took $582.7 million from lending protocols on all chains, in 62 cases | [Every case](../eval/attacks-elsewhere/README.md) |
| Whoever uses price feeds should have "price deviation guards, time-weighted averages, multi-source consensus, and circuit breakers" | [General advice of the Stellar Development Foundation](https://stellar.org/blog/ecosystem/stellar-defi-security-standards-and-best-practices), not about us |
| Before anybody can borrow, a pool team should "test outage, stale-price, depeg, and manipulated-market scenarios" | [The draft of BLNT's guide](https://github.com/BLNT-Protocol/blnt-contracts-v3/blob/e4d32d2b3b4aaaf8012198c0e606707742228c0a/docs/POOL_DEPLOYMENT.md#3-pool-oracle). It doesn't name our test |

Others have paid for protection of this kind. Stellar's community fund awarded a team called Nectar [$75,000](https://communityfund.stellar.org/submissions/recwkEB0Fv7b0cGv2), and $8,000 of that is for a stop of its own. Parallel, on other chains, [voted $42,500](https://gov.parallel.best/t/pip-62-l-use-hypernative-for-real-time-protocol-security-monitoring/518) for a year of automatic monitoring.

## Test a pool before you open it

- **[In the browser](https://firebreak-stellar.vercel.app/#/plan),** in seconds: what each kind of false price takes from the pool you plan. Simulated, on real prices.
- **On the test network,** in 8 to 11 minutes: [one command](TEST-YOUR-POOL.md) opens a copy of the pool and plays bad prices against it.

Blend's guide makes the price source [step 1](https://docs.blend.capital/pool-creators/tutorial-setting-up-a-pool). After that it goes fast: 10 of the 15 opened pools were open within 90 minutes of being created.

## Ask from your app

Two addresses answer in JSON. No key, open to any website. They run on a free plan, so they can be slow or down. They read the main network and only warn.

**Are this pool's prices normal now?** For pools on Blend v2's code.

```sh
curl "https://firebreak-stellar.vercel.app/api/verdict?pool=CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO"
```

On 28 December 2026 at 18:54 UTC it said `ok` for the pool Fixed v2.1. For XLM, shortened:

```json
{ "symbol": "XLM", "verdict": "ok", "explanation": "The newest price is close to the recent ones.",
  "pool_price": 0.1099882, "distance_from_median_pct": 0.24, "distance_from_second_source_pct": 0.03 }
```

The other answers are `would_stop` and `cannot_judge`. Treat the last as unknown, not as ok. The rule misses some attacks and gives false alarms.

**Where does this account lend?** It looks in the 15 opened pools.

```sh
curl "https://firebreak-stellar.vercel.app/api/account?address=CCSPXH3TNN72F5V6N44XT3BMGH6ZO7REUEJOFLFH6AGES2HGCGESW7YF"
```

For this public vault it named one pool, the USDC lent there, and how that pool checks each of its three prices.

## The lock

It fits pools on Blend's or BLNT's code only.

| Opened | On code our whole lock fits | On Precept's code, where it doesn't |
|---|---|---|
| 2025, from April | 5 | 0 |
| 2026 | 4 | 6 |

The four of 2026 hold $107.6 million, and one of them, Fixed v2.1, holds $107.0 million of it. ([Read from the chain](../packages/census/demand/demand-2026-12-28.md) on 28 December 2026, 00:04 UTC.)

Two teams, [VIGENTE](https://github.com/zzzbedream/VIGENTE-PROJECT/tree/a2d1068bdcda7e52045ca0c8b07a65b9c5b172f0) and [OSRE](https://github.com/blend-capital/blend-contracts-v2/discussions/60#discussioncomment-18194355), write in public that they are building one on the test network. Neither asked for a lock.

At the two pools that lend today it would check new loans only, and [we tell their owners to wait for an audit](WHY-SIGN.md).

**It has limits.** No real money has gone through it. It refuses some honest loans, and a false price that lasts gets through. [All limits](DOOR.md#limits)

## Hard questions

**Why not a better price feed?** Take one first. A feed that reads three sources is cheaper than the lock, works with every app, and stops one false source. Two at once get past it. Lost in [our own simulation](WHY-NOT-A-FEED.md), on Blend's pool code with made-up people:

| Who lies | One source | A feed that reads three | Our lock, first version |
|---|---:|---:|---:|
| One source, 10 minutes | $11.30M | $0, and $138,500 lent on enough collateral | $40,000, no loan |
| Two at once, two hours | $11.46M | $11.46M | $1.34M |

**Doesn't Reflector limit jumps now?** Yes, so February's single jump is less likely. Since 22 December 2026, by its public code, a price moves [by at most 10% a round](https://github.com/reflector-network/reflector-node/commit/cb138a3). We don't know if every feed has that limit. In [our test](../eval/second-sources/README.md#a-feed-that-climbs-and-two-that-climb-together) a false price climbed at that pace, and a pool without the lock still paid too much after 10 to 20 minutes. The lock with an honest second price refused all 69 rounds. If both sources climb together, it pays too, up to its limit per hour.

**Who pays?** Nobody yet. The tests, the check and the code are free. For the lock of a new pool the network would keep [about 235 XLM, or $27](NEW-POOL.md#what-it-costs), in the first year. Blend's insurance comes on top, and so does an audit, which nobody has paid for. Stellar's program paid [over $3 million for over 40 audits](https://stellar.org/blog/developers/soroban-security-audit-bank-raising-the-standard-for-smart-contract-security).

**Why start alone?** The test and the two addresses are useful to the first person who opens them. The lock isn't: it needs the pool's admin role and a change in every app that borrows there.

**What has to be true before real money?** An outside audit, a second price for each token, and apps that send loans through the lock.
