# The lock on copies of the two pools that lend today

**With the lock, 6 of 100 honest loans that stayed open were refused: 1 of 79 at Fixed v2.1 and 5 of 21 at BLNT Fixed.** The other 742 of the 842 were flash loans, repaid in the same transaction, and all went through.

**These are copies on a test machine, and every signature is simulated. Neither pool's team had a part in this or has agreed to anything.** The lock is unaudited. It keeps a pool closed, and a loan goes through our [lock](DOOR.md), which checks the price first.

Copied from public ledger 66,224,944 (28 December 2026, 00:03 UTC). Loans of 17 to 27 December.

| Real loans | Fixed v2.1, stayed open | repaid at once | BLNT Fixed, stayed open | repaid at once |
|---|---|---|---|---|
| Without the lock: all as in reality | 79 | 715 | 21 | 27 |
| With the lock: as in reality | 78 | 715 | 16 | 27 |
| Refused | 1 | 0 | 5 | 0 |

## Which hourly ceiling?

The ceiling refused all six. It limits how much of an asset's deposits may leave in an hour.

| Ceiling | Refused at Fixed v2.1 | At BLNT Fixed | Every price source lies: what stops a loan |
|---|---|---|---|
| 5% | 1 of 79 | 5 of 21 | The ceiling, except in USDC at Fixed v2.1 |
| 10% | 1 of 79 | 3 of 21 | The ceiling in XLM. In USDC and EURC, the pool's own limit |
| 20% | 1 of 79 | 0 of 21 | Same as 10% |

**We recommend 5% for both.** At the large pool, more helps nobody: the refused loan was 41%. At the small one, 5% refused one account five times in eight minutes. But from 10% up, the ceiling added nothing in USDC and EURC that day.

