# Who reads a price feed on Stellar: the rules of the count, in short

Written on 28 December 2026, before we counted anything. Two dated changes came later. **[The rules word for word](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/packages/census/readers/RULES.md).** This page is a summary, and [WHO-READS-PRICES.md](../../../docs/WHO-READS-PRICES.md) has the result.

**A feed** is a contract in [`feeds.json`](feeds.json), each with the public page that names it. **An adapter** offers a price and stores the address of a feed or of another adapter, or calls one.

**A reader** is a contract that is no feed and no token, and for which one of these is true:

- **A, by what is stored.** Its live data or its code has the address of a feed or an adapter, and its code has the name of a function that asks for a price, such as `lastprice`. Without such a name it is listed apart.
- **B, by what it did.** In the last 7 days it called a feed or an adapter for a price, in a call that succeeded.

The headline is A and B together, with adapters apart, and we say how many come from B alone. Contracts that read only feeds that aren't on our list, and contracts whose entry has gone to the archive, are counted apart.

**About each one:** copies of the same code, when it was created, whether it was used in 7 days, how many feeds and how many different companies it reaches, its kind, whether it holds more than $1, and whether the names in its code point to a check of its own. **"Only one" means one company:** Reflector's three feeds count as one. The kind comes from the names of the functions, first match wins, in the order that [`readers.ts`](../src/readers.ts) has, and [`kinds.json`](kinds.json) lists every kind that we set by hand. Names can mislead, so the check is "a sign of it", "no sign of it" or "couldn't tell", in totals only. We name no project next to a missing check, and say nothing about people.

**Where it is read:** the network's state files (every entry of the ledger, about 5 GB), and every ledger of the last 7 days, about 121,000 files.

**What neither can see:** a contract that gets the address with each request and was quiet in these 7 days. And a contract that reads a feed isn't a customer. None of them asked us, a copy isn't a second project, and reading one feed isn't a mistake in itself.

## Changes

- **28 December 2026, 12:40 UTC, after the first round.** B showed two holes in A: some compilers keep the names in another form, and some adapters give their price under names of their own. Both are now read, and [`adapters.json`](adapters.json) has each such code.
- **13:05 UTC, after the second round.** Two contracts moved out of the readers, because `x_price` had matched `max_price`. Two kinds and one adapter were added. `threshold` alone, which mostly means how much somebody may borrow, is counted apart.
- **We had expected all 15 opened pools of [our census](../demand/demand-2026-12-28.md) among the readers. 14 are.** The 15th, `Spectra PTs`, works its price out from a date and reads no feed. Our expectation was wrong, not the method.

## The check by hand

20 awake readers, drawn by the SHA-256 of `hand check 1 ` and the address. 4 asked for a price in the 7 days, and 6 more did in a simulated call. 2 are pools that stopped before the price because the sender had no deposit. For 8 we couldn't build a call that gets as far as a price, so there we have only the stored address and the name in the code. None of the 20 turned out to be no reader.
