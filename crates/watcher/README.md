# firebreak-watcher

The Firebreak bot. Anyone can run it: it holds no authority over any pool. Every verdict comes from `firebreak_core::decide`, called in one place (`src/feed.rs`).

## Commands

| Command | What it does | Network |
|---|---|---|
| `shadow` | Records every round of a live mainnet feed and what the rule says about it | mainnet, read-only |
| `shadow-pool` | Records what the policies in a config file would do to one real mainnet pool, on the feed it reads; can send alerts ([docs/ALERTS.md](../../docs/ALERTS.md)) | mainnet, read-only |
| `summary` | Counts what a `shadow-pool` log holds and prints JSON | none |
| `run` | Watches pools on testnet: calls `trigger` when the check trips and `recover` when it can | testnet, needs a key |
| `reconcile` | Fills the local incident journal from testnet, without a signing key | testnet, read-only |
| `incident-report` | Reads the local incident journal | none |
| `replay-feed` | Runs the bot's loop over a recorded feed | none |

```sh
cargo run --locked -q -p firebreak-watcher -- replay-feed   # same as `make demo`
cargo run --locked -q -p firebreak-watcher -- --help
```

Running it day to day: [docs/OPERATIONS.md](../../docs/OPERATIONS.md).

## Files

| File | Job |
|---|---|
| `src/main.rs` | Command line |
| `src/feed.rs` | Reflector rounds, the thresholds file, the one call to the rule |
| `src/shadow.rs` | `shadow` |
| `src/pool.rs` | `shadow-pool` and `summary` |
| `src/alerts.rs` | Webhook, Discord and Telegram alerts for `shadow-pool` |
| `src/bot.rs` | The `run` loop: check, `trigger`, `recover` |
| `src/journal.rs` | Incident journal (SQLite) for `reconcile` and `incident-report` |
| `src/replay.rs` | `replay-feed` |
| `src/rpc.rs`, `src/rpc/volley.rs` | Stellar RPC with failover, transaction building, several accounts triggering in one ledger |
| `src/local.rs` | Test only: two bots against the same local Blend WASM |
| `policies/`, `testdata/` | A real pool's config, and recorded RPC answers for the tests |

## Test

```sh
cargo test --locked --release -p firebreak-watcher
```

Offline. The one test that calls testnet is `#[ignore]`d.