[Our older count](../eval/real-loans/README.md#a-limit-per-hour) refuses four at BLNT Fixed, because it takes 5% of the deposits of 17 December, before EURC deposits fell by 36%.

## The rest

- **In:** eight calls by the owners. At Fixed v2.1 each needs 4 of 7 signatures. **Out:** one. Every setting stayed the same.
- **One false price,** 100 times too high: the copy paid without the lock. With it, lock and pool refused.
- **Deposits, repayments, withdrawals, a liquidation:** as before.
- **Still open:** collateral can leave [at a false price](SWITCH.md#what-the-switch-leaves-open), at any ceiling.
- **Apps** must call the lock. The heaviest transaction needs 35.5 of 41.9 MB.

[In your browser](https://firebreak-stellar.vercel.app/#/copy) the loans of Fixed v2.1 run with the lock of now. It refuses 4 of the 79 that stayed open: one by the ceiling, as here, and three that the [worst price](WORST-PRICE.md) doesn't cover.

Repeat it: `cargo run --locked --release -p firebreak-replay-lab --bin rehearsal`. [Rules and files](../eval/rehearsal/README.md), [results](../eval/rehearsal/results.json).

## How many honest loans the lock refuses

Two numbers say this, and they measure different things. **0 of 912** counts the price check alone, at three pools, ordinary loans and flash loans together. **12 of 100** counts the whole current lock, at two pools, and only the loans that stayed open. Don't add or compare them. Neither is a count on the main network with the lock in: no pool there uses it. The teams behind these pools had no part in either count.

### 0 of 912: the price check alone

| | |
|---|---|
| The number | 912 real loans at Fixed v2.1, BLNT Fixed and YieldBlent, 17 to 27 December 2026. They mix two kinds: 141 ordinary loans and 771 flash loans, borrowed and normally paid back inside one transaction. The price check would have passed 874 and refused 0. **The other 38 it could not judge, and the lock would refuse those.** |
| The data | Public on-chain records: every round of the two Reflector feeds these pools read, the loans in [`requests.jsonl`](../eval/real-loans/requests.jsonl), and [`verdicts.csv`](../eval/real-loans/verdicts.csv) with every loan, its hash, its prices and its answer |
| The command | `node eval/real-loans/recompute.ts`, offline, 1 second. We ran it again on 29 December 2026 and it printed the same, without changing `results.json` |
| What it shows | Our frozen rule, which refuses when the newest price is more than 7.5% from the median of the 19 before it, would have refused no loan whose price it could read. For XLM at Fixed v2.1 a second feed also had to be within 6.9%. The largest distance from a median was 2.33% |
| What it doesn't | It is no test of the two other parts of the lock, the hourly ceiling and the worst-price rule. No loan met a strange price, so it says nothing about refusing a false one. 760 of the flash loans were paid back in the same transaction, and those never meet the other two parts either. The 38 are all at YieldBlent, 38 of its 52 plain loans: its price contract always answers 1 for USDC, so there is nothing to judge, and the lock refuses what it can't judge |

The same command also counts a ceiling of 5% of the deposits, without the rest of the lock. As the lock counts it, that refuses 45 of 264 requests that leave debt or take collateral out: 1 at Fixed v2.1, 4 at BLNT Fixed and 40 at YieldBlent. YieldBlent held $37,577, and 34 of its 36 refusals in any 60 minutes are people taking collateral out. [The table](../eval/real-loans/README.md#a-limit-per-hour).

### 12 of 100: the whole current lock

| | |
|---|---|
| The number | Of the 100 loans that stayed open at the two pools on Blend's code that lend today, the lock with a ceiling of 5% would have refused 12. **Fixed v2.1: 4 of 79. BLNT Fixed: 8 of 21.** |
| Where the 12 come from | Two steps with two denominators: **6 of 100** by the hourly ceiling, 1 at Fixed v2.1 and 5 at BLNT Fixed. That leaves 94, and **6 of 94** by the worst-price rule, 3 at each pool. The worst-price study also counts 64 withdrawals of collateral, so it says 6 of 158 requests; that is not a rate of refused loans |
| The data | The ceiling: [`eval/rehearsal/results.json`](../eval/rehearsal/results.json), under `ceilings` and `5% of the deposits`, from copies of both pools on a test machine. The rule: [`eval/worst-price/results.json`](../eval/worst-price/results.json), `real_loans.windows["95"].loans`, which first takes out the 6 that the ceiling stops and says `ceiling_agrees_with_the_rehearsal: true` |
| The commands | `cargo run --locked --release -p firebreak-replay-lab --bin rehearsal` (Rust 1.100.1) for the ceiling, and `node eval/worst-price/worst-price.ts`, offline, 17 seconds, for the rule. We ran the second again on 29 December 2026 and its files came out the same. A test, [`RealCopy.test.tsx`](../packages/web/src/pages/RealCopy.test.tsx), adds the two records and fails if they don't make 12 of 100 |
| What it shows | What the current lock costs honest people on ten quiet days. The ceiling refused large loans: one of 11 million USDC, 40.9% of the USDC in Fixed v2.1, and at BLNT Fixed one account that borrowed six times in nine minutes. The rule refused loans of at most $121, from 3 of 21 people, each within 0.04% of the pool's own limit. Five would have passed at most 0.81% smaller |
| What it doesn't | Two pools, ten days, few people. The ceiling is free again after one to two hours, so a loan it refuses can come later. The rule refused 6.4% of the new loans it saw, above the 5% we had aimed for. The rehearsal runs on copies with made-up signatures, and leaves out the rest of each borrower's transaction |

#### The window of the worst-price rule

The rule counts collateral at its lowest price of the last minutes, debt at its highest. A longer window refuses more honest loans and leaves more replays of past attacks without gain. From `node eval/worst-price/worst-price.ts`, the same 94 loans and 64 withdrawals after the ceiling, and 16 attacks elsewhere replayed with stored prices:

| Window, minutes | New loans refused, of 94 | Withdrawals refused, of 64 | Selected replays with no gain, of 16 |
|---|---|---|---|
| 15 | 3 | 0 | 11 |
| 30 | 6 | 0 | 12 |
| 60 | 6 | 0 | 12 |
| 95 | 6 | 0 | 12 |

The lock has 95. The replay column is the count we [planned](../eval/worst-price/RULES.md); a second count, made after seeing results, says 12, 14, 14, 14. The 16 cases were chosen by us, and calculated afterwards as if somebody had stored every price. **A selected replay count is not an attack-prevention probability.**

### Why the two differ

- **Other checks.** 0 of 912 is the price check. Not one of the 12 is a refusal by the price check: they come from the ceiling and the worst-price rule, which 0 of 912 doesn't count.
- **Other loans.** The 100 are inside the 912: the 89 plain loans at Fixed v2.1 and BLNT Fixed, and 11 flash loans at Fixed v2.1 that left 37 XLM of debt. The rest of the 912 are flash loans paid back at once, which the ceiling and the rule let pass, and YieldBlent, which the rehearsal didn't copy.
- **Other denominators.** 912 counts every loan. 100 counts the loans that stayed open, which are the only ones that meet the whole lock.

### One setting that lowered the count

In a test with ten simulated users on the test network, four runs of four hours with the lock before the worst-price rule, `require_ref` off refused 454 of 3,394 honest loans while both prices were right, and on refused 0 of 2,929. On lent more while both sources lied: $23,175 against $16,771. These are simulated people, not real loans. `node scripts/ten-users.ts count` counts it again from the saved logs. [The runs](TEN-USERS.md#the-four-long-runs). The lock that [`install-lock.ts`](NEW-POOL.md) puts in has it on.
