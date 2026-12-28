# The lenders of February

**430 accounts lent to YieldBlox and were paid back. Half got less than $253. Ten months later, 63 of them (14.7%) lend again on Blend-type pools.**

[The rules](RULES.md) were public before we counted that. [The list](https://github.com/script3/yieldblox-incident-remediation) is too.

| What they got, at that day's prices | |
|---|---|
| Quarter, half, three quarters got less than | $6, $253, $1,725 |
| Less than $100, $1,000, $10,000 | 188, 294, 388 of 430 |
| To the largest, and the ten largest | 80.7%, 91.1% of $10,563,437 |

| Today, $1 or more | Of 430 |
|---|---|
| In any of 15 pools | 132 |
| **Elsewhere than YieldBlox, touched since the payment** | **63** |
| Elsewhere, untouched | 10 |
| Only in YieldBlox | 59 |

Few lend there again. Of those paid $100 or more, it is 43 of 242. 31 of the 63 are in pools that opened later. 117 have only dust.

## What it doesn't show

- **Why.** People leave without an attack too. We have no group to compare with.
- **People.** One can have several accounts, or a new address. 14 accounts are contracts, some with many savers behind.
- **What they had lent.** The payments made up the loss, not the whole deposit. Outsiders paid.
- **Other days, other protocols.** We read once, on 28 December 2026. "Touched" can be a withdrawal, and some may never have stopped, so 63 is an upper limit.

Repeat it in three minutes. Positions change:

```sh
npm ci --prefix packages/census && node eval/lenders/count.ts
```
