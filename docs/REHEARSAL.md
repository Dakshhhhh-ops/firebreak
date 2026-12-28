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
