# The worst-price rule

**One more rule for [the lock](DOOR.md), against a false price that every source shows at once.** It is a second build of the same contract, only on the test network, and not audited. It is today's lock. "The deployed lock" on this page means [the first one](DOOR.md), without the rule.

The deployed lock accepts a sudden jump if the second source shows it too. On testnet we made both of our sources lie and got [$9,857 for collateral worth $162](https://stellar.expert/explorer/testnet/tx/55112faef1d4f6d0ba111ab5fe905a880d3ea5e3c44a87d7572d05d437efd873). With the rule, a sudden lie gets what the collateral is really good for.

**Two limits first:**

- **It holds only until the lie fills the window.** With a complete history that is the 20th false round, 95 minutes after the first, and the 21st on a Reflector feed. If rounds are missing before the lie, it can be the 19th, after 90 minutes, or the tenth if the policy asks for only 9 earlier prices. [So set 18](#rounds-that-are-missing).
- **It can't know of a fall that no source has shown.** A token really falls from $1 to $0.50, and both sources go on saying $1. Then 100 tokens still get $67, as at the deployed lock. $33 would be right. If the fall was shown for one round, the old price has to fill the window again first.

## The rule

After the pool has answered, the lock takes the newest price and the 19 before it from the judged feed, about 95 minutes. If the feed hands out more, as [Reflector does](#rounds-that-are-missing), all of them count.

1. For each asset: collateral times Blend's collateral factor, less debt divided by Blend's liability factor, rounded against the borrower.
2. What is left over counts at the **lowest** of the 20 prices. What is missing counts at the **highest**.
3. If the sum is below zero, the call fails with `NotCovered` (error 8), and nothing has happened.

**For an app:** Blend's pool has an error 8 of its own, for an amount below zero, and the lock passes it on. So say "not covered" only if the lock's code is this build and no amount in the request is below zero. [Our library](../packages/adapter/README.md) does that.

It applies to new debt, and to collateral that leaves out of step with repaid debt. Everything else passes without it: deposits, repayments, leaving. Venus on BNB Chain and Inverse's FiRM have similar rules.

## What it stops

On Blend's own pool code. The collateral is worth $100, an honest loan is $67, and **both sources** show 100 times the price:

| With a complete price history, the lie has lasted | Deployed lock lends | Deployed, with a ceiling of 500 an hour | With the rule | With the rule and the ceiling |
|---|---|---|---|---|
| 1, 5 or 19 rounds | $6,749 | $499 | $67 | $67 |
| **20 rounds, 95 minutes after the first** | $6,749 | $499 | **$6,749** | **$499** |
| 40 rounds | $6,749 | $499 | $6,749 | $499 |

## What it doesn't stop

- **A lie on every source that fills the window.** Then the ceiling is what is left, and over many hours it adds up.
- **A slow climb of every source.** It takes 19 rounds longer: at 0.6% a round, a loan is worth more than its collateral after 85 rounds instead of 66.
- **A feed with a short or broken past.** [See below](#rounds-that-are-missing).
- **A collateral factor of 100%.** [Never set it](DOOR.md#limits), with or without this rule.
- **A short policy.** The window is what the owner's policy says. With one record, the second false round pays.
- **A feed whose own code lies.** If it makes up 20 old rounds and the second source agrees, it pays at once.
- **Liquidations.** They run at the pool, also at a false price.
- **Collateral in a pool whose admin can only set the status.** With [the helper contract](SWITCH.md) new loans meet the rule, but collateral can still leave straight at the pool.

### Rounds that are missing

`min_history` in the policy says how many of the 19 earlier prices must be there before the lock judges at all. **With this rule it should be 18.** The deployed lock was tested with 9 and keeps it. We chose 18 on 28 December, after our own large simulation had shown what 9 means if rounds are missing just before the lie.

**20 or 21?** Our test pools need 20 false rounds, because our test feed hands out the 20 prices that the lock asks for. Reflector's deployed code hands out 21, the lock reads all of them, and so it takes 21 there, 100 minutes after the first. That is for a feed without missing rounds.

With missing rounds, so many false ones are enough ([test](../contracts/firebreak-door/src/test/worst.rs)):

| What the feed hands out | Rounds missing before the lie | With 9 | With 18 |
|---|---|---|---|
| Only the last 20 periods | none | 20 | 20 |
| | 1 | 19 | 19 |
| | 5 | 15 | 19 |
| | 10 or more | **10** | 19 |
| Reflector's deployed code: the last 20 periods, and one older price if there is one in the last 255 periods | up to 15 | 21 | 21 |
| | 260, most of a day | **10** | 19 |
| The last 20 prices, however old | up to 260 | 20 | 20 |
| Nothing, the feed is new | | **10** | 19 |

- **After a long silence it is 19 rounds, 90 minutes.** A thief can wait for one.
- **18 has a price.** After a gap the asset gets no loans until 18 earlier prices are there again, and whoever owes it can't withdraw. In 404.5 days of recorded rounds that would have been 1.8 days instead of 0.1 ([count](../scripts/missing-rounds.ts)). In 13 months of the feed that both real pools read it is 1,050 rounds, 3.6 days, instead of 26 rounds ([results](../eval/worst-price/results.json), `fewer_than_18_before`).
- **None of the 164 real requests would have met such a gap,** and February's loans neither. The counts below are the same with 9 and with 18.
- **An asset without a fresh price can't be judged,** with either number. Then the lock gives no loans on it. Some assets on live feeds are in that state.

## What it costs honest people

Somebody brings 1,000 of one asset and wants the other:

| | Deployed | With the rule, for 95 minutes | After that |
|---|---|---|---|
| The collateral really rises to 125%, or the debt falls to 80% | 843 | 674 | 843 |
| The collateral really falls to 80%, or the debt rises to 125% | 539 | 539 | 539 |
| The judged feed shows the collateral at 50%, or the debt at 200%, for one round | 674 | 337 | 674 |
| The judged feed shows the collateral at 1% for one round | 674 | 6 | 674 |

- **One false round of the judged feed holds up loans for 95 minutes.** At the deployed lock it does so for that round.
- **It refuses 6 of 158 real requests** that the deployed lock lets through (3.8%), all of them new loans within 0.04% of the pool's own limit. The built contract refuses the same six on copies of both pools.
- Whoever borrows or takes out a little more is judged on the whole position. "In step" is exact to the last unit, so an app should round down.
- No loan passes if the decimals of feed and token together are above 36, if somebody brings more than 170 million tokens with 18 decimals, or if one of the 20 rounds can't be read.

## What a call costs

| | Deployed | With the rule | Limit |
|---|---|---|---|
| Request with three assets, light test feeds | 27.2 million instructions, 8.2 MB | 33.8 million, 9.6 MB | 400 million, 41.9 MB |
| Heaviest real transaction, on [copies of two pools](REHEARSAL.md) (simulated signatures, neither team involved) | 122.7 million, 35.5 MB | 125.9 million, **36.2 MB** | |

**Memory gets short.** Eight assets in one request need 35.1 MB on BLNT Fixed's code with its price contract. Our test's line was three quarters of the limit, and we raised it to nine tenths for this case. With real price contracts eight may not fit. We haven't measured it.

## How we tested it

- **Every test of the lock runs in both forms,** also on BLNT Fixed's code. Three needed a longer lie. They pass without the rule too.
- **[182 requests](../eval/worst-price/cases.json), 170 of them real,** get the answers that another program found.
- **Random calls** by people who choose both prices, each debt counted again another way. In [one run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52287590101) of 45 minutes, 171,691 calls, we found no uncovered one that passed. The rule refused 3,698. With the rule broken on purpose in two ways, the same calls found both.
- **94 [planted mistakes](../scripts/mutants/worst-price.ts), and all 94 were noticed** in that run: 33 in the rule, eight of them from a reviewer who hadn't written it, and the 61 for the lock.
- **The [second program](MODEL.md)** agreed in 91,292 calls there. Before that it disagreed once, at a debt price of 2^120: the contract said `NotCovered`, the program's numbers were too small. We changed the program, not the contract. A test gives that input to both.

## Build it

Without the cargo feature the build is the deployed file, byte for byte ([compared here](../.github/workflows/worst-price.yml)): `4da09276caaa09cb7599554218168c3f63124e42116e318f81f9c4a0534442c1`. With it: `3e0ff529015fca53573815474d3d32b165a6ea1f4dc243ae728419adb7429926`.

```sh
stellar contract build --locked --package firebreak-door --features worst-price   # stellar-cli 30.0.1, on Windows
```

GitHub builds the same file and signs which commit it came from. Anybody can check that, with the [GitHub command line tool](https://cli.github.com), signed in. Here for the file that is on the test network:

```sh
stellar contract fetch --id CCANNQ2T2MVGUECRWHTW5DVNBUA3MQVW27JS74OMSSHKXWIW2HIWQR6B --network testnet -o door.wasm
gh attestation verify door.wasm -R Dakshhhhh-ops/firebreak
```
