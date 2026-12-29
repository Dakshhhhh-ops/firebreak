# "I open a new pool. Why not just a better price feed?"

**Because a feed follows two sources that are wrong together. In two such hours the pool in our simulation lost $11.46M with either kind of feed and $1.34M with the lock, there without its second check. Use a feed with three sources as well. It takes the price that two agree on, stops the false loans when one source is wrong, and goes on when one ends. That is cheaper than our lock, and no app has to change. With one bad source it was better for honest people than the lock. The price of the lock's limit: while the first source is wrong or silent, the lock refuses honest loans too.**

We ran equal pools on Blend's real pool code through the same stories. This first table has two price sources, [the second one](#with-three-sources) three. One pool is plain. One has a **guarded feed we wrote ourselves for this comparison**: it reads two sources and gives a price only if both are fresh and at most 6.9% apart. We wrote it from the idea alone. It is nobody's product, and no other team was involved. Another has [our lock](DOOR.md), version 2, with the same two sources and the same limit. The last one has both. All people in it are simulated, by us. Nothing here ran on a network.

<!-- table:start (scripts/compare-table.ts) -->
|  | Plain pool | Guarded feed | Our lock | Feed and lock |
|---|---|---|---|---|
| **Money that left at a false price** |  |  |  |  |
| February as it was: one source wrong for 10 minutes | $11.30M | $0 | $40,000, no loan | $0 |
| Both sources wrong for 10 minutes | $11.30M | $11.30M | $40,000, no loan | $40,000, no loan |
| Both wrong for two hours | $11.46M | $11.46M | $1.34M | $1.34M |
| One source climbs 10% a round, then stays up | $11.35M | $0 | $40,000, no loan | $0 |
| Both climb like that | $11.35M | $11.35M | $1.32M | $1.32M |
| **The pool's own source is silent for an hour** |  |  |  |  |
| No new liquidation can start | 0 min | 55 min | 0 min | 55 min |
| A loan in liquidation can only be saved by paying everything | 0 min | 55 min | 0 min | 55 min |
| No borrowing, no taking collateral out while in debt | 0 min | 55 min | 100 min | 100 min |
| **The second source is silent for an hour** |  |  |  |  |
| No new liquidation can start | 0 min | 60 min | 0 min | 60 min |
| A loan in liquidation can only be saved by paying everything | 0 min | 60 min | 0 min | 60 min |
| No borrowing, no taking collateral out while in debt | 0 min | 60 min | 60 min | 60 min |
| **Real prices** |  |  |  |  |
| XLM loses 24.9% in 21 hours: no new liquidation | 0 min | 30 min | 0 min | 30 min |
| The same fall: no borrowing | 0 min | 30 min | 30 min | 30 min |
| XLM loses 9.6% in 20 minutes, second source 30 minutes late: no new liquidation | 0 min | 25 min | 0 min | 25 min |
| The same fall: no borrowing | 0 min | 25 min | 25 min | 25 min |
| A quiet week: no borrowing against USTRY | 0 min | 15 min | 15 min | 15 min |
| 13 months: part of the time in which the price is refused | not counted | XLM 0.21%, USTRY 0.13%, EURC 0.23% | XLM 0.23%, USTRY 0.13%, EURC 0.24% | not counted |
| **What it takes** |  |  |  |  |
| Instructions for one loan | 5.5 million | 7.5 million | 20.3 million | 24.1 million |
| Who has to change something | Nobody | Nobody. Whoever opens the pool names the feed | The pool gives the lock its admin role. Every app that borrows there has to change: [120 added lines in Blend's own web app](DOOR.md#blends-own-web-app), or 8 with our library of 201 lines | As with the lock |
| A pool that is already open |  | Never. A Blend pool keeps its feed | Yes, whole if its admin has the full role. We found [no large open pool](DOOR.md#limits) where that is so. If the owners can only set the status, [for new loans only](DOOR.md#what-the-switch-leaves-open) | Never, because of the feed |
| What the owners must trust | One source | Two sources, and the code of the feed | Two sources, the code of the lock and its engine (not audited), and their own key | All of that |
<!-- table:end -->

Minutes are how long that kind of request was refused. In all four pools, in every story, people could always deposit, pay back, add collateral, take back a deposit, and pay everything back and leave.

While the pool's own source is silent, the plain pool and the one with only the lock go on with its last price. That is why liquidations still start there. In this story that price was up to an hour old.

## What the table means

- **A feed would have stopped February too.** In that night the token's issuer published a right price every five minutes. A guarded feed with that second source gives no price in the two bad rounds.
- **Together they lost the least.** With one wrong source nothing left, not even through a false liquidation. With both wrong the lock's limits still held: $1.34M in the two hours and $1.32M in the climb. But a silent source stops new liquidations again, and one loan takes 24.1 million instructions.
- **The feed is better at false liquidations.** Without a price nobody can start one. The lock doesn't see liquidations, so a false price can sell somebody's loan, as in every Blend pool. We took the worst case: nobody else bids and the borrower sleeps. The victim loses $40,000, and the pool is left with $10,600 of bad debt.
- **A Blend pool without a price refuses less than we thought.** It refuses loans, taking collateral out while in debt, starting a liquidation, and ending one while in debt. A liquidation that already runs can still be finished by somebody who keeps no debt.
- **No fall left bad debt, in any pool.** In the deepest one every pool finished 5 of 5 liquidations. So the feed's silence cost nothing in our real falls. It is a risk that we didn't see come true.
- **A false high price lets a borrower end a liquidation that was right, and pay nothing.** While one source climbed, that was open for 365 of 600 minutes in the plain pool and with the lock. The guarded feed closes it.
- **The lock's limit is per hour, not in total.** With the setting that lets the second source decide alone, both sources wrong cost $2.61M of loans in the two hours and $3.78M in the climb.

## With three sources

The feed above goes silent when its two sources disagree. Others take the majority of three, so we built that kind too, again from the idea alone ([the rules](../eval/compare/RULES-THREE.md)). It gives the price of the first source that agrees with a later one. Source A is the one that was wrong in February, B is the token's issuer, or for XLM Reflector's feed of outside exchanges, and C is RedStone. We also gave the lock both B and C, where one that agrees is enough.

<!-- three:start (scripts/compare-table.ts) -->
|  | Feed of two | Majority feed of three | Lock | Lock, two second sources | Majority feed and that lock | The same, and the lock judges the feed (added later, only a simulation) |
|---|---|---|---|---|---|---|
| **Money that left at a false price** |  |  |  |  |  |  |
| February as it was: A wrong for 10 minutes | $0 | $0. $138,500 lent on enough collateral | $40,000, no loan | $40,000, no loan | $0 | $0. $138,500 lent on enough collateral |
| A and B wrong for 10 minutes | $11.30M | $11.30M | $40,000, no loan | $40,000, no loan | $40,000, no loan | $40,000, no loan |
| A and B wrong for two hours | $11.46M | $11.46M | $1.34M | $1.34M | $1.34M | $1.34M |
| B and C wrong for 10 minutes | $0 | $11.30M | $0 | $0 | $40,000, no loan | $40,000, no loan |
| A climbs 10% a round, then stays up | $0 | $0. $138,500 lent on enough collateral | $40,000, no loan | $40,000, no loan | $0 | $0. $138,500 lent on enough collateral |
| A and B climb like that | $11.35M | $11.35M | $1.32M | $1.32M | $1.32M | $1.32M |
| **No borrowing, no taking collateral out while in debt** |  |  |  |  |  |  |
| February as it was: A wrong for 10 minutes | 10 min | 0 min | 10 min | 10 min | 10 min | 0 min |
| A silent for an hour | 55 min | 0 min | 100 min | 100 min | 100 min | 45 min |
| B silent for an hour | 60 min | 0 min | 60 min | 0 min | 0 min | 0 min |
| **A ends for good. The first 48 hours, and nobody reacts** |  |  |  |  |  |  |
| No borrowing, no taking collateral out while in debt | 48 hours | 0 min | 48 hours | 48 hours | 48 hours | 0 min |
| No new liquidation can start | 48 hours | 0 min | 24 hours | 24 hours | 0 min | 0 min |
| **B ends for good, the same** |  |  |  |  |  |  |
| No borrowing, no taking collateral out while in debt | 48 hours | 0 min | 48 hours | 0 min | 0 min | 0 min |
| No new liquidation can start | 48 hours | 0 min | 0 min | 0 min | 0 min | 0 min |
| **Honest days** |  |  |  |  |  |  |
| XLM loses 15.7% in 22 hours: no borrowing | 0 min | 0 min | 15 min | 15 min | 15 min | 15 min |
| The same fall: no new liquidation | 0 min | 0 min | 0 min | 0 min | 0 min | 0 min |
| A quiet week: no borrowing against USTRY | 15 min | 0 min | 15 min | 0 min | 0 min | 0 min |
| 10 November to 21 December: part of the time in which the price is refused | XLM 0.00%, EURC 0.00% | XLM 0.00%, EURC 0.00% | XLM 0.03%, EURC 0.00% | XLM 0.03%, EURC 0.00% | not counted | not counted |
| **What it takes** |  |  |  |  |  |  |
| Instructions for one loan | 7.5 million | 8.6 million | 20.3 million | 22.4 million | 28.4 million | not measured |
<!-- three:end -->

| Instead of a feed of three | What it does, and what it costs |
|---|---|
| Our memory feed | Same lie, no app changed: a new pool whose price feed is [our memory feed](../deployments/testnet-memory-feed.json). It gives no price when the check refuses or prices moved over 15% in about 95 minutes. A real move over 15% silences it too, and while it is silent nobody can borrow, take out security or start a liquidation. A slow lie, one under 15%, or one that outlasts the window passes. Only new pools can use it. Testnet only, unaudited, nobody uses it. |

"Lent on enough collateral" is a normal loan. The attacker asked for it while A was wrong, and the feed gave the right price of the two others. So nobody lost that money.

- **As long as at most one source was wrong or silent, the majority feed was better for honest people than the lock, or as good, in every line.** It never refused a price. When A ended, the lock lent nothing for the whole 48 hours, and that goes on until its owners change its settings.
- **It doesn't help when two of three are wrong.** With A and B wrong for two hours the pool lost $11.46M, as much as with the feed of two. The lock's limits held at $1.34M.
- **A third source counts only if it is independent.** For this token RedStone passes on the issuer's own number, so one mistake there makes B and C wrong at once. The majority feed then lost $11.30M in ten minutes. The feed of two and the lock lost nothing there, because they also listen to A.
- **Both together** lost nothing with A wrong, and with A and B wrong as little as the lock alone. With B and C wrong they lost $40,000 through a false liquidation, and the lock alone nothing. They refuse honest loans as often as the lock does. If A ends, liquidations go on, but loans stop until the owners point the lock to another source that keeps older prices. They can do that at any time, because it is a setting of the lock.
- **In the simulation the lock can also judge the feed itself instead of A.** That is the last column. No pool can do this today, because it needs a contract that we have only in the simulation, and we don't recommend it. We added it on 28 December after the first results were seen, with [its own rules](../eval/compare/RULES-PAST.md) before its run. With A wrong for ten minutes, or gone for good, it refused no honest loan. With A silent for an hour it refused them for 45 minutes instead of 100, and in A's climb for 50 instead of 415. With two wrong sources it lost as much as the column before it, also the $40,000 with B and C wrong.
- **What speaks against that last pool.** By the letter of our rules one thing does: with only A wrong, more money left than from the pool before it, the $138,500 lent on enough collateral. That is a normal loan, so the pool did not lose it. B and C count twice there, in the feed and as the second sources of the lock. It also needs a small extra contract that gives the lock older prices, and it needs A and B to keep theirs. We have that contract only in this simulation. We didn't put it on a network or measure what a loan costs with it.

`node scripts/new-pool.ts --with-feed` opens such a pool on the test network, with this feed as its own price and the lock in front ([a run](DOOR.md#open-a-pool-with-the-lock)). The feed is our test version. Nobody has audited it, so don't use it for real money. The lock there judges A. The sources and the 6.9% are those of the column "Majority feed and that lock". Two settings differ: for XLM that script lets the second prices decide alone, and its hourly limits are other numbers.

## When you should take the feed alone

- You open a new pool, and every app must work with it unchanged.
- Nobody should hold an admin role, not even a contract.
- You are sure enough that two of your sources are never wrong together. If they are, nothing limits the loss.
- You can live with a feed that can't be repaired. A Blend pool never changes its feed. If one source ends for good, a feed of two gives no price from then on. A feed of three goes on with the two that are left, as long as they agree. A feed with an admin could be repaired, but then you trust that admin with every price. With the lock, the owners can replace the sources it judges by, but not the price of the pool.

What opening a pool with the lock takes, on one page: [NEW-POOL.md](NEW-POOL.md).

**Take the lock alone** if the pool is already open, because it keeps its feed.

## The nearest thing we know of

Venus, a lending protocol on BNB Chain, [voted in a price check](https://api.venus.io/governance/proposals/617) in May 2026 and [extended it to 29 assets](https://api.venus.io/governance/proposals/630) in June. It also runs inside the loan's own transaction. It keeps the lowest and highest price of about 15 minutes. When the price strays too far, it doesn't refuse the loan. It counts collateral at the lower price and debt at the higher one. Liquidations keep the plain price. That is part of the protocol's own code. A feed can't do the same for a Blend pool, because Blend asks for one price per asset and doesn't say whether it is for collateral or for debt. We read the votes and the contract, and ran nothing.

## What we did not test

Other guarded feeds, for example one that answers with its last good price, or a plain median, which also answers when all three sources disagree. Real liquidators, real borrowers, or a fall deeper than those in our 13 months of prices. We picked the falls from those prices before the runs.

Two feeds by other people, both entries in the same event: [Price Guard](https://github.com/Plutoski/price-guard) and the price guard of [Veil](https://github.com/Miracle656/veil#price-guard). Both are of the majority kind. By their READMEs of 28 December 2026 each reads Reflector, RedStone and Chainlink, sets aside a price that is far from the others, and answers as long as more than half agree. So one wrong source doesn't silence them. We haven't run either.

## Check it

The [rules](../eval/compare/RULES.md) were public before the run, and a ledger that closed later drew the borrowers and the silent hour. Every pool and story, also those not in the table: [results.json](../eval/compare/results.json). [A second run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52179570754) gave the same numbers.

The test with three sources has [its own rules](../eval/compare/RULES-THREE.md), also public before the run, and its own file: [three.json](../eval/compare/three.json). After a first run we corrected one story, and the rules say which and why. The last column has its own file too: [past.json](../eval/compare/past.json). [A later run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52231558745) worked out both tables again and compared them with the saved files: all the same. GitHub marks two earlier runs as failed, [one](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52221768776) and [the next](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52225590909), because we had not saved the new results in the repository yet, nor the new costs.

```sh
cargo test --locked --release -p firebreak-compare   # what a pool without a price refuses, and February
make compare                                         # every story of the first table again, about an hour. git diff must stay empty
make compare-three                                   # the same for the second table
make compare-past                                    # the same for its last column
node scripts/compare-table.ts --check                # the numbers on this page
```
