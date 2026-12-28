# What the worst-price rule costs: the plan, written before any result

**The question.** The lock accepts a price jump if a second source shows it too. If all sources lie at once, it lends at the false price. The worst-price rule is meant to stop that. We want to know what it costs honest people and what it stops, because that decides whether we ship it. A bad answer is published like a good one.

## The rule

After the pool has answered, for a request that ends with debt and in which something counts for the lock (a debt grew, or collateral left faster than the debt was paid back):

```
sum of  collateral tokens × collateral factor × LOWEST price of the window
   must be at least
sum of  debt tokens ÷ liability factor × HIGHEST price of the window
```

Otherwise the whole request fails. Tokens are Blend's shares times Blend's rates after the request. Every rounding goes against the borrower. The factors are the pool's own.

**The window** is the newest price and the earlier rounds of the same feed, one round every five minutes, 20 rounds at most: 4 rounds for 15 minutes, 7 for 30, 13 for 60, 20 for 95. The newest price is the last one written in a ledger before the request's ledger.

## 1. Real loans, 17 to 27 December 2026

- **Data:** `eval/real-loans/requests.jsonl`, `eval/rehearsal/loans.jsonl` (positions and rates before and after each of the 842 loans at Fixed v2.1 and BLNT Fixed) and the prices both pools use, `eval/real-loans/prices-exchanges.csv.gz`. For collateral withdrawals we walk each position back from `state.json` through the recorded events, as `rebuild.ts` does. YieldBlent is left out: it has no feed for USDC, so the lock refuses it already.
- **Rates we have no record of** (an asset that the person holds and the transaction didn't write): the last known one before and the next known one after. If the two give different answers, the request counts as "can't tell", apart. A position that can't be rebuilt is counted apart too. We never guess.
- **A check on ourselves:** at the newest price every one of these requests has to pass Blend's own test, because Blend let it through. We say how many don't.
- **Today's lock** means the frozen price check, the second source, and the ceiling of 5% of the deposits an hour, as in [the rehearsal](../../docs/REHEARSAL.md).
- **Refused** means: passes today's lock, and the line above is not true. Each request is counted once, as it happened. Nobody tries again.
- **Shown apart:** what the rule never touches (repaid in the same transaction, or left in step), new loans, and collateral withdrawals. For each of the four windows.
- **How much less:** for each refused loan the largest loan that would have passed, in per cent of the real one. For all, how much smaller the most they could owe becomes, against the newest price.

## 2. February 2026

The three loans at that night's prices, with both sources assumed false. The most that could have been borrowed under the rule, in per cent of what was borrowed. No other amounts.

## 3. The 16 large cases elsewhere with stored prices

- The prices of [`eval/attacks-elsewhere`](../attacks-elsewhere/README.md): the marks every five minutes before each loan, and the price read for the loan. We assume that every source lied in the same way.
- **The usual price** is the median of the day that ends an hour before the first loan. Where that day wasn't stored, the median of the 19 marks.
- **A mark is false** if it is nearer to the price read for the loan than to the usual price. **Held for** is the row of false marks just before the loan, times five minutes.
- **Gains nothing** at a window: for every loan of the case, the window still holds a mark from before the lie, and that mark isn't itself more than 7.5% from the usual price in the borrower's favour (a price that climbed slowly). If only some loans pass, the case doesn't count, and we give the share of the money.
- A case whose right price stood in no stored round doesn't count as helped.

## 4. Quiet days

For each asset and every round of the ten days: how far the lowest price of the window is below the newest, and the highest above it. Median, 95th and 99.9th percentile. For the tail also the 13 months of the other feed that we stored for XLM and EURC. From it one sentence: "an honest person can borrow x% less on a normal day", for XLM as collateral and a debt in USDC.

## What we will write

The share is refused requests out of all new loans and withdrawals that pass today's lock and that the rule looks at.

- **Below 5% at 95 minutes:** ship it with 95 minutes.
- **5% or more at 95, below 5% at a shorter window:** ship the longest window that stays below 5%, and say what is lost in part 3.
- **5% or more at every window:** don't switch it on for everybody. The page says in its first sentence that it refuses too many.
- One person with many requests can move the share a lot, so we also give the number of people. It doesn't change the line above.
- Whatever comes out, the page starts with the cost.

## What we knew when we wrote this

From pages of this project: about 100 loans stayed open, 6 of them are refused by the ceiling, no price was more than 2.33% from its median, February's price was false for 10 minutes, and roughly how long each price elsewhere was false before the loan (most: the same transaction; two: hours). We had looked at the format of the files and at the pools' factors. We had not computed the rule for any request.

We don't change this file after the first run. If something doesn't work, a dated note goes below this line.

---

**28 December 2026, 09:47 UTC, a change after we had seen one result.** Part 1 had run once with the line above: at 30, 60 and 95 minutes it refused 7 of 158 requests, at 15 minutes 5, all of them new loans by people at the very limit. Parts 2 to 4 had not run. Then the people who build the rule found a better form of it, for a reason that has nothing to do with this count: whoever lends and owes the same asset shouldn't be punished for its price.

- **The rule now.** For each asset, first `net = collateral × collateral factor − debt ÷ liability factor`, in tokens. A surplus counts at the asset's lowest price of the window, a shortfall at its highest. The sum must not be below zero. That is the same as "covered at every mix of prices in the window". It never refuses more than the first form. `results.json` keeps the count for both, and the line that decides (5%) stays as it was.
- **The window is what the engine reads:** at most 19 rounds before the newest, none older than 20 times five minutes. If the feed skipped rounds, there are fewer, and the lock accepts 9. We count how often there were fewer than 19. The shorter windows work in the same way.
- **One more question.** One odd round lowers what honest people can borrow for the next 95 minutes, and today it stops loans for that round only. So we count, for each asset in the stored prices, the rounds more than 7.5% from the median of those before, and how many of them stood alone, which means that the rounds before and after it were within 7.5%.
- **A price that climbs slowly** is only delayed by one window and not limited. Part 3 says so for each case.
- **Better data for part 4, also noted before it ran:** the 13 months come from the feed that both pools read (`fixed-external-early`, `etherfuse-reflector-external` and `reference-cex` in `crates/backfill/data`, for XLM, USDC and EURC). We use the other feed, from Stellar's own exchange, only to count odd rounds.

**28 December 2026, 09:51 UTC, after the first full run.** The definition in part 3 doesn't work in three cases, so we show a second count beside it and don't replace it. By the words above, the rule gains the attacker nothing in 11 cases at 15 minutes and in 12 at 30, 60 and 95.

- At Moonwell and Moola the price rose within minutes, over several marks. The words above take the last mark that is nearer to the usual price, for example one at 1.3 times it. But the rule takes the lowest price of the window, and that was still the usual one.
- Moonwell, Moola and Warp have a first loan at the right price. There a "false" mark means nothing.
- **The second count** asks what the rule itself would have used: the lowest price of the window (the highest, if the lie was too low a price for the debt). The case counts if for every loan that price is at most 7.5% from the usual one in the borrower's favour. **Held for** becomes the marks in a row before the loan that are more than 7.5% away.

**28 December 2026, 10:04 UTC.** For the feed from Stellar's own exchange we save only the range of odd rounds, without names. A list could point to the asset whose price is easiest to move. The planned count of part 3, 12 of 16, is the number we quote. The second one stands beside it.

**28 December 2026, 12:55 UTC, with all results known.** The lock with this rule now asks for 18 of the 19 earlier rounds instead of 9 ([why](../../docs/WORST-PRICE.md#rounds-that-are-missing)). A request with fewer counts as refused, in part 1 and in part 2. The run was repeated with 18, and `results.json` names the number. No count changed, because every one of these requests had all 19.
