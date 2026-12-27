# Claims and how to check them

Every public claim, where it comes from, and how to check it. "Offline" means no network and no keys.

## Fixed v2.1

"Census" means `packages/census/snapshots/census-2026-12-24.json`, and "study" means `eval/fixed-v2.1-example.json` with its text in `eval/fixed-v2.1-example.md`. To recompute the study offline: `cargo run --locked --release -p firebreak-backfill --bin fixed_example`, then compare the output with the file.

| Claim | Source | How to check |
|---|---|---|
| It is the largest opened pool we found: $94,167,672 supplied, $12,501,945 borrowed at ledger 66152366, 23 Dec 2026 19:14 UTC | Census `pools[].money` | Rerun the census, or open the "Check a pool" page. Amounts change |
| It is the only one of the six with borrowing on | Census `pools[].status`: it is 0, the others are 3, 4 or 5 | Rerun the census |
| It could install Firebreak with 4 of 7 signatures | Census FixedV2.1 `install_route` (`status-admin-ownership`), `contract.owner`, `contract.owner_control.account` (seven signers of weight 1, medium threshold 4) | Look up the owner `GBCAS7XI...HX2ZSS4` on Horizon |
| Its admin contract can't hand the pool over, but its owner can change | Census FixedV2.1 `contract.code.functions`: `transfer_ownership` and `accept_ownership` are there, `propose_admin` is not | `stellar contract fetch` the admin contract and list its functions |
| The guardian can own that contract, set the status through it, freeze, and give the ownership back, also during a freeze | `contracts/firebreak-guardian/src/lib.rs` (`set_status_admin`, `accept_status_admin`, `return_status_admin`); test `a_guardian_can_own_the_status_admin` | `cargo test --locked -p firebreak-guardian` |
| Those tests run on the mainnet code of the pool and the admin contract | `vendor/README.md` (hashes and how to fetch them); test `the_pinned_hash_is_the_vendored_file`. Signatures are mocked and the backstop is a stand-in | `sha256sum vendor/*/*.wasm`, and the same test command |
| The rehearsal works, and fails with a guardian that has another DAO | test `a_rehearsal_proves_the_dao_and_the_way_back` | Same test command |
| What the owners give up | "What the owner can do before and after" and "Limits" in `docs/handoff/contracts.md`; tests `only_the_vendored_status_admin_code_is_accepted`, `handing_ownership_back_ends_the_hold_on_every_pool_behind_it` | Read; same test command |
| A hostile engine can't touch the ownership or the route | test `a_hostile_engine_cannot_touch_ownership_or_routes` | Same test command |
| Nobody who runs the pool has agreed to Firebreak or been shown to use it | We have not spoken with them (study text). This says what we know, not what they think | Ask them |
| We recommend Shadow only for it: no bad price that we could find on its feed in 13 months | Study `reserves[].periods.*.policies.*.recorded_rounds.bad_prints_caught` and text. The search for bad prices is a hand check, partly outside the JSON | Recompute the study |
| Its own check accepts one XLM step of up to 60% | Study `reserves[0].adapter_max_dev_pct` | "Check a pool" page, or read the settings of the pool's oracle on mainnet |
| The chosen XLM rule: 0 false alarms in the later 303 days with a required second price, 4 without | Study, XLM `periods.later.policies`: `frozen_750_reference_required` and `frozen_750`, `recorded_rounds.false_alarms`. Made after seeing the data | Recompute the study |
| For EURC the second price caused a false alarm | Study, EURC `periods.later.policies.frozen_750_reference_required` | Recompute the study |
| We watch the pool on mainnet without permission: 68 live and 2,015 backfilled rounds at the round of 24 Dec 2026, 01:10 UTC, no would-be freeze in either | `eval/live-shadow-fixed-v2.1.jsonl`; policies in `crates/watcher/policies/fixed-v2.1.json` | `cargo run --locked --release -p firebreak-watcher -- summary` from the repo root. The log grows, so the counts do too |
| The watch sends nothing and needs no key | `crates/watcher/src/pool.rs`; "Watching a real pool in shadow mode" in `docs/handoff/bot.md` | Read; run `shadow-pool` |
| Most of the pool is one position: one account holds 99.7% of the XLM and owes 99.6% of the USDC debt, and one contract lent 93.1% of the USDC, on 23 Dec 2026 | The pool's positions on mainnet; the two addresses are in `packages/web/src/lib/holders.ts` | Open the [check page](https://firebreak-stellar.vercel.app/#/check/CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO), or call `get_positions` for both and `get_reserve` on the pool. Shares change |
| We suggest level 4 for it if it is ever switched on, because it is the stricter choice: whoever brings the backstop's queue to 75% can lift level 2, and can't lift level 4 | "Level 2 or level 4" in `docs/handoff/contracts.md`; Blend's `pool/src/pool/status.rs`, where `update_status` refuses at status 4 | Read both; guardian test `a_freeze_the_backstop_lifted_comes_back_at_level_4` |
| Level 4 also stops new deposits and added collateral | "Level 2 or level 4" in `docs/handoff/contracts.md` | `cargo test --locked -p firebreak-guardian` |
| A freeze doesn't stop liquidations at a bad price, or withdrawals | Blend's `pool/src/pool/pool.rs`, `require_action_allowed`: it blocks borrowing and cancelling a liquidation above status 1, supplying above status 3, and nothing else | Read the source at github.com/blend-capital/blend-contracts-v2 |
| Alerts to Discord, Telegram or a webhook, without the owners. They warn only. Delivery to a real Discord or Telegram is not tested yet | `crates/watcher/src/alerts.rs`, `docs/ALERTS.md` | `cargo run --locked --release -p firebreak-watcher -- shadow-pool --test-alert` with your own address |
| `/api/verdict` judges each asset by the frozen rule. It warns only | `packages/web/src/api/verdict.ts` | `curl "https://firebreak-stellar.vercel.app/api/verdict"` |
| 13 claims can be rechecked in the visitor's browser: 13 passed, 0 failed on 24 Dec 2026 | `packages/web/src/lib/proof.ts` | Open https://firebreak-stellar.vercel.app/#/proof and press the button |
| The "Check a pool" page reads any Blend v2 pool from mainnet, with no wallet | `packages/web/src/pages/Check.tsx`, `packages/census/src/pool.ts` (`checkPool`) | Open https://firebreak-stellar.vercel.app/#/check |

