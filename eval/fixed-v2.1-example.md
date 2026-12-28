# Example: Firebreak policies for the Fixed v2.1 Blend pool

**Example, not endorsed by the pool's owners.** We have not spoken with them about it. **Made after seeing the holdout, so it is not blind.** [The long version](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/eval/fixed-v2.1-example.md) has every table, the settings that were compared and how to fetch the data again.

**Recommendation: Shadow only, for all three reserves.** In thirteen months the feed this pool reads had no bad print we could find, so nothing here shows that a live policy would have helped. If one policy is watched in shadow mode, watch XLM with the frozen thresholds and the Stellar-DEX feed as a required reference. The choice for EURC did not hold up on the later data, and the choice for USDC rests on an artefact.

**If it is ever switched on, we suggest level 4.** Blend's own rule can lift level 2. The cost is that nobody can add deposits or collateral during a freeze.

```sh
cargo run --locked --release -p firebreak-backfill --bin fixed_example > eval/fixed-v2.1-example.json
```

Every replay, attack and exposure number is in that file. The command runs offline.

## The pool and its oracle

Pool `CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO`, read at ledger 66152160 (23 Dec 2026). Its oracle `CCVTVW2CVA7JLH4ROQGP3CU4T3EXVCK66AZGSM4MUQPXAI4QHCZPOATS` is an adapter in front of one feed for all three reserves, Reflector's external feed, with exchange prices in USD every 5 minutes.

| Reserve | Largest step the adapter accepts | Collateral and liability factor |
|---|---|---|
| XLM | **60%** | 0.75, 0.75 |
| USDC | 20% | 0.95, 0.95 |
| EURC | 20% | 0.95, 0.95 |

Prices older than 900 seconds are refused. The step is measured from the round before, looked for at most 15 minutes further back. If there is none, the pool gets no price. We compared this rule with the adapter's deployed code in 1,858 calls; that check is not in the repo.

## What was compared

Trip distances of 7.5% (frozen), 5% and 10%, each without and with a required reference. Earlier part: 14 Nov 2025 to 20 Feb 2026, 28,207 rounds. Later part: to 21 Dec 2026, 86,752 rounds. **The rule for choosing**, on the earlier part only: at most one freeze per quarter and none that needs the DAO, then the most generated attacks caught in time. A tie goes to the frozen numbers. USDC had no reference in this data.

## Results on the recorded rounds

No policy caught a bad print, because none occurred. Later part, 303 days:

| Reserve | Policy | False alarms | Need the DAO | Hours frozen |
|---|---|---|---|---|
| XLM | frozen | 4 | 0 | 29.08 |
| XLM | **frozen, reference required (chosen)** | 0 | 0 | 0 |
| XLM | tighter / with the reference | 10 / 1 | 1 / 0 | 238.49 / 1.09 |
| XLM | looser, with or without | 0 | 0 | 0 |
| USDC | all the same (tighter chosen) | 0 | 0 | 0 |
| EURC | without a reference | 0 | 0 | 0 |
| EURC | **with the reference required (chosen)** | **1** | **1** | unknown |

- **EURC with a reference fails on the later data.** On 22 February the Stellar-DEX feed printed 1.314 for one round while the pool's own price was right. The policy would have frozen a healthy pool, and only the DAO could have reopened it. The same can happen with XLM.
- XLM moved up to 9.9% from its median, USDC never more than 0.11% and EURC never more than 1.5%. By a hand comparison with Binance, all XLM freezes were real moves.

## Generated attacks

Shapes we made up, in five sizes. Harmful is where borrowing and walking away starts to pay: 1.4035 times for XLM, 1.108 for USDC and EURC. **These shares are not probabilities,** and they assume that the attacker can't move the reference.

- Caught no later than the first harmful round, later part: XLM 84.93% with the frozen numbers and 91.59% with the reference required; USDC 73.33% and EURC 73.48% with the frozen numbers.
- **USDC: the gain from 5% (81.67%) is an artefact** of one shape that was drawn to stay under 7.5%.
- **The pool's own check** still let a harmful price through in 1,267 of 1,427 later XLM runs and in 2,080 of 2,400 for USDC. Of those 1,267, the chosen XLM policy tripped in time in 1,147, and a full round ahead in 907. In the other 240 the trigger has to beat the attacker within the same round.
- Silence for 100 minutes and then a jump is missed by every policy.
- With the reference required, one XLM run of 1,427 needed the DAO when triggered at once, and 707 when triggered on some later round. Anyone may choose to trigger late.

**Can the data separate the choices?** For XLM partly: a required reference beats none on false alarms, but 5%, 7.5% and 10% tied with one. For USDC no. For EURC there is a single event, against the reference.

## What could go wrong with this feed that Firebreak would catch and the pool would not?

**The answer is thin.** This feed takes prices from exchanges, not from one thin market. What is left is a fault at the feed itself, or a broken source:

1. **A wrong XLM price between 7.5% and 60% off, for one round.** It pays from 40% too high or 29% too low.
2. **A wrong USDC or EURC price up to 20% off, for one round.** It pays from 10.8% too high or 9.7% too low.
3. **Any larger error published twice in a row.**
4. **A fast climb in steps**, each below the adapter's limit.

In cases 1 and 2 the pool has the bad price in the same round in which Firebreak can first trip, so it is a race.

**The exposed side is XLM that is too low,** because the pool held about 700 million XLM that hardly anyone borrowed (ledger 66152316). An upper bound, without fees or slippage: at a price 60% too low, a gain of $24.6M on $56.0M borrowed, with $31.5M of collateral. We did not check whether that much XLM could be sold. With XLM 1.6 times too high the gain is $12,009 on the USDC that was borrowable then. The 90% limit on USDC is softer than it looks: from Blend's source it is not checked on a withdrawal, which raises that gain to $182,340. We did not run that.

**What the stop covers,** if the trigger lands first: new borrowing. **Not covered:** liquidations at the wrong price, with 12.39M USDC borrowed in the pool a real part of the risk, and a freeze even blocks borrowers from cancelling an auction; collateral withdrawn at a wrong price; and a price that is wrong but still, or drifts for a day, unless a reference is required.

## What this does not show

- That this pool needs Firebreak, that a policy would have saved anything, or that a trigger would land in time.
- What a policy with RedStone as reference, or with two references, would do. We later read RedStone's prices for the lock: [second price sources](second-sources/README.md).
- Anything about who could be liquidated. On 23 Dec 2026 one account held 99.7% of the XLM and owed 99.6% of the USDC debt, and one contract lent 93.1% of the USDC.
- These policies were never put on-chain. A test repeats the contract's limit for the reference. It does not run the contract.
