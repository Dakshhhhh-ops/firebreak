# Real loans, judged by the lock's price rule

Every new loan at Fixed v2.1 and BLNT Fixed on Stellar's main network, judged after it happened. Neither pool uses the lock, and the teams behind them had no part in this. What it does not show, and how it works: [eval/real-loans](https://github.com/Dakshhhhh-ops/firebreak/blob/main/eval/real-loans/README.md#the-public-log-of-new-loans).

**136 rounds** from 2026-12-28 10:33 to 2027-01-02 07:00 UTC. In 0 of them only one of the two public servers answered. 0 more failed. The longest pause between two rounds was 141 minutes. They cover the loans from 2026-12-21 12:41 to 2027-01-02 06:55 UTC, without a gap.

## Judged live, within 70 minutes of the loan

| | Judged | Allowed | Refused | Couldn't be judged |
|---|---|---|---|---|
| **All** | 712 | 712 | 0 | 0 |
| Paid back in the same transaction | 603 | 603 | 0 | 0 |
| Stayed open | 109 | 109 | 0 | 0 |
| Fixed v2.1 | 675 | 675 | 0 | 0 |
| BLNT Fixed | 37 | 37 | 0 | 0 |

## Read back later

| | Judged | Allowed | Refused | Couldn't be judged |
|---|---|---|---|---|
| **All** | 512 | 512 | 0 | 0 |
| Paid back in the same transaction | 415 | 415 | 0 | 0 |
| Stayed open | 97 | 97 | 0 | 0 |
| Fixed v2.1 | 469 | 469 | 0 | 0 |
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
