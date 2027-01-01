# Real loans, judged by the lock's price rule

Every new loan at Fixed v2.1 and BLNT Fixed on Stellar's main network, judged after it happened. Neither pool uses the lock, and the teams behind them had no part in this. What it does not show, and how it works: [eval/real-loans](https://github.com/Dakshhhhh-ops/firebreak/blob/main/eval/real-loans/README.md#the-public-log-of-new-loans).

**124 rounds** from 2026-12-28 10:33 to 2027-01-01 19:00 UTC. In 0 of them only one of the two public servers answered. 0 more failed. The longest pause between two rounds was 141 minutes. They cover the loans from 2026-12-21 12:41 to 2027-01-01 18:59 UTC, without a gap.

## Judged live, within 70 minutes of the loan

| | Judged | Allowed | Refused | Couldn't be judged |
|---|---|---|---|---|
| **All** | 708 | 708 | 0 | 0 |
| Paid back in the same transaction | 601 | 601 | 0 | 0 |
| Stayed open | 107 | 107 | 0 | 0 |
| Fixed v2.1 | 673 | 673 | 0 | 0 |
| BLNT Fixed | 35 | 35 | 0 | 0 |

## Read back later

| | Judged | Allowed | Refused | Couldn't be judged |
|---|---|---|---|---|
| **All** | 508 | 508 | 0 | 0 |
| Paid back in the same transaction | 414 | 414 | 0 | 0 |
| Stayed open | 94 | 94 | 0 | 0 |
| Fixed v2.1 | 465 | 465 | 0 | 0 |
| BLNT Fixed | 43 | 43 | 0 | 0 |

## Not allowed

None.

## Gaps

None.

- The pools don't use the lock. Each loan is judged after it happened, and nothing is sent.
- Only the price rule is asked. The lock's ceiling for each hour isn't counted here.
- While prices are normal, this shows only that the rule lets honest loans pass. It doesn't show that an attack is stopped.
- "Couldn't be judged" means that the lock would refuse the loan.
- Live: judged within 70 minutes of the loan. Read back: judged later, from the same public events. The two are never added up.

Every loan is a line in `logs/`, with its transaction. `summary.json` is this count for the site. On `main`, `node eval/real-loans/log.ts count` counts again, and `node eval/real-loans/log.ts check` judges the last loans again from mainnet. Both need no key and nothing to install.
