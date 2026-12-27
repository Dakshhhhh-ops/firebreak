# Example: Firebreak policies for the Fixed v2.1 Blend pool

**Example, not endorsed by the pool's owners.** We have not spoken with them about it.

**Made after seeing the holdout, so it is not blind.** We also knew from `README.md` that XLM had false alarms and that the Stellar-DEX price of EURC was wrong once, on 22 February.

**Recommendation: Shadow only, for all three reserves.** In thirteen months the feed this pool reads had no bad print we could find, so nothing here shows that a live policy would have helped. If one policy is watched in shadow mode, watch XLM with the frozen thresholds and the Stellar-DEX feed as a required reference. That one was chosen on the earlier data and also held up on the later data. The choice for EURC did not hold up, and the choice for USDC rests on an artefact.

**If it is ever switched on, we suggest level 4.** This study compared trip rules, not levels, and its JSON lists level 2. Level 4 is the stricter choice: Blend's own rule can lift level 2 when most of those who insure the pool queue to leave, and can't lift level 4. The cost is that nobody can add deposits or collateral during a freeze. When a policy trips doesn't depend on its level.

```sh
cargo run --locked --release -p firebreak-backfill --bin fixed_example > eval/fixed-v2.1-example.json
```

Every replay, attack and exposure number below is in that file. The command runs offline. Checks made outside it are marked as such.

## The pool and its oracle

Pool `CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO`, read from mainnet with simulated calls at ledger 66152160 (23 Dec 2026, 18:57 UTC). Status 0: borrowing is on.

Its oracle `CCVTVW2CVA7JLH4ROQGP3CU4T3EXVCK66AZGSM4MUQPXAI4QHCZPOATS` **is an adapter**, built from `blend-capital/oracle-aggregator`. Behind it is one feed for all three reserves: Reflector's external feed, `CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN`, exchange prices in USD, 14 decimals, a round every 5 minutes.

| Reserve | Asset on the feed | Largest step the adapter accepts | Collateral and liability factor |
|---|---|---|---|
| XLM | `XLM` | **60%** | 0.75, 0.75 |
| USDC | `USDC` | 20% | 0.95, 0.95 |
| EURC | `EURC` | 20% | 0.95, 0.95 |

- Prices older than 900 seconds are refused.
- The step is measured from the round before, looked for at most 15 minutes further back. If there is none, the pool gets no price. We ran 1,858 calls against the adapter's deployed WASM (`41df0489…`) at both limits and this rule matched all of them. That check is not in the repo. YieldBlox's adapter behaves differently here, see `crates/backfill/src/blend.rs`.
- The adapter's settings were last changed at ledger 56569360, before all the data used here.

**Installing it is a separate question.** The pool's admin is a contract that can't hand the admin role over. The newest census (`packages/census/snapshots/census-2026-12-24.json`) says its owner, an account that needs several signatures, could pass the ownership to a Firebreak guardian instead. That route is tested on the mainnet contract code in `contracts/firebreak-guardian/src/test.rs` (`a_guardian_can_own_the_status_admin`), not here.

## What was compared

| | Trip distance and band | Required reference | Reference limit |
|---|---|---|---|
| Frozen (`thresholds.json`) | 750 bps | none | |
| Frozen, reference required | 750 bps | Reflector's Stellar-DEX feed | 690 bps |
| Tighter, without and with | 500 bps | none / the same | 469 bps |
| Looser, without and with | 1000 bps | none / the same | 901 bps |

Everything else is as frozen. The reference limits are 7 below the most the contract accepts at each band.

- **With a required reference the trip distance decides nothing.** The rule then trips when the reference disagrees, whatever the price's own history says. Only the reference limit counts.
- **USDC has no reference in this data.** The Stellar-DEX feed is quoted in USDC. RedStone's SEP-40 feed does list USDC, XLM and EURC today, but we had no recorded history of it for this study. We have since read it from 21 September 2026 on: [second price sources](second-sources/README.md).
- The same operators run both Reflector feeds. They are independent in price sources, not in who signs.

**The split** is the one `thresholds.json` already used. Earlier: 14 Nov 2025 to 20 Feb 2026, 28,207 rounds. Later: 20 Feb (23:50 UTC) to 21 Dec 2026, 86,752 rounds.

**The rule for choosing**, on the earlier part only: at most one freeze per quarter and none that needs the DAO, then the most generated attacks caught in time. A tie goes to the frozen numbers.

## Results on the recorded rounds

No policy caught a bad print, because none occurred. "Blind" is time in which the policy could not have tripped.

**Later part, 303 days**

