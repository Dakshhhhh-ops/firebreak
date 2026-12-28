# What the worst-price rule costs, and what it stops

**It would have refused 6 of 158 real requests that the current lock lets through (3.8%), and 6 of the 94 new loans (6.4%), which is above our own 5% line.** They came from 3 of 21 people, and none was above $121. Each stood within 0.04% of the pool's own limit. Five would have passed if at most 0.81% smaller. The sixth added a few cents to one of them.

**An honest person can borrow 0.4% less on a normal day.** One time in 20 it is 1.9%, one in 1,000 6.9% (XLM as collateral, USDC as debt, 13 months).

Collateral counts at its lowest price of the last 95 minutes, debt at its highest.

| Window, minutes | Refused, of 158 | Attacks elsewhere that gain nothing, of 16 | Second count |
|---|---|---|---|
| 15 | 3 | 11 | 12 |
| 30 | 6 | 12 | 14 |
| 60 | 6 | 12 | 14 |
| 95 | 6 | 12 | 14 |

**12 of 16 is our number.** We [planned](RULES.md) that count. We made the second after seeing results, because the first misreads fast climbs.

**What it stops:** a sudden lie from every source. In February it would have lent 1.0% of what was borrowed: what the real price allows.

**What it doesn't:**

- A lie held for the whole window. A slow climb is only delayed.
- Venus and Blizz: the right price was in no round.
- UwU: it covers the loan, not the liquidation.

**Limits**

- Ten quiet days, few people. At BLNT Fixed it refuses 3 of 26.
- The attacks are calculated afterwards, as if somebody had stored every price.
- One odd round lowers borrowing for 95 minutes. In 13 months XLM had 11 rounds more than 7.5% off, 3 of them alone. USDC and EURC had none.
- Feed gaps shorten the window in 2.4% of rounds.
- The lock asks for 18 of the 19 earlier prices. In 13 months 0.9% of the rounds had fewer, 1,050 in all, and there it lends nothing. None of the 164 requests here fell into such a gap, so every number above is the same as with the 9 we counted with first.

`node eval/worst-price/worst-price.ts` repeats it offline. All numbers: [results.json](results.json).
