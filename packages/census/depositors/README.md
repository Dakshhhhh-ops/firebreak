# Who has money in the pools today

How many accounts have a deposit in the 15 opened Blend-type pools of [our census](../demand/demand-2026-12-28.md). Read from mainnet on 2026-12-28 09:14 UTC, at ledger 66,231,580.

- **The two pools that lend today have 102 accounts with more than $1 in them:** 89 ordinary accounts and 13 contracts. 53 of them have more than $1,000.
- **All 15 pools have 4,448.** Most of them, 4,210, are in FixedV2, where new loans are off for good. Half of those have less than $10.88.
- **The money is in few hands.** In FixedV2.1 the largest account has 73.4% of all deposits, and the ten largest have 99.8%. In BLNT Fixed it is 47.5% and 99.5%.

## Is anybody missing?

No. A pool keeps its own total for each token. If we had missed one account, everybody's shares would add up to less. In the network's state files of ledger 66,231,295, they add up to the last unit for all 53 token totals of the 15 pools, deposits and debts alike. The second reading, a little later, is of the same accounts. `results.json` has both sums for each token. If somebody new came in between, they differ a little.

## The pools

The pools that lend come first. "Median" is the middle deposit of those over $1. The largest can be an account or a contract.

| Pool | New loans | Accounts over $1 | over $100 | over $1,000 | Contracts over $1 | over $100 | over $1,000 | All deposits | Median | Largest | Ten largest |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FixedV2.1 | **on** | 66 | 50 | 42 | 13 | 3 | 3 | $104,969,969 | $1,503.48 | 73.4% | 99.8% |
| BLNT Fixed | **on** | 27 | 18 | 9 | 0 | 0 | 0 | $528,627 | $266.15 | 47.5% | 99.5% |
| FixedV2 | off | 4,183 | 949 | 302 | 27 | 9 | 5 | $7,813,860 | $10.88 | 49.8% | 79.2% |
| Precept USPC | off | 2 | 2 | 2 | 0 | 0 | 0 | $6,287,626 | $3,143,813.11 | 51.5% | 100.0% |
| Orbit | off | 9 | 0 | 0 | 1 | 1 | 1 | $190,101 | $9.94 | 99.9% | 100.0% |
| YieldBloxV2 | off | 104 | 34 | 14 | 11 | 2 | 0 | $111,945 | $25.96 | 40.0% | 86.9% |
| YieldBlent | off | 11 | 6 | 3 | 0 | 0 | 0 | $36,903 | $146.25 | 68.3% | 100.0% |
| Etherfuse | off | 26 | 6 | 3 | 5 | 0 | 0 | $13,877 | $15.01 | 36.6% | 98.4% |
| Precept XLM | off | 2 | 0 | 0 | 2 | 1 | 0 | $448 | $4.28 | 97.6% | 100.0% |
| Forex | off | 5 | 1 | 0 | 0 | 0 | 0 | $301 | $11.03 | 87.7% | 100.0% |
| Precept deJAAA | off | 4 | 0 | 0 | 2 | 1 | 0 | $149 | $4.10 | 81.9% | 100.0% |
| Precept earnUSDC | off | 0 | 0 | 0 | 2 | 0 | 0 | $14 | $6.76 | 74.0% | 100.0% |
| Spectra PTs | off | 1 | 0 | 0 | 0 | 0 | 0 | $10 | $10.00 | 100.0% | 100.0% |
| Precept XLM (old) | off | 1 | 0 | 0 | 0 | 0 | 0 | $2 | $1.55 | 100.0% | 100.0% |
| Precept deJAAA (old) | off | 0 | 0 | 0 | 0 | 0 | 0 | $0 | $0.00 | 0.0% | 0.0% |

| Pool | Any deposit | Plain deposit over $1 | Collateral over $1 | Over $1 and no debt | Plain deposits | Held by contracts |
| --- | --- | --- | --- | --- | --- | --- |
| FixedV2.1 | 105 | 7 | 73 | 51 | $26,753,114 | $26,763,106 |
| BLNT Fixed | 29 | 0 | 27 | 14 | $0 | $0 |
| FixedV2 | 15,325 | 42 | 4,168 | 4,140 | $3,956,862 | $3,912,419 |
| Precept USPC | 2 | 1 | 1 | 1 | $3,051,728 | $0 |
| Orbit | 20 | 1 | 9 | 7 | $190,000 | $190,000 |
| YieldBloxV2 | 390 | 7 | 108 | 91 | $322 | $538 |
| YieldBlent | 13 | 0 | 11 | 6 | $0 | $0 |
| Etherfuse | 46 | 6 | 25 | 20 | $102 | $140 |
| Precept XLM | 8 | 2 | 2 | 2 | $439 | $439 |
| Forex | 16 | 0 | 5 | 3 | $0 | $0 |
| Precept deJAAA | 8 | 3 | 4 | 3 | $138 | $137 |
| Precept earnUSDC | 2 | 2 | 0 | 2 | $14 | $14 |
| Spectra PTs | 1 | 0 | 1 | 1 | $0 | $0 |
| Precept XLM (old) | 1 | 0 | 0 | 1 | $1 | $0 |
| Precept deJAAA (old) | 0 | 0 | 0 | 0 | $0 | $0 |

## What stands between them and a wrong price

This is only what [our page on the pools](../../../docs/WHO-NEEDS-IT.md#which-lock-fits-which-pool) already shows.

- No pool uses our lock.
- In the 13 pools where new loans are off, nobody can take a new loan at a wrong price. People already in debt there can still take collateral out, if the pool's status and the price allow it.
- In FixedV2.1 and BLNT Fixed new loans are on. The lock would fit both, for new loans only, and neither team has agreed to anything.
- FixedV2.1's price contract has a limit of its own on how far a price may move in one round. [What it lets through](../../../eval/fixed-v2.1-example.md).

## What this doesn't show

- An account is not a person. One person can have several. A contract can be a savings vault with many people behind it, and we can't see them. In FixedV2.1, 13 contracts hold 25% of the deposits.
- A deposit is everything somebody put in, also as collateral for a loan. We don't take the debt off. The largest account in FixedV2.1 put in XLM and borrowed against it, so it isn't a lender in the usual sense. The columns "Plain deposits" and "Over $1 and no debt" keep these apart.
- We don't say what anybody could lose.
- The dollars are at each pool's own price feed. 11 accounts in Forex have only tokens without a price now, so they count as $0.
- 14,475 of the deposits are ones that nobody touched for months. The network has put these entries aside, but the money is still there.
- It is one moment. Tomorrow's numbers will be others.
- None of these people has asked us for anything.

## Count again

```sh
cd packages/census && npm ci
npm run depositors
```

No key and no account. The first run reads the network's public state files, about 5 GB, to find every address. That took us 18 minutes and stores only the addresses, on your computer. Every later run asks a public server for the same addresses and takes about two minutes. `npm run depositors -- --list` looks for new addresses again.

We publish counts and no addresses. The tables on this page are checked against `results.json` by a test.
