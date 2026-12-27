# Working in this repo

Spec: `docs/SPEC.md`.

| Folder | Owner |
|---|---|
| `contracts/` (`firebreak-core`, `firebreak-guardian`, `firebreak-policy`, `firebreak-native`, `firebreak-review`, `fixtures/thin-market-oracle`), `vendor/` | contracts |
| `eval/`, `crates/backfill`, `crates/replay-lab`, `fixtures/yieldblox-2026-02` | evaluation |
| `crates/watcher`, `fixtures/recorded-ledgers` | bot |
| `packages/sdk`, `packages/census`, `scripts/`, `deployments/`, `proposals/`, `examples/` | chain-tools |
| `packages/web` | web |
| everything at the root (README, CLAIMS, SECURITY, Makefile), `.github/`, `docs/SPEC.md` | integrator |

- Edit only the folder you own. Requests for others go in `docs/handoff/<name>.md`.
- Only the integrator runs git.
- No secrets in the repo. Testnet keys stay outside it.
- Never claim what a command or a transaction hash can't show.
- Workspace members: `contracts/*`, `contracts/fixtures/*`, `crates/*` (see `Cargo.toml`).
- Rust 1.100.1 (pinned in `rust-toolchain.toml`), `wasm32v1-none`, soroban-sdk 30, stellar-cli 30.0.1 for WASM builds. Node 22 or newer.