| Reserve | Policy | Freezes | Bad prints caught | False alarms | Need the DAO | Hours frozen | Hours blind |
|---|---|---|---|---|---|---|---|
| XLM | frozen | 4 | none occurred | 4 | 0 | 29.08 | 14.18 |
| XLM | **frozen, reference required (chosen)** | 0 | none occurred | 0 | 0 | 0 | 17.35 |
| XLM | tighter | 10 | none occurred | 10 | 1 | 238.49 | 14.18 |
| XLM | tighter, reference required | 1 | none occurred | 1 | 0 | 1.09 | 17.35 |
| XLM | looser | 0 | none occurred | 0 | 0 | 0 | 14.18 |
| XLM | looser, reference required | 0 | none occurred | 0 | 0 | 0 | 17.35 |
| USDC | frozen, **tighter (chosen)**, looser: all the same | 0 | none occurred | 0 | 0 | 0 | 14.18 |
| EURC | frozen, tighter, looser: all the same | 0 | none occurred | 0 | 0 | 0 | 14.18 |
| EURC | **frozen (chosen)**, tighter, looser, each with the reference required: all the same | 1 | none occurred | **1** | **1** | unknown | 19.18 |

**Earlier part, 98.5 days.** Only one policy froze at all: XLM at 500 bps without a reference, twice, both false alarms, 3.33 hours. Blind time was 8.5 hours without a reference and 8.74 with one.

- **EURC with a reference fails on the later data.** On 22 February at 03:15 UTC the Stellar-DEX feed printed 1.314 for one round. The pool's own price was right, 1.178. The policy would have frozen a healthy pool because its reference was wrong, and only the DAO could have reopened it.
- **The same can happen with XLM.** It did not in this data: the two feeds were more than 500 bps apart in one round out of about 115,000.
- XLM moved up to 9.9% from its median. USDC never moved more than 0.11% and EURC never more than 1.5%, so for those two the recorded rounds can't separate any trip distance.

**Hand check, not in the JSON.** We compared all 114,960 rounds with Binance 5-minute bars (`data-api.binance.vision`). XLM and USDC were never more than 0.13% outside the range of the bars around the round. So all XLM freezes were real moves. Binance has no EURC, and EURC sat up to about 4% away from its euro pair on some days, 30 October for example. The Stellar-DEX feed and, for the hour of 30 October we looked at, Coinbase's EURC price side with the pool's feed.

## Generated attacks

The 12 shapes of `attacks.rs` at 1.15, 1.25, 1.5, 2 and 100 times the real price, 40 starting points in each part. Shapes that never reach a harmful price are left out. Harmful is where borrowing and walking away starts to pay: 1.4035 times for XLM, 1.108 for USDC and EURC. "In time" means tripped no later than the first harmful round.

| Share caught in time | Earlier | Later |
|---|---|---|
| XLM, frozen | 84.95% | 84.93% |
| XLM, tighter | 86.49% | 87.11% |
| XLM, looser | 76.21% | 76.66% |
| XLM, reference required, any distance | **91.6%** | **91.59%** |
| USDC, frozen | 73.33% | 73.33% |
| USDC, tighter | **81.67%** | 81.67% |
| USDC, looser | 71.67% | 71.67% |
| EURC, frozen | 73.33% | 73.48% |
| EURC, tighter | 81.67% | 81.79% |
| EURC, looser | 71.67% | 71.8% |
| EURC, reference required | **91.67%** (looser: 91.63%) | 91.65% (looser: 91.6%) |

- **These shares are not probabilities.** They count shapes we made up, each with the same weight, and they assume that the attacker can move this feed and can't move the reference.
- **USDC: the gain from 500 bps is an artefact.** It comes from one shape, steps of 7% every 55 minutes, which was drawn to stay under 750. An attacker facing 500 would take smaller steps.
- **The pool's own check** still let a harmful price through in 1,267 of 1,427 later XLM runs and in 2,080 of 2,400 for USDC. It stops one-round jumps above its limit and little else. Of those 1,267, the chosen XLM policy tripped in time in 1,147, and a full round ahead in 907. In the other 240 the trigger has to beat the attacker within the same round.
- Silence for 100 minutes and then a jump is missed by every policy.
- With the reference required, one XLM run of 1,427 needed the DAO when triggered at once, and 707 when triggered on some later round. Anyone may choose to trigger late.

## Can the data separate the choices?

- **XLM: partly.** It says a required reference beats none on false alarms. It can't separate 500, 750 and 1000 with one: they tied, and 750 won only because ties go to the frozen numbers. It can't show what requiring a reference costs, because no bad print occurred.
- **USDC: no.**
- **EURC: no for the distance.** Against the reference, there is a single event.

## What could go wrong with this feed that Firebreak would catch and the pool would not?

**The answer is thin.** This feed takes prices from exchanges, not from one thin market on Stellar like the feed in the 22 February incident. We found no wrong price on it in thirteen months.

What is left is a fault or compromise at the feed itself, or a broken source:

1. **A wrong XLM price between 7.5% and 60% off, for one round.** The adapter accepts it at once. It pays from 40% too high or 29% too low.
2. **A wrong USDC or EURC price up to 20% off, for one round.** It pays from 10.8% too high or 9.7% too low.
3. **Any larger error published twice in a row.** The adapter refuses the first round and accepts the second.
4. **A fast climb in steps**, each below the adapter's limit.

