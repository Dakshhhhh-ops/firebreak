WASMs that `scripts/deploy-testnet.sh` uploads and that are not in `vendor/`. The script refuses the files in this table if their SHA-256 differs.

| File | SHA-256 | From |
|---|---|---|
| `comet.wasm` | `8abc28913035c07411ed5d134e6bfeab4723d97ddd4d1a22a0605d35c94d1a36` | blend-capital/blend-utils (MIT) `wasm_v1/` at b05242df30b6b6caf9d317646f754541824a5a8b |
| `emitter.wasm` | `438a5528cff17ede6fe515f095c43c5f15727af17d006971485e52462e7e7b89` | same |
| `token.wasm` | `bd9235029d8d9f74041175288d05dee60a2307eda6f895be59c995279848afef` | same repo, `src/external/` |

Built from `contracts/` by `deploy-testnet.sh` with stellar-cli 30 and rustc 1.100.1: `firebreak_guardian.wasm`, `firebreak_policy.wasm` and `thin_market_oracle.wasm` (a **test feed**). Their hashes are in `deployments/testnet.json`, next to the contracts that run them.
