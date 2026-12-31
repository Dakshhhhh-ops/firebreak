# firebreak-replay-lab

Runs Firebreak's contracts next to the real contracts they protect: Blend's deployed pool WASM, the price contracts on Stellar's main network, and copies of mainnet state. Read-only: it sends nothing to any network.

**What it uses, and why:** our own contracts (`firebreak-policy`, `firebreak-guardian`, `firebreak-core`) and the test contracts in `contracts/fixtures`, so the replay runs the real code; the recorded rounds of [`backfill`](../backfill). Where it sits among the other parts: [docs/CODE-MAP.md](../../docs/CODE-MAP.md).

## Programs

| Command | Prints |
|---|---|
| `make replay` (`cargo run --locked --release -p firebreak-replay-lab`) | `eval/replay-yieldblox.json`: the February 2026 YieldBlox borrows on Blend's deployed WASM, with and without Firebreak. What is real and what is not is written into the file |
| `cargo run --locked --release -p firebreak-replay-lab --bin rehearsal` | `eval/rehearsal/results.json`. See [docs/REHEARSAL.md](../../docs/REHEARSAL.md) |

## Tests

| Test | What it checks |
|---|---|
| `src/lib.rs` | The replay itself |
| `tests/second_sources.rs` | The policy engine and the door against the main network's price contracts, as they were at one ledger (`eval/second-sources/`) |
| `tests/second_sources/any_app.rs` | The price check for any app ([docs/ANY-APP.md](../../docs/ANY-APP.md)) on the same contracts |
| `tests/second_sources/memory_feed.rs` | `contracts/firebreak-feed` on the same contracts |
| `tests/mainnet_fidelity.rs` | That the SDK's test ledger, on a copy of mainnet state, gives the results mainnet recorded (`eval/mainnet-copy/`) |
| `tests/mainnet_copy.rs` | The lock's exact WASM on a copy of mainnet state. Needs `MAINNET_COPY`; [mainnet-copy.yml](../../.github/workflows/mainnet-copy.yml) makes the copy |

```sh
cargo test --locked --release -p firebreak-replay-lab
```

Offline. `mainnet_copy` skips its checks unless `MAINNET_COPY` points to a copy.
