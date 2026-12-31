WASMs that `scripts/deploy-testnet.sh` uploads and that are not in `vendor/`. The script refuses the files in this table if their SHA-256 differs.

| File | SHA-256 | From |
|---|---|---|
| `comet.wasm` | `8abc28913035c07411ed5d134e6bfeab4723d97ddd4d1a22a0605d35c94d1a36` | blend-capital/blend-utils (MIT) `wasm_v1/` at b05242df30b6b6caf9d317646f754541824a5a8b |
| `emitter.wasm` | `438a5528cff17ede6fe515f095c43c5f15727af17d006971485e52462e7e7b89` | same |
| `token.wasm` | `bd9235029d8d9f74041175288d05dee60a2307eda6f895be59c995279848afef` | same repo, `src/external/` |

Built from `contracts/` by `deploy-testnet.sh` with stellar-cli 30 and rustc 1.100.1: `firebreak_guardian.wasm`, `firebreak_policy.wasm` and `thin_market_oracle.wasm` (a **test feed**). Their hashes are in `deployments/testnet.json`, next to the contracts that run them.

Built the same way for `node scripts/door.ts deploy`: `firebreak_door.wasm` (the earlier lock, built with `--no-default-features`, **not audited, on testnet only**) and `flash_receiver.wasm` (the attacker's helper from `contracts/fixtures/flash-receiver`: it takes a flash loan and hands it to the borrower). Their hashes are in `deployments/testnet-door.json` and `deployments/testnet-attack.json`.

Built the same way for `node scripts/switch.ts deploy`: `firebreak_switch.wasm`, which stands between the lock and a pool whose admin can only set the status (**not audited, on testnet only**). Its hash is in `deployments/testnet-switch.json`.

`firebreak_door_v3.wasm` is **the current lock, v3**, with the worst-price rule (the default build of `contracts/firebreak-door`, built on Linux, **not audited, on testnet only**). GitHub built it again byte for byte and signed it ([the rebuild](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52482353253); `gh attestation verify deployments/wasm/firebreak_door_v3.wasm --repo Dakshhhhh-ops/firebreak`). `install-lock.ts` puts it in by default. Its record is `deployments/testnet-lock-v3.json`. SHA-256 `5b65c0b38cb6a8053bf00974edab5f1e328bf99f46bbb6b398cb31006fa39142`.

`firebreak_door_worst_price.wasm` is the earlier lock of 28 December 2026, with the worst-price rule, still running its pools and log (**not audited, on testnet only**). `node scripts/new-pool.ts` and `node scripts/pool-test.ts` put it in. GitHub built this file from the source and [signed it](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52296940194). SHA-256 `3e0ff529015fca53573815474d3d32b165a6ea1f4dc243ae728419adb7429926`.

`firebreak_feed.wasm` is the memory feed from `contracts/firebreak-feed`: a price feed without an owner that answers "no price" when our check refuses the price (**not audited, on testnet only**). Its record is `deployments/testnet-memory-feed.json`. SHA-256 `37c01d1c89a37b25cd0745c1846c84166de319f16e59c3002ff5f0044251a366`.

Built the same way for `node scripts/new-pool.ts --with-feed`: `guarded_feed.wasm`, our own **test version** of a price feed that gives a price only if two of its sources agree (`contracts/fixtures/guarded-feed`, **not audited, on testnet only**). [GitHub builds it again](../../.github/workflows/evidence-same-code.yml) from the source and compares the bytes. SHA-256 `b45610b9e0c72f0850ee83693bb0a4c04c8fd80497bdcd50cee02fb2cbfb7f82`.

Built the same way for `node scripts/any-app.ts`: `sample_vault.wasm`, a sample app that asks our price check before it pays (`contracts/fixtures/sample-vault`, **not audited, on testnet only**). The same workflow compares its bytes. SHA-256 `3b31703d5296b30fd40bbcedec021eed34af32e13cbff545c85d27f61f7a9618`.

Built the same way for `node scripts/reflector-testnet.ts`: `reflector_name.wasm`, ours, which asks Reflector's test-network feed for XLM by its short name and passes the answer on (`contracts/fixtures/reflector-name`, **not audited, on testnet only**). The same workflow compares its bytes. SHA-256 `3067a4b01bcc045fb4f1de027a625b8a4befcbd8d47f1f3ff7dbbed4c28378b0`.

`firebreak_owner_delay_v3.wasm`, version 3 of the owner for lock v3 that makes its changes wait, with the policy engine and expiry, built from `contracts/owner-delay` at commit `493a3d2` (**not audited, on testnet only**). The same workflow compares its bytes. SHA-256 `5e2d4c619a75222168a4ee42daa832e29e8ad7377cdd3e5cd1101db8c877019e`.

`firebreak_owner_delay_v4.wasm`, version 4: the delay's own admin changes only through a queued `set_admin` that waits the delay (`contracts/owner-delay` as it is now, **not audited, on testnet only**). The same workflow compares its bytes; `install-lock.ts` deploys it. SHA-256 `f2b7bf23f0bdd604769e27f2ca7add06a1a8cad62da40c1fff07323833b87e54`.

`firebreak_owner_delay.wasm` is version 2, built from `contracts/owner-delay` at commit `c7c5123`, for `node scripts/owner-delay.ts` and the records made with it; the workflow no longer builds it. SHA-256 `e6b2aea7baaed7fc9074b4026066db566ed33c978b0daf9b7a9cbb7b5f7b17ed`.
