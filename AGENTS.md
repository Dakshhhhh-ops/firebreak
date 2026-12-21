# Working in this repo

Spec: `docs/SPEC.md`.

| Folder | Owner |
|---|---|
| `contracts/`, `vendor/` | contracts |
| `eval/`, `crates/backfill`, `crates/replay-lab`, `fixtures/yieldblox-2026-02` | evaluation |
| `crates/firebreak-rs`, `crates/watcher`, `fixtures/recorded-ledgers` | bot |
| `packages/sdk`, `packages/census`, `scripts/`, `deployments/`, `proposals/` | chain-tools |
| `packages/web` | web |
| everything at the root, CI, README | integrator |

- Edit only the folder you own. Requests for others go in `docs/handoff/<name>.md`.
- Only the integrator runs git.
- No secrets in the repo. Testnet keys stay outside it.
- Never claim what a command or a transaction hash can't show.
- Rust stable, `wasm32v1-none`, soroban-sdk 30. Node 22 or newer.
