# Local verification · 27 December 2026

These results cover the market evidence, risk dashboard, native price adapter and existing workspace. Run from the repository root on a clean checkout with the pinned Rust toolchain and Node 22.18 or newer. The recorded run used Windows, Rust 1.100.1, Stellar CLI 30.0.1 and Node 24.

| Suite | Passed | Other |
|---|---:|---|
| Rust workspace | 208 | One testnet transaction test intentionally ignored |
| TypeScript SDK | 16 | Type check passed |
| Pool census | 27 | Type check passed |
| Web | 70 | Type check and production build passed |
| Total | 321 | Zero local test failures |

The five native adapter tests were also rerun against compiled Soroban WASM. They are already counted in the workspace total. The browser checks and offline demo are separate.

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

For the last command use Playwright Chromium or set BROWSER_CHANNEL to chrome for an installed Google Chrome. The browser suite starts the built site on loopback and blocks external requests. It exercised all ten lab scenarios, timing and reset, the three price rows, six depth bands, limits, source details and evidence download at widths of 1280 and 375 pixels. See [the compiled WASM recipe](RISK-AND-NATIVE.md#reproduce-the-integration) to repeat the five on-chain interface tests in a local harness.

The network capture was a separate read-only operation at ledger 66205231. No wallet signing, deployments, public load tests, or live governance actions were performed. Tests do not establish production throughput, audit status or coverage of every possible Blend operation.
