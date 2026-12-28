# You are about to open a Blend pool

**With our lock a new pool lends only when two price sources agree, and never more per hour than you allow. You put it in before the first loan: 22 calls, 15 of them yours. This page is what you need to decide and to try, about 15 minutes on Stellar's test network.**

**First the limits.** We have run it only on the test network and on copies of real pools. Nobody outside the project has audited it. No pool uses it, and nobody has asked us for it. We have never sent these calls on the main network. Don't put other people's money behind it before an audit.

The lock is a contract we call [the door](DOOR.md). It becomes the admin of your pool, and you are the door's owner.

## Is a better price feed enough for you?

Maybe. A feed that reads two sources, and gives no price when they disagree, stops the same false loans when one source is wrong. It costs less and no app has to change. Take the feed alone if one of these is true:

- Every app must work with your pool as it is, from the first day.
- Nobody should hold an admin role, not even a contract.
- You are sure enough that your two sources are never wrong together. When both were wrong for two hours, our test pool lost $11.46 million with the feed and $1.34 million with the door.

A Blend pool can never change its feed. If one of the feed's sources ends for good, the pool has no price from then on. Behind the door you can replace the second source. For a new pool we would take both: [the comparison](WHY-NOT-A-FEED.md).

## Try it

You need Git and Node 22.18 or newer, no wallet and no money. The times are from one walk through this page, from a fresh copy, on a slow laptop on 28 December 2026.

```sh
git clone https://github.com/Dakshhhhh-ops/firebreak && cd firebreak
npm ci --prefix packages/sdk             # 38 seconds
node scripts/new-pool.ts                 # 4 min 11 s. Opens a pool with the door, then tries a loan at a normal and at a false price
node scripts/new-pool.ts attack          # 100 seconds. New wallets try the same pool again
node scripts/new-pool.ts leave           # 5 min 29 s. Opens another one, and its owner takes the pool back
node scripts/new-pool.ts --plan          # 4 seconds. Lists your calls for the main network and sends nothing
```

The first three send real transactions on the test network and print a link for each. The money and the prices there are ours. The code of Blend's pool is the same as on the main network.

## What to prepare

Copy [`examples/new-pool.json`](../examples/new-pool.json) to `my-pool.json`, change it, and run `node scripts/new-pool.ts --plan my-pool.json`. It checks the file and lists your calls with every argument.

1. **An owner account with several signers.** If its key is lost, nobody can take the pool back.
2. **Your assets and Blend's loan rules for each.** The file has those of Fixed v2.1. Once the pool is open, a change of these rules takes a week. So does a new asset. The door takes eight at most.
3. **Two price sources for each asset,** next part.
4. **An hourly ceiling for each asset,** the part after it.
5. **The insurance.** Blend opens a pool only when its insurance fund holds enough for it. On 27 December 2026 that took 474 shares, about $3,200. You get them back 17 days after you ask, less what the pool lost.
6. **Somebody who bids in liquidations,** as every Blend pool needs. The door doesn't see them. A false price can still start one.

## The calls

| Calls | What | Who signs |
|---|---|---|
| 1, 2 | Upload the code of the price check and of the door | Anyone |
| 3 | Make the pool, on the factory that Fixed v2.1 came from | You |
| 4 to 9 | Add the three assets, two calls for each | You, then anyone |
| 10, 11 | Create your own price check and your own door | You |
| 12 to 17 | For each asset: when a price is normal, and the ceiling | You |
| 18, 19 | Offer the pool to the door, and let the door take it | You |
| 20 | Pay the insurance | Whoever pays it |
| 21, 22 | Open the pool | You, then anyone |

Nobody can borrow before call 22, and by then the door is in charge. Each further asset adds four calls, three of them yours.

## Which price sources

For XLM, USDC and EURC there are sources we have tested:

- **The pool's own price:** Reflector's feed of Stellar's own exchange. It counts in USDC, so for USDC it always says 1.
- **The second price:** RedStone. At all 13,691 rounds from 10 November to 27 December 2026 the door would have allowed all three assets. Before that, RedStone wrote USDC's price too rarely.
- **Better, a further one:** Chainlink. If RedStone falls silent, the door stays open. But then one source that agrees is enough, so a cheat can choose the weaker one. The script takes one second source. [`policies.json`](../eval/second-sources/policies.json) has both, as the call `set_policy` takes them.

The limits in the file come from that test: 6.9% between the two prices for XLM, 2.88% for the others. `node eval/second-sources/recompute.ts` repeats it offline in 14 seconds. For any other asset you have to find a second source yourself and test it the same way. If there is none, the door can't guard that asset. [What is weak about these sources](SECOND-SOURCES.md#what-is-weak-about-it).

## Which ceiling

The ceiling is a number of tokens per asset. It is what you can lose in an hour or two if both sources are wrong. It should be above your largest honest hour and below what the pool can bear.

We would start at 5% of the deposits, because we know what that costs. In ten days of real requests:

- On the two pools above $100,000, 97 of 102 loans would have passed. One of the five refused asked for 41% of a pool's USDC.
- On a pool of $37,577 it would have refused 40 requests, most of them people taking out collateral. In a small pool 5% is very little, so take more there.

`node eval/real-loans/recompute.ts` counts this again, in one second, also for 2% and 10%. The ceilings in our file are made up.

- **It doesn't grow with your pool.** Call `set_rule` when an asset has grown. A new number counts at once.
- **Anybody can use it up on purpose,** almost for free, and so block new loans for one to two hours. A higher ceiling is your way out. [How that works](DOOR.md#using-it-up-on-purpose).

## What it costs

| | |
|---|---|
| Uploading the code of both contracts, once | 76 XLM |
| Storing it, every year | 230 XLM |
| Your settings, every year | 2.5 XLM |
| The other 20 calls, once | about 1 XLM. The 18 in our walk, for two assets, took 0.59 |
| A borrower, for each loan | 0.0019 XLM more, 0.02 US cents |
| Insurance | about $3,200, see above |

**That is about 235 XLM ($27) in the first year and 233 in a later one, plus the insurance.** The upload already pays for the first 120 days of storage. This is what the network keeps. It asks for 15% more at first, so have 90 XLM ready for the uploads.

All pools share the code, so only the first one has to pay for it. The uploads and the storage are from [dry runs](../eval/lock-costs.json) on 27 December 2026, the calls and the borrower's cost from the test network. [The bill for a pool that is already open](../eval/lock-bill.md) is higher, because it needs a third contract. An audit isn't in the table. We don't have a price for one.

## What apps must change

**No app can lend from your pool until it calls the door, also not Blend's own page.** Deposits and repayments work as before. In a small script it is two lines and one new answer, `Refused`: the transaction succeeds and nothing was lent. [Blend's web app](../examples/blend-ui/README.md) took 120 added lines in five files. This sends a loan both ways, at a normal and at a false price:

```sh
cd examples && npm ci && node borrow-through-the-door.ts     # about 2 min 15 s
```

So ask the apps that you count on before you decide. [What an app has to get right](DOOR.md#for-an-app).

## How to leave

One call, `give_back`, returns the pool with the least collateral that you had set. It asks no price and nobody else's permission. `node scripts/new-pool.ts leave` does it, and [this is the call from our walk](https://stellar.expert/explorer/testnet/tx/3085e4ce2f302cf3a86526e6544203033996f26a57910ef7aba5a19b23d881a2). After it the pool is a plain Blend pool, and every app works with it again. To put in a newer door, [four steps](DOOR.md#for-the-pools-owner) keep the pool closed in between.
