# Working in this repo

Spec: `docs/SPEC.md` (v3, authoritative) on top of `docs/SCOPE-V2.md` (full v2 scope). Where they differ, SPEC.md wins.

## Ownership (one owner per folder; do not edit folders you don't own)
| Folder | Owner |
|---|---|
| `contracts/firebreak-core`, `contracts/firebreak-guardian`, `contracts/firebreak-guardian-account`, `contracts/firebreak-registry`, `vendor/` | contracts |
| `contracts/firebreak-policy-oracle`, `contracts/fixtures/*` | oracle |
| `crates/replay-lab`, `crates/backfill`, `fixtures/yieldblox-2026-02`, `REPLAY.md`, `BACKFILL.md` | replay |
| `packages/sdk`, `packages/census`, `scripts/`, `deployments/`, `proposals/` | chain-tools |
| `crates/firebreak-rs`, `crates/watcher`, `crates/stellar-firebreak`, `packages/api`, `packages/mcp`, `fixtures/recorded-ledgers` | services |
| `packages/web` | web |
| root `Cargo.toml`, `README.md`, `Makefile`, docs, CI | integrator |

## Rules
- Never run git. The integrator commits.
- Need a change in someone else's folder or the root? Write it in `docs/handoff/<your-name>.md`.
- Every claim in the README needs a command or tx hash in `CLAIMS.md`. Don't claim what isn't verified.
- No secrets in the repo. Testnet keys live under `~/.config/stellar` or `.env` (ignored).
- Toolchain: Rust stable + `wasm32v1-none`, soroban-sdk 30.0.0, Node 22+ (24 installed), pnpm workspaces for `packages/*`.
