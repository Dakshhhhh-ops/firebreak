# What counts, written before we counted

We want to know how often a wrong price has cost a lending protocol money, and which of those losses our rule would have refused. Whoever writes the definition after seeing the answer can pick the answer. So this file went public first.

**What we knew when we wrote it.** The list has 1,452 entries. 168 of them have a price or an oracle (a price source) in their technique, and somebody on our team had added those up to about $901M, all kinds of protocols together. We had read the list's words for techniques and how often each occurs. We had not read which entries are lending protocols, how many there are or what they lost. We knew three cases by name: YieldBlox in February 2026, Mango in 2022 and Venus in 2021. Our rule was designed after February's attack was public.

## 1. The list

DefiLlama's public list of thefts, `https://api.llama.fi/hacks`, read once on 27 December 2026 at 20:21:56 UTC. SHA-256 of the answer: `38f391cb0035e6034bdc805692b3104cbbc8fc43cd41756e868a0c3c16a5c279`.

We read every entry since 1 January 2020 for which one of these is true, 409 entries:

- its class is "Oracle Manipulation" or "Market Manipulation"
- its technique contains "price" or "oracle"
- its description contains "oracle", "price" or "collateral"
- its technique is Donation Attack, First Depositor Attack, Read-Only Reentrancy, Borrow Logic Flaw, Liquidation Logic Flaw, Risk Parameter Abuse or Decimal Miscalculation
- it has no technique or no description

Each of them gets an answer and a reason in `cases.json`, also those that don't count.

## 2. What counts

All three must be true:

1. **The protocol that lost the money lends.** People borrow from it against collateral. A protocol that hands out its own coin against collateral lends too, and we show that kind apart as well. An exchange, a savings vault, a bridge or a market for futures doesn't, unless people borrow from it.
2. **The money left as a loan, or as a withdrawal of collateral by somebody in debt.**
3. **It could leave because the protocol valued something at a wrong price.** A price is wrong if other markets had another one at that moment. If there was no other market, it is wrong if the attacker's own trades or payments made it. If the same person moved the price on every market and took the loan, it counts too.

Counted apart, each with its own sum, and never in the main number:

- **Own books.** The prices were right, but the protocol's own count of shares or debts was wrong. Example: somebody pays money into an almost empty pool, so that one share is suddenly worth a fortune.
- **Real moves.** The large exchanges had the same price, and nobody has shown that the borrower made it. Then the price fell and the loans were not covered any more.
- **Liquidations.** Borrowers lost collateral at a wrong price, but nobody took out a loan.
- **Trades.** The protocol's or the lenders' money was swapped at a bad price.

If an entry fits two groups, it goes where the larger part of the money left. If we can't tell from the list and its source, it doesn't count.

## 3. The sums

- We take the amount in the list. If the team's own report, a security firm or the chain gives a lower one, we take the lower one and name the source. If it gives a higher one, we keep the list's.
- Money that came back is shown apart. If sources differ, we take the higher one.
- One attack on one protocol counts once, also if the list has it twice. A protocol that was hit twice is two cases and one protocol. One wrong price that cost two protocols money is two cases.
- Years are UTC.

## 4. The cases we check one by one

The 20 largest that count, and every case on Stellar, whatever its size. For each we look for the team's own report, a security firm's report, or the transactions themselves. A case for which we find none of these stays in the table as "not checked", and we don't take a smaller one in its place. All the others are the "cases we could check". Their amounts are compared with that second source.

## 5. The verdict

The rule is the frozen one, unchanged: the newest price against the median (the middle one) of up to 19 earlier prices, at least 9 of them, and at most 7.5% away ([`eval/thresholds.json`](../thresholds.json)). Then the second source and the ceiling, as in [the door](../../docs/DOOR.md).

**How a price on another chain becomes a row of rounds.** We take the price that the protocol itself would have read at each five-minute mark before the loan, 19 marks, and then the price it did read for the loan. A feed like Reflector on Stellar stores such a row by itself. On other chains somebody would have had to store it. That is an assumption in our favour, and the page has to say so.

In this order, the first that fits:

