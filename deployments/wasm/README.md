WASMs that `scripts/deploy-testnet.sh` uploads and that are not in `vendor/`. The script refuses any file whose SHA-256 differs.

| File | SHA-256 | From |
|---|---|---|
| `comet.wasm` | `8abc28913035c07411ed5d134e6bfeab4723d97ddd4d1a22a0605d35c94d1a36` | blend-capital/blend-utils (MIT) `wasm_v1/` at b05242df30b6b6caf9d317646f754541824a5a8b |
| `emitter.wasm` | `438a5528cff17ede6fe515f095c43c5f15727af17d006971485e52462e7e7b89` | same |
| `thin_market_oracle.wasm` | `01be6d6c297b4659a6111f9f72e5aff1a7eaa2f109e49ea7aa01ab2a57c36fe4` | **test feed**, built from `contracts/fixtures/thin-market-oracle` with `stellar contract build` (stellar-cli 30.0.1, rustc 1.100.1) |
