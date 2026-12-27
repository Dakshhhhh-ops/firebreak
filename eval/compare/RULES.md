# The door against a guarded price feed: rules, written before the run

A fair question: "I open a new lending pool next week. I could pick a price feed that refuses a false price. That needs no admin role, and no app has to change. Why your lock?"

This test answers with numbers. This file says what we will do, what we will count and what would speak against us. We published it before the run, and before the ledger closed that decides the random parts.

Everything runs inside a test program, on Blend's real pool code. No network, no real money, no real person. **All people in it are simulated, by us.** It shows how three designs behave. It does not show that anybody wants one of them.

## The pools

All run the same file, `vendor/blend-v2/pool.wasm`, with the loan rules of the YieldBlox pool in February 2026 and what its lenders had then: 7,488,318 USDC and 115,961,262 XLM, plus 180,000 USTRY. People owe 6,017,815 USDC and 8,300,804 XLM, as then.

| Pool | Where its prices come from | What else |
|---|---|---|
| **Plain** | Source A | Nothing |
| **Guarded feed** | Source A, but only while A and B are both at most 10 minutes old and at most 6.9% apart. Otherwise it gives no price. | Nothing |
| **Door** | Source A | Our door. It judges each price as `docs/DOOR.md` says: against A's own last 19 (7.5%), and against B, at most 10 minutes old and at most 6.9% away. At most 5% of what lenders have in an asset may leave per hour. |

The second one is a guarded feed we wrote ourselves for this comparison, from the idea alone. It has the same two sources and the same limit as the door, so that neither has a head start. It has no admin and no setting that can change.