In cases 1 and 2 the pool has the bad price in the same round in which Firebreak can first trip, so it is a race.

### Which direction matters

Amounts at ledger 66152316 (23 Dec 2026, 19:09 UTC). In whole tokens:

| | Supplied | Borrowed | Held | Max utilisation | Borrowable now | Supply cap |
|---|---|---|---|---|---|---|
| XLM | 700,266,685 | 665,124 | 699,601,561 | 70% | 489,521,556 | 10 billion |
| USDC | 13,870,849 | 12,385,960 | 1,485,043 | 90% | **97,804** | 1 billion |
| EURC | 47,462 | 39,406 | 8,055 | 90% | 3,309 | 1 billion |

The worst single print the adapter accepts, for whoever borrows and walks away. These are upper bounds: no fees or slippage, and the attacker must bring the collateral.

| Wrong price | What it allows | Pays from | Worst accepted | Gain, share of the amount borrowed | On what is borrowable now |
|---|---|---|---|---|---|
| **XLM too low** | Borrow XLM against USDC or EURC | 1.4035x | 2.5x (down 60%) | 43.86% | $24.6M of $56.0M, with $31.5M of collateral |
| XLM too high | Borrow USDC against XLM | 1.4035x | 1.6x | 12.28% | $12,009 of $97,786, with $85,777 of XLM |
| USDC too low | Borrow USDC against EURC | 1.108x | 1.25x (down 20%) | 11.36% | $11,106 of $97,786 |
| EURC too high | Borrow USDC against EURC | 1.108x | 1.2x | 7.66% | $7,494 of $97,786 |
| USDC too high or EURC too low | Borrow EURC against USDC | 1.108x | 1.2x or 1.25x | 7.66% or 11.36% | under $500 |

- **The exposed side is XLM that is too low**, because the pool holds about 700 million XLM that hardly anyone borrows. The gain scales with the collateral the attacker brings, and it is on paper: we did not check whether that much XLM could be sold.
- **The 90% limit on USDC is softer than it looks.** From Blend's source, it is checked on a borrow and not on a withdrawal. Someone could supply USDC, borrow against XLM and take their USDC back. That raises the bound to all 1,485,043 USDC held and the gain at 1.6x to $182,340, with about $1.30M of XLM left behind. We read this in the code and did not run it.
- One wrong print on USDC or EURC can't pay against XLM: XLM's factor of 0.75 needs 1.4035x.
- The supply caps are far above all these amounts and limit nothing.

### What the stop covers

- **Covered, if the trigger lands first:** new borrowing, in all the directions above. At level 2 or 4 nobody can borrow any reserve.
- **Not covered: liquidations.** If XLM is too low, or USDC too high, borrowers who are healthy can be liquidated at the wrong price. With 12.39M USDC borrowed in the pool, that is a real part of the risk. No Blend status stops it. A freeze even blocks borrowers from cancelling a liquidation auction.
- **Not covered:** withdrawing collateral at a wrong price. That stays open at both levels.
- **Not covered:** a price that is wrong but still, or that drifts for a day, unless a reference is required.

## What this does not show

- That this pool needs Firebreak, or that a policy would have saved anything.
- What a policy with RedStone as reference, or with two references, would do.
- Anything about the pool's real accounts. This study did not look at who could be liquidated. The pool's positions on mainnet, read on 23 Dec 2026, show that one account holds 99.7% of the XLM and owes 99.6% of the USDC debt, and one contract lent 93.1% of the USDC.
- That a trigger would land in time.
- Whether a freeze was a false alarm is a hand judgement, helped by the Binance comparison.
- These policies were never put on-chain. A test repeats the contract's limit for the reference. It does not run the contract.

## Data

| File in `crates/backfill/data` | Rounds | What |
|---|---|---|
| `fixed-external-early.csv.gz` | 27,905 | New, 0.77 MB. XLM, USDC, EURC from 14 Nov 2025 to 19 Feb 2026 |
| `etherfuse-reflector-external.csv.gz` | 87,307 | XLM and USDC after that |
| `reference-cex.csv.gz` | 87,057 | EURC after that |
| `calibration.csv.gz`, `holdout.csv.gz` | | The Stellar-DEX feed, as reference |

The new file was needed because the recorded rounds of this feed began on 19 February, one day before the split. Its two rounds of overlap are identical in both older files. To fetch it again, from `crates/backfill/fetch`:

```sh
python fetch_reflector.py raw-early 59844963 61308300 GCJ2RDQLOVNOYBD2LELEGEVIDZ3LRLPHGANVOFJZXTUQHKHVZX2LMRFB CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN
python pack_feed.py raw-early ../data/fixed-external-early.csv.gz 13,5,15
```

Horizon drops rounds older than about thirteen months.
