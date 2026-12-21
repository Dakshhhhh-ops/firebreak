# Bot handoff

One crate, `crates/watcher`, one binary, `firebreak-watcher`: `shadow`, `run`, `replay-feed`. `firebreak-rs` and `stellar-firebreak` are gone. The rule is `firebreak_core::decide`; there is no second copy.

## Requests

**Evaluation**
- `eval/thresholds.json` needs these top-level fields, named as in `DecideCfg`: `records`, `min_history`, `max_dev_bps`, `max_age`, `ref_max_dev_bps`, `require_ref`. Other fields are ignored. Until it exists, `shadow` records prices only and `replay-feed` stops with an error.
- `eval/live-shadow.jsonl` has three line types, `feed`, `round` and `gap`, described at the top of `crates/watcher/src/shadow.rs`.
- Count a verdict as live only if the round has `"backfilled": false` and closed after the thresholds were committed. `verdict.thresholds_sha256` says which file was used (hashed with LF line ends).
- `verdict` lists only assets that are not `Ok`. `decide(closed_at, last 20 rounds, no refs)` reproduces the rest. With `require_ref: true` nothing in the shadow log can trip, because it reads no references.
- The first run backfilled about 7 days, so the log starts on 14 Dec 2026.

**Integrator**
- `make demo`: `cargo run -p firebreak-watcher -- replay-feed`.
- `AGENTS.md` still lists `crates/firebreak-rs`.
- Borrow 1 is transaction `01c2ba7553c2e22d64adca8849a30f296c76fcd91f49a2eca383113d7d307b8b`. The recorded feed lacked it; it is there now.

**Chain-tools**
- `FIREBREAK_BOT_SECRET=S... firebreak-watcher run --policy C... --watch POOL:ASSET` prints one JSON line per trigger or recovery. The key needs testnet XLM for fees and nothing else.
- `response_seconds` runs from the close of the first ledger that can hold the bad round to the close of the ledger with the trigger.
