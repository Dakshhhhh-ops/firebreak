# Local verification · 26 and 27 December 2026 (UTC)

These results cover the incident journal, watcher, Resilience Lab, market evidence, risk dashboard, governance review, native adapter and the rest of the workspace. Run from the repository root on a clean checkout with the pinned Rust toolchain and Node 22.18 or newer. The recorded run used Windows, Rust 1.100.1, Stellar CLI 30.0.1 and Node 24.

| Suite | Passed | Other |
|---|---:|---|
| Rust workspace | 219 | One testnet transaction test intentionally ignored |
| TypeScript SDK | 38 | Type check passed |
| Pool census | 47 | Type check passed |
| Web | 74 | Type check and production build passed |
| Total | 378 | Zero local test failures |

The tests in this table ran again on 27 December. The operational checks below are from 26 December. Six adapter tests and one governance review test also passed against compiled Soroban WASM. Each test counts once in the workspace total. The browser checks, offline demo and read-only RPC checks are separate. Rust formatting and Clippy with warnings denied both passed.

## Reproduce

```sh
cargo fmt --all --check
cargo test --locked --workspace
cargo clippy --locked --workspace --all-targets -- -D warnings
cargo run --locked -q -p firebreak-watcher -- replay-feed
npm ci --prefix packages/sdk
npm test --prefix packages/sdk
npm run typecheck --prefix packages/sdk
npm ci --prefix packages/census
npm test --prefix packages/census
npm run typecheck --prefix packages/census
npm ci --prefix packages/web
npm test --prefix packages/web
npm run build --prefix packages/web
npm run test:resilience --prefix packages/web
```

For the last command use Playwright Chromium or set BROWSER_CHANNEL to chrome for an installed Google Chrome. The browser suite starts the built site on loopback and blocks external requests. It exercised all ten lab scenarios, timing and reset, the three price rows, six depth bands, limits, source details, evidence download, historical replay and local failover at widths of 1280 and 375 pixels.

## Operational checks

- **Restart and reconciliation.** Two read-only processes used the same SQLite file. The first stored seven testnet incidents. The second reached checkpoint 7 without repeating notices. The offline report listed seven closed incidents and zero pending notices. [Repeat the restart check](OPERATIONS.md#inspect-testnet-without-a-signing-key).
- **Watcher failover.** Two watcher instances alternated outages for 20 local cycles. The test checked restrictions, duplicate suppression, recovery and borrowing after recovery with Blend WASM. [Reproduce the measurements](OPERATIONS.md#reproduce-historical-and-local-evidence). The instances shared a single test process.
- **Review and isolation.** The review test rejected unauthorized writes and preserved the incident. An adapter-configured test pool refused the USTRY-backed loan while another borrower received 10 USDC against XLM. [Repeat the compiled WASM tests](OPERATIONS.md#governance-and-isolation-experiments).

The recorded mainnet market capture was a separate read-only operation at ledger 66205231. No wallet signing, deployments, public load tests, or live governance actions were performed. Tests do not establish production throughput, audit status or coverage of every possible Blend operation.
