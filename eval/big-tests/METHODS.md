# Which method stops which lie

All lies and loans here are simulated, on a copy of the locks' arithmetic, not on the contract. The prices are real, from November 2025 to December 2026. Each kind of lie runs at every moment with 20 earlier rounds and 274 after it, 4,303,291 in all, with five false prices, too high and too low. **The first three columns are our own models of an idea, not anybody's product.** The last two are our lock before and after its newest rule. The old one asks for 9 earlier prices, as in our pool on testnet, the new one for 18.

| Method | What it does |
|---|---|
| No check | Uses the newest price of source A |
| Guard on one feed | Uses A's newest price. Refuses if it is older than 15 minutes, or more than 10% from the round before |
| Median of three | Uses the middle price of A, B and C. Refuses if one is older than 10 minutes, or if they are more than 6.9% apart. Looks at no earlier price |
| Our old lock | Judges A against its own past, and B decides after a jump |
| Our new lock | The same, and the loan must also be covered at the worst price that A gave in the last 20 rounds |

## Honest loans

Every refusal here is a loss. At 100% somebody borrows all that Blend allows. B and C say the same as A here. Real sources differ a little, so the last three would refuse a few more.

<!-- table -->
| Simulated honest loans **refused** | No check | Guard on one feed | Median of three | Old lock, second source decides | New lock, second source decides | Counted |
|---|---:|---:|---:|---:|---:|---:|
| Honest loans at 80% of what Blend allows | 0% | 0.011% | 0% | 0.93% | 1.6% | 8,606,582 |
| Honest loans at 100% of what Blend allows | 0% | 0.011% | 0% | 0.93% | 65.4% | 8,606,582 |
<!-- end -->

**Leave a little of your limit unused.** The new lock lends against the worst price of the last 20 rounds, and that was almost always a trace worse than the newest one. Ask for 95% of the limit and 1.9% of the simulated loans are refused. Ask for everything and it is 65%.

<!-- table -->
| Part of the limit asked for | Refused by the price check | By the worst-price rule | **Together** | Our old lock | Counted |
|---:|---:|---:|---:|---:|---:|
| 50% | 1.6% | 0.003% | **1.6%** | 0.92% | 8,623,570 |
| 80% | 1.6% | 0.02% | **1.6%** | 0.92% | 8,623,570 |
| 90% | 1.6% | 0.071% | **1.7%** | 0.92% | 8,623,570 |
| 95% | 1.6% | 0.26% | **1.9%** | 0.92% | 8,623,570 |
| 99% | 1.6% | 7.4% | **9%** | 0.92% | 8,623,570 |
| 100% | 1.6% | 63.7% | **65.4%** | 0.92% | 8,623,570 |
<!-- end -->

The price check refuses the same loans at every size. It refuses more than the old lock did, because it asks for 18 earlier prices now, not 9: after ten missing prices in a row it can't judge for 95 minutes. That costs the difference between 0.92% and 1.6%.

## Lies

Stopped means refused, or lent no more than the collateral is worth. Without a check each of these lies pays, or it isn't counted.

<!-- table -->
| Simulated lies **stopped** | No check | Guard on one feed | Median of three | Old lock, second source decides | New lock, second source decides | Counted |
|---|---:|---:|---:|---:|---:|---:|
| A alone lies, 1 round | 0% | 99.99% | 100% | 100% | 100% | 43,032,910 |
| A alone lies, 20 rounds | 0% | 0.0077% | 100% | 100% | 100% | 43,032,910 |
| A and B lie, 1 round | 0% | 99.99% | 100% | 0.93% | 99.99% | 43,032,910 |
| A and B lie, 20 rounds | 0% | 0.0077% | 100% | 0.01% | 90.5% | 43,032,910 |
| All lie, 1 round | 0% | 99.99% | 0% | 0.93% | 99.99% | 43,032,910 |
| All lie, 10 rounds | 0% | 0.0077% | 0% | 0.01% | 99.97% | 43,032,910 |
| All lie, 19 rounds | 0% | 0.0077% | 0% | 0.01% | 99.6% | 43,032,910 |
| All lie, 20 rounds | 0% | 0.0077% | 0% | 0.01% | 90.5% | 43,032,910 |
| All lie, 21 rounds | 0% | 0.0077% | 0% | 0.01% | 0.28% | 43,032,910 |
| A alone climbs, 1% a round, 60 rounds | 0% | 0.0075% | 100% | 100% | 100% | 8,606,582 |
| All climb, 1% a round, 60 rounds | 0% | 0.0075% | 0% | 0.01% | 0.27% | 8,606,582 |
| All climb, 5% a round, 20 rounds | 0% | 0.012% | 0% | 0.01% | 99.90% | 8,606,582 |
| All stand still, new time stamps, 60 rounds | 0% | 0.00007% | 0% | 0.01% | 0.26% | 43,032,910 |
| All stop, their last price is 20 minutes old | 0% | 100% | 100% | 100% | 100% | 43,032,910 |
| All silent for 10 rounds, then lie for 10 | 0% | 0.0077% | 0% | 0.01% | 100% | 43,032,910 |
| All silent for 20 rounds, then lie for 1 | 0% | 99.98% | 0% | 100% | 100% | 43,032,910 |
| All silent for 256 rounds, then lie for 10 | 0% | 0.0078% | 0% | 0.01% | 100% | 43,032,910 |
| All silent for 256 rounds, then lie for 19 | 0% | 0.0076% | 0% | 0.01% | 0.28% | 43,032,910 |
<!-- end -->