## Where Blend's pools stand

Mainnet census of 24 Dec 2026, read on 23 Dec at 19:14 to 19:15 UTC, ledgers 66152365 to 66152378. The `.md` next to the JSON is the same read as tables. To test the census code offline after the install: `cd packages/census && npm ci && npm test`. To read mainnet again: `npm run census -- --out snapshots` in the same folder. A new read gives today's values, which can differ.

| Claim | Source | How to check |
|---|---|---|
| Six opened pools, with status and share of backstop queued: FixedV2 5.22%, FixedV2.1 5.98%, YieldBloxV2 42.40%, Orbit 75.21%, Forex 94.98%, Etherfuse 53.28% | Census `pools[].status`, `status_name`, `backstop_q4w_pct` | Rerun the census |
| Supplied and borrowed for each of the six; for Forex only XLM is priced | Census `pools[].money` (`supplied_usd`, `borrowed_usd`, `not_priced`) | Rerun the census |
| What Blend would accept from each admin now; only Frozen for Orbit and Forex | Census `pools[].status_allowed_now` | `npm test`, or rerun the census |
| Blend's status rules: an admin can set Active only with the backstop minimum met and under 50% queued, On-Ice only under 75%, Frozen always | Blend's [pool/src/pool/status.rs](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/status.rs), `execute_set_pool_status`; applied in `packages/census/src/census.ts` | Read both; `npm test` |
| On-Ice stops new borrows, Frozen also stops new supply, withdraw and repay work in both | "Level 2 or level 4" in `docs/handoff/contracts.md`; guardian tests `level_2_stops_borrow_and_flash_loan_but_not_withdraw_or_repay`, `level_4_still_lets_users_out` | `make test-contracts` |
| Blend would refuse Active for five of the six | Census `status_allowed_now` has no Active for them; `backstop_data.threshold_met` is false | Rerun the census |
| The old v2 backstop's LP token holds 11.5 BLND and 0.019 USDC | Census `backstops[0].lp` (11.5094043 and 0.0186944) | Rerun the census |
| FixedV2 can't install: no signer weight above 0, so nobody can sign | Census `pools[]` FixedV2 `account.signers`, `account.locked`, `can_install` | Look up the admin account on Horizon |
| YieldBloxV2 can install through a governor vote of about 168 h | Census `pools[]` YieldBloxV2 `governor` (34,560 + 51,840 + 34,560 = 120,960 ledgers at about 5 s) | Read the governor's settings on mainnet |
| Orbit, Forex and Etherfuse can install: their admin accounts have enough signer weight. This does not show anyone still holds the keys | Census `account.signers`, `account.thresholds`, `account.can_sign` | Look up the admin accounts on Horizon |
| Five more pools: four never opened (status 6, Setup), one on ice with a contract admin we did not analyse | Census `pools[]` after the first six; `can_install` is `unclear` for the last one | Rerun the census |
| The list may be incomplete | Census `list_complete` is false; the reasons are under Notes in the `.md` | Read |
| A new pool can have the guardian as its admin while still in setup | test `a_pool_in_setup_is_left_alone` deploys one that way | `make test-contracts` |
| Firebreak never lifts a freeze it did not set | `policy_restore` in `contracts/firebreak-guardian/src/lib.rs` changes nothing without a hold of its own; tests `a_false_trip_cannot_lift_a_freeze_the_dao_kept`, `an_engine_that_returns_cannot_lift_its_old_freeze`, `restore_returns_to_the_previous_state` | `make test-contracts` |

