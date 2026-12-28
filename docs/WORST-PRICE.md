# The worst-price rule

**One more rule for [the price door](DOOR.md), against a false price that every source shows at once.** It is a second build of the same contract, not live anywhere and not audited.

The deployed door accepts a sudden jump if the second source shows it too. On testnet we made both of our sources lie and got [$9,857 for collateral worth $162](https://stellar.expert/explorer/testnet/tx/55112faef1d4f6d0ba111ab5fe905a880d3ea5e3c44a87d7572d05d437efd873). With the rule, a sudden lie gets what the collateral is really good for.

## The rule

After the pool has answered, the door takes the newest price and the 19 before it from the judged feed, about 95 minutes.

1. For each asset: collateral times Blend's collateral factor, less debt divided by Blend's liability factor, rounded against the borrower.
2. What is left over counts at the **lowest** of the 20 prices. What is missing counts at the **highest**.
3. If the sum is below zero, the call fails with `NotCovered` (error 8), and nothing has happened.

It applies to new debt, and to collateral that leaves out of step with repaid debt. Everything else passes without it: deposits, repayments, leaving. Venus on BNB Chain and Inverse's FiRM have similar rules.

## What it stops

On Blend's own pool code. The collateral is worth $100, an honest loan is $67, and **both sources** show 100 times the price:

| The lie has lasted | Deployed door lends | With the rule | And a ceiling of 500 an hour |
|---|---|---|---|
| 1, 5 or 19 rounds | $6,749 | $67 | $67 |
| **20 rounds, 95 minutes after the first** | $6,749 | **$6,749** | **$499** |
| 40 rounds | $6,749 | $6,749 | $499 |

## What it doesn't stop

- **A lie on every source that fills the window.** Then the ceiling is what is left, and over many hours it adds up.
- **A slow climb of every source.** It takes 19 rounds longer: at 0.6% a round, a loan is worth more than its collateral after 85 rounds instead of 66.
- **A feed without a past.** If a feed's very first price was false, the tenth round pays, after 45 minutes.
- **A gap in a feed.** Counted from the last true price, the lie takes as long as without one. But after ten rounds without a price, ten false ones can be enough instead of 20.
- **A collateral factor of 100%.** [Never set it](DOOR.md#limits), with or without this rule.
- **A short policy.** The window is what the owner's policy says. Ours has 19 records, at least 9 of them there. With 1 and 1, the second false round pays.
- **A feed whose own code lies.** If it makes up 20 old rounds and the second source agrees, it pays at once.
- **Liquidations.** They run at the pool, also at a false price.
- **Collateral in a pool whose admin can only set the status.** With [the helper contract](DOOR.md#a-pool-whose-admin-can-only-set-the-status) new loans meet the rule, but collateral can still leave straight at the pool.

## What it costs honest people

Somebody brings 1,000 of one asset and wants the other:

| | Deployed | With the rule, for 95 minutes | After that |
|---|---|---|---|
| The collateral really rises to 125%, or the debt falls to 80% | 843 | 674 | 843 |
| The collateral really falls to 80%, or the debt rises to 125% | 539 | 539 | 539 |
| The judged feed shows the collateral at 50%, or the debt at 200%, for one round | 674 | 337 | 674 |
| The judged feed shows the collateral at 1% for one round | 674 | 6 | 674 |

- **One false round of the judged feed holds up loans for 95 minutes.** At the deployed door it does so for that round.
- **It refuses 6 of 158 real requests** that the deployed door lets through (3.8%), all of them new loans within 0.04% of the pool's own limit. The built contract refuses the same six on copies of both pools.
- Whoever borrows or takes out a little more is judged on the whole position. "In step" is exact to the last unit, so an app should round down.
- No loan passes if the decimals of feed and token together are above 36, if somebody brings more than 170 million tokens with 18 decimals, or if one of the 20 rounds can't be read.

Demanding a full window would close the gap of a feed without a past, and stop loans about seven days a year. We didn't.

## What a call costs

| | Deployed | With the rule | Limit |
|---|---|---|---|
| Request with three assets, light test feeds | 27.2 million instructions, 8.2 MB | 33.8 million, 9.6 MB | 400 million, 41.9 MB |
| Heaviest real transaction, on [copies of two pools](REHEARSAL.md) (simulated signatures, neither team involved) | 122.7 million, 35.5 MB | 125.9 million, **36.2 MB** | |

**Memory gets short.** Eight assets in one request need 35.1 MB on BLNT Fixed's code with its price contract. Our test's line was three quarters of the limit, and we raised it to nine tenths for this case. With real price contracts eight may not fit. We haven't measured it.

## How we tested it

- **Every test of the door runs in both forms,** also on BLNT Fixed's code. Three needed a longer lie. They pass without the rule too.
- **[182 requests](../eval/worst-price/cases.json), 170 of them real,** get the answers that another program found.
- **Random calls** by people who choose both prices, each debt counted again another way. In [one run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52273805404) of 45 minutes, 164,473 calls, we found no uncovered one that passed. The rule refused 3,602.
- **33 [planted mistakes](../scripts/mutants/worst-price.ts):** [the long run](../.github/workflows/worst-price-long.yml) fails if one goes unnoticed. Eight come from a reviewer who hadn't written the rule. It also puts in [the 61 for the door](MUTANTS.md).
- **The [second program](MODEL.md)** agreed in 89,836 calls. Before that it disagreed once, at a debt price of 2^120: the contract said `NotCovered`, the program's numbers were too small. We changed the program, not the contract. A test gives that input to both.

## Build it

Without the cargo feature the build is the deployed file, byte for byte ([compared here](../.github/workflows/worst-price.yml)): `4da09276caaa09cb7599554218168c3f63124e42116e318f81f9c4a0534442c1`. With it: `3e0ff529015fca53573815474d3d32b165a6ea1f4dc243ae728419adb7429926`.

```sh
stellar contract build --locked --package firebreak-door --features worst-price   # stellar-cli 30.0.1, on Windows
```