The new lock's 100% after a silence has a price: for 95 minutes it refuses honest people too.

**Where we lose:** the median stops two lying sources of three and our old lock doesn't. None of the five stops sources that all climb by 1% a round, stand still, or lie for 21 rounds. After [a silence of 19 hours and 45 minutes](GAPS.md) or more, 19 false rounds are enough for the new lock too.

## Our new lock with other settings

The first column is the one from above. The others came later, after we had seen a small part of the results. "A feed that loses gaps" gives only the prices of the last 20 rounds when some are missing. Reflector's [doesn't](the-feed.rs).

<!-- table -->
| Our new lock | The same: asks for 18 | 18, refuses every jump | Asks for 9 | Asks for 19 | Asks for 9, a feed that loses gaps | Counted |
|---|---:|---:|---:|---:|---:|---:|
| Honest loans at 80% of what Blend allows | 1.6% | 1.7% | 0.95% | 2.1% | 0.97% | 8,606,582 |
| Honest loans at 100% of what Blend allows | 65.4% | 65.4% | 65.2% | 65.5% | 64.7% | 8,606,582 |
| A alone lies, 1 round | 100% | 100% | 100% | 100% | 100% | 43,032,910 |
| A alone lies, 20 rounds | 100% | 100% | 100% | 100% | 100% | 43,032,910 |
| A and B lie, 1 round | 99.99% | 99.99% | 99.99% | 99.99% | 99.99% | 43,032,910 |
| A and B lie, 20 rounds | 90.5% | 90.5% | 90.2% | 90.8% | 0.035% | 43,032,910 |
| All lie, 1 round | 99.99% | 99.99% | 99.99% | 99.99% | 99.99% | 43,032,910 |
| All lie, 10 rounds | 99.97% | 99.99% | 99.97% | 99.97% | 99.8% | 43,032,910 |
| All lie, 19 rounds | 99.6% | 99.7% | 99.4% | 99.94% | 97.3% | 43,032,910 |
| All lie, 20 rounds | 90.5% | 90.5% | 90.2% | 90.8% | 0.035% | 43,032,910 |
| All lie, 21 rounds | 0.28% | 0.36% | 0.036% | 0.62% | 0.035% | 43,032,910 |
| A alone climbs, 1% a round, 60 rounds | 100% | 100% | 100% | 100% | 100% | 8,606,582 |
| All climb, 1% a round, 60 rounds | 0.27% | 99.6% | 0.024% | 0.6% | 0.022% | 8,606,582 |
| All climb, 5% a round, 20 rounds | 99.90% | 99.99% | 99.7% | 99.94% | 99.1% | 8,606,582 |
| All stand still, new time stamps, 60 rounds | 0.26% | 0.26% | 0.01% | 0.59% | 0.01% | 43,032,910 |
| All stop, their last price is 20 minutes old | 100% | 100% | 100% | 100% | 100% | 43,032,910 |
| All silent for 10 rounds, then lie for 10 | 100% | 100% | 92.1% | 100% | 0.022% | 43,032,910 |
| All silent for 20 rounds, then lie for 1 | 100% | 100% | 100% | 100% | 100% | 43,032,910 |
| All silent for 256 rounds, then lie for 10 | 100% | 100% | 0.022% | 100% | 0.022% | 43,032,910 |
| All silent for 256 rounds, then lie for 19 | 0.28% | 0.35% | 0.034% | 100% | 0.034% | 43,032,910 |
<!-- end -->

**A stricter choice for a pool's owner: refuse every jump.** It stops 99.6% of the slow climbs. It refuses 1.7% of the honest loans at 80% of the limit instead of 1.6%. And after a real jump of more than 7.5% nobody can borrow until the older prices have followed. In 13 months of saved prices, jumps made 517 such pauses, over all assets together. The middle one lasted 45 minutes, the longest 165 minutes. With our setting a second source that confirms the jump ends such a pause at once. We saw this result on prices that we already knew, so we don't change our setting because of it.

## How many moments are left

Three counts, all for our new lock when all sources lie, at 4,311,041 moments:

<!-- table -->
| What we count | Simulated lies that pay | Moments with at least one |
|---|---:|---:|
| **Our main number.** The first false price came less than 95 minutes before the loan. The feed hands out prices as Reflector's code does, the lock asks for 18 | 211,093 of 981,468,420 | 6,074 (0.14%) |
| The same, but every lie of at most 19 false rounds. Sometimes the feed skipped rounds for all assets, and then 19 rounds took 95 or 100 minutes | 339,790 of 982,917,348 | 18,915 (0.44%) |
| As the rules counted first: at most 19 false rounds, a feed that gives nothing older than 20 rounds, and a lock that asks for 9. Our guess was about this one | 3,119,974 of 982,917,348 | 120,760 (2.8%) |
<!-- end -->

At moments of the second kind we asked the contracts too: 65,782 requests for 20,000 random cases, 0 answered otherwise than the arithmetic says. So the moments that are left are real, not a slip of the copy.

[The rules](RULES.md), written before the full run. All counts: [methods.json](methods.json), [loans.json](loans.json), [the pauses](results/pauses.json). To repeat it (a quarter of an hour on four cores):

```sh
cargo run --release -p firebreak-backfill --bin big_tests -- methods 1 deployed 18
```
