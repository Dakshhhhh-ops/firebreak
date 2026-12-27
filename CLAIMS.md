# Claims and how to check them

Every public claim, where it comes from, and how to check it. "Offline" means no network and no keys.

`node scripts/proof-table.ts --check` works out every number in `README.md`, `JUDGE.md` and `docs/WHO-NEEDS-IT.md` again from the files named here. It fails if one differs, or if a link between our pages leads nowhere. No count on those pages holds the same thing twice. CI runs it on every push. The same script writes the README's picture and its table. The numbers that come from outside pages, or from a stopwatch, are marked in it as checked by hand.

## The price door

A separate, optional contract, explained in `docs/DOOR.md`. By itself it fits new pools, and pools whose admin has every right. [Pools whose owners can only set the status](#the-price-door-on-a-pool-whose-owners-can-only-set-the-status) come after this table. A pool can have the door or the emergency stop, not both. Nobody outside has audited it, and no mainnet pool uses it. "Door tests" means `cargo test --locked -p firebreak-door`, offline, on Blend's pool code from mainnet and with prices we write by hand. "Record" means `deployments/testnet-door.json`, and `docs/PROOF.md` links every step of it.

| Claim | Source | How to check |
|---|---|---|
| In a pool with the door, Blend refuses every new loan, and every withdrawal of collateral by somebody who stays in debt, unless the door checked the prices in the same transaction. A request that ends without debt works at any price, and so does one that only brings something in: deposits, more collateral, repayments, the end of one's own liquidation | `forward` and `judge` in `contracts/firebreak-door/src/lib.rs`; tests `at_the_maximum_debt_cannot_grow_and_collateral_cannot_leave`, `a_bad_price_is_refused_and_recorded`, `a_request_that_ends_without_debt_is_never_refused`, `what_only_brings_something_passes_as_without_the_door` | Door tests |
| The same attack on two equal pools on 27 December 2026, 20:43 to 20:49 UTC, at 1/1000 of February's amounts, with no bot and no stop. The pool without the door paid $14, $1,000 and $9,857, together $10,871. From the pool with it the attacker got $0, through the door and straight at the pool. Both paid an honest loan of $10 at the normal price | Record, `story.steps` and `story.setup` | `bash scripts/verify.sh`. Or attack both pools yourself in about 75 seconds: `bash scripts/try-door.sh` |
| "Refused" there is a transaction that went through: the door answered `Refused: Abnormal`, and no money moved. Straight at the pool the same loans failed with Blend's error 1224 | Record, `answer` and `tx.ok` of each step | Open the transactions |
| **The door can lose.** When both of its price sources said the same false price, it paid $9,857 against collateral worth $162 (153 XLM at $1.057). Its limit per hour then refused the same loan to the attacker's next wallet | Record, the steps "A LOSS" and "The same loan once more", `collateral` and `prices` | Open the transactions |
| Holding a false price for two and a half hours doesn't help, as long as a second source is right. The rule on one feed's history alone calls it normal after 50 minutes. On testnet all 20 rounds of one source were false, and the door still refused | Tests `a_bad_price_held_for_hours_never_passes`, `the_engines_rule_alone_would_let_the_patient_attacker_through`, `without_a_second_source_nothing_passes`; Record, the step after "The bad price stays" | Door tests |
| If both sources are wrong, a limit per asset and hour is left that looks at no price. It counts new debt, and collateral that people withdraw while they stay in debt, unless in step with repaid debt. In our test both prices climb by 78% in eight hours. With a limit of 100 USDC an hour the pool lent 495 USDC, without one 1,197. It is a limit per hour, not "no loss" | `count` and `counted` in the same file; tests `a_slow_climb_that_fools_both_sources_meets_the_ceiling`, `any_sixty_minutes_stay_under_the_ceiling`, `after_any_call_the_door_is_closed` (random calls) | `cargo test --locked -p firebreak-door slow_climb -- --nocapture` prints both amounts |
| Anybody with collateral can use that limit up and block new loans for one to two hours, for little more than fees. A higher limit ends it at once | "Using it up on purpose" in `docs/DOOR.md`; test `a_blocker_pays_almost_nothing_and_the_owner_can_end_it` | Door tests |
| We attacked the door ourselves, and four things worked against earlier versions: a debt taken over from a liquidation didn't count against the limit, `install` accepted a role that had been offered to the wrong address, our own steps for changing doors let collateral out at a wrong price, and one wrong price source could keep a borrower from ending a liquidation, except by paying back everything, until the collateral was gone for nothing. All four are fixed, each with a test | `docs/DOOR-ATTACKS.md`; tests `a_debt_taken_over_counts_like_a_loan`, `install_fails_if_the_role_was_offered_to_the_owner`, `between_two_doors_the_pool_stays_closed`, `one_wrong_source_keeps_nobody_from_ending_a_liquidation` | Door tests |
| On version 1 of the door, 118,800 systematic calls (every kind of request, alone and in every pair, at a price far too high or too low): nobody who still owed something got a loan or collateral. The run made the same calls twice, on the native code and on the built files, so they count once | [GitHub's run of 27 December 2026](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52144459067), `docs/DOOR-ATTACKS.md`; tests `nobody_in_debt_gets_anything_while_a_price_is_too_high`, `..._too_low` | Add up the lines "cases, calls" in the log of that run, or start `door-long-runs.yml` again |
| On version 1 of the door, 874,770 random calls by five people who set both prices: no loss was larger than the ceiling counted. A loss is debt that nobody's collateral covers. What a liquidation takes from the person it is aimed at is left out, because that is Blend's own rule. 547,396 calls ran on the native code and 327,374 on the built files, from different seeds, so no case counts twice. The test finds a hole we once had in half a minute | The same run; test `no_call_opens_more_debt_than_the_ceiling_counted` | The same |
| The owner takes the pool back in one call that asks no price, no feed and no engine | `give_back`; tests `give_back_returns_everything_in_one_call`, `give_back_needs_nothing_but_the_owner`; Record, the step "The owner takes the pool back with one call" | `cargo test --locked -p firebreak-door owner` |
| The door doesn't see liquidations. Most liquidators wouldn't need it either: of 26 liquidation fills on three mainnet pools in ten days, 24 paid the debt back at once | "When a price really crashes" and "Limits" in `docs/DOOR.md`; `eval/real-loans/liquidations.csv`, column `debt_kept` | Read the file, each row has its transaction |
| Somebody whose loan is being liquidated can end that at any price with more collateral or a smaller debt, as at every Blend pool, if the pool then finds the loan covered. The request goes through the door. A loan or withdrawal anywhere in it is still judged | "Limits" in `docs/DOOR.md`; tests `a_liquidation_ends_at_any_price_as_without_the_door`, `one_loan_or_withdrawal_anywhere_in_a_list_is_judged` | `cargo test --locked -p firebreak-door` |
| **At a false high price a borrower can end a liquidation that was right,** as at every Blend pool. It buys no loan, and anybody can start the liquidation again | "Limits" in `docs/DOOR.md`; test `a_false_high_price_ends_a_right_liquidation` | Door tests |
| By itself it needs the pool's full admin role. Fixed v2.1 can't install it that way, and we found no large open pool that could | Fixed v2.1's admin contract has no `propose_admin` (census, `contract.code.functions`). The other pools: `now` in `packages/census/demand/demand-2026-12-27.json` | Rerun the census |
| Our small script that borrows with Blend's own toolkit (4.0.0) needs two changed lines and one new answer to borrow through the door. A successful transaction can mean that nothing was lent | `examples/borrow-through-the-door.ts`; transactions under "For an app" in `docs/DOOR.md`; test `door-interface.test.ts` compares what both contracts take | `cd examples && npm ci && node borrow-through-the-door.ts`, about 90 s, no key |
| Blend's own web app needs 120 lines in 5 files to borrow through the door, 92 of them code, and 8 lines go. A changed copy ran against version 2 of the door on the test network on 27 December 2026, 21:33 to 21:38 UTC: an honest loan was paid, one at a false price was refused with the reason, 20 of 20 steps passed. A program played the user, with a stand-in for the wallet. Real wallets, phones and the auction form are not tried. Nobody at Blend asked for it or has reviewed it | [`lock.patch`](examples/blend-ui/lock.patch) for blend-ui at `eea41c0`, [`run.json`](examples/blend-ui/run.json) with the transactions, [how it was done](examples/blend-ui/README.md) | [GitHub's run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52173912711). `git apply --numstat examples/blend-ui/lock.patch` counts the lines |
| One request in a pool with three assets, each judged on two sources, took 27.2 million of 400 million instructions and 61 of 400 ledger entries | "What it costs" in `docs/DOOR.md`; test `the_whole_transaction_fits_with_room_to_spare` fails above three quarters of a limit | Build the WASMs, then `FIREBREAK_WASM_DIR=<dir> cargo test -p firebreak-door` |
| Anyone can open a new Blend pool with the door on the test network with one command and no key of ours: 36 transactions, about 4 minutes, 0.9 test XLM | `scripts/new-pool.ts`; the transactions of one run under "Open a pool with the door" in `docs/DOOR.md`; test `new-pool.test.ts` | `npm ci --prefix packages/sdk && node scripts/new-pool.ts` |
| For the main network the same script lists 18 calls and sends nothing. We have not opened a pool there. A new pool needs 474 shares of insurance, about $3,200 on 27 December 2026 | `ownerCalls` in `scripts/new-pool.ts`; `backstops[1].lp` in `packages/census/snapshots/census-2026-12-27.json`; Blend's `pool/src/pool/status.rs`; test `the example puts in enough insurance` | `node scripts/new-pool.ts --plan`, and `npm test` in `packages/sdk` |

What its limit per hour would have cost honest people is under [Real loans](#real-loans).

## The price door on a pool whose owners can only set the status

A second contract, `contracts/firebreak-switch`, goes between the door and such a pool. "Switch record" means `deployments/testnet-switch.json`, and "Switch tests" means `cargo test --locked -p firebreak-switch`, offline, on Blend's pool code and the status admin's code from the main network.

| Claim | Source | How to check |
|---|---|---|
| On a test pool of our own, built like Fixed v2.1 and with 4 of 7 signatures, the same loan of 1,000.2 test dollars at the same false price was paid before the switch came. After that the pool refused it, and so did the door. Recorded on 27 December 2026, 20:55 to 21:01 UTC, with prices we wrote | Switch record, `story.steps`: [paid](https://stellar.expert/explorer/testnet/tx/504af984c75031c4c14d72e39d3a8293efce2c29a3cf12e5ea8511d9bf8e768c), [refused by the pool](https://stellar.expert/explorer/testnet/tx/1791bd7f0f501c130f033a604614318c6ecae0327e7e8f34f36abd0f292774de), [refused by the door](https://stellar.expert/explorer/testnet/tx/03cdf0c67a6f34cfdddb93de13750b14bc2ea6565b3112a83545dc2df2017781). `owners` has the seven signers | `bash scripts/verify.sh`, or open the transactions |
| The owners went in with two calls and came out with one. A policy and a rule for each asset come before that, so a pool with three assets takes 8 calls | Switch record, the steps "The owners sign"; "In and out" in `docs/DOOR.md` | The same |
| **There people in debt can still take collateral out at a false price,** straight at the pool and through the door. On our test pool somebody who owed 100 test dollars took [75 of 153 XLM](https://stellar.expert/explorer/testnet/tx/22afc3a18155221133a864e61d705b907412e2a27cdd862a523af6aab3554588) and then [75 more](https://stellar.expert/explorer/testnet/tx/adc6e9495451fd9c0452a5be289e3393a8677dce6e93d62dcf2b9b4ae55bf7e5), and 96.83 of the debt had no cover left | Switch record, the step "A LOSS" and the one after it; test `collateral_still_leaves_at_a_false_price` | Switch tests |
| **The limit per hour is no limit for that loss.** It only slows down how the debt grows before. In our test two people borrow up to the limit in two separate hours, and more than one hour's limit is lost | Test `the_ceiling_limits_debt_by_the_hour_not_in_total` in `contracts/firebreak-switch/src/test/limits.rs` | Switch tests |
| Nobody at Fixed v2.1 or BLNT Fixed has agreed to it or asked for it. It has run on the test network only, and nobody outside has audited it | Nothing to link. If that changes, this row does | |

## February and today

| Claim | Source | How to check |
|---|---|---|
| The second price source in our recorded attack is our own | Record, `contracts.feed_b.note` | Read |
| Our limit is 7.5% from the median of the last prices | `eval/thresholds.json`, `max_dev_bps` | Read |

## The attack log

A program on GitHub's machines attacks two of our own test pools about every five minutes, until 12 January 2027, 20:00 UTC. They are equal except for the door. The rules are in `docs/ATTACK-LOG.md`. "Count" means `summary.json` on the branch [`attack-log`](https://github.com/Dakshhhhh-ops/firebreak/tree/attack-log), renewed about every 10 minutes. We quote no result here, because it would be old at once.

| Claim | Source | How to check |
|---|---|---|
| How many attacks each pool paid, and how many honest loans went through the door | Count, `ways` and `honest`. Each round is a line on the branch, with every transaction | `npm ci --prefix packages/sdk && node scripts/attack-log.ts count` counts every line again |
| No round is left out. Disturbed and unfinished rounds are counted and listed with their reason, and so are attacks that never met the false price | Count, `disturbed_rounds`, `unfinished`, `not_landed`; `scripts/attack-log.ts` | Test `a disturbed round stays in, so it can not hide a payout by the door`: `npm test` in `packages/sdk` |
| Whether an attack was paid is read from what the wallet holds on the ledger before and after, not from the answer | `Try.paid` and `tally` in `scripts/door-lib.ts` | Test `a payout counts, whatever its answer says and even if its transaction got lost`, same command |
| The lines match the ledger: sender, contract, moment, answer and moved tokens of every attack and normal loan. No payment by the pool with the door is missing from the log | The public test network, which keeps the last 7 days; `check` in `scripts/attack-log.ts` | `node scripts/attack-log.ts check` for the last three rounds, `check 20` for twenty |
| The rules were public before the first counted round | The log can only run from a commit that is on GitHub, and that commit holds the rules | Compare `git log -- docs/ATTACK-LOG.md` with `started_at` in the count |
| The job holds no key and no secret of ours. Every wallet is new | `.github/workflows/attack-log.yml`, `scripts/attack-job.sh` | Read |
| Not attacked, because we know they get through or the door doesn't cover them: liquidations, both sources wrong at once, a slow climb | "What it does not show" in `docs/ATTACK-LOG.md` | Read |

## Fixed v2.1

"Census" means `packages/census/snapshots/census-2026-12-27.json`, and "study" means `eval/fixed-v2.1-example.json` with its text in `eval/fixed-v2.1-example.md`. To recompute the study offline: `cargo run --locked --release -p firebreak-backfill --bin fixed_example`, then compare the output with the file.

| Claim | Source | How to check |
|---|---|---|
| It is the largest opened pool we found: $108,251,347 supplied, $23,912,416 borrowed at ledger 66218637, 27 Dec 2026 15:17 UTC. In the README $108.25M and $23.91M, with the time the whole read ended, 15:20 UTC. On 23 Dec it was $94,167,672 and $12,501,945 (`census-2026-12-24.json`) | Census `pools[].money` | Rerun the census, or open the "Check a pool" page. Amounts change |
| It is the only one of Blend's own six with borrowing on. Among the forks of Blend we found one more, BLNT V3's Fixed | Census `pools[].status`: it is 0, the others are 3, 4 or 5 | Rerun the census |
| It could install the emergency stop with 4 of 7 signatures | Census FixedV2.1 `install_route` (`status-admin-ownership`), `contract.owner`, `contract.owner_control.account` (seven signers of weight 1, medium threshold 4) | Look up the owner `GBCAS7XI...HX2ZSS4` on Horizon |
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
| 1,427 made-up XLM attacks: in 1,267 a harmful price got past the pool's own check, and our rule was a full round ahead in 907, level in 240, too late or silent in 120 | Study text, "Generated attacks". These are shapes we drew, not probabilities | Recompute the study |
| For EURC the second price caused a false alarm | Study, EURC `periods.later.policies.frozen_750_reference_required` | Recompute the study |
| We watch the pool on mainnet without permission. Of the 3,105 rounds until 27 December 2026, 14:20 UTC, we saw 93 live and read 3,012 back later. No would-be freeze in either | `eval/live-shadow-fixed-v2.1.jsonl`; policies in `crates/watcher/policies/fixed-v2.1.json` | `cargo run --locked --release -p firebreak-watcher -- summary` from the repo root. The log grows, so the counts do too |
| The watch sends nothing and needs no key | `crates/watcher/src/pool.rs`; "Watching a real pool in shadow mode" in `docs/handoff/bot.md` | Read; run `shadow-pool` |
| Most of the pool is one position: one account holds 99.7% of the XLM and owes 99.8% of the USDC debt, and one contract lent 46.8% of the USDC, on 27 Dec 2026 at ledger 66218471. On 23 Dec that contract had lent 93.1% | The pool's positions on mainnet; the two addresses are in `packages/web/src/lib/holders.ts` | Open the [check page](https://firebreak-stellar.vercel.app/#/check/CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO), or call `get_positions` for both and `get_reserve` on the pool. Shares change |
| We suggest level 4 for it if it is ever switched on, because it is the stricter choice: Blend's own rule can lift level 2 when most of those who insure the pool queue to leave, and can't lift level 4 | "Level 2 or level 4" in `docs/handoff/contracts.md`; Blend's `pool/src/pool/status.rs`, where `update_status` refuses at status 4 | Read both; guardian test `a_freeze_the_backstop_lifted_comes_back_at_level_4` |
| Level 4 also stops new deposits and added collateral | "Level 2 or level 4" in `docs/handoff/contracts.md` | `cargo test --locked -p firebreak-guardian` |
| A freeze doesn't stop liquidations at a bad price, or withdrawals | Blend's `pool/src/pool/pool.rs`, `require_action_allowed`: it blocks borrowing and cancelling a liquidation above status 1, supplying above status 3, and nothing else | Read the source at github.com/blend-capital/blend-contracts-v2 |
| Alerts to Discord, Telegram or a webhook, without the owners. They warn only. Delivery to a real Discord or Telegram is not tested yet | `crates/watcher/src/alerts.rs`, `docs/ALERTS.md` | `cargo run --locked --release -p firebreak-watcher -- shadow-pool --test-alert` with your own address |
| `/api/verdict` judges each asset by the frozen rule. It warns only | `packages/web/src/api/verdict.ts` | `curl "https://firebreak-stellar.vercel.app/api/verdict"` |
| 13 claims can be rechecked in the visitor's browser: 13 passed, 0 failed on 24 Dec 2026 | `packages/web/src/lib/proof.ts` | Open https://firebreak-stellar.vercel.app/#/proof and press the button |
| The "Check a pool" page reads any Blend v2 pool from mainnet, with no wallet | `packages/web/src/pages/Check.tsx`, `packages/census/src/pool.ts` (`checkPool`) | Open https://firebreak-stellar.vercel.app/#/check |

## Where Blend's pools stand

Mainnet census of 27 Dec 2026, read at 15:17 to 15:20 UTC, ledgers 66218633 to 66218675. The `.md` next to the JSON is the same read as tables. To test the census code offline after the install: `cd packages/census && npm ci && npm test`. To read mainnet again: `npm run census -- --out snapshots` in the same folder. A new read gives today's values, which can differ.

| Claim | Source | How to check |
|---|---|---|
| The status of the six opened pools of the census | Census `pools[].status`, `status_name` | Rerun the census |
| Supplied and borrowed for each of the six; for Forex only XLM is priced | Census `pools[].money` (`supplied_usd`, `borrowed_usd`, `not_priced`) | Rerun the census |
| What Blend would accept from each admin now; only Frozen for Orbit and Forex | Census `pools[].status_allowed_now` | `npm test`, or rerun the census |
| Blend's status rules: how much insurance a pool has, and how much of it queues to leave, limits which status an admin can set. Frozen always works | Blend's [pool/src/pool/status.rs](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/status.rs), `execute_set_pool_status`; applied in `packages/census/src/census.ts` | Read both; `npm test` |
| On-Ice stops new borrows, Frozen also stops new supply, withdraw and repay work in both | "Level 2 or level 4" in `docs/handoff/contracts.md`; guardian tests `level_2_stops_borrow_and_flash_loan_but_not_withdraw_or_repay`, `level_4_still_lets_users_out` | `make test-contracts` |
| Blend would refuse Active for five of the six | Census `status_allowed_now` has no Active for them; `backstop_data.threshold_met` is false | Rerun the census |
| FixedV2 can't install: no signer weight above 0, so nobody can sign | Census `pools[]` FixedV2 `account.signers`, `account.locked`, `can_install` | Look up the admin account on Horizon |
| YieldBloxV2 can install through a governor vote of about 168 h | Census `pools[]` YieldBloxV2 `governor` (34,560 + 51,840 + 34,560 = 120,960 ledgers at about 5 s) | Read the governor's settings on mainnet |
| Orbit, Forex and Etherfuse can install: their admin accounts have enough signer weight. This does not show anyone still holds the keys | Census `account.signers`, `account.thresholds`, `account.can_sign` | Look up the admin accounts on Horizon |
| Five more pools: four never opened (status 6, Setup), one on ice with a contract admin we did not analyse | Census `pools[]` after the first six; `can_install` is `unclear` for the last one | Rerun the census |
| The list may be incomplete | Census `list_complete` is false; the reasons are under Notes in the `.md` | Read |
| A new pool can have the guardian as its admin while still in setup | test `a_pool_in_setup_is_left_alone` deploys one that way | `make test-contracts` |
| Firebreak never lifts a freeze it did not set | `policy_restore` in `contracts/firebreak-guardian/src/lib.rs` changes nothing without a hold of its own; tests `a_false_trip_cannot_lift_a_freeze_the_dao_kept`, `an_engine_that_returns_cannot_lift_its_old_freeze`, `restore_returns_to_the_previous_state` | `make test-contracts` |

## Who else sees the need

Opened on 27 Dec 2026. None of them asked for Firebreak or endorses it.

| Claim | Source | How to check |
|---|---|---|
| "Per-reserve staleness, market-depth awareness, and borrow caps are exactly the controls that would have blunted YieldBlox." Written on 22 June 2026 by the author of Templar's proposal for Blend's next version, in the debate under Zenith's | [The comment](https://github.com/blend-capital/blend-contracts-v2/discussions/57#discussioncomment-17399018), part 6. [Templar's proposal](https://github.com/blend-capital/blend-contracts-v2/discussions/55) is by the same account | Search for the quote |
| Zenith's proposal comes "with better circuit breakers for pool operators". Zenith also published the code of the admin contract that Fixed v2.1 uses | [The comment](https://github.com/blend-capital/blend-contracts-v2/discussions/57#discussioncomment-17408836) of 23 June 2026 by the author of [Zenith's proposal](https://github.com/blend-capital/blend-contracts-v2/discussions/57); [pool-status-admin](https://github.com/zenith-protocols/pool-status-admin) and `vendor/README.md` | Search for the quote |
| The door has the first and the third of those limits in its own form: a price that is too old is refused, and what may leave per hour is capped for each asset. It doesn't look at how deep a market is | Tests `missing_stale_or_too_little_history_is_refused`, `any_sixty_minutes_stay_under_the_ceiling` | `cargo test --locked -p firebreak-door` |
| A script marked EMERGENCY was added to blend-utils on 22 December 2026. It builds the freeze (level 4 unless told otherwise) for the pool's signers to sign | [`set-status.sh`](https://github.com/ddombrowsky/blend-utils/blob/1017121fd9a570f76d6ec9a71556cd09ca9d0852/pool/pool-status/set-status.sh), its first lines. It doesn't show that anyone has used it | Read |
| "Pool status changes are the primary way that pools can respond to unforeseen risks." | Blend's [pool-management.md](https://github.com/blend-capital/docs-v2/blob/c6ed4348c8faf0b7b7bc41823a6d73f11cf6697e/pool-creators/pool-management.md) | Search for the quote |
| "define monitoring and incident procedures before enabling borrowing", and to test manipulated markets | BLNT's [POOL_DEPLOYMENT.md](https://github.com/BLNT-Protocol/blnt-contracts-v3/blob/e4d32d2b3b4aaaf8012198c0e606707742228c0a/docs/POOL_DEPLOYMENT.md), which calls itself a draft | Search for the quote |
| "build them, test them, and know who can pull the lever." is general advice of the Stellar Development Foundation, not about us | https://stellar.org/blog/ecosystem/stellar-defi-security-standards-and-best-practices | Search for the quote |
| Templar, whose code runs in 6 of the 15 opened pools, has written two emergency stops of its own. `pool_pause_policy` lets one key set a pool on ice "and nothing else". `oracle_tripper` lets one key switch an asset's price feed off. Neither looks at a price itself, and the release says of both: "Treat both as unaudited" | [Release v0.1.2](https://github.com/Templar-Protocol/precept/releases/tag/v0.1.2) of 9 November 2026, read on 27 December 2026. The pools: Demand, `group` | Read. It doesn't show that either is in use |
| Templar's emergency guide for whoever runs a Blend pool asks for a second way to sign, ready to freeze the pool "within minutes". About a wrong price it says "fresh prices are worse than no prices" and "Do not wait for confirmation." | [The guide](https://github.com/Templar-Protocol/precept/blob/d819beb432d196b09b4410864fba408999cb8ae3/docs/emergency-runbooks/blend/02-blend-pool-admins.md#L28-L32) and [its part on a wrong price](https://github.com/Templar-Protocol/precept/blob/d819beb432d196b09b4410864fba408999cb8ae3/docs/emergency-runbooks/blend/02-blend-pool-admins.md#L250-L252), at a commit of 9 November 2026 | Read. It is advice for a stop by hand and doesn't mention Firebreak |
| Venus switched its automatic price watch off for DAI after repeated false alarms, and the same vote pays a risk manager 105,000 USDC for three months | [VIP-644](https://api.venus.io/governance/proposals/644), parts 1 and 3: proposed on 16 July 2026, carried out on 19 July. The money is for all their risk work, not for the price watch | Read |
| Parallel voted $42,500 for 12 months of automatic monitoring and pausing. The proposal was written by somebody at Hypernative, which sells the service | [PIP-62](https://gov.parallel.best/t/pip-62-l-use-hypernative-for-real-time-protocol-security-monitoring/518), first post for the price and the author, last posts for the result | Read |
| We asked three teams in public on 24 December 2026, and by 27 December nobody had answered | [Reflector](https://github.com/reflector-network/reflector-node/issues/13), [the author of blend-utils](https://github.com/ddombrowsky/blend-utils/issues/4), [BLNT](https://github.com/BLNT-Protocol/blnt-contracts-v3/issues/22) | Read, answers would stand below the questions |
| Aave's emergency pause is held by a "community-elected 4-of-7 multisig", a 4-of-7 group | [Aave's forum](https://governance.aave.com/t/arfc-risk-stewards-cooldown-reduction-umbrella-pauser-role-reassignment/25068), first post. The page is a proposal about something else | Search for the quote |

The award to Stellar Oracle Shield is in the next table.

## How it compares

The quotes were checked against the live pages on 22 Dec 2026. Price Guard was read on 27 Dec 2026 at commit `99f2b27` of 23 Dec. We did not run it.

| Claim | Source | How to check |
|---|---|---|
| Hatch gets single depositors out of a pool and needs no owner | Its [README](https://github.com/HarK-github/hatch), read on 24 Dec 2026 | Read; we did not run it |
| RWA Guard freezes a Blend pool when an asset's issuer freezes or claws it back | Its [README](https://github.com/Khalid-000-ME/RWA-Guard), read on 24 Dec 2026 | Read; we did not run it |
| Since 22 Dec 2026 Reflector's node software limits a published price to a 10% step per 5-minute round | [Commit cb138a3](https://github.com/reflector-network/reflector-node/commit/cb138a3), `docs/how-it-works.md` | Read |
| Two prices on the Stellar-DEX feed moved by exactly 10% on 22 Dec 2026, at 10:55 and 11:15 UTC. Not seen on the feed Fixed v2.1 reads | [`d0129015`](https://stellar.expert/explorer/public/tx/d0129015e20c13b17c403439749febc0c4be7182e8a613a2c33a2641ef6e13b6), [`36d59cee`](https://stellar.expert/explorer/public/tx/36d59cee6c4af169327e44a0d7c624d0c769837ff4d9b5cdb2f9e62673f87a6c); `eval/live-shadow.jsonl`, asset `CB226ZOE…`, those rounds and the ones before | Compared the prices in the log |
| Price Guard is another entry in this event. Its Pool Breaker works on existing Blend pools, anyone can trip it, and it compares the price the pool uses with a separate guard | Its [README](https://github.com/Plutoski/price-guard/blob/99f2b27/README.md), "Built for" and "A breaker for pools that already exist" | Read |
| Its Guard Oracle is a price feed for new Blend pools. It gives no price unless enough of its sources agree. The pool's owners keep the admin role, and no app has to change | Same README, "An oracle for new Blend pools" | Read |
| While that feed gives no price, a pool can't do anything that needs one, liquidations included | Same README: "While a guard refuses, a Blend pool on Guard Oracle cannot do anything that needs that price, which from reading the code includes liquidations" | Search for the quote |
| It needs at least two price sources | Same README, "Settings that would defeat the guard are rejected" | Read |
| It reads three live oracle networks on testnet, and shows February's two large loans at full size on three pools with links: $10.86M lost with one price source, $0 with its feed or its breaker | Same README, status note and replay table | Open the links |
| It can't be installed at Fixed v2.1 | It has to become the pool's admin (`accept_admin` after `propose_admin`), and Fixed v2.1's admin contract has no `propose_admin` | Read its `accept_admin`; census FixedV2.1 `contract.code.functions` |
| While it is installed the owner can't change reserves without taking the role back | Same README, "Its limits" | Read |
| Firebreak's owners keep Blend's other admin functions while it is the pool's admin | guardian test `every_dao_wrapper_reaches_the_pool_and_needs_only_the_dao` | `make test-contracts` |
| Stellar Oracle Shield by Sun Zu Lab was awarded $120,000 in SCF #43; "an independent, real-time oracle quality monitoring and market health assessment platform" | https://communityfund.stellar.org/project/stellar-oracle-shield-by-sun-zu-lab-vh0 | Open the page and search for the quote |
| "an oracle risk monitoring and circuit-breaker infrastructure layer"; "protocols can query before accepting oracle-dependent transactions"; "returning a status such as healthy, degraded, or unsafe" | https://communityfund.stellar.org/submissions/recQ4g4OKMNXnHQX4 | Open the page and search for the quotes |
| Its code is public since 6 July 2026. Operators chosen by an admin publish a score from 0 to 100 for each pair, and a contract answers Healthy, Degraded or Unsafe. The lending protocol has to ask, and decides itself what follows. We have not run it or tested the two together | [stellar-oracle-shield](https://github.com/sunzu-lab/stellar-oracle-shield/tree/b8a2b3d479825b89ea423815d4d16ada8e730ff0), its README, read on 27 December 2026 at commit `b8a2b3d` | Read |
| "circuit breakers that pause sensitive functions when something looks wrong"; "For circuit breakers and emergency pauses: build them, test them, and know who can pull the lever."; "Clearly scoped emergency powers."; "Emergency actions—pausing, freezing, halting—should be narrowly defined and limited to what's needed to stop an incident" | https://stellar.org/blog/ecosystem/stellar-defi-security-standards-and-best-practices | Open the page and search for the quotes |
| Firebreak acts through the admin role the pool already has, or the contract that holds it, so the pool's code does not change | `contracts/firebreak-guardian/src/lib.rs` (`accept_pool_admin`, `accept_status_admin`); tests run on the unmodified `vendor/blend-v2/pool.wasm` | `make test-contracts` |
| The engine can set only status 2 or 4 and has no generic call | `lane_allows` in `contracts/firebreak-core/src/lib.rs`; guardian tests `hostile_engine_cannot_set_any_other_status`, `hostile_engine_cannot_touch_funds_factors_or_admin` | `make test-contracts` |

## The incident

| Claim | Source | How to check |
|---|---|---|
| Timeline of 22 Feb 2026, ledgers 61340263 to 61341144 | `fixtures/yieldblox-2026-02`, `docs/SPEC.md` section 1 | Look up the transactions on any Stellar mainnet explorer |
| The adapter refused 106.74 at 00:15:22 and accepted it at 00:20:27 | `eval/replay-yieldblox.json` (`without_firebreak`, `round` steps where `ustry_pool` is null) | `make replay` |
| About $10.87M borrowed | `eval/replay-yieldblox.json` `borrowed_usd_without_firebreak` (10871337.06) | `make replay` |
| The three loans took 217 seconds, 00:20:50 to 00:24:27 | Same file, `starts.first_bad_round.seconds_to_each_borrow`: 545 less 328 | `make replay`, or open the loans `01c2ba75…` and `3e81a3f7…` on mainnet |
| New borrowing stopped 71 minutes after the last loan, at 01:35:38 | Mainnet [`e351d036…`](https://stellar.expert/explorer/public/tx/e351d036a15a91b5de3d5d2f8717a82adfffe171ce147398c1d44a56ee3e4a88), a call of `update_status`; `docs/SPEC.md` section 1 | Open it |
| Thirty seconds before, the YieldBlox DAO Security Council had asked for its deposit back from the pool's insurance fund, with four of its seven signatures. Then Blend's own rule let anyone stop new loans, and another account did. So people stopped them, but not as the pool's admin | Mainnet [`3612b6b1…`](https://stellar.expert/explorer/public/tx/3612b6b1913c62744e6a3a9bc9fc237e01580f128229a550732de3cd31033453), 01:35:08, a call of `b_queue_withdrawal`. The name is from [stellar.expert's directory](https://api.stellar.expert/explorer/directory/GBCAS7XIGDRZY4BMABJMGGW7J3YTITRRV5BTEMFQE5ZZSSVWHHX2ZSS4), and the account's own home domain is sc.yieldblox.finance | Open it, and look the account up on Horizon |
| The lenders were paid back five days after the attack: 514 payments on 27 February 2026, 18:01 to 19:08 UTC, all from one account outside the pool and with the memo "YieldBlox Pool Remediation". 59,619,554.85 XLM, 982,541.44 USDC and 13,323.03 EURC | [The public list](https://github.com/script3/yieldblox-incident-remediation), and the main network. We looked up all 514 one by one. [The largest](https://stellar.expert/explorer/public/tx/404c3ca7b78d10934d61713fe11c61e26f28509d54f4fc15f32dc142ed3f4776) | `node scripts/february-repaid.ts` adds them up again from the main network, about 10 s |
| The pool didn't pay for it. 59,329,560.1 of that XLM reached the paying account in one payment on 26 February 2026, 01:37:33 UTC. The directory of stellar.expert calls the sender "SDF Product and Innovation Hot". It has no entry for the accounts that sent the USDC and the EURC. We repeat the name in the directory and don't know the reasons | Mainnet [`ea07a7f1…`](https://stellar.expert/explorer/public/tx/ea07a7f13e1d9f1fe11406dc7aeed41cc76d03b7943222c390225b005d94a4f5); [the entry](https://api.stellar.expert/explorer/directory/GDWXQOTIIDO2EUK4DIGIBLEHLME2IAJRNU6JDFS5B2ZTND65P7J36WQZ) | Open both |
| First bad round is 328, 407 and 545 s before the three borrows; accepted round is 23, 102 and 240 s before | `eval/replay-yieldblox.json` `starts` | `make replay` |

## The judge guide

Measured on 27 December 2026 with a stopwatch, on a busy Windows laptop with Node 24. Your times will differ.

| Claim | Source | How to check |
|---|---|---|
| In the browser: 43 s for "Try to rob both pools", 40 s for the emergency stop, 23 s for the 13 claims, 15 s for Fixed v2.1 (10 to 20 seconds, it reads the main network) | We opened the pages | Open them |
| The page of the emergency stop asks for 5,000 sUSD. The loan is possible at the false price and refused after the stop | `deployments/testnet.json`, `sandbox.attack.borrow` | Press the button |
| In a terminal: `verify.sh` 58 and 68 s, `try-door.sh` 75 s, `new-pool.ts` 220 s (about 4 minutes) and its attack 74 s, `attack-log.ts` 5 s to count and 10 s to check (15 s), the app example 97 s (about 100 s) and its install, `recompute.ts` 1 s, `replay-feed` 2 s and `summary` 1 s once built | We ran them | Run them |
| The door's tests take 2 to 3 minutes on GitHub's machines once built ([a run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52144459064)), those of the emergency stop 1 min 45 s with the build, about 2 minutes | GitHub's logs | Open the run |
| It takes Node 22.18 or newer, because that version runs TypeScript files as they are | [Node's notes on 22.18](https://nodejs.org/en/blog/release/v22.18.0) | `node -v` |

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

## Real loans

Our own recomputation from public data. The teams behind these pools had no part in it, and none of the pools uses Firebreak. "Results" means `eval/real-loans/results.json`, explained in `eval/real-loans/README.md`. Both commands work offline with nothing to install.

| Claim | Source | How to check |
|---|---|---|
| Three mainnet pools gave 912 loans from 17 to 27 December 2026: 141 loans and 771 flash loans (borrowed and normally paid back inside one transaction). The rule would have refused 0. It would have allowed 874, and 38 could not be judged, because the contract YieldBlent asks for prices always answers 1 for USDC, with no feed behind it. No loan met a strange price: the largest distance from a median was 2.33% | `eval/real-loans/verdicts.csv`, every loan with its hash and reason; results `total`, `by_kind` | `node eval/real-loans/recompute.ts`, about 1 s |
| Our prices and our judge give the same answers as the ones our Rust recorder stored, and no loan is judged with a price from its own ledger or a later one | `eval/real-loans/real-loans.test.ts` | `node --test eval/real-loans/real-loans.test.ts`, 9 tests, about 2 s |
| On 22 December 2026 the rule tripped on USDGLO, a token in YieldBlent, in 14 rounds. The last 6 were false alarms: the price was back, but the median had moved. The pool's admin had already frozen the pool the evening before, so no loan was affected | results `every_round.not_fine`; [the freeze](https://stellar.expert/explorer/public/tx/332bd90d04289428ecda194d76153b38c5aa1350cface6983cec36ad2905839f) | `node eval/real-loans/recompute.ts` |
| What a limit per hour costs honest users. The price door has one, the emergency stop has none. Set at 5% of what lenders had, the door's would have refused 45 of 264 real requests in those ten days: 1 of 139 on Fixed v2.1, 4 of 31 on BLNT Fixed and 40 of 94 on YieldBlent, a pool of $37,577. 38 of the 45 were people in debt withdrawing collateral. One was [a loan of 11,000,000 USDC](https://stellar.expert/explorer/public/tx/dcd0fb3e4d1149fc71504485b9254c38ad7ddef41214ee559de331b3c06620da) on Fixed v2.1. Counted exactly, for any 60 minutes, it is 42 | results `hourly_limit.door.refused`, `hourly_limit.net.refused`, `largest_request` | `node eval/real-loans/recompute.ts` |
| What such a limit would not stop. In February somebody who knew of a 5% limit could still have borrowed $1,307,527 an hour, 12% of the $10,871,338 | results `february` | `node eval/real-loans/recompute.ts` |

## The live test

| Claim | Source | How to check |
|---|---|---|
| A live test runs from 27 December 2026, 15:00 UTC, to 29 December 2026, 16:00 UTC. The rule and the bar were public before the first scored price: a testnet transaction of 14:14:45 UTC that day holds the SHA-256 of `rule.json` | `eval/forward/RULE.md`, `rule.json`, `anchor.json` | Open [the transaction](https://stellar.expert/explorer/testnet/tx/9069ce267e79147cfbb94ef5cf1a8e6a2b39962fd67460cd8dd282a819115d67) and compare it with `sha256sum eval/forward/rule.json` |
| The prices go to a public branch as they come in. No alarm is what we expect, and two days without one say nothing about catching an attack | Branch [`live-log`](https://github.com/Dakshhhhh-ops/firebreak/tree/live-log); "What two quiet days can show" in `eval/forward/RULE.md` | `node scripts/forward-score.ts` judges every logged price again |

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
| February's case, with a price check in front: Firebreak stopped the loan in 20 of 20 rounds, and a pool with only the check paid in 20 of 20. The trigger landed 45 to 60 s before the second bad round. Our rounds were about 60 s apart (50 to 65), February's about 300 s | `eval/race.json` `february`, rounds with `"pilot": false`, `winner` | Same command as the first row |

## How to beat it

| Claim | Source | How to check |
|---|---|---|
| Every way in `docs/HOW-TO-BEAT-FIREBREAK.md` has its own link to a transaction or a test. Those without one are in a list that says so | That page. The test links point at commit 63b9130 | Open them; `make test-contracts` |
| Noticed in time: a rise to double over 24 hours in 2 of 237 runs, by a quarter over 4 hours in 4 of 240, to double by 7% every 55 minutes in 49 of 240, a jump after 100 silent minutes in 0 of 240 | `eval/results.json` `attacks.matrix`: `tripped_before_harmful` plus `tripped_in_first_harmful_round` | `make eval` |
| In 1,417 of 2,873 made-up attacks there was a moment at which a late trigger leaves the reopening to the owners, with one second price added | `eval/README.md`, "The cost of one reference" | `cargo run --release -p firebreak-backfill --bin evaluate_reference` |
| The trade that set February's price cost 5.35 USDC | Mainnet [`60fe039e…`](https://stellar.expert/explorer/public/tx/60fe039e96e88402d175c8de68e80651874ab125880dd384a1636914ba95bef1); `fixtures/yieldblox-2026-02` | Open it |

## The contracts of the emergency stop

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
| We put 154 mistakes into these contracts by hand, one at a time: 54 into the emergency stop's, 61 into version 2 of the price door and 39 into the switch, and a test catches each one. Some got past the tests we had at first, so we added tests. This is not a coverage figure | `docs/MUTANTS.md`, with every change; raw results in `scripts/mutants/results.jsonl`; the 61 and the 39 ran [on GitHub's machines](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52168311204) | `node scripts/mutants/run.ts door` puts the 61 in again, `switch` the 39, `core guardian policy` the other 54 |
| Version 2 of the door passes its 80 tests | [GitHub's run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52168420715), job `contracts` | `cargo test --locked -p firebreak-door` |
| At most 8 policies per pool fit in one transaction | `MAX_POLICIES` in `contracts/firebreak-policy/src/lib.rs`; test `the_costliest_calls_fit_in_a_transaction`; figures in `docs/handoff/contracts.md` | Build the WASMs, then `FIREBREAK_WASM_DIR=<dir> cargo test -p firebreak-policy` |
| GitHub's own Windows machine built all five deployed contracts from the source on 27 December 2026, version 2 of the price door and the switch included, and got the same bytes | [`same-code.yml`](.github/workflows/same-code.yml) compares with `deployments/wasm`, and `bash scripts/verify.sh` compares those files with the network | [That run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52173065993). It runs again when a contract changes |
| GitHub signs the contract files that it builds from the main branch of this repository | `gh attestation verify deployments/wasm/firebreak_door.wasm -R Dakshhhhh-ops/firebreak`, the same for the others. [How, also for a file from the network](docs/OUTSIDE-CHECKS.md#check-that-the-contracts-were-built-from-this-code) | On 27 December 2026 it passed for the four contracts of that day, with version 1 of the door, as files and fetched from the test network. It failed with one byte added |
| Five tools made by other people reported 164 findings in this repository on 27 December 2026. Scout reports 5 places twice, so 159 are different. 17 are fixed, 142 stay, and each has our answer. By our own reading none is a fault in the contracts on the test network. Nobody outside has checked our answers | [docs/OUTSIDE-CHECKS.md](docs/OUTSIDE-CHECKS.md) | [`outside-checks.yml`](.github/workflows/outside-checks.yml) fails when a finding has no answer there. [All runs](https://github.com/Dakshhhhh-ops/firebreak/actions/workflows/outside-checks.yml) |
| Reproducible build | `rust-toolchain.toml` (1.100.1), stellar-cli 30.0.1 | `stellar contract build --locked --package <name> --out-dir <dir>`, compare with `deployments/testnet.json` `wasm_sha256` |
| The door's bytes depend on the system it is built on. Our Windows machine and GitHub's get the same file. GitHub's Linux machines get one of the same size with another hash: version 2 has 26,170 bytes, `2c5aa20e…` there and `4da09276…` on Windows. Version 1 had 25,888 bytes, `65231aee…` and `31b70f82…` | "Wasm Hash" in the logs of the Linux builds of [version 2](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52166067679) and [version 1](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52163019984) | Build it on Windows to compare |

## The price source for new pools

An experiment. It has run only in local tests.

| Claim | Source | How to check |
|---|---|---|
| It gives no price when two feeds disagree, or when the depth report is missing, old or too small. A new loan then fails on Blend's own code | `experiments/firebreak-native/src/test.rs` | `cargo test --locked -p firebreak-native` |
| Neither Reflector feed in our XLM snapshot fits it. The exchange feed names XLM by symbol, and the Stellar DEX feed quotes in USDC | `experiments/firebreak-native/src/lib.rs` `assess`; feed IDs in `eval/risk-snapshot.json` | Call `lastprice` with the XLM token address on the first feed, and `base` on the second |

## Testnet

| Claim | Source | How to check |
|---|---|---|
| Contract IDs, WASM hashes, deploy and setup transactions | `deployments/testnet.json` `contracts`, `transactions` | `make verify` |
| The scenario: Shadow records, Active freezes (Admin_On_Ice), the 50,000 tUSDC borrow fails with Blend error 1206, withdraw and repay work, outsider can't unfreeze through the guardian, recovery by an outsider after 6 normal rounds and a 360-ledger hold, borrow works again | `deployments/testnet.json` `scenario.steps` (`observed`, `pool_status`, `tx.error`) | `make verify` |
| The same attack with the emergency stop, on two other equal pools, 24 December 2026: without Firebreak the pool paid $14, $1,000 and $9,857, together $10,871. With Firebreak all three were refused, $0. The stop was sent before the first loan | `deployments/testnet.json` `twins` (`steps`, `loans`, `summary`, `scale`); every transaction is linked in `docs/PROOF.md` | `bash scripts/verify.sh`, or play it again with new wallets: `bash scripts/try-twins.sh` |
| The first commit is from 15 December 2026, 22:51 UTC | Commit `76d0d49` | `git log --reverse`, or the compare link in the README |
| The 50,000 tUSDC borrow simulated successfully before the freeze | step name in `scenario.steps`; the simulation itself sends no transaction, so only the failed borrow is on chain | Rerun `bash scripts/scenario-testnet.sh story` |
| 1367 checks, 0 failed, 1 recorded but not checked, on 27 Dec 2026, 21:51 UTC. 376 of them are for the price door and the attack log's pools, and 215 for the switch | last line of `scripts/verify.sh` in that run. `node scripts/verify-tamper.ts` changes the records in 25 ways and checks that each is caught | `make verify`; the count changes if records are added |
| Bot response: 5 s (1 ledger) in all five runs of 23 Dec 2026 (UTC). In the 22 Dec run the first of five took 40 s, the others 5 s | `deployments/testnet.json` `scenario.bot`; the earlier runs under `deployments/archive/`. The bot in these runs was built before the fixes of commit 7ff0a7e and the rent fix | `bash scripts/verify.sh`, then compare the ledgers of each price and trigger |
| The Fixed v2.1 route ran on testnet with the mainnet admin contract's code and a real 4-of-7 multisig: three signatures refused, four accepted, a stop, a recovery, an override and control taken back | `deployments/testnet.json` `status_admin`; links in `docs/PROOF.md` | `bash scripts/verify.sh`; `node scripts/proof-table.ts --check` |
| Fixed v2.1's owner multisig set the pool's status through that admin contract on 4 and 10 Nov 2026, four signatures each | Mainnet transactions `64c0d59f…` and `5dd36233…`, linked in `docs/DETAILS.md` | Open both on an explorer: operation `set_status`, argument 0, four signatures |
| A Blend v2 pool's price source can't be changed after creation | Blend's `pool/src/pool/config.rs`: only `execute_initialize` sets `oracle`; `execute_update_pool` doesn't | Read the source at github.com/blend-capital/blend-contracts-v2 |
| In the 40 s run of 22 Dec the bot's first check was already tripped, so it reported no time itself | `deployments/archive/2026-12-23T20-17-29-925Z/testnet.json`, `scenario.bot[0].bot_reported_seconds` is null | Read |
| Sandbox: a friendbot wallet stages prices, supplies, triggers the freeze, the borrow is refused with 1206, recovery and a borrow work | `deployments/testnet.json` `sandbox.walkthrough`; call table in `docs/handoff/chain-tools.md` | `make verify`; or run the calls yourself with any friendbot wallet |
| Sandbox: the 5,000 sUSD borrow would go through at the bad price | simulation only, not a transaction; printed by `bash scripts/scenario-testnet.sh sandbox` | Simulate the borrow yourself after `feed.stage(true)` |
| Sandbox recovery hold is 3 ledgers, not 360 | `deployments/testnet.json` `sandbox.policy.min_hold_ledgers` | Read the policy on chain |
| Sandbox state is shared between visitors | one pool and one feed in `sandbox.contracts`; `stage` rewrites the whole history | Read `docs/handoff/chain-tools.md` |
| Test prices go stale for Blend after 24 h (error 1210); `bash scripts/scenario-testnet.sh price` refreshes every test feed, then simulates one loan per pool. A GitHub job does the same. Until 12 January 2027 the jobs of the attack log start it | `docs/handoff/chain-tools.md` "Facts to quote"; `scripts/scenario-testnet.sh`, `.github/workflows/test-pools.yml`, the end of `run` in `scripts/attack-job.sh` | Borrow on the main pool a day after the last price write |
| The bot calls `trigger` on every new ledger, refreezes a pool that left an open incident's freeze, calls `recover` only when `trigger` is refused, and reports DaoOnly once | `crates/watcher/src/bot.rs`; tests `freezes_an_escaped_pool_again_at_a_normal_price`, `says_dao_only_once_and_stops_asking`, `triggers_once_then_recovers_once` | `cargo test -p firebreak-watcher` |
| What the RPC returned for each transaction | `deployments/evidence/<hash>.json` | `bash scripts/verify.sh --offline` |
| The pool runs the mainnet Blend v2 pool WASM in our own Blend deployment | `deployments/testnet.json` `contracts.pool.note`, `wasm_sha256` | Compare with the hash of the mainnet pool WASM |
| The price feed is a test feed we write by hand | `deployments/testnet.json` `contracts.test_feed.note` | Read |
| The DAO is a plain account | `deployments/testnet.json` `accounts.dao`, `contracts.guardian.note` | Look up the account on testnet |

## How often the stop is used, and what installing costs

"Demand" means `packages/census/demand/demand-2026-12-27.json` with its tables in the `.md` next to it, read at mainnet ledgers 66218006 to 66218054 on 27 Dec 2026, 14:29 UTC. To compute the tables again offline: in `packages/census`, `npm run demand -- --replay demand/demand-2026-12-27.json`. To read mainnet again, about 15 minutes: `npm run demand -- --out demand`. "Census tests" means `npx vitest run` in the same folder, offline.

| Claim | Source | How to check |
|---|---|---|
| 49 status changes on the 15 opened Blend-type pools we found, from 14 Apr 2025 to 24 Dec 2026. 15 of them only opened a pool | Demand, "Every change", each row with its transaction | The replay command, or open the transactions |
| Borrowing was switched off 17 times on 13 pools, 12 times by the admin and 5 times by Blend's backstop rule. The first time was on 22 February 2026. 8 of the 17 were on pools that held less than $1,000 on 27 December 2026. 5 of these stops were undone, after 4 h 9 min to 84 d 12 h | Demand, `writes` and `now.supplied_usd` of each pool | Census test `adds up, without the pool that opens by the clock`. `node scripts/proof-table.ts --check` counts them again |
| The Blent Covered Pool is not in these numbers. It has 47 changes, all listed, and they match New York trading hours | Demand, last section, with a link to the public script that names the pool | Compare the times |
| The history of each pool has no hole. A pool's entry names the ledger of its last change, so the changes form a chain back to the pool's creation | `packages/census/src/history.ts`; the ledgers come from the network's public archive, one file each | Census tests `stops instead of returning a history with a hole`, `refuses a history without its start, with a hole, or that ends elsewhere` |
| For Orbit, Forex and Etherfuse the chain is broken once, because their entries were archived and restored. We found the change before that in the network's saved states | `BEFORE_RESTORE` in `packages/census/src/history.ts` | `node src/last-write.ts <pool> <ledger of the restore>` finds it again. It can stream up to about 5 GB |
| New pools may be missing. We looked for ones created from 20 to 27 Dec 2026 and found none that is open | This part is our word: the search was done by hand | Rerun the census |
| 10 of the 15 opened in 2026, 9 of them since 30 September. Precept replaced two of its pools, XLM and deJAAA, a day after opening them. 8 of the 10 run a fork's own code, BLNT V3's or Precept's, and we haven't tried the price door on it | Demand, `writes` (the change that leaves status 6) and `group` of each pool | In the `.md`, the rows marked "opening" under "Every change". `node scripts/proof-table.ts --check` counts them again |
| 12 of the 15 have an admin with the full role. At Orbit, Forex, Etherfuse, YieldBlent, Precept earnUSDC and Precept USPC it is an account, at YieldBloxV2 a governor's vote. At Spectra PTs and the other four Precept pools it is a contract that can make any call. We read that from the functions of each contract and haven't tried it. New loans are off in all 12. Of the other three, Fixed v2.1 and BLNT Fixed have a contract that can set the status and nothing else, and nobody can sign for FixedV2 | Demand, `now.install_route`, `now.admin_type`, `now.admin_code` and `now.status` of each pool; `invoke` in the code `ce84b965…`, `execute` in `c514d35e…` | `stellar contract info interface --wasm-hash <admin_code> --rpc-url https://rpc.lightsail.network --network-passphrase "Public Global Stellar Network ; September 2015"`. The same script counts them again |
| Two of the 15 lend: Fixed v2.1 with $108,359,563 supplied and $23,912,613 borrowed on 27 Dec 2026, and BLNT V3's Fixed with $534,873 and $316,236. The door alone fits neither, because their admin contracts can't hand a pool over. It takes the switch in between | Demand, "The pools today"; the row above | Read `get_config` of both pools. Amounts change |
| Blend's backstop rule had stopped borrowing on Fixed v2.1 before both owner calls of November: on 3 Nov at 22:33 and on 10 Nov at 11:19 UTC. Borrowing was allowed again after 4 h 9 min and 5 h 19 min. We don't know why anyone made these calls | Transactions `d1664bef…`, `64c0d59f…`, `bf472fc1…`, `5dd36233…`, linked in Demand | Census test `shows both times Blend's rule stopped Fixed v2.1, and that four owners reopened it` |
| The admin contract of BLNT's Fixed pool is the same code as Fixed v2.1's, built another time: every part that runs is identical, and the build notes differ. Our guardian compares the hash of the whole file, so it refuses it | `packages/census/test/fixtures/blnt-status-admin.wasm` (sha256 `74d5899a…`, from mainnet) and `vendor/pool-status-admin/pool_status_admin.wasm` (`3dcd913e…`) | Census test `is the code our guardian accepts, built another time` |
| Firebreak costs a pool about 184 XLM a year ($21 on 27 Dec 2026), for one asset and one stop, at today's storage price and without the bot's computer | `eval/install-costs.json` (dry runs, nothing sent) and the fees and signatures in `deployments/evidence` | `npm run bill` in `packages/census`; `npm run bill -- --dry-run` asks the networks again |
| Every line of the bill is a recorded testnet fee, a dry run, or marked unknown | `docs/INSTALL.md`, last column of the bill | Census tests `the page shows the bill as computed`, `the bill counts what the record holds` |
| A dry run asks for 15% more than the network keeps, and the bill shows what it keeps | Asked and paid amounts in `deployments/evidence` | Census test `a dry run asks for 15% more than the network keeps` |
| Storage is at the network's lowest price until mainnet holds 2.0 GB of contract data. It held 1.7 GB on 27 Dec 2026. At 3.0 GB the price is ten times as high | `mainnet_contract_data` in `eval/install-costs.json`; the formula is `compute_rent_write_fee_per_1kb` in soroban-env-host 30.0.1, `src/fees.rs`, with mainnet's own settings: -17,000, 10,000, and never under 1,000 stroops per KB | Census test `what the page says about the price of storage follows from the stored settings` |
| Each command in `docs/INSTALL.md` is the call of the testnet transaction linked next to it | The tables in `docs/INSTALL.md` | Census test `each command on the page is what its linked transaction called` |
| The commands themselves work with stellar-cli 30.0.1. On 27 Dec 2026 we tried each one as a dry run on testnet, against the recorded contracts. The five that need an open offer or a guardian in charge were refused, as they should be there | Our word: a dry run leaves no record | Set the variables to the contracts under `status_admin` in `deployments/testnet.json` and run them. `call` and `create` send nothing |
| Rows 1 to 11 took 2 min 25 s on testnet and the way out 15 s, by a script that had all the keys | Times of the steps in `deployments/testnet.json` `status_admin.steps` | Census test `the bill counts what the record holds` |
| Our bot signs for testnet only | `crates/watcher/src/rpc.rs`, `TESTNET_PASSPHRASE` | Read |
| Five decisions that our own numbers reversed | The commits linked in `docs/WHY-SIGN.md` | `git show <commit>` |
