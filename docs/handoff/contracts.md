# Handoff: contracts

## Root Cargo.toml (integrator)

`exclude = ["contracts/fixtures"]` also excludes `contracts/fixtures/*`, so
fixture manifests that inherit `edition.workspace` fail ("failed to find a
workspace root") and the whole workspace stops building. Fix: delete the
`exclude` line (the `contracts/*` glob only matches directories that have a
Cargo.toml, and `contracts/fixtures` has none).

soroban-sdk 30.0.0 exists on crates.io (latest as of 16 Dec 2026). Keep it.
