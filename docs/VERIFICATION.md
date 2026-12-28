# Test counts and operational checks · 26 to 28 December 2026 (UTC)

These results cover the incident journal, watcher, Resilience Lab, market evidence, risk dashboard, governance review, native adapter and the rest of the workspace. Run from the repository root on a clean checkout with the pinned Rust toolchain and Node 22.18 or newer. The table is counted from [GitHub's run of 28 December](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52252092653) on Linux. The operational checks ran on Windows with Rust 1.100.1, Stellar CLI 30.0.1 and Node 24.

| Suite | Passed | Other |
|---|---:|---|
| Rust workspace | 392 | Two are ignored on purpose: one sends a testnet transaction, one needs the price contract of BLNT Fixed and runs in [second pool](https://github.com/Dakshhhhh-ops/firebreak/actions/workflows/second-pool.yml) |
| Studies in eval | 28 | Their saved results are what their saved data gives |
| TypeScript SDK | 79 | Type check passed |
| Pool census | 62 | Type check passed |
| Web | 117 | Type check and production build passed |
| Total | 678 | Zero test failures |

Of the Rust tests, 85 are the price door's and 70 the switch's. The operational checks below are from 26 December. Six adapter tests and one governance review test also passed against compiled Soroban WASM. Each test counts once in the workspace total. The browser checks, offline demo and read-only RPC checks are separate. Rust formatting and Clippy with warnings denied both passed.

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
npm run test:story --prefix packages/web
node scripts/proof-table.ts --check
```

For the browser commands use Playwright Chromium or set BROWSER_CHANNEL to chrome for an installed Google Chrome. `test:story` also needs Safari's engine: run `npx playwright install webkit` in packages/web. The browser suite starts the built site on loopback and blocks external requests. It exercised all ten lab scenarios, timing and reset, the three price rows, six depth bands, limits, source details, evidence download, historical replay and local failover at widths of 1280 and 375 pixels.

The checks of the [six-step walkthrough](https://firebreak-stellar.vercel.app/#/stop) (`test:story`) go through six recorded chapters at widths of 360, 390, 768, 1024, 1440 and 1920 pixels. They check keyboard navigation, reduced motion, playback, the receipt URLs and responsive controls. They use only local files. `npm run capture:story --prefix packages/web` runs them and records [the picture](img/dry-run.gif) again. The separate proof table check compares the numbers of the README, the judge guide and [WHO-NEEDS-IT.md](WHO-NEEDS-IT.md) with their sources, and follows every link between our pages.

## Operational checks

- **Restart and reconciliation.** Two read-only processes used the same SQLite file. The first stored seven testnet incidents. The second reached checkpoint 7 without repeating notices. The offline report listed seven closed incidents and zero pending notices. [Repeat the restart check](OPERATIONS.md#inspect-testnet-without-a-signing-key).
- **Watcher failover.** Two watcher instances alternated outages for 20 local cycles. The test checked restrictions, duplicate suppression, recovery and borrowing after recovery with Blend WASM. [Reproduce the measurements](OPERATIONS.md#reproduce-historical-and-local-evidence). The instances shared a single test process.
- **Review and isolation.** The review test rejected unauthorized writes and preserved the incident. An adapter-configured test pool refused the USTRY-backed loan while another borrower received 10 USDC against XLM. [Repeat the compiled WASM tests](../experiments/README.md#how-they-work-and-how-to-run-them).

The recorded mainnet market capture was a separate read-only operation at ledger 66205231. No wallet signing, deployments, public load tests, or live governance actions were performed. Tests do not establish production throughput, audit status or coverage of every possible Blend operation.
