# The files in this folder

These are other people's contracts, unchanged, as they run on Stellar's main network. They are not under this repo's MIT licence. Each file keeps its own:

| File | Source, at the exact commit | Licence |
|---|---|---|
| `pool.wasm`, `backstop.wasm`, `pool_factory.wasm` | [BLNT-Protocol/blnt-contracts-v3, 5d055ca8](https://github.com/BLNT-Protocol/blnt-contracts-v3/tree/5d055ca89afc9ed443d36b7ad34e3de59b487764), the commit that [BLNT's own list](https://github.com/BLNT-Protocol/blnt-contracts-v3/blob/main/deployments/mainnet-v3-core.json) names | AGPL-3.0, [LICENSE](LICENSE) |
| `comet.wasm` | [CometDEX/comet-contracts-v1, b3a2d827](https://github.com/CometDEX/comet-contracts-v1/tree/b3a2d827ed6c158341f8e67ea91eb3b0395d3871), the file of [its release](https://github.com/CometDEX/comet-contracts-v1/releases/tag/v1.1.0_contracts_pkg1.0.0_cli25.1.0) | AGPL-3.0, [LICENSE](LICENSE) |
| `oracle_aggregator.wasm` | [blend-capital/oracle-aggregator, b97e0a83](https://github.com/blend-capital/oracle-aggregator/tree/b97e0a83283e585ca92016c9388320f210268cf1), the file of [its release](https://github.com/blend-capital/oracle-aggregator/releases/tag/v2.0.0_oracle-aggregator_cli22.0.1) | MIT, [LICENSE-oracle-aggregator](LICENSE-oracle-aggregator) |
| `pool_status_admin.wasm` | [zenith-protocols/pool-status-admin](https://github.com/zenith-protocols/pool-status-admin). The file names no commit. Its code is byte for byte that of [the other build](../pool-status-admin), only the build notes differ | MIT, [LICENSE](../pool-status-admin/LICENSE) |

Our tests and test tools load these files, and `scripts/switch.ts` put copies on the test network as a stand-in for the real pool. None of our contracts is built from them or contains them.

Their hashes and mainnet addresses are in [vendor/README.md](../README.md).