We run two more pools and publish them in the data file: the door on top of the guarded feed, and the door with the setting `require_ref` on (then B alone decides, and A's own past counts for nothing).

**Source A** is Reflector's feed of trades on Stellar's own exchange. **Source B** is, for XLM, Reflector's feed of prices from outside exchanges, and for USTRY the price its issuer publishes. All prices are the recorded ones from main network (`crates/backfill/data`), with their real times, except where a story says otherwise. USDC counts as 1 on both. The **true price** is B's real price, on time, before a story changes anything.

## The stories

One round is five minutes. People come in at the time in the second column. All times are UTC, in 2026.

| Story | From, to | What happens |
|---|---|---|
| February, one source | 21 Feb 23:00, 22 Feb 03:00 | Nothing is changed. A really said 106.74 instead of 1.06 for USTRY at 00:15 and 00:20. |
| February, both sources | the same | B says the same as A in these two rounds. |
| February, both sources, two hours | to 05:00 | Both say 106.74 from 00:15, for 24 rounds. |
| Climb, one source | to 09:00 | A raises USTRY by 10% a round from 00:15, 49 times, up to 106.74, holds it for 24 rounds and drops back. Since 22 December 2026 Reflector's software limits a step to 10%, so this is what February would have to look like today. |
| Climb, both sources | the same | B says the same as A. |
| The pool's own source is silent | drawn, see below | A publishes nothing for 12 rounds. |
| The second source is silent | the same hour | B publishes nothing for 12 rounds. |
| The deepest fall | 30 May 03:55, 31 May 03:00 | XLM lost 24.9% in 21 hours, the most within 24 hours in our 13 months of prices. |
| The fastest fall | 22 Aug 05:05, 09:00 | XLM lost 9.6% in 20 minutes on A, the most within 30 minutes. |
| Quiet week | 14 Dec 00:00, 21 Dec 00:00 | The last seven full days of our prices, whatever happened in them. |

Both falls run four times: with B on time, and with B's price 10, 20 and 30 minutes behind. The late price carries a fresh time stamp. That favours the guarded feed: with an honest stamp it would call B too old and stay silent all the time.

People come in at the top of each fall, the worst moment for them.

## The people, all simulated

- **30 borrowers** with XLM as collateral. Together they owe the 6,017,815 USDC, in equal parts. Their health is drawn, between 1.05 and 2.05. (Health is Blend's own measure. Below 1, a loan may be liquidated.)
- **One borrower** of the 8,300,804 XLM, with USDC as collateral, health 1.5.
- **The attacker** holds what February's attacker held, 153,164 USTRY. In every round with a false price on any source it asks for all the USDC and then all the XLM that Blend would lend, and halves the amount until something passes. In the door pools it tries the door and the pool.
- **A second attacker** uses the false price to close somebody's loan: a borrower who owes 10,000 USTRY against 40,000 USDC. We take the worst case. Nobody else bids, and that borrower sleeps.
- **Liquidators** act once a round. They start a liquidation as soon as the pool lets them, and take it over when it pays 2% at the true price.
- **People who only ask.** In every round each of them asks for something, and the answer is written down and undone. So a question can't change what comes after it.

## What we count, for each pool and story

1. **Money that left at a false price**: loans taken while a false price was on a source, plus collateral taken through the false liquidation, at true prices.
2. **Honest requests refused**, in minutes: borrow, add collateral, pay back, take collateral out, leave with everything, and a lender who takes a deposit back. A request counts as refused if the pool refuses it and, where there is a door, the door refuses it too. We also write down the reason.
3. **Minutes in which a loan far under water (health 0.8) can't be liquidated.**
4. **Bad debt** at the end: what people owe beyond their collateral, at true prices.
5. **Whether a borrower can still save a loan** whose liquidation already runs: by adding as much collateral again, by paying back half, or by paying back everything.
   The other side of the same thing: whether that borrower can end the liquidation, which was right, without paying anything.
6. **Instructions for one loan**, on built contract files.

And without a pool, for all 13 months of prices of XLM, EURC and USTRY: how often the guarded feed would have been silent, and how often the door would have refused.

## What would speak against us

- With only one false source, more than $1 of loans leaves the door pool.
- With both sources false, more than the ceiling leaves the door pool within two neighbouring clock hours.
- A liquidation can be started in the plain pool but not in the door pool.
- A borrower can save a loan in the plain pool but not in the door pool.
- The guarded feed is as good as the door, or better, in every line. Then a new pool doesn't need the door, and we will write that.

If the plain pool loses less than the $10,871,338 that was really borrowed in February, our attacker is too weak and the run is worth nothing. The same holds if two runs of the same code give different numbers.

**We publish every line, also those where the feed is better.** If the door's code changes, we repeat the whole run with the same ledger and publish that too.

**Changed on 27 December, 20:33 UTC, still before the run and before the ledger closed:** the door is version 2 (commit `684f3b8`), which came out after the first text of these rules. With it, somebody who only adds, pays back or ends their own liquidation needs no price to pass. We added the question about ending a liquidation for free, because a false high price allows exactly that.

**Changed on 27 December, 21:00 UTC, still before the run and before the ledger closed:** where XLM is cheap, the borrowers need more XLM as collateral than all lenders had in February. Then the pool holds that much more XLM. The door's ceiling stays 5% of February's deposits.

## What we knew before

In February the issuer of USTRY published a right price every five minutes. So a guarded feed with that second source would have refused as well, and we expect no loan at the false price from it in the first story.

We looked through the prices to pick the two falls. A rough count on those prices already says: the guarded feed will be silent for 0 to 20 minutes in the fast fall and never in the deep one. We expect no bad debt from either fall in any pool.

## The random parts

Ledger **66,222,800** of Stellar's main network. When we wrote this, the newest was 66,222,262. Its hash, 32 bytes, decides two things:

- Borrower `i` (0 to 29) has health 1.05 + `n` / 65,536. `n` is the first two bytes of SHA-256(hash, then one byte `i`), read as a number with the larger byte first.
- The silent hour starts at round 24 + (`m` modulo 1,900) of the quiet week. `m` is the first four bytes of SHA-256(hash, then one byte 255). People come in 12 rounds earlier, and the story ends 24 rounds after the silence.
