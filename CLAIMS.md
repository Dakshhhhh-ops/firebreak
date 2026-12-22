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
| The scenario: Shadow records, Active freezes (Admin_On_Ice), the 50,000 tUSDC borrow fails with Blend error 1206, withdraw and repay work, outsider can't unfreeze through the guardian, recovery by an outsider after 6 normal rounds and a 360-ledger hold, borrow works again | `deployments/testnet.json` `scenario.steps` (`observed`, `pool_status`, `tx.error`) | `make verify` |
| The 50,000 tUSDC borrow simulated successfully before the freeze | step name in `scenario.steps`; the simulation itself sends no transaction, so only the failed borrow is on chain | Rerun `scripts/scenario-testnet.sh story` |
| 353 checks, 0 failed, after the 22 Dec 2026 redeploy | output of `scripts/verify.sh` at the end of that run (last line `353 ok, 0 failed`) | `make verify`; the count changes if records are added |
| Bot response: 40 s (8 ledgers) in the first of five runs, 5 s (1 ledger) in the other four | `deployments/testnet.json` `scenario.bot[]` (`price`, `trigger`, `response_seconds`, `bot_reported_seconds`); seconds are between ledger close times | `make verify` checks the price and trigger transactions; subtract their `closed_at` |
| In the first bot run the bot's first check was already tripped, so it reported no time itself | `scenario.bot[0].bot_reported_seconds` is null | Read |
| Sandbox: a friendbot wallet stages prices, supplies, triggers the freeze, the borrow is refused with 1206, recovery and a borrow work | `deployments/testnet.json` `sandbox.walkthrough`; call table in `docs/handoff/chain-tools.md` | `make verify`; or run the calls yourself with any friendbot wallet |
| Sandbox: the 5,000 sUSD borrow would go through at the bad price | simulation only, not a transaction; printed by `scripts/scenario-testnet.sh sandbox` | Simulate the borrow yourself after `feed.stage(true)` |
| Sandbox recovery hold is 3 ledgers, not 360 | `deployments/testnet.json` `sandbox.policy.min_hold_ledgers` | Read the policy on chain |
| Sandbox state is shared between visitors | one pool and one feed in `sandbox.contracts`; `stage` rewrites the whole history | Read `docs/handoff/chain-tools.md` |
| Test prices go stale for Blend after 24 h (error 1210); `scripts/scenario-testnet.sh price` refreshes the main feed | `docs/handoff/chain-tools.md` "Facts to quote"; `scripts/scenario-testnet.sh` | Borrow on the main pool a day after the last price write |
| The bot calls `trigger` on every new ledger, refreezes a pool that left an open incident's freeze, calls `recover` only when `trigger` is refused, and reports DaoOnly once | `crates/watcher/src/bot.rs`; tests `freezes_an_escaped_pool_again_at_a_normal_price`, `says_dao_only_once_and_stops_asking`, `triggers_once_then_recovers_once` | `cargo test -p firebreak-watcher` |
| What the RPC returned for each transaction | `deployments/evidence/<hash>.json` | `bash scripts/verify.sh --offline` |
| The pool runs the mainnet Blend v2 pool WASM in our own Blend deployment | `deployments/testnet.json` `contracts.pool.note`, `wasm_sha256` | Compare with the hash of the mainnet pool WASM |
| The price feed is a test feed we write by hand | `deployments/testnet.json` `contracts.test_feed.note` | Read |
| The DAO is a plain account | `deployments/testnet.json` `accounts.dao`, `contracts.guardian.note` | Look up the account on testnet |
