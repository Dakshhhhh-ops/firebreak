# Claims and how to check them

Every public claim, where it comes from, and how to check it. "Offline" means no network and no keys.

## The incident

| Claim | Source | How to check |
|---|---|---|
| Timeline of 22 Feb 2026, ledgers 61340263 to 61341144 | `fixtures/yieldblox-2026-02`, `docs/SPEC.md` section 1 | Look up the transactions on any Stellar mainnet explorer |
| The adapter refused 106.74 at 00:15:22 and accepted it at 00:20:27 | `eval/replay-yieldblox.json` (`without_firebreak`, `round` steps where `ustry_pool` is null) | `make replay` |
| About $10.87M borrowed | `eval/replay-yieldblox.json` `borrowed_usd_without_firebreak` (10871337.06) | `make replay` |
| First bad round is 328, 407 and 545 s before the three borrows; accepted round is 23, 102 and 240 s before | `eval/replay-yieldblox.json` `starts` | `make replay` |

## The rule and its evaluation

| Claim | Source | How to check |
|---|---|---|
| One decision function used by contract, bot, evaluation and replay | `contracts/firebreak-core` (`decide`, `recovered`) | Read the callers in `contracts/firebreak-policy`, `crates/watcher`, `crates/backfill`, `crates/replay-lab` |
| Thresholds 19 rounds, 7.5%, chosen only on rounds before 21 Feb 2026 00:00 UTC | `eval/thresholds.json` (`policy`, `rule`, `known_bias`) | `cargo run --release -p firebreak-backfill --bin calibrate` |
| Thresholds committed before the holdout ran, unchanged since | commit `f97b9de` | `git log --follow eval/thresholds.json` |
| The rule was designed after the incident was public; the incident is not unseen data | `eval/thresholds.json` `known_bias`, `eval/README.md` | Read |
| Holdout: 87,339 rounds, 21 Feb to 21 Dec 2026 | `eval/results.json` `holdout` | `make eval` |
| 9 freezes on the six YieldBlox reserves: the incident, 3 other bad prints, 5 false alarms | `eval/results.json` `pool_assets`, `freezes`; table in `eval/README.md` | `make eval` |
| 33 asset-hours without new borrowing on the reserves, 27 from one XLM freeze | `eval/README.md` Holdout | `make eval`, then sum `open_secs` of the reserve freezes |
| AQUA published 94 times too high on 19 May 2026 | `eval/README.md` "A second real case", ledger 62636193 | Look up transaction `5abb04bc...0e0f80` on mainnet |
| 26 of 44 assets fail the fit test, 7 borderline, 11 pass | `eval/README.md` "Which assets the rule fits" | `make eval` |
| Blend's previous-round check refused the first round of all four bad prints and had no false alarms | `eval/results.json`, `eval/README.md` "Compared with Blend's previous-round rule" | `make eval` |
| Generated attack matrix, misses included | `eval/results.json` `attacks` | `make eval` |
| Replay response-time table ($10.87M / $10.86M / $9.86M / nothing) | `eval/replay-yieldblox.json` `response_times` | `make replay` |
| What the replay takes as real, reconstructed and assumed | `eval/replay-yieldblox.json` `notes` | Read |
| Reference experiment, made after seeing the holdout | `eval/results-with-reference.json` | `cargo run --release -p firebreak-backfill --bin evaluate_reference` |
| The bot replays the incident feed offline | `crates/watcher` | `make demo` |
| Live shadow run on mainnet feeds | `eval/live-shadow.jsonl` | Read; lines with `"backfilled": false` are live |

## The contracts

| Claim | Source | How to check |
|---|---|---|
| Anyone can call `trigger` and `recover`; only the DAO sets policy, mode or `resolve` | `contracts/firebreak-policy/src/lib.rs`; test `dao_functions_reject_everyone_else` | `make test-contracts` |
| Shadow mode never touches the pool | test `shadow_records_and_never_touches_the_pool` | `make test-contracts` |
| Level 2 stops borrowing; withdraw and repay keep working | guardian test `level_2_stops_borrow_and_flash_loan_but_not_withdraw_or_repay` | `make test-contracts` |
| The engine can't move funds, change factors, change the admin or set other statuses | guardian tests `hostile_engine_cannot_touch_funds_factors_or_admin`, `hostile_engine_cannot_set_any_other_status`, `hostile_sequences` | `make test-contracts` |
| The DAO is never blocked | guardian tests `the_dao_is_never_blocked`, `exit_hatch_works_while_frozen` | `make test-contracts` |
| No cooldown, so a false freeze never buys a window without trips | test `a_false_freeze_never_buys_a_trip_free_window` | `make test-contracts` |
| Recovery is measured from the baseline stored at the trip | tests `recovery_refuses_a_dragged_baseline`, `a_real_crash_waits_for_the_dao` | `make test-contracts` |
| No upgrade function | `contracts/*/src/lib.rs` | `grep -rn update_current_contract_wasm contracts/` returns nothing |
| Tests run against the real Blend pool WASM | `vendor/blend-v2/pool.wasm`, imported in `contracts/firebreak-guardian/src/lib.rs`; header of `contracts/firebreak-guardian/src/test.rs` | `make test-contracts` |
| Review fixes (see SECURITY.md) | `contracts/firebreak-policy/src/test.rs`, `contracts/firebreak-guardian/src/test.rs` | `make test-contracts` |
| At most 8 policies per pool fit in one transaction | `MAX_POLICIES` in `contracts/firebreak-policy/src/lib.rs`; test `the_costliest_calls_fit_in_a_transaction`; figures in `docs/handoff/contracts.md` | Build the WASMs, then `FIREBREAK_WASM_DIR=<dir> cargo test -p firebreak-policy` |
| Reproducible build | `rust-toolchain.toml` (1.100.1), stellar-cli 30.0.1 | `stellar contract build --locked --package <name> --out-dir <dir>`, compare with `deployments/testnet.json` `wasm_sha256` |

## Testnet

| Claim | Source | How to check |
|---|---|---|
| Contract IDs, WASM hashes, deploy and setup transactions | `deployments/testnet.json` `contracts`, `transactions` | `make verify` |
| The scenario: Shadow records, Active freezes, borrow fails, withdraw and repay work, outsider can't unfreeze, recovery by an outsider, borrow works again | `deployments/testnet.json` `scenario.steps` | `make verify` |
| What the RPC returned for each transaction | `deployments/evidence/<hash>.json` | `bash scripts/verify.sh --offline` |
| The pool runs the mainnet Blend v2 pool WASM in our own Blend deployment | `deployments/testnet.json` `contracts.pool.note`, `wasm_sha256` | Compare with the hash of the mainnet pool WASM |
| The price feed is a test feed we write by hand | `deployments/testnet.json` `contracts.test_feed.note` | Read |
| The DAO is a plain account | `deployments/testnet.json` `accounts.dao`, `contracts.guardian.note` | Look up the account on testnet |