## How it compares

The quotes were checked against the live pages on 22 Dec 2026. Price Guard was read on 24 Dec 2026 at commit `c348a4e`. Two later commits, up to `99f2b27`, change its site and docs and no contract. We did not run it.

| Claim | Source | How to check |
|---|---|---|
| Hatch gets single depositors out of a pool and needs no owner | Its [README](https://github.com/HarK-github/hatch), read on 24 Dec 2026 | Read; we did not run it |
| RWA Guard freezes a Blend pool when an asset's issuer freezes or claws it back | Its [README](https://github.com/Khalid-000-ME/RWA-Guard), read on 24 Dec 2026 | Read; we did not run it |
| Since 22 Dec 2026 Reflector's node software limits a published price to a 10% step per 5-minute round | [Commit cb138a3](https://github.com/reflector-network/reflector-node/commit/cb138a3), `docs/how-it-works.md` | Read |
| Two prices on the Stellar-DEX feed moved by exactly 10% on 22 Dec 2026, at 10:55 and 11:15 UTC. Not seen on the feed Fixed v2.1 reads | [`d0129015`](https://stellar.expert/explorer/public/tx/d0129015e20c13b17c403439749febc0c4be7182e8a613a2c33a2641ef6e13b6), [`36d59cee`](https://stellar.expert/explorer/public/tx/36d59cee6c4af169327e44a0d7c624d0c769837ff4d9b5cdb2f9e62673f87a6c); `eval/live-shadow.jsonl`, asset `CB226ZOE…`, those rounds and the ones before | Compared the prices in the log |
| Price Guard's Pool Breaker works on existing Blend pools, anyone can trip it, and it compares the price the pool uses with a separate guard | Its [README](https://github.com/Plutoski/price-guard/blob/c348a4e/README.md), "A breaker for pools that already exist"; `contracts/pool-breaker/src/lib.rs` | Read |
| It needs at least two price sources | Same README, "Settings that would defeat the guard are rejected" | Read |
| It reads three live oracle networks on testnet, and shows the February loans on three pools with links | Same README, status note and replay table | Open the links |
| It can't be installed at Fixed v2.1 | It has to become the pool's admin (`accept_admin` after `propose_admin`), and Fixed v2.1's admin contract has no `propose_admin` | Read its `accept_admin`; census FixedV2.1 `contract.code.functions` |
| While it is installed the owner can't change reserves without taking the role back | Same README, "Its limits" | Read |
| Firebreak's owners keep Blend's other admin functions while it is the pool's admin | guardian test `every_dao_wrapper_reaches_the_pool_and_needs_only_the_dao` | `make test-contracts` |
| Stellar Oracle Shield by Sun Zu Lab was awarded $120,000 in SCF #43; "an independent, real-time oracle quality monitoring and market health assessment platform" | https://communityfund.stellar.org/project/stellar-oracle-shield-by-sun-zu-lab-vh0 | Open the page and search for the quote |
| "an oracle risk monitoring and circuit-breaker infrastructure layer"; "protocols can query before accepting oracle-dependent transactions"; "returning a status such as healthy, degraded, or unsafe" | https://communityfund.stellar.org/submissions/recQ4g4OKMNXnHQX4 | Open the page and search for the quotes |
| We found no public code for Oracle Shield and have not tested the two together | Neither page above links a repository. This is what we found, not proof that none exists | Search for one |
| "circuit breakers that pause sensitive functions when something looks wrong"; "For circuit breakers and emergency pauses: build them, test them, and know who can pull the lever."; "Clearly scoped emergency powers."; "Emergency actions—pausing, freezing, halting—should be narrowly defined and limited to what's needed to stop an incident" | https://stellar.org/blog/ecosystem/stellar-defi-security-standards-and-best-practices | Open the page and search for the quotes |
| Firebreak acts through the admin role the pool already has, or the contract that holds it, so the pool's code does not change | `contracts/firebreak-guardian/src/lib.rs` (`accept_pool_admin`, `accept_status_admin`); tests run on the unmodified `vendor/blend-v2/pool.wasm` | `make test-contracts` |
| The engine can set only status 2 or 4 and has no generic call | `lane_allows` in `contracts/firebreak-core/src/lib.rs`; guardian tests `hostile_engine_cannot_set_any_other_status`, `hostile_engine_cannot_touch_funds_factors_or_admin` | `make test-contracts` |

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
| The 44 do not include oUSD (Orbit) or USDx, EURx and GBPx (Forex) | `eval/results.json` `assets`, against `pools[].reserves` in `packages/census/snapshots/census-2026-12-24.json` | Search `eval/results.json` for the four names and for their asset IDs |
| Blend's previous-round check refused the first round of all four bad prints and had no false alarms | `eval/results.json`, `eval/README.md` "Compared with Blend's previous-round rule" | `make eval` |
| Generated attack matrix, misses included | `eval/results.json` `attacks` | `make eval` |
| Replay response-time table ($10.87M / $10.86M / $9.86M / nothing) | `eval/replay-yieldblox.json` `response_times` | `make replay` |
| What the replay takes as real, reconstructed and assumed | `eval/replay-yieldblox.json` `notes` | Read |
| Reference experiment, made after seeing the holdout | `eval/results-with-reference.json` | `cargo run --release -p firebreak-backfill --bin evaluate_reference` |
| The bot replays the incident feed offline | `crates/watcher` | `make demo` |
| Live shadow run on mainnet feeds | `eval/live-shadow.jsonl` | Read; lines with `"backfilled": false` are live |
| Etherfuse's pool reads Reflector's exchange feed for XLM and USDC and an issuer-run feed for CETES, USTRY and TESOURO, not the Stellar-DEX feed | `eval/etherfuse-example.md`, section "The pool"; `eval/etherfuse-example.json` `pool` and `feeds_the_pool_reads[].file` | Call `get_config` on the pool, then read its oracle's sources on mainnet |
| Etherfuse example, holdout on those feeds: 1 freeze (a TESOURO false alarm, 7.33 h), 0 bad prints caught because none occurred, 0 freezes that need the DAO | `eval/etherfuse-example.json` `feeds_the_pool_reads[].results.holdout.policy` | `cargo run --locked --release -p firebreak-backfill --bin etherfuse_example` and compare with the file |
| In that example, XLM without the required reference: 4 false alarms, 29.08 h; with it: 0 | Same file, `same_policy_without_the_reference` for XLM | Same command |
| The example missed a TESOURO price that stayed up to 12.2% too high for 20 rounds on 26 Oct 2026 | `eval/etherfuse-example.md`, "The TESOURO false alarm"; the rounds are in `crates/backfill/data/etherfuse-issuer-feed.csv.gz` | Read the rounds of 26 Oct in that file against the Stellar-DEX rounds in `holdout.csv.gz` |

## Against a prepared attacker

Testnet, 23 Dec 2026 (UTC), 20 counted rounds for each setup, on a trial deployment. The full write-up is `docs/RACE.md`.

| Claim | Source | How to check |
|---|---|---|
| Older bot, 1 trigger against 1 attack: the attacker won 10 of 20 | `eval/race.json`, rounds with `"pilot": false`, `results.today.winner` | `node scripts/race-report.ts` prints the table; it looks up every race transaction on Horizon, with `--february` also those of February's case |
| New bot, 1 trigger against 1 attack: the attacker won 16 of 20. With the row above, 26 of 40 | Same, `results.fast1.winner` | Same command |
| New bot, 4 triggers against 1 attack: the attacker won 3 of 20 | Same, `results.fast4.winner` | Same command |
| New bot, 4 triggers against 4 attacks: the attacker won 13 of 20 | Same, `results.duel4.winner` | Same command |
| All 340 attacks and triggers landed in the first ledger after the price | Same, `ledger` of each transaction against `price.ledger` | Same command |
| 20 rounds for each setup, no void round, four pilot rounds not counted | Same file, `pilot` and `void` | Same command |
| The rules were written before the first counted round | "Rules" in `docs/RACE.md`. This is our word: no commit from before the rounds proves it | Read |
| Inside a ledger the order is shuffled, and a higher fee doesn't put anyone first | `docs/RACE.md`, "Why nobody can be sure to be first", with the lines in stellar-core | `node scripts/apply-order.ts testnet <first ledger> <count>` recomputes the order of real ledgers |
| February's case, with a price check in front: Firebreak stopped the loan in 20 of 20 rounds, and a pool with only the check paid in 20 of 20. The trigger landed 45 to 60 s before the second bad round. Our rounds were 60 s apart, February's 300 s | `eval/race.json` `february`, rounds with `"pilot": false`, `winner` | Same command as the first row |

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
| Each incident stores a hash of the exact prices and settings the contract used, and anyone can rebuild it. It proves what the contract read, not that the feed was right | `evidence_hash`, layout and example under "Evidence hash" in `docs/handoff/contracts.md`; tests `the_worked_example_of_the_evidence_hash`, `the_evidence_hash_can_be_rebuilt_from_public_data` | `make test-contracts` |
| No upgrade function | `contracts/*/src/lib.rs` | `grep -rn update_current_contract_wasm contracts/` returns nothing |
| Tests run against the real Blend pool WASM | `vendor/blend-v2/pool.wasm`, imported in `contracts/firebreak-guardian/src/lib.rs`; header of `contracts/firebreak-guardian/src/test.rs` | `make test-contracts` |
| Review fixes (see SECURITY.md) | `contracts/firebreak-policy/src/test.rs`, `contracts/firebreak-guardian/src/test.rs` | `make test-contracts` |
| We put 54 mistakes into the contracts by hand, one at a time, and a test catches each one. 12 of them got past the tests we had at first, so we added tests. This is not a coverage figure | `docs/MUTANTS.md`, with every change; raw results in `scripts/mutants/results.jsonl` | `node scripts/mutants/run.ts` |
| At most 8 policies per pool fit in one transaction | `MAX_POLICIES` in `contracts/firebreak-policy/src/lib.rs`; test `the_costliest_calls_fit_in_a_transaction`; figures in `docs/handoff/contracts.md` | Build the WASMs, then `FIREBREAK_WASM_DIR=<dir> cargo test -p firebreak-policy` |
| Reproducible build | `rust-toolchain.toml` (1.100.1), stellar-cli 30.0.1 | `stellar contract build --locked --package <name> --out-dir <dir>`, compare with `deployments/testnet.json` `wasm_sha256` |

## Testnet

| Claim | Source | How to check |
|---|---|---|
| Contract IDs, WASM hashes, deploy and setup transactions | `deployments/testnet.json` `contracts`, `transactions` | `make verify` |
| The scenario: Shadow records, Active freezes (Admin_On_Ice), the 50,000 tUSDC borrow fails with Blend error 1206, withdraw and repay work, outsider can't unfreeze through the guardian, recovery by an outsider after 6 normal rounds and a 360-ledger hold, borrow works again | `deployments/testnet.json` `scenario.steps` (`observed`, `pool_status`, `tx.error`) | `make verify` |
| The 50,000 tUSDC borrow simulated successfully before the freeze | step name in `scenario.steps`; the simulation itself sends no transaction, so only the failed borrow is on chain | Rerun `bash scripts/scenario-testnet.sh story` |
| 776 checks, 0 failed, 1 recorded but not checked, on 24 Dec 2026 (UTC) | last line of `scripts/verify.sh` in that run. `node scripts/verify-tamper.ts` changes the record in 18 ways and checks that each is caught | `make verify`; the count changes if records are added |
| Bot response: 5 s (1 ledger) in all five runs of 23 Dec 2026 (UTC). In the 22 Dec run the first of five took 40 s, the others 5 s | `deployments/testnet.json` `scenario.bot`; the earlier runs under `deployments/archive/`. The bot in these runs was built before the fixes of commit 7ff0a7e and the rent fix | `bash scripts/verify.sh`, then compare the ledgers of each price and trigger |
| The Fixed v2.1 route ran on testnet with the mainnet admin contract's code and a real 4-of-7 multisig: three signatures refused, four accepted, a stop, a recovery, an override and control taken back | `deployments/testnet.json` `status_admin`; links in the README's Proof section | `bash scripts/verify.sh`; `node scripts/proof-table.ts --check` |
| Fixed v2.1's owner multisig set the pool's status through that admin contract on 4 and 10 Nov 2026, four signatures each | Mainnet transactions `64c0d59f…` and `5dd36233…`, linked in the README | Open both on an explorer: operation `set_status`, argument 0, four signatures |
| A Blend v2 pool's price source can't be changed after creation | Blend's `pool/src/pool/config.rs`: only `execute_initialize` sets `oracle`; `execute_update_pool` doesn't | Read the source at github.com/blend-capital/blend-contracts-v2 |
| In the 40 s run of 22 Dec the bot's first check was already tripped, so it reported no time itself | `deployments/archive/2026-12-23T20-17-29-925Z/testnet.json`, `scenario.bot[0].bot_reported_seconds` is null | Read |
| Sandbox: a friendbot wallet stages prices, supplies, triggers the freeze, the borrow is refused with 1206, recovery and a borrow work | `deployments/testnet.json` `sandbox.walkthrough`; call table in `docs/handoff/chain-tools.md` | `make verify`; or run the calls yourself with any friendbot wallet |
| Sandbox: the 5,000 sUSD borrow would go through at the bad price | simulation only, not a transaction; printed by `bash scripts/scenario-testnet.sh sandbox` | Simulate the borrow yourself after `feed.stage(true)` |
| Sandbox recovery hold is 3 ledgers, not 360 | `deployments/testnet.json` `sandbox.policy.min_hold_ledgers` | Read the policy on chain |
| Sandbox state is shared between visitors | one pool and one feed in `sandbox.contracts`; `stage` rewrites the whole history | Read `docs/handoff/chain-tools.md` |
| Test prices go stale for Blend after 24 h (error 1210); `bash scripts/scenario-testnet.sh price` refreshes every test feed, then simulates one loan per pool. A GitHub job does it every 8 hours | `docs/handoff/chain-tools.md` "Facts to quote"; `scripts/scenario-testnet.sh` | Borrow on the main pool a day after the last price write |
| The bot calls `trigger` on every new ledger, refreezes a pool that left an open incident's freeze, calls `recover` only when `trigger` is refused, and reports DaoOnly once | `crates/watcher/src/bot.rs`; tests `freezes_an_escaped_pool_again_at_a_normal_price`, `says_dao_only_once_and_stops_asking`, `triggers_once_then_recovers_once` | `cargo test -p firebreak-watcher` |
| What the RPC returned for each transaction | `deployments/evidence/<hash>.json` | `bash scripts/verify.sh --offline` |
| The pool runs the mainnet Blend v2 pool WASM in our own Blend deployment | `deployments/testnet.json` `contracts.pool.note`, `wasm_sha256` | Compare with the hash of the mainnet pool WASM |
| The price feed is a test feed we write by hand | `deployments/testnet.json` `contracts.test_feed.note` | Read |
| The DAO is a plain account | `deployments/testnet.json` `accounts.dao`, `contracts.guardian.note` | Look up the account on testnet |
