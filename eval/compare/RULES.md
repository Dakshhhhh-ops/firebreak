# The lock against guarded price feeds: the rules, in short

Three sets of rules, each published before its run. Word for word: **[two sources](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/eval/compare/RULES.md), [three sources](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/eval/compare/RULES-THREE.md), [the lock judges the feed itself](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/eval/compare/RULES-PAST.md).** This page is a summary, and [docs/WHY-NOT-A-FEED.md](../../docs/WHY-NOT-A-FEED.md) has the results.

The question: "I open a new lending pool next week. I could pick a price feed that refuses a false price. That needs no admin role, and no app has to change. Why your lock?"

Everything runs inside a test program, on Blend's real pool code, with the loan rules and the amounts of the YieldBlox pool in February 2026. **All people in it are simulated, by us.** It shows how the designs behave, not that anybody wants one.

## The pools

| Pool | Where its prices come from | What else |
|---|---|---|
| **Plain** | Source A | Nothing |
| **Guarded feed** | A, but only while A and B are both at most 10 minutes old and at most 6.9% apart | Nothing |
| **Lock** | Source A | Our lock, with B as the second source and a ceiling of 5% an hour |
| **Majority feed** | A, B and C: the first that agrees with a later one, at most 6.9% apart | Nothing |
| **Lock, two second sources** | Source A | B and C are both second sources |
| **Majority feed and lock** | As the majority feed | The lock of the line above |
| **Majority feed, and the lock judges the feed** | The same, with [`past.rs`](../../crates/compare/src/past.rs) in front for the older prices. It exists only in this simulation | B and C are second sources, but the feed has already counted them. **They are no independent voice here** |

Both guarded feeds are ours, written from the idea alone, without a head start for either side. We ran no other team's code. A is Reflector's feed of Stellar's exchange. B is its feed of outside exchanges for XLM, and the issuer's price for USTRY. C is RedStone. **For USTRY C repeats B's number, so they are not independent there.**

## The stories and the count

February's night with one source wrong, with two, for ten minutes and for two hours; climbs of 10% a round; each source silent for an hour or gone for good; the deepest and the fastest real falls of XLM, picked from the prices; a quiet week. The attacker holds what February's held. Others borrow, repay, leave, get liquidated, or only ask.

We count for each pool and story: money that left at a false price, minutes in which honest requests were refused, minutes in which a bad loan couldn't be liquidated, bad debt, whether a borrower can still save a loan, and the size of one loan.

The random parts (the borrowers' health and the silent hour) come from the hash of mainnet ledger **66,222,800**, which was named before it closed. The later tests used the same draws, so we knew them then.

## What would have spoken against us

- With one false source, more than $1 of loans leaves the lock's pool, or with two false ones more than the ceiling within two clock hours.
- A liquidation can be started, or a loan saved, in the plain pool but not with the lock.
- A feed is as good as the lock or better in every line, or loses no more when two sources are wrong. Then we write that a new pool doesn't need the lock.
- The majority feed goes silent less often than the lock refuses, on honest days. Then it is the better one for honest people, and we write that.
- The lock on the feed itself loses more, or refuses longer, than the lock that judges A.

If the plain pool lost less than the $10,871,338 of February, or two runs gave different numbers, the run would be worth nothing. **We publish every line, also those where the feed is better.**

## What changed

- **Before the first run:** the lock became version 2, and the pool got more XLM where its borrowers needed it as collateral.
- **28 December 2026, 04:08 UTC, after a first run with three sources:** in "February, the two other sources" our code had left A's price as it was, and A really was wrong that night. Now A repeats its last right price. [The first run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52213481575) is public: with all three wrong for ten minutes, the plain pool and both feeds lost $11.30M, and the lock paid no loan.
- That run also showed that "money that left at a false price" counts loans which the majority feed gives at a right price while one source is wrong, $138,539 in "February, one source", fully covered. The count stays, and the table says that they were covered.
- **The lock that judges the feed itself was added after the results of the others were seen.**
