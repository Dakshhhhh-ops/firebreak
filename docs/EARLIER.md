# What left the main branch

On 29 December 2026 we took out records that no program, test or running job reads, and the long versions of documents that are now short. Nothing was deleted from the history. Commit [`ab98881`](https://github.com/Dakshhhhh-ops/firebreak/tree/ab98881398de95210327efcbdd7dbcca0dccd8ae) holds all of it, and its links don't change.

| What | Where it is now |
|---|---|
| Our first pools on the test network, 22 and 23 December, and version 1 of the lock, with every transaction as the network returned it. The record of the first attacked pools is still here | [deployments/archive](https://github.com/Dakshhhhh-ops/firebreak/tree/ab98881398de95210327efcbdd7dbcca0dccd8ae/deployments/archive) |
| The main network's answers about February's theft, one file for each transaction | [fixtures/yieldblox-2026-02/horizon](https://github.com/Dakshhhhh-ops/firebreak/tree/ab98881398de95210327efcbdd7dbcca0dccd8ae/fixtures/yieldblox-2026-02/horizon) |
| Older readings of the pools on the main network, and each reading as tables | [packages/census/snapshots](https://github.com/Dakshhhhh-ops/firebreak/tree/ab98881398de95210327efcbdd7dbcca0dccd8ae/packages/census/snapshots) |
| Every change of a pool's status since April 2025, line by line | [the table](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/packages/census/demand/demand-2026-12-28.md#every-change) |
| Every planted mistake with the exact change | [as one table](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/scripts/mutants/README.md) |
| The two sample reports of the pool test | [one source](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/examples/pool-test/one-source.report.md), [three sources](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/examples/pool-test/majority.report.md) |
| Screenshots of Blend's own app with the lock | [examples/blend-ui](https://github.com/Dakshhhhh-ops/firebreak/tree/ab98881398de95210327efcbdd7dbcca0dccd8ae/examples/blend-ui) |

To have one of these folders again in your copy: `git checkout ab98881 -- deployments/archive`.

## The long versions

These pages are shorter now. What we claim, what goes wrong and what we don't know is still on the page itself. The long version has more explanation, tables and dates.

| Page | The long version |
|---|---|
| Every claim with its full explanation | [CLAIMS.md](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/CLAIMS.md) |
| The lock, at full length | [docs/DOOR.md](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/docs/DOOR.md) |
| The four review rounds of the emergency stop, finding by finding | [SECURITY.md](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/SECURITY.md) |
| Handoff notes: contracts | [docs/handoff/contracts.md](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/docs/handoff/contracts.md) |
| Handoff notes: the test network | [docs/handoff/chain-tools.md](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/docs/handoff/chain-tools.md) |
| Handoff notes: the bot | [docs/handoff/bot.md](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/docs/handoff/bot.md) |
| How often the price rule is wrong, with a row for each asset | [eval/README.md](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/eval/README.md) |
| Second price sources | [eval/second-sources/README.md](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/eval/second-sources/README.md) |
| How the emergency stop works and compares | [docs/DETAILS.md](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/docs/DETAILS.md) |
| The specification, with the state of each pool | [docs/SPEC.md](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/docs/SPEC.md) |
| The outside checks, with every run | [docs/OUTSIDE-CHECKS.md](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/docs/OUTSIDE-CHECKS.md) |
| Example settings: Etherfuse | [eval/etherfuse-example.md](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/eval/etherfuse-example.md) |
| Example settings: Fixed v2.1 | [eval/fixed-v2.1-example.md](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/eval/fixed-v2.1-example.md) |

The rules that we wrote before a test are not among them. They stand word for word at their old place, because they show that we fixed them before we saw a result.
