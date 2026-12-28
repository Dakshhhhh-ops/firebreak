# The lock on copies of the two pools that lend today

**These are copies on a test machine, and every signature is simulated. Neither pool's team had a part in this, and neither has agreed to anything.** Nothing was sent to the main network. The lock is unaudited.

The lock keeps a pool closed, and a loan goes through our [door](DOOR.md), which checks the price first.

Two pools on Blend's code lend today, Fixed v2.1 and BLNT Fixed. We copied both from public ledger 66,224,944 (28 December 2026, 00:03 UTC), put the lock in and repeated ten days of loans.

| Real loans, 17 to 27 December | Fixed v2.1 | BLNT Fixed |
|---|---|---|
| All | 794 | 48 |
| Without the lock: ended as in reality, to the last digit | 794 | 48 |
| With the lock: ended the same | 793 | 43 |
| With the lock: refused | 1 | 5 |

**Six honest loans were refused,** all by the hourly ceiling, which we set to 5% of an asset's deposits. At Fixed v2.1 one loan asked for 41%. At BLNT Fixed five euro loans came within eight minutes.

- **In:** eight calls by the owners. At Fixed v2.1 each needs 4 of 7 signatures.
- **A false price:** each asset's price in turn became 100 times too high, as in February. Without the lock the copy paid. With it the door refused, and so did the pool when asked directly.
- **As before:** a deposit, a repayment, a withdrawal, leaving and a liquidation ended the same with the lock and without.
- **Out:** one call. In and straight out again, all 86 and 105 fields we compared were unchanged. After all the loans, every setting was.

## What owners would notice

- **Apps can't lend from the pool until they call the door.** The pool itself shows "on ice" or "frozen". If frozen, deposits need the door too.
- **Collateral can still leave at a false price.** The lock can't stop that here. [What else stays open](DOOR.md#what-the-switch-leaves-open).
- **A loan costs more.** With the lock, the heaviest real transaction needs about 35.5 of the 41.9 MB of memory allowed. All 836 that went through would fit.

Repeat it offline:

```sh
cargo run --locked --release -p firebreak-replay-lab --bin rehearsal
```

[Rules, files and what was made up](../eval/rehearsal/README.md) · [all results](../eval/rehearsal/results.json)
