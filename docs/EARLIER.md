# What left the main branch

On 29 December 2026 we took out records that no program, test or running job reads, and the long versions of documents that are now short. Nothing was deleted from the history. Commit [`ab98881`](https://github.com/Dakshhhhh-ops/firebreak/tree/ab98881398de95210327efcbdd7dbcca0dccd8ae) holds all of it, and its links don't change.

| What | Where it is now |
|---|---|
| Our first pools on the test network, 22 and 23 December, and version 1 of the lock, with every transaction as the network returned it | [deployments/archive](https://github.com/Dakshhhhh-ops/firebreak/tree/ab98881398de95210327efcbdd7dbcca0dccd8ae/deployments/archive) |
| Every round of the ten simulated visitors, the bad ones too | [scripts/ten-visitors/runs](https://github.com/Dakshhhhh-ops/firebreak/tree/ab98881398de95210327efcbdd7dbcca0dccd8ae/scripts/ten-visitors/runs) |
| The main network's answers about February's theft, one file for each transaction | [fixtures/yieldblox-2026-02/horizon](https://github.com/Dakshhhhh-ops/firebreak/tree/ab98881398de95210327efcbdd7dbcca0dccd8ae/fixtures/yieldblox-2026-02/horizon) |
| Older readings of the pools on the main network, and each reading as tables | [packages/census/snapshots](https://github.com/Dakshhhhh-ops/firebreak/tree/ab98881398de95210327efcbdd7dbcca0dccd8ae/packages/census/snapshots) |
| Every change of a pool's status since April 2025, line by line | [the table](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/packages/census/demand/demand-2026-12-28.md#every-change) |
| The first long comparison with a second program, which was disturbed by a fault of ours, and every answer of the second | [eval/model-runs](https://github.com/Dakshhhhh-ops/firebreak/tree/ab98881398de95210327efcbdd7dbcca0dccd8ae/eval/model-runs) |
| Every planted mistake with the exact change | [as one table](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/scripts/mutants/README.md) |
| The two sample reports of the pool test | [one source](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/examples/pool-test/one-source.report.md), [three sources](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/examples/pool-test/majority.report.md) |
| Screenshots of Blend's own app with the lock | [examples/blend-ui](https://github.com/Dakshhhhh-ops/firebreak/tree/ab98881398de95210327efcbdd7dbcca0dccd8ae/examples/blend-ui) |

To have one of these folders again in your copy: `git checkout ab98881 -- scripts/ten-visitors/runs`.
