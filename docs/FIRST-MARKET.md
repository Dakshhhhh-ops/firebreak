# The first market

**Teams about to open a lending pool on Blend v2 or BLNT V3.** They choose the rules and can still put the whole lock in before the first loan. The market is small, nobody has asked for the lock, and no pool uses it.

**They need it before they create the pool.** A pool keeps its price source for good. Blend's guide makes that [step 1](https://docs.blend.capital/pool-creators/tutorial-setting-up-a-pool). After that it goes fast: 10 of the 15 opened pools were open within 90 minutes of being created.

Two teams, [VIGENTE](https://github.com/zzzbedream/VIGENTE-PROJECT/tree/a2d1068bdcda7e52045ca0c8b07a65b9c5b172f0) and [OSRE](https://github.com/blend-capital/blend-contracts-v2/discussions/60#discussioncomment-18194355), write in public that they are building one on the test network. Neither asked for a lock.

## How big it is

| Opened | On code our whole lock fits | On Precept's code, where it doesn't |
|---|---|---|
| 2025, from April | 5 | 0 |
| 2026 | 4 | 6 |

The four of 2026 hold $107.6 million, and one of them, Fixed v2.1, holds $107.0 million of it. ([Read from the chain](../packages/census/demand/demand-2026-12-28.md) on 28 December 2026, 00:04 UTC.)

## Is there money for it?

- **Yes, for a team's own.** Stellar's community fund awarded Nectar, a team on Stellar, [$75,000](https://communityfund.stellar.org/submissions/recwkEB0Fv7b0cGv2). $8,000 of its budget is for a stop against "the oracle manipulation attack vector from the Feb 2026 YieldBlox exploit". It stops Nectar's own liquidations, not a pool's loans, and Nectar built it itself.
- **Not shown for ours.** Four pools a year at $8,000 each would be $32,000. Nobody has offered that, and one audit costs more: Stellar's program paid [over $3 million for over 40](https://stellar.org/blog/developers/soroban-security-audit-bank-raising-the-standard-for-smart-contract-security).
- The network keeps [about 235 XLM, or $27](NEW-POOL.md#what-it-costs), for the lock of a new pool in its first year. That is without an audit.

## The way in

BLNT's guide tells teams to ["test outage, stale-price, depeg, and manipulated-market scenarios"](https://github.com/BLNT-Protocol/blnt-contracts-v3/blob/e4d32d2b3b4aaaf8012198c0e606707742228c0a/docs/POOL_DEPLOYMENT.md#3-pool-oracle) before anybody can borrow. [Test your plan](https://firebreak-stellar.vercel.app/#/plan) in the browser first. Then [one command](TEST-YOUR-POOL.md) plays these four cases on a test copy of the pool you plan. [One page of ours](NEW-POOL.md) has every call for a new pool with the lock, on the test network. It also says when a better price source is enough.

Later come the two pools that lend today. There the lock checks new loans only, and [we tell their owners to wait for an audit](WHY-SIGN.md).

## The best argument against us

**A team that is still choosing can put the check into its price source.** That needs no new admin and works with every app. In [our own test](WHY-NOT-A-FEED.md#with-three-sources) a feed with three sources was better for honest people while one source was wrong.

The lock is worth it if the team fears two wrong sources at once or wants a limit per hour, its tokens have a second price, its app sends loans through the lock, and an audit is done. The last is not.
