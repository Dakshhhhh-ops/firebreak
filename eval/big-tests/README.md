# Big tests

<!-- counted:start -->
**What looks bad, first.** In the first test 11 of 98 settings did better than ours on both sides, all with fewer earlier prices. We change nothing: longer lies fill a shorter memory sooner, and that test has none. [Our guess](RULES.md) for the second test was wrong by far: [three ways to count](METHODS.md#how-many-moments-are-left).

Every loan and lie is simulated, on real prices of more than a year. Don't add the rows up. Neighbouring moments are alike.

| Number | One unit is | It answers | What went wrong |
|---|---|---|---|
| 4,312,625 | One real price, judged by the contract's own function | Do we refuse right prices? | 3,602 refusals that we count as wrong. 70,446 couldn't be judged |
| 981,468,420 at 4,311,041 moments | One simulated lie of every price source, begun under 95 minutes before the loan, on a copy of the arithmetic, not the contract | Does a short lie pay? | 211,093 pay, at 6,074 moments |
| 51,741,420 | One simulated honest loan, on the same copy | What do honest people lose? | Refused: 1.9% at 95% of the limit, 65.4% at 100% |
| 3,511,634 | One request to the contracts, with Blend's own pool code: 960,000 random cases of the rows above at each lock. The old lock ran from its deployed file, the new one from its source, not the built file | Does the contract answer like the copy? | 0 answered otherwise |

The last row shows that contract and arithmetic agree. It is not that many different attacks.
<!-- counted:end -->

**More:** [which method stops which lie](METHODS.md), [what a silent feed does](GAPS.md), [the rules](RULES.md).

**Repeat it**

```sh
node eval/big-tests/try.ts            # every 1,000th moment, one minute, nothing to install
node eval/big-tests/count.ts --check  # adds it all up again
```

In full, with Rust: [this workflow](../../.github/workflows/evidence-big-tests.yml).
