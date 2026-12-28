# What the lock costs a pool like Fixed v2.1, and a borrower

Written by `npm run lock-bill` in `packages/census`: three assets, an admin that can only set the pool's status, 4 of 7 signatures. Nothing was sent to the main network. Not in it: an outside audit, somebody who watches the price sources, and the changes in the apps. A new pool needs two contracts and not three, so it [costs less](../docs/NEW-POOL.md#what-it-costs).

| What | How often | XLM | What the owners sign | Where the number is from |
| --- | --- | --- | --- | --- |
| Put the code of the three contracts on mainnet | once, for all pools together | 90.8 | nothing, anyone can | dry run, 2026-12-27 |
| Create the three contracts | once | 2.9 | nothing | testnet record |
| A policy and a rule for each of three assets | once | 0.1606 | 6 transactions, 24 signatures | testnet record |
| Hand over | once | 0.0114 | 2 transactions, 8 signatures | testnet record |
| Storage for the code | every year, for all pools together | 276.2 | nothing, anyone can pay | dry run, 2026-12-27 |
| Storage for the settings | every year | 2.5 | nothing, anyone can pay | dry run, 2026-12-27 |
| Leave | once | 0.0018 | 1 transaction, 4 signatures | testnet record |

**In all: about 282 XLM ($32) a year and 8 transactions, 32 signatures to put it in.** The first year is 282 XLM and a later one 279. The rows add up to more, because putting the code on mainnet already pays for its first 120 days of storage: in the first year only 185.4 of the 276.2 XLM for the code come on top. No bot is needed. One XLM was $0.1142 on 2026-12-27.

**For a borrower,** the same loan of 10 test dollars cost 0.0112 XLM straight at the pool and 0.0131 XLM through the lock: 0.0019 XLM more, which is 0.02 US cents. It did 31.2 million instructions instead of 4.8 million, and mainnet allows 400 million. Both are one transaction with one signature, so the loan takes no longer. Mainnet charges the same prices as the test network for computing, reading and writing.
