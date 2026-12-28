# A price feed of three sources: rules, written before the run

The [first comparison](RULES.md) knows one kind of guarded feed: it reads two sources and goes silent when they disagree. Other feeds take the majority or the median, the middle one, of three. One wrong or silent source doesn't stop them. This test adds that kind. We published this file before the run.

Everything not said here is as in the [first rules](RULES.md): the same pool code, people, amounts and counts, and the same draws from the same ledger. So nothing is drawn anew, and we knew the borrowers and the hour of silence when we wrote this. **All people are simulated, by us.**

## The new pools

| Pool | Where its prices come from | What else |
|---|---|---|
| **Majority feed** | Source A, B and C. The first in that order that agrees with a later one, at most 6.9% apart. If no two fresh prices agree, it gives none | Nothing |
| **Door, two second sources** | Source A | Our door. B and C are both second sources, and one that agrees is enough |
| **Majority feed and door** | As the majority feed | The door of the line above |

The majority feed is our own small contract, written from the idea alone. We read and ran no other team's code for it. A median would give nearly the same price: where one source is wrong, the middle one is a right one, and where two are wrong in the same way, it is a wrong one. It differs when all three disagree. Then a plain median still answers, and ours doesn't.

**Source C is RedStone**, with its recorded prices ([where they are from](../second-sources/README.md)). A price of it counts for 30 minutes for XLM, 25 hours for USTRY and 13 hours for EURC, because it writes only when a price has moved or some time has passed. In the pools it gets a fresh time stamp for as long as it counts. After that it can count for 10 minutes more.

- For USTRY, RedStone wrote the issuer's own number, once or twice a day. **So B and C are not independent there.** We have no record of it from 23 February to 20 December 2026. For the days in December we take the issuer's price every 12 hours instead.
- For XLM we have its prices since 21 September 2026. For the two falls of May and August we have no third price, so the new pools don't live through those stories. There is another fall instead, below.

## The stories

The new pools live through eight stories of the first comparison: February with one source wrong (A), with two (A and B) for ten minutes and for two hours, both climbs, both silent hours and the quiet week. Where the first rules say "both sources", C is right.

All eight pools live through four new ones:

| Story | From, to | What happens |
|---|---|---|
| February, the two other sources | 21 Feb 23:00, 22 Feb 03:00 | A is right. B and C say 106.74 at 00:15 and 00:20. As C copies B for USTRY, one mistake would be enough for this |
| The pool's own source ends for good | from the drawn hour, 48 hours | A publishes nothing any more. Nobody reacts |
| The second source ends for good | the same | The same with B |
| The deepest fall since 10 November | 4 Dec 01:15, 5 Dec 01:00 | XLM lost 15.7% in 22 hours, the most within 24 hours since RedStone writes at least every ten minutes or so. All three sources are the recorded ones |

Without a pool, we count for XLM and EURC how often each design would have refused a price from 10 November to 21 December 2026.

## What we expect

- One wrong source: nothing leaves through the majority feed, and unlike the feed of two it doesn't go silent.
- Two wrong sources of three: the majority feed pays like the plain pool. The feed of two pays only if it is A and B. If it is B and C, it goes silent and loses nothing, and so does the door.
- One source gone for good: the majority feed goes on. The feed of two is silent from then on.
- If A is gone, the door lends nothing until its owners change its settings. After 24 hours a Blend pool refuses A's last price too, so the pools that read A alone stop as well.

## What would speak against us

- The majority feed loses no more than the door when two sources are wrong. Then the door adds nothing to such a feed, and we will write that.
- The majority feed goes silent less often than the door refuses, on honest days. Then it is the better one for honest people, and we will write that.
- The new door with two second sources lets a loan through at a false price where the door with one didn't.
- The five old pools give other numbers in the 16 old stories than before.

**We publish every line, whatever it says.** The same run twice has to give the same numbers.

**Changed on 28 December 2026, 04:08 UTC, after a first run:** in the story "February, the two other sources" our code left A's recorded price as it was. But A really was wrong that night, so all three sources were wrong, not two. Now A repeats its last right price in those two rounds, as the table above says. The other stories stay as they were. [The first run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52213481575) is public. With all three wrong for ten minutes, the plain pool and both kinds of feed lost $11.30M there, and the door paid no loan.

The first run also showed that one of our counts doesn't fit the majority feed. "Money that left at a false price" takes every loan that the attacker gets while a source is wrong. The majority feed goes on lending then, at the right price of the other two. In "February, one source" that was $138,539, fully covered by collateral, so nobody lost it. The count stays as it is in the data. In the table we say for such a loan that it was covered.
