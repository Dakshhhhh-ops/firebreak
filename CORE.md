# What the product is

The product is four folders. Everything else in this repository is evidence: tests, studies, records and the jobs that run them.

| Folder | What it is |
|---|---|
| [contracts/firebreak-door](contracts/firebreak-door) | **The lock.** A pool gives it its admin role, and it lets a loan through only when the prices pass in the same transaction. The default build, with the `worst-price` feature, is lock v3, wasm `5b65c0b3…`, the one on the test network ([its hashes](contracts/firebreak-door/README.md)). The `--no-default-features` build is the earlier lock. It stays so that the comparison tests ([crates/compare](crates/compare)) can run, and because its test pools and its public log still run. |
| [contracts/firebreak-policy](contracts/firebreak-policy) | The policy engine. The lock asks it whether a price is normal, so the lock needs it. [contracts/firebreak-core](contracts/firebreak-core) holds the rules that both share; it is a library, not a contract of its own. |
| [contracts/owner-delay](contracts/owner-delay) | Optional. An owner for the lock and the engine: freezing is at once; every other change, including any that lifts a freeze, waits the delay. |
| [packages/web](packages/web) | The site, [firebreak-stellar.vercel.app](https://firebreak-stellar.vercel.app). |

## The other contracts

| Folder | What it is, and why it exists |
|---|---|
| [firebreak-switch](contracts/firebreak-switch) | For a pool whose admin can only set its status. It stands between the lock and the pool, so the lock can still check every new loan. |
| [firebreak-guardian](contracts/firebreak-guardian) | The earlier emergency stop: it holds a pool's admin role so the policy engine can freeze the pool in a separate transaction. Kept because the replay ([crates/replay-lab](crates/replay-lab)) and the races in [docs/RACE.md](docs/RACE.md) measure it. |
| [firebreak-check](contracts/firebreak-check) | A library for any other contract that pays out by a price: it runs its own copy of the policy engine and asks it first ([docs/ANY-APP.md](docs/ANY-APP.md)). |
| [firebreak-feed](contracts/firebreak-feed) | Our test price feed with no owner, which says "no price" when the check refuses. Test network only. |
| [fixtures](contracts/fixtures) | Test only: Blend's real pool code with test price feeds, tokens, a flash loan receiver and two sample apps. |

## Where the rest went

- Two experiments that never ran on a network are on the [`experiments` branch](https://github.com/Dakshhhhh-ops/firebreak/tree/experiments/experiments).
- Governor calldata examples are in [docs/proposals](docs/proposals).
- Eight workflows are the core checks: `ci`, `kani`, `pages`, `outside-checks`, `proof`, `mainnet-copy`, `full-install` and `site-check`. Every other workflow file starts with `evidence-`: it records or repeats a result, and nothing in the product depends on it.