1. **Refused by the jump rule.** With real prices: the project's own code says so. With a report only: its two prices are more than 7.5% apart, and the wrong one was there for less than 45 minutes before the first loan. Then at most 9 of the 19 earlier prices are wrong, and the median is still a right one.
2. **Refused by the second source.** The first check would have let the loan pass. But at that moment a second price for the same asset stood on the same chain, fresh, written by somebody else, not taken from the same market, and more than 7.5% away. Fresh means that it was not older than its publisher's own schedule allows. A right price that stood only outside the chain is not enough.
3. **Only limited by the ceiling.** Neither check refuses it. But the loan was more than 5% of what the lenders had in that asset, so a ceiling of 5% an hour would have held some of it back. We say how much would still have left. 5% is the number in [`eval/real-loans`](../real-loans/README.md).
4. **Gets through.** Neither check refuses it, and we can't show that the ceiling would have held anything back.
5. **Not a case for us.** A wrong price was the reason, but the money left where the door doesn't look.

Verdicts 3, 4 and 5 count as **not refused**.

- A door without a second source refuses everybody. That is no success, so "there was no second source" never counts as a refusal.
- If a fact is missing, or two sources contradict each other, we take the one that is worse for us and write that down.
- If the money left in several loans, each is judged at its own moment. The case gets the verdict of the larger part of the money, and the table says so.
- We judge what happened. Somebody who knew the rule would have acted differently, for example by holding the wrong price for an hour. The page has to say that too.

## 6. Real prices

For each of the cases in part 4, the largest first, we try to read the real prices from a public node, an explorer or a published data set, without paying. Where that works, the project's own code ([`decide.ts`](../../packages/web/src/lib/decide.ts), the copy of the contract's rule that our site uses) judges them. Where only numbers from a report exist, the table says "judged from the report's numbers". Attempts that failed are listed too.

## 7. What would speak against us

- If fewer than half of the checked cases would have been refused, the page says so in its first sentence.
- If the refused cases hold less than half of the money of the checked ones, the same.
- If most refusals need a second source that hardly anybody had, the same.
- Whatever gets through has its own part at the top of the page, not at the end.

We don't change this file after the count. If a definition doesn't work, a dated note goes below this line, and the page shows the count both ways.

---

**27 December 2026, 21:40 UTC, a note after reading the entries.** One definition didn't work, and one entry changed what we do with it:

- In four cases (Drift, Fortress, Magnate, Defrost) somebody first took over the right to change the protocol's own list of assets, limits or price sources, by stolen keys, bought votes, or because it was the team itself. Then they wrote the price they wanted. By the words of part 2 these count. But whoever can change the rules of a protocol can also remove a check, so they say little about prices. We keep them apart as "stolen rights" and show the count both ways. Cases in which only the price source was broken into stay in the main count.
- Drift alone is $295 million. With it, our main number would be half as large again, and most of the difference would be one theft that our rule doesn't stop.

**28 December 2026, a second count: false alarms.** Written before we ran the rule on these prices. We had only seen for which cases a price can be read, and since when.

- **The question.** The table shows what the rule says to an attack. How often would it have refused honest people at the same places, in the 30 days before?
- **The prices.** For each of the 20 cases, what the protocol's own price source said at every five-minute mark, in the 30 days that end one hour before the first loan. That is 8,640 marks, and 19 more to fill the rule's first row. The same source and asset as in the table, read from free public nodes, or for Stellar from the rounds we stored.
- **The rule.** `decide.ts` with `eval/thresholds.json`, unchanged: no second source, refused above 7.5% from the median of the 19 marks before. Every mark stands for somebody who asks for a loan at that moment.
- **What counts as a false alarm.** Every refusal, also when the price was wrong or the market really crashed. We don't look for excuses.
- **What can't be judged.** A mark at which the source gave no price, or with fewer than nine earlier ones. It is not counted as allowed. A case with less than one day that can be judged is listed as "no data".
- **What we show.** For each case the share of marks refused, how many separate times the rule closed, and the longest. All cases with data, whatever the numbers are, and those without.
- **What this isn't.** Marks, not loans: we don't count who really borrowed then. A source that a contract computes only when asked would have needed somebody to store it every five minutes, as in the first count.

**28 December 2026, 03:20 UTC, added after we had seen the marks.** Three lenders where the rule closed run copies of Compound's code, and free nodes list their loans: Inverse in April 2022, Moonwell and Tectonic. For these we also looked up every real loan of the 30 days. A loan counts if the borrower had the asset there as a deposit, owed it or borrowed it, and it is judged at the last mark before it. We chose these three because the rule had closed there, so they are the bad cases and no average.
