# What the worst-price rule costs: the plan, in short

The plan was written before any result, and dated notes were added below it. **[The plan and its notes, word for word](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/eval/worst-price/RULES.md).** This page is a summary, and [README.md](README.md) has the results.

**The question.** The lock accepts a price jump if a second source shows it too. If all sources lie at once, it lends at the false price. The worst-price rule is meant to stop that. What does it cost honest people, and what does it stop?

**The rule.** After a request that ends with debt and in which something counts for the lock, for each asset `net = collateral × collateral factor − debt ÷ liability factor`. A surplus counts at the asset's lowest price of the window, a shortfall at its highest. If the sum is below zero, the whole request fails. The window is the newest price and at most 19 earlier rounds, 95 minutes. Every rounding goes against the borrower.

1. **Real loans, 17 to 27 December 2026,** at Fixed v2.1 and BLNT Fixed. Refused means: passes today's lock, and not this rule. What we have no record of is counted apart, never guessed. YieldBlent is left out, because the lock refuses it already.
2. **February 2026,** with both sources assumed false: the most that could have been borrowed under the rule, in per cent.
3. **The 16 large cases elsewhere with stored prices,** as if every source had lied in the same way. A case counts only if every loan of it gains nothing.
4. **Quiet days:** how much less an honest person can borrow.

**The line that decides,** fixed before: the share of new loans and withdrawals that the rule refuses. Below 5% at 95 minutes: ship it with 95 minutes. 5% or more there: the longest window that stays below. 5% at every window: don't switch it on for everybody, and say so first.

**What we knew when we wrote it:** about 100 loans stayed open, no price was more than 2.33% from its median, and roughly how long each false price elsewhere had stood. We had not computed the rule for any request.

## What changed after results

- **28 December 2026, 09:47 UTC, after we had seen one result.** With the first form of the rule, at 30, 60 and 95 minutes it refused 7 of 158 requests, at 15 minutes 5, all new loans by people at the very limit. Then the netting for each asset was added, for a reason that has nothing to do with this count. It never refuses more than the first form. `results.json` keeps both counts, and the 5% stayed.
- **09:51 UTC, after the first full run.** The definition in part 3 doesn't work in three cases (Moonwell, Moola and Warp). By the words of the plan the rule gains the attacker nothing in 11 cases at 15 minutes and in 12 of 16 at 30, 60 and 95. That planned count is the number we quote. A second one, by what the rule itself would have used, stands beside it.
- **10:04 UTC.** For the feed of Stellar's own exchange we save only the range of odd rounds, without names, because a list could point to the asset whose price is easiest to move.
- **12:55 UTC, with all results known.** The lock now asks for 18 of the 19 earlier rounds instead of 9 ([why](../../docs/WORST-PRICE.md#rounds-that-are-missing)). The run was repeated, and no count changed.
- A price that climbs slowly is only delayed by one window and not limited.
