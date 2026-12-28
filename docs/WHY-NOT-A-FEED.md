# "I open a new pool. Why not just a better price feed?"

**With one wrong price source, a feed that refuses it stops the false loans as well as our door, it is cheaper, and no app has to change. If both sources are wrong for two hours, the pool lost $11.46M with the guarded feed and $1.34M with the door, because the door also judges a price by its own past and limits how much may leave per hour. For a new pool we advise both, because they stop different things: the price is more instructions, and no new liquidation while a source is silent.**

We ran four equal pools on Blend's real pool code through the same stories. One is plain. One has a **guarded feed we wrote ourselves for this comparison**: it reads two sources and gives a price only if both are fresh and at most 6.9% apart. We wrote it from the idea alone. It is nobody's product, and no other team was involved. One pool has [our door](DOOR.md), version 2, with the same two sources and the same limit. The last one has both. All people in it are simulated, by us. Nothing here ran on a network.

<!-- table:start (scripts/compare-table.ts) -->
|  | Plain pool | Guarded feed | Our door | Feed and door |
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
| Instructions for one loan | 5.4 million | 7.2 million | 20.0 million | 23.5 million |
| Who has to change something | Nobody | Nobody. Whoever opens the pool names the feed | The pool gives the door its admin role. Every app that borrows there has to change: [120 added lines in Blend's own web app](DOOR.md#blends-own-web-app) | As with the door |
| A pool that is already open |  | Never. A Blend pool keeps its feed | Yes, whole if its admin has the full role. We found [no large open pool](DOOR.md#limits) where that is so. If the owners can only set the status, [for new loans only](DOOR.md#what-the-switch-leaves-open) | Never, because of the feed |
| What the owners must trust | One source | Two sources, and the code of the feed | Two sources, the code of the door and its engine (not audited), and their own key | All of that |
<!-- table:end -->

Minutes are how long that kind of request was refused. In all four pools, in every story, people could always deposit, pay back, add collateral, take back a deposit, and pay everything back and leave.

While the pool's own source is silent, the plain pool and the one with only the door go on with its last price. That is why liquidations still start there. In this story that price was up to an hour old.

## What the table means

- **A feed would have stopped February too.** In that night the token's issuer published a right price every five minutes. A guarded feed with that second source gives no price in the two bad rounds.
- **Together they lost the least.** With one wrong source nothing left, not even through a false liquidation. With both wrong the door's limits still held: $1.34M in the two hours and $1.32M in the climb. But a silent source stops new liquidations again, and one loan takes 23.5 million instructions.
- **The feed is better at false liquidations.** Without a price nobody can start one. The door doesn't see liquidations, so a false price can sell somebody's loan, as in every Blend pool. We took the worst case: nobody else bids and the borrower sleeps. The victim loses $40,000, and the pool is left with $10,600 of bad debt.
- **A Blend pool without a price refuses less than we thought.** It refuses loans, taking collateral out while in debt, starting a liquidation, and ending one while in debt. A liquidation that already runs can still be finished by somebody who keeps no debt.
- **No fall left bad debt, in any pool.** In the deepest one every pool finished 5 of 5 liquidations. So the feed's silence cost nothing in our real falls. It is a risk that we didn't see come true.
- **A false high price lets a borrower end a liquidation that was right, and pay nothing.** While one source climbed, that was open for 365 of 600 minutes in the plain pool and with the door. The guarded feed closes it.
- **The door's limit is per hour, not in total.** With the setting that lets the second source decide alone, both sources wrong cost $2.61M of loans in the two hours and $3.78M in the climb.

## When you should take the feed alone

- You open a new pool, and every app must work with it unchanged.
- Nobody should hold an admin role, not even a contract.
- You are sure enough that your two sources are never wrong together. Then nothing limits the loss.
- You can live with a feed that can't be repaired. A Blend pool never changes its feed. If one of the two sources ends for good, the pool has no price from then on. A feed with an admin could be repaired, but then you trust that admin with every price. With the door, the owners can replace the second source, but not the pool's own one.

What opening a pool with the door takes, on one page: [NEW-POOL.md](NEW-POOL.md).

**Take the door alone** if the pool is already open, because it keeps its feed, or if liquidations have to go on while a source is silent.

## The nearest thing we know of

Venus, a lending protocol on BNB Chain, [voted in a price check](https://api.venus.io/governance/proposals/617) in May 2026 and [extended it to 29 assets](https://api.venus.io/governance/proposals/630) in June. It also runs inside the loan's own transaction. It keeps the lowest and highest price of about 15 minutes. When the price strays too far, it doesn't refuse the loan. It counts collateral at the lower price and debt at the higher one. Liquidations keep the plain price. That is part of the protocol's own code. A feed can't do the same for a Blend pool, because Blend asks for one price per asset and doesn't say whether it is for collateral or for debt. We read the votes and the contract, and ran nothing.

## What we did not test

Other guarded feeds, for example one that answers with its last good price. Real liquidators, real borrowers, or a fall deeper than those in our 13 months of prices. We picked the two falls from those prices before the run.

## Check it

The [rules](../eval/compare/RULES.md) were public before the run, and a ledger that closed later drew the borrowers and the silent hour. Every pool and story, also those not in the table: [results.json](../eval/compare/results.json). [A second run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52179570754) gave the same numbers.

```sh
cargo test --locked --release -p firebreak-compare   # what a pool without a price refuses, and February
make compare                                         # every story again, about 45 minutes. git diff must stay empty
node scripts/compare-table.ts --check                # the numbers on this page
```
