# The worst-price rule

**One more rule for [the price door](DOOR.md), against a false price that every source shows at once.** It is a second build of the same contract. It isn't live anywhere, it has not been audited, and the deployed door doesn't have it.

The door accepts a sudden jump if the second source shows it too. So whoever makes both sources lie gets a loan at the false price, up to the ceiling. We did that to our own pool on testnet: [61,249.28 sXLM, worth $9,857, for collateral worth $162](https://stellar.expert/explorer/testnet/tx/55112faef1d4f6d0ba111ab5fe905a880d3ea5e3c44a87d7572d05d437efd873). With the rule, the same trick gets what the collateral is really good for.

## The rule

After the pool has answered, and before the transaction ends, the door counts once more. It takes the newest price and the 19 before it from the judged feed, about 95 minutes.

1. For each asset: the collateral times Blend's collateral factor, less the debt divided by Blend's liability factor. All roundings go against the borrower.
2. If something is left over, it counts at the **lowest** of the 20 prices. If something is missing, that counts at the **highest**.
3. If the sum is below zero, the call fails with `NotCovered` (error 8), and nothing has happened.

Only requests that count against the ceiling meet the rule: new debt, and collateral that leaves out of step with repaid debt. Deposits, repayments, leaving without debt, flash loans that are paid back at once and withdrawals in step don't.

The door reads no new data for it, stores nothing and needs no bot. The pool stays unchanged. Other lending markets have similar rules: Venus on BNB Chain with a window of about 15 minutes, Inverse's FiRM with a low of two days.

## What we measured

On Blend's own pool code. "Deployed" is the file that is live on testnet, [`deployments/wasm/firebreak_door.wasm`](../deployments/wasm/firebreak_door.wasm). Somebody brings collateral worth $100, and **both sources** show it at 100 times its price. The honest loan would be $67.

| The lie has lasted | Deployed lends | With the rule | With the rule and a ceiling of 500 an hour |
|---|---|---|---|
| 1 round | $6,749 | $67 | $67 |
| 5 rounds | $6,749 | $67 | $67 |
| 19 rounds | $6,749 | $67 | $67 |
| **20 rounds, 95 minutes after the first** | $6,749 | **$6,749** | **$499** |
| 40 rounds | $6,749 | $6,749 | $499 |

**From the 20th round on the rule does nothing any more.** Then the ceiling is what is left.

| Both sources climb slowly | A loan is worth more than its collateral, deployed | With the rule |
|---|---|---|
| 0.6% a round | after 66 rounds | after 85 |
| 5% a round | after 9 rounds | after 28 |
| 5% a round, ceiling 300 an hour | after 64 rounds | after 64 |

So a slow climb only takes 19 rounds longer.

### What it costs honest people

| Somebody brings 1,000 of one asset and wants the other | Deployed | With the rule, for 95 minutes | After that |
|---|---|---|---|
| The collateral really rises to 125% | 843 | 674 | 843 |
| The debt really falls to 80% | 843 | 674 | 843 |
| The collateral really falls to 80%, or the debt rises to 125% | 539 | 539 | 539 |
| The judged feed shows the collateral at 50% for one round | 674 | 337 | 674 |
| The judged feed shows the collateral at 1% for one round | 674 | 6 | 674 |
| The judged feed shows the debt at 200% for one round | 674 | 337 | 674 |

- **One false round of the judged feed alone lowers what people can borrow for the next 95 minutes.** The deployed door stops loans for that one round only. So whoever can push that feed can hold up loans for longer than before. They gain nothing else from it.
- Somebody in debt who takes out a little collateral, or borrows one dollar more, is judged on the whole position. More collateral or a repayment always works.
- "In step" is exact to the last unit. An app that computes such a withdrawal should round it down.
- **Of 158 real requests in ten days that the deployed door lets through, the rule refuses 6** (3.8%, or 6 of 94 new loans), all of them within 0.04% of the pool's own limit. The study is `eval/worst-price`. The built contract refuses the same six on copies of the two pools, with their real price contracts: `ca57322e`, `4c4371d1` and `50cc8511` at Fixed v2.1, `33f0ffe5`, `82de8ddf` and `83d869ef` at BLNT Fixed.

### What a call costs

One request that deposits, borrows two assets and takes collateral out, in a pool with three assets. On the built files, in the test program, with light price feeds of ours:

| | Deployed | With the rule | The network's limit |
|---|---|---|---|
| Instructions | 27.2 million | 33.8 million | 400 million |
| Memory | 8.2 MB | 9.6 MB | 41.9 MB |
| Ledger entries | 61 | 61 | 400 |
| Fee, most of it rent for the first use | 0.344 XLM | 0.345 XLM | |

Real price contracts need more. We ran the [rehearsal](REHEARSAL.md) again with the new file, on copies of the two mainnet pools (simulated signatures, neither team involved):

| The heaviest | Deployed | With the rule | The network's limit |
|---|---|---|---|
| Loan, memory | 26.7 MB | 27.4 MB | 41.9 MB |
| Loan, instructions | 74.7 million | 89.9 million | 400 million |
| Real transaction with everything else in it, memory | 35.5 MB | **36.2 MB, 86% of the limit** | 41.9 MB |
| The same, instructions | 122.7 million | 125.9 million | 400 million |

**Memory is what gets short.** Eight assets in one request, the most the door can handle, need 24.3 MB with our light feeds (19.6 without the rule). On the code of BLNT Fixed with its price contract it is **35.1 MB of 41.9**. That is above the three quarters that our test had as its line. We raised the line to nine tenths for this one case. We haven't measured eight assets with every real price contract in place, so don't count on it.

## What it doesn't stop

- **A lie on every source that lasts for the whole window,** and a climb slow enough for the other rules. The ceiling limits both per hour, and over many hours it adds up.
- **A feed without a past.** If the first price a feed ever gave was false, the tenth round pays, 45 minutes later. A feed that leaves out rounds makes it no faster: the tests try up to 15.
- **A feed whose own code lies.** A contract that makes up 20 old rounds gets its loan at once, if the second source agrees.
- **Liquidations.** They run at the pool. A false price can still start one, and the door sees nothing of it.
- **A pool whose admin can only set the status.** [The helper contract](DOOR.md#a-pool-whose-admin-can-only-set-the-status) closes new loans there, and with this door behind it they meet the rule too. But collateral can still leave straight at the pool, at any price.
- **Tokens and feeds with too many decimals.** If the feed's and the token's together are above 36, no loan passes. That stops people, not attackers.

A window that must always be full would close the tenth-round gap. In 13 months of prices the 20 rounds were not complete in 2% of all rounds, about seven days a year without loans. We didn't build that.

## How we tested it

- **All tests of the door run in both forms,** on the source and on the built file, also on the code of mainnet's second pool, BLNT Fixed. Three of them had to change, because their lie was shorter than the window: `honest_sources_that_differ_leave_no_debt_open` and `debts_taken_over_in_slices_share_one_ceiling` now show the wrong price for 20 rounds, and `a_slow_climb_that_fools_both_sources_meets_the_ceiling` waits for less profit. The changed tests pass without the rule as well.
- **New ones:** [`worst.rs`](../contracts/firebreak-door/src/test/worst.rs), mostly with the deployed door next to the new one.
- **182 requests with their answer from another program,** 170 of them real: the contract's own functions give the same answers ([`cases.json`](../eval/worst-price/cases.json)).
- **Random calls** by people who choose both prices freely. After each call that took something, another count of the position checks that the whole debt is covered at the worst prices of the window. The long run is in [`worst-price-long.yml`](../.github/workflows/worst-price-long.yml).
- **The [second program](MODEL.md)** has the rule as well, written apart. In two runs of 400 cases, 89,836 calls, it and the contract gave the same answers, and the rule refused 1,051 requests at the door. **Before that they disagreed once,** in a run on 13 months of prices. A debt had been priced at 2^120 ten rounds before. The contract said `NotCovered`, the second program broke off, because its numbers were too small for the product. Both refuse the loan. We changed the second program, not the contract. The test `a_debt_at_a_price_of_2_to_the_120_is_not_covered` gives that input to both, and the long run now repeats those 400 cases every time.
- **25 of 25 mistakes were found** that we planted in the new code, one at a time: [`worst-price.ts`](../scripts/mutants/worst-price.ts).

## Build it

The rule is a cargo feature that is off by default. Without it the build is still the deployed file, byte for byte. [`worst-price.yml`](../.github/workflows/worst-price.yml) builds both and compares.

| | sha256 | Bytes |
|---|---|---|
| Without, the deployed file | `4da09276caaa09cb7599554218168c3f63124e42116e318f81f9c4a0534442c1` | 26,170 |
| With `worst-price` | `3e0ff529015fca53573815474d3d32b165a6ea1f4dc243ae728419adb7429926` | 29,061 |

```sh
stellar contract build --locked --package firebreak-door --features worst-price   # stellar-cli 30.0.1, on Windows
cargo test --locked -p firebreak-door --features worst-price
```

For an app nothing changes but the new error 8. The functions, their arguments, their answers and what the contract stores stay the same.
