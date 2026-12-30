# How Blend's pools get their prices: counts only

Written by `node eval/census/run.ts` on real mainnet data, read-only, at **ledger 66262701** (2026-12-30 04:30 UTC). Every number is from one getLedgerEntries answer of 185 entries. We name no pool, token or contract here.

**11 pools** from Blend's pool factories (of 20 candidates), with **41 collateral assets**. 0 of the pools have none.

**Why [the mainnet dry run](../../docs/MAINNET-DRYRUN.md) names other numbers:** it asks the 14 opened pools that lend or hold deposits (the 2 that lend today and 12 others). 7 of them come from Blend's own pool factories and are counted here. The other 7 run forks of Blend's code, whose pools come from factories of their own, so they are not counted here. Of the 11 here, 4 are still in Setup: never opened, so no deposits and not in the dry run.

| Price setup of a collateral asset | Collateral assets | Pools with at least one |
|---|---|---|
| one oracle, no price-jump limit | 8 | 4 |
| one oracle, a price-jump limit | 24 | 6 |
| one oracle, limit not known | 4 | 1 |
| two oracles | 0 | 0 |
| a fixed price, no oracle | 4 | 2 |
| couldn't tell | 1 | 1 |

- **One oracle:** the pool's price contract reads one feed for the asset. A pool reads one price contract, and every adapter we know takes each asset from one feed. **Two oracles:** its setting names two different feeds for the asset.
- **Price-jump limit:** the adapter refuses a price that moved more than a set share from the one before. "Not known": the adapter's code isn't public. **Couldn't tell:** the price contract names no feed that we could read.
- **What it doesn't say:** whether a pool lends today, how much it holds, or whether a setup is safe. The list of candidates may be incomplete, as the notes of [the census](../../packages/census/src/census.ts) explain: Blend's factories have no list function.

[All counts](result.json)
