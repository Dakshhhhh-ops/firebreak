# You are about to open a Blend pool

**With our lock a new pool lends only when two price sources agree and the collateral is enough at the worst price of the last 95 minutes, and never more per hour than you allow. You put it in before the first loan: 22 calls, 15 of them yours. This page is what you need to decide and to try, about 15 minutes on Stellar's test network.**

**First the limits.** We have run it only on the test network and on copies of real pools. Nobody outside the project has audited it. No pool uses it, and nobody has asked us for it. We have never sent these calls on the main network. Don't put other people's money behind it before an audit.

**Try your own settings first.** [The quick test](https://firebreak-stellar.vercel.app/#/plan) runs in your browser, and [another page](https://firebreak-stellar.vercel.app/#/open) opens a test pool with the lock in under a minute. [One command](TEST-YOUR-POOL.md) plays outage, stale, falling and false prices on a test copy of the pool you plan, with and without the lock.

The lock is a contract, [`firebreak-door`](DOOR.md), in its build with the worst-price rule. The long tests that this page quotes, with ten users and with two wrong sources, ran with the lock before that rule. It becomes the admin of your pool, and you own the lock.

## Is a better price feed enough for you?

Maybe, so look there first. A feed that reads three sources, and takes the price that two agree on, stops the same false loans when one source is wrong. It goes on when one ends. It costs less than the lock, and no app has to change. In our test it was better for honest people than the lock, as long as at most one source was bad. Take the feed alone if one of these is true:

- Every app must work with your pool as it is, from the first day.
- Nobody should hold an admin role, not even a contract.
- You are sure enough that two of your sources are never wrong together. When two were wrong for two hours, our test pool lost $11.46 million with the feed and $1.34 million with the lock.

**Take both if you want that limit.** The price: while the lock's first source is wrong or silent, the lock refuses honest loans too. If that source ends, no loan goes out until you give the lock another one.

A Blend pool can never change its feed. If one source ends for good, a feed of two sources gives no price from then on. A feed of three goes on as long as the other two agree. All the numbers: [the comparison](WHY-NOT-A-FEED.md#with-three-sources). `node scripts/new-pool.ts --with-feed` tries both together, with our test version of such a feed, which nobody has audited. In your own settings file the feed goes into `oracle`, and the source that the lock judges into `judged_feed`.

Two feeds by other people, both entries in the same event as ours: [Price Guard](https://github.com/Plutoski/price-guard) and the price guard of [Veil](https://github.com/Miracle656/veil#price-guard). By their READMEs of 28 December 2026 each reads Reflector, RedStone and Chainlink, sets aside a price that is far from the others, and answers as long as more than half agree. So one wrong source doesn't silence them. We haven't tested them, and neither team had a part in this page.

## Try it

You need Git and Node 22.18 or newer, no wallet and no money. We ran every command here once from a fresh copy, on a slow laptop on 28 December 2026.

```sh
git clone https://github.com/Dakshhhhh-ops/firebreak && cd firebreak
npm ci --prefix packages/sdk             # 38 seconds
node scripts/new-pool.ts                 # about 5 minutes. Opens a pool with the lock, then tries loans at a normal price, at a false one, and with every source false
node scripts/new-pool.ts --with-feed     # 4 to 6 minutes. The same with a guarded feed as the pool's own price: our test version, not audited
node scripts/new-pool.ts attack          # 1 to 2 minutes. New wallets try the same pool again
node scripts/new-pool.ts leave           # 4 to 6 minutes. Opens another one, and its owner takes the pool back
node scripts/new-pool.ts --plan          # 4 seconds. Lists your calls for the main network and sends nothing
```

The first four send real transactions on the test network and print a link for each. The money and the prices there are ours, the pool's code is Blend's own.

## What to prepare

Copy [`examples/new-pool.json`](../examples/new-pool.json) to `my-pool.json`, change it, and run `node scripts/new-pool.ts --plan my-pool.json`. It checks the file and lists your calls with every argument.

1. An owner account with several signers. If its key is lost, nobody can take the pool back.
2. Up to eight assets, and Blend's loan rules for each. The file has those of Fixed v2.1. Once the pool is open, a change takes a week.
3. Two price sources and an hourly ceiling for each asset, see below.
4. The insurance. Blend opens a pool only when its insurance fund holds enough for it. On 27 December 2026 that took 474 shares, about $3,200. You get them back 17 days after you ask, less what the pool lost.
5. Somebody who bids in liquidations, as every Blend pool needs.

## The calls

| Calls | What | Who signs |
|---|---|---|
| 1, 2 | Upload the code of the price check and of the lock | Anyone |
| 3 | Make the pool, on the factory that Fixed v2.1 came from | You |
| 4 to 9 | Add the three assets, two calls for each | You, then anyone |
| 10 to 17 | Create your price check and your lock, and set for each asset when a price is normal, and the ceiling | You |
| 18, 19 | Offer the pool to the lock, and let the lock take it | You |
| 20 to 22 | Pay the insurance and open the pool | Whoever pays, you, then anyone |

Nobody can borrow before call 22, and by then the lock is in charge. Each further asset adds four calls, three of them yours.

## Which price sources

For XLM, USDC and EURC there are sources we have tested. For any other asset you have to find a second one yourself. Without one, the lock can't guard that asset.

- The pool's own price comes from Reflector's feed of Stellar's own exchange. A Blend pool keeps its price source for good.
- The second price comes from RedStone. At 13,675 of 13,691 rounds from 10 November to 27 December 2026 the lock would have allowed all three assets. At the other 16, about 80 minutes, rounds were missing before, and the lock lends nothing until 18 of the 19 earlier prices are there. Before that, RedStone wrote USDC's price too rarely. The limits in the file come from this test, and `node eval/second-sources/recompute.ts` repeats it.
- Better take Chainlink as a further one. If RedStone falls silent, the lock stays open. But then one source that agrees is enough, so a cheat can choose the weaker one. The file has both. To take only one, delete the other from its list.

One setting is a real choice, `require_ref`. The file has it on for XLM and off for the other two. In [a test with ten simulated users](TEN-USERS.md#the-four-long-runs), two runs of four hours each way:

| `require_ref` | Off | On |
|---|---|---|
| A price passes when | it fits the feed's own past and the second price | the second price agrees |
| Honest loans refused while both prices were right | 454 of 3,394 | 0 of 2,929 |
| Lent while both sources lied, and not covered afterwards | $16,771 | $23,175 |

So off costs honest people more, and on costs lenders more when both sources are wrong: the lock then believes them at once, while off, the lie has to last a while first. Every run had other false prices, so the dollars show a direction and no exact ratio.

**Know this about the pool's own price before you sign call 3.** It comes from trades on Stellar's exchange, the kind of source that was wrong in February. If somebody pushes it, the lock refuses the loans. A liquidation at that price can still start, because the lock doesn't see liquidations.

**And for this feed a USDC is always worth 1,** because it counts in USDC. If USDC really fell to $0.90, RedStone and Chainlink should say so, and the lock would then stop loans, and taking out collateral, for everybody in debt who holds or owes USDC there. If one of the two still said 1, that one would be enough and loans would go on. Chainlink's price of USDC counts for 25 hours. The lock would not correct the price either. The pool would still value USDC at 1 and wouldn't liquidate loans that USDC no longer covers. The lenders would carry that loss. If that is too much for you, give the pool another price from the start, for example a guarded feed, and put the lock on top.

[What else is weak about these sources](../eval/second-sources/README.md#what-is-weak-about-it).

## Which ceiling

**Yours, for a start: the deposits you expect in an asset × 0.05, in tokens.** The ceilings in our file fit 2 million XLM, 200,000 USDC and 200,000 EURC. If both sources are wrong, you can lose that much in two hours, and again in the next two.

In ten days of real requests, 5% would have let 97 of 102 loans pass on the two pools above $100,000. On a pool of $37,577 it would have refused 40 requests, most of them people taking out collateral. So a small pool needs more, at least the largest loan you want to give. `node eval/real-loans/recompute.ts` counts this again, also for 2% and 10%.

The ceiling doesn't grow with your pool. Raise it with `set_rule`, which counts at once. That also ends a blockade: anybody can [use the ceiling up on purpose](DOOR.md#using-it-up-on-purpose), for almost nothing, and block new loans for one to two hours.

**But a higher ceiling raises what you can lose by the same amount.** In [the same test](TEN-USERS.md#what-went-wrong), honest loans had used up a ceiling of 10,000 sEURC, and the owner raised it to 24,842. Then both sources lied, and an attacker took 12,590. So look at both prices yourself before you raise it, and lower it again afterwards.

## What it costs

| | |
|---|---|
| Uploading the code of both contracts, once | 76 XLM |
| Storing it, every year | 230 XLM |
| Your settings, every year | 2.5 XLM |
| The other 20 calls, once | about 1 XLM |
| A borrower, for each loan | 0.0019 XLM more, 0.02 US cents |
| Insurance | about $3,200, see above |

**About 235 XLM ($27) in the first year and 233 in a later one, plus the insurance.** That was measured with the lock before the worst-price rule. The new file is 11% larger, so expect about 11 XLM more a year. The upload already pays for the first 120 days of storage. This is what the network keeps. It asks for 15% more at first, so have 90 XLM ready for the uploads. All pools share the code, so only the first one has to pay for it. From [dry runs](../eval/lock-costs.json) and the test network. [The bill for a pool that is already open](../eval/lock-bill.md) is higher, because it needs a third contract. We have no price for an audit.

## What apps must change

**No app can lend from your pool until it calls the lock, also not Blend's own page.** So ask the apps that you count on first. Deposits and repayments work as before. In a small script it is two lines and one new answer, `Refused`: the transaction succeeds and nothing was lent. [Blend's web app](../examples/blend-ui/README.md) took 120 added lines in five files. With [our library](../packages/adapter/README.md), which has 201 lines, it takes 8. The library isn't on npm, nobody at Blend asked for it or has reviewed it, and it doesn't help contracts that borrow. We tried false locks against it only in unit tests. [What an app has to get right](DOOR.md#for-an-app). This sends a loan both ways, at a normal and at a false price:

```sh
cd examples && npm ci && node borrow-through-the-door.ts     # about 100 seconds, and 40 more for the install
```

## If you take BLNT's code, or Precept's

Of the 10 pools opened in 2026 that we found, 2 run Blend's own code, 2 BLNT's and 6 Precept's.

- BLNT V3: the whole lock fits, and passed all 83 of its tests on a copy of that code. Our script opens pools on Blend's factory only. So you open the pool their way and put the lock in [by hand](DOOR.md#for-the-pools-owner) before the first loan. We haven't tried that from start to end.
- Precept: the whole lock doesn't fit, because that code refuses the setting it needs. A smaller one could check new loans, but the owners would have to give up every other right for good. We don't recommend it.

[Which pool can take what](DOOR.md#which-opened-pool-can-take-what).

## Who looks after it

- Your pool: you. Nobody of ours watches it. The lock needs no bot, but loans stop when a price source falls silent, and somebody has to notice. Somebody also has to pay the storage every 180 days at the latest. Anyone can.
- The code: nobody has promised to maintain it. It is open source (MIT). A lock in place can't be changed by anybody, so a mistake can only be fixed by putting in another one.
- If we disappear, nothing changes in your pool. We hold no key to it, and leaving needs nobody but you.

## How to leave

One call, `give_back`, returns the pool with the least collateral that you had set. It asks no price. `node scripts/new-pool.ts leave` does it, and [this is the call from our walk](https://stellar.expert/explorer/testnet/tx/3085e4ce2f302cf3a86526e6544203033996f26a57910ef7aba5a19b23d881a2). After it the pool is a plain Blend pool, and every app works with it again. To put in a newer lock, [four steps](DOOR.md#for-the-pools-owner) keep the pool closed in between.
