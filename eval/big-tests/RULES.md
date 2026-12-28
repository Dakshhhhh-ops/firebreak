# Big tests: the rules, in short

The rules were written on 28 December 2026 and pushed before any of these tests ran. Later changes got a dated note. **[The rules as they were written, with every note, word for word](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/eval/big-tests/RULES.md).** This page is a summary made after the results. [METHODS.md](METHODS.md) has test 6 and what came out, [GAPS.md](GAPS.md) the missing prices.

**What we knew before.** We chose the price rule and its numbers, and had already counted [its refusals](../README.md) on most of these prices. So these tests are not blind. New is that they leave out no moment. A **moment** is one asset on one feed in one round of five minutes, about 4.3 million from November 2025 to December 2026. Neighbouring moments are alike and are no independent samples.

| Test | One unit | What counts as a failure |
|---|---|---|
| 1. Every saved price | One real price, judged by the rule, also with the 98 settings of [eval/settings](../settings/RULES.md) | Every refusal but the four bad prices checked by hand, although some were surely right. If more than 1 in 100 is refused, or another setting is better on both sides, the page says so first |
| 2. A sudden lie at every moment | One simulated lie of every source, 1.1 to 100 times too high or too low, for 1 to 25 rounds. About 1.3 billion on a grid, so the number of moments always stands beside it | With the worst-price rule, a lie of fewer than 20 rounds pays |
| 3. An honest loan at every moment | One simulated loan at true prices, with 50 to 100% of what Blend allows | Every refusal |
| 4. The same on the contract itself | One request to the lock in front of Blend's pool code, just below and just above the largest loan that our copy names. At least 1,000,000, drawn from the hash of a ledger that didn't exist yet | One answer that differs from the copy |
| 5. Mistakes that nobody chose | One small mistake made by the tool `cargo-mutants` | Our tests stay green |
| 6. Which method stops which lie | One simulated lie against one method. The first three methods are our own models of an idea, not anybody's product | We expected to look bad in some rows, and keep them |

**For all of them.** Numbers of different tests are never added up. A job that breaks off is listed and runs again with the same input. A failure is published with its exact case, unless that would name a real asset. **No list of moments at which a lie would have paid is published, because it would be a list for thieves. Totals only.**

## What changed after we had seen results

- **28 December 2026, 12:40 UTC. Our guess for test 2 was wrong.** We had expected lies of fewer than 20 rounds to pay at "far fewer than one in a hundred" moments. With the window as we had defined it, it was 2.2% of the moments of the first slice, nearly all because of gaps in the feed. That result stays. Then we read what Reflector's deployed code hands out over a gap: the prices of the last 20 periods, and one older price if that is at most 255 periods old. After "a silence of more than 21 hours" there is none, and with at least 9 earlier prices a lie of 10 rounds pays. So the lock now asks for **18**, and the main numbers of tests 2, 3 and 6 are for the feed as deployed with 18. [The test](the-feed.rs) runs Reflector's own file. A full feed gives 21 prices, so there a lie has to fill 21 rounds. We also count by time, because a whole feed can be silent in the middle of a lie.
- **14:00 UTC. A correction.** "A silence of more than 21 hours" above is wrong. Measured one by one: with 18 earlier prices, 237 missing rounds are enough, 19 hours and 45 minutes. With 9 it begins at 246, 20 and a half hours. Minutes are counted from the first false price to the last one: 10 rounds are 45 minutes, 19 are 90, 20 are 95, 21 are 100.
- **14:45 UTC. Added:** how long the stricter policy stays shut after a jump, because without it that policy looks better than it is. We keep our setting whatever it says.
- **15:03 UTC. A correction to test 6.** The program had asked for 274 rounds after each moment since 12:40, and the page still said 60. So test 6 counts 4,303,291 moments, not 4,309,956, and test 2 counts 4,311,041. The table of [assets that the rule fits](../README.md#which-assets-the-rule-fits) gives the groups of tests 1 and 3.
