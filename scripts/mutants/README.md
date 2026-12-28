# Breaking the contracts on purpose

Passing tests only mean something if they fail when the code is wrong. So we put real mistakes into the contracts, one at a time, and check whether a test notices. A mistake that no test notices has "survived". It is either harmless or a missing test, and every one is listed below.

| Contract | Mistakes | Caught | Survived | Didn't compile | Timed out | Not run yet |
|---|---|---|---|---|---|---|
| The rule (firebreak-core) | 23 | 23 | 0 | 0 | 0 | 0 |
| The guardian | 15 | 15 | 0 | 0 | 0 | 0 |
| The policy engine | 16 | 16 | 0 | 0 | 0 | 0 |
| The lock | 61 | 61 | 0 | 0 | 0 | 0 |
| The switch | 39 | 39 | 0 | 0 | 0 | 0 |

Run from 2026-12-24T01:31Z to 2026-12-28T22:27Z (UTC), on commit `aaf1fa2` and `259c488`, plus the tests we added for the mistakes nobody noticed at first. The raw results on the final contract code are in `scripts/mutants/results.jsonl`; the first core run was on an earlier round and is not in there.

We picked the 154 mistakes by hand. The counts say how the tests do on these. They are not a coverage figure. A mistake that doesn't compile or times out doesn't count as caught. The named test is the first one that failed; others may fail too.

Before any result counts, the unbroken code has to pass and a known mistake has to be caught. A mistake that gets past the native tests also has to get past the same tests on the built WASMs. Run it with `node scripts/mutants/run.ts`: it works on a copy and never changes the repo's contracts. The parts of the lock and of the switch run on GitHub's machines, with [this workflow](../../.github/workflows/mutants.yml). The lock's go into the earlier lock, the build without `worst-price` (`--no-default-features`). The current lock gets them too, with its own rule's mistakes, from [worst-price.ts](worst-price.ts). The list is `scripts/mutants/list.ts`, and the script writes this file.

## Nobody noticed at first

17 of the 154 got past the tests we had when they were first tried.

- **C03. A price dated up to an hour in the future counts as fresh.** A missing test. The tests only tried a price dated thousands of years ahead, never one just past the 60 second limit. Now caught by `core: a_price_dated_more_than_a_minute_ahead_is_junk`.
- **C06. With exactly the required history the stop stays off for one more round.** A missing test. The history was always far too short or more than enough, never exactly the minimum. Now caught by `core: exactly_the_required_history_is_enough`.
- **C08. A reference at exactly the allowed distance stops the pool.** A missing test. The same edge was tested for the price history but not for references. Now caught by `core: a_reference_at_exactly_the_limit_agrees`.
- **C11. Only the last reference is asked about the median, so one bad reference can replace a good baseline.** A missing test, and the most important one here: the baseline is the price the pool reopens at. No test looked at the baseline when a good reference is followed by a bad one. Now caught by `core: one_bad_reference_cannot_replace_a_good_baseline`.
- **C14. A price exactly on the edge of the recovery band keeps an honest pool shut.** A missing test. Safe for depositors, because it only keeps the pool shut longer, but the edge was never checked. Now caught by `core: the_recovery_band_includes_its_edge`.
- **C16. One good print sent several times counts as several good prints.** A missing test. The rule for tripping had a test with repeated records, the rule for recovery did not. Now caught by `core: repeated_or_old_rounds_do_not_count_toward_recovery`.
- **C17. The good prints that reopen the pool may be hours old.** A missing test. The newest price was checked for age, the ones behind it were not. Now caught by `core: repeated_or_old_rounds_do_not_count_toward_recovery`.
- **G08. A pool that left and came back still carries a hold from before, so the lane can lift a freeze someone else made in between.** A missing test. The lane may still freeze between the offer and the hand-over, and no test let such a freeze outlive the time under another admin. Now caught by `guardian: a_pool_that_comes_back_brings_no_old_hold`.
- **G09. A hold survives the pool moving behind a status-admin.** A missing test, but no way to lift a freeze: the lane can only write through a route after the move, and setting that route ends the hold too. Without this line the guardian would only report a hold that is over. Now caught by `guardian: moving_a_pool_behind_a_status_admin_ends_the_hold`.
- **G11. Lifting a freeze also lifts a stricter status that Blend itself set since then.** A missing test. Every test froze again before restoring, so none restored after Blend had set its own status. Now caught by `guardian: restore_leaves_a_status_that_blend_set_alone`.
- **P02. Shadow mode freezes the pool whenever the guardian lets it.** A missing test. The Shadow test used a guardian that could not have frozen anything, so an ignored refusal looked the same as not trying. Now caught by `policy: a_replaced_policy_starts_in_shadow_again`.
- **P12. Replacing an Active policy keeps it Active, without the checks that going Active needs.** A missing test. No test looked at the mode after an Active policy was replaced. Now caught by `policy: a_replaced_policy_starts_in_shadow_again`.
- **D09. The asset of a flash loan that stays as a debt is not judged.** A missing test. New collateral, new loans and old debts were tried with a bad price, the asset of a flash loan was not. Now caught by `door: prices::every_asset_held_or_asked_for_counts_and_no_other`.
- **D37. A borrower may end up with an asset that nobody judged.** With Blend it changes nothing. Blend gives nobody a debt or collateral that the request does not name, and the lock judges all of those before it opens. The line is a second lock, for a pool that behaves in another way. A test with a made-up pool now checks it. Now caught by `door: prices::a_debt_that_the_request_does_not_name_fails`.
- **D46. A flash loan beside an auction goes unseen.** A missing test. A loan and a withdrawal beside an auction were tried, a flash loan was not. Now caught by `door: blend::a_liquidator_who_keeps_the_debt_needs_the_door`.
- **S33. Anybody can send requests past the door.** A missing test, but no way to a loan: the switch closes the pool before it passes anything on. The test tried strangers, and nobody who had signed for all that the pool itself asks. Now caught by `switch: owners::only_the_door_gets_in`.
- **S35. Anybody can ask for a flash loan past the door.** The same missing test, and no way to a loan either: the switch closes the pool first. Now caught by `switch: owners::only_the_door_gets_in`.

## The rule (firebreak-core)

| Id | What goes wrong | Result |
|---|---|---|
| C01 | A move of exactly the allowed size stops the pool. | caught by `core: threshold_is_exclusive` |
| C02 | A stale price is judged as if it were current. | caught by `core: unusable_feeds_never_trip` |
| C03 | A price dated up to an hour in the future counts as fresh. | caught by `core: a_price_dated_more_than_a_minute_ahead_is_junk` |
| C04 | One record sent many times fills the history, so one bad print owns the median. | caught by `core: a_gap_or_repeated_timestamps_do_not_count_as_history` |
| C05 | After a gap in the feed, day-old prices decide what is normal. | caught by `core: a_gap_or_repeated_timestamps_do_not_count_as_history` |
| C06 | With exactly the required history the stop stays off for one more round. | caught by `core: exactly_the_required_history_is_enough` |
| C07 | One broken reference among several can stop the pool by itself. | caught by `core: references` |
| C08 | A reference at exactly the allowed distance stops the pool. | caught by `core: a_reference_at_exactly_the_limit_agrees` |
| C09 | A policy that asks for a second source trips without one. | caught by `core: require_ref_needs_a_disagreeing_reference` |
| C10 | A feed that was wrong for hours sets the price the pool reopens at. | caught by `core: references` |
| C11 | Only the last reference is asked about the median, so one bad reference can replace a good baseline. | caught by `core: one_bad_reference_cannot_replace_a_good_baseline` |
| C12 | The pool reopens while the history is still poisoned, and anyone can then open an incident with a bad baseline. | caught by `core: recovery_waits_until_the_window_is_clean` |
| C13 | The pool reopens although a fresh reference says the price is wrong. | caught by `core: recovery_listens_to_every_fresh_reference` |
| C14 | A price exactly on the edge of the recovery band keeps an honest pool shut. | caught by `core: the_recovery_band_includes_its_edge` |
| C15 | One good print reopens the pool, instead of several in a row. | caught by `core: recovery_needs_k_rounds_in_the_band` |
| C16 | One good print sent several times counts as several good prints. | caught by `core: repeated_or_old_rounds_do_not_count_toward_recovery` |
| C17 | The good prints that reopen the pool may be hours old. | caught by `core: repeated_or_old_rounds_do_not_count_toward_recovery` |
| C18 | Recovery is measured against the current price, so an attacker who holds a bad price long enough reopens the pool. | caught by `core: recovery_needs_k_rounds_in_the_band` |
| C19 | The automatic lane loosens a pool the DAO froze. | caught by `core: lane_table` |
| C20 | The lane touches a pool still in setup, and lifting that freeze opens a pool the DAO never opened. | caught by `core: lane_table` |
| C21 | The "median" is the price from the middle of the window by time, which one bad print can be. | caught by `core: median_is_between_the_middle_values` |
| C22 | A price so large that the math overflows reads as no deviation, so the worst print never trips. | caught by `core: math_edges` |
| C23 | Only jumps up count. A crash never trips. | caught by `core: one_bad_print_trips_and_keeps_the_old_level_as_baseline` |

<details><summary>The exact changes</summary>

| Id | File | Original | Replacement |
|---|---|---|---|
| C01 | firebreak-core/src/decide.rs | `let deviates = v.dev_bps > cfg.max_dev_bps;` | `let deviates = v.dev_bps >= cfg.max_dev_bps;` |
| C02 | firebreak-core/src/decide.rs | `if !fresh(now, cur.ts, cfg.max_age) {` | `if false {` |
| C03 | firebreak-core/src/decide.rs | `pub const MAX_SKEW_SECS: u64 = 60;` | `pub const MAX_SKEW_SECS: u64 = 3_600;` |
| C04 | firebreak-core/src/decide.rs | `r.ts < last_ts && r.ts >= oldest` | `r.ts <= last_ts && r.ts >= oldest` |
| C05 | firebreak-core/src/decide.rs | `r.ts < last_ts && r.ts >= oldest` | `r.ts < last_ts` |
| C06 | firebreak-core/src/decide.rs | `Some(m) if v.history >= cfg.min_history => m,` | `Some(m) if v.history > cfg.min_history => m,` |
| C07 | firebreak-core/src/decide.rs | `if v.refs_used == 0 \|\| d < v.ref_dev_bps {` | `if v.refs_used == 0 \|\| d > v.ref_dev_bps {` |
| C08 | firebreak-core/src/decide.rs | `v.ref_dev_bps > cfg.ref_max_dev_bps;` | `v.ref_dev_bps >= cfg.ref_max_dev_bps;` |
| C09 | firebreak-core/src/decide.rs | `(deviates && !cfg.require_ref)` | `deviates` |
| C10 | firebreak-core/src/decide.rs | `if v.refs_used > 0 && !median_agrees {` | `if false {` |
| C11 | firebreak-core/src/decide.rs | `median_agrees \|= deviation_bps` | `median_agrees = deviation_bps` |
| C12 | firebreak-core/src/decide.rs | `if v.reason != Reason::Ok \|\| k == 0` | `if k == 0` |
| C13 | firebreak-core/src/decide.rs | `refs_agree && rounds_newest_first[..k]` | `rounds_newest_first[..k]` |
| C14 | firebreak-core/src/decide.rs | `Some(d) if d <= rec.band_bps` | `Some(d) if d < rec.band_bps` |
| C15 | firebreak-core/src/decide.rs | `&& rounds_newest_first[..k].iter()` | `&& rounds_newest_first[..1].iter()` |
| C16 | firebreak-core/src/decide.rs | `let ordered = r.ts < prev_ts;` | `let ordered = true;` |
| C17 | firebreak-core/src/decide.rs | `&& fresh(now, r.ts, max_age)` | (removed) |
| C18 | firebreak-core/src/decide.rs | `deviation_bps(r.price, baseline)` | `deviation_bps(r.price, v.median)` |
| C19 | firebreak-core/src/lib.rs | `LEVEL_ON_ICE => matches!(current, 0 \| 1 \| 3),` | `LEVEL_ON_ICE => matches!(current, 0 \| 1 \| 3 \| 4),` |
| C20 | firebreak-core/src/lib.rs | `LEVEL_FROZEN => matches!(current, 0..=3 \| 5),` | `LEVEL_FROZEN => matches!(current, 0..=3 \| 5 \| 6),` |
| C21 | firebreak-core/src/math.rs | `xs.sort_unstable();` | (removed) |
| C22 | firebreak-core/src/math.rs | `None => diff / (reference / 10_000).max(1),` | `None => return None,` |
| C23 | firebreak-core/src/math.rs | `(current - reference).abs();` | `(current - reference).max(0);` |

</details>

## The guardian

| Id | What goes wrong | Result |
|---|---|---|
| G01 | Anyone can call every DAO function, including giving the pool away. | caught by `guardian: a_guardian_can_own_the_status_admin` |
| G02 | A stranger can freeze the pool and lift a freeze. | caught by `guardian: a_guardian_can_own_the_status_admin` |
| G03 | The read-back check is gone: a freeze that never reached the pool is reported as done. | caught by `guardian: a_wrong_route_fails_closed` |
| G04 | The code hash pin is gone: the guardian takes ownership of a contract it may be unable to give back. | caught by `guardian: limit_borrowed_code_looks_like_the_vendored_code_to_a_contract` |
| G05 | A hold survives the DAO setting the status, so the lane can lift what the DAO decided. | caught by `guardian: hold_ids_are_never_reused` |
| G06 | An engine that was switched off and on again can still lift its old freeze. | caught by `guardian: an_engine_that_returns_cannot_lift_its_old_freeze` |
| G07 | After the DAO starts taking the status-admin back, the lane can still lift freezes behind it. | caught by `guardian: handing_ownership_back_ends_the_hold_on_every_pool_behind_it` |
| G08 | A pool that left and came back still carries a hold from before, so the lane can lift a freeze someone else made in between. | caught by `guardian: a_pool_that_comes_back_brings_no_old_hold` |
| G09 | A hold survives the pool moving behind a status-admin. | caught by `guardian: moving_a_pool_behind_a_status_admin_ends_the_hold` |
| G10 | The engine can freeze a pool for which the DAO never opened the lane. | caught by `guardian: other_pools_of_a_shared_status_admin_stay_shut` |
| G11 | Lifting a freeze also lifts a stricter status that Blend itself set since then. | caught by `guardian: restore_leaves_a_status_that_blend_set_alone` |
| G12 | Raising a freeze from 2 to 4 forgets the state before it, so the pool never fully reopens. | caught by `guardian: hold_ids_are_never_reused` |
| G13 | The newest hold survives a change of engine, and that is the one that matters. | caught by `guardian: an_engine_that_returns_cannot_lift_its_old_freeze` |
| G14 | Those who insure the pool can block every freeze when most of them queue to leave. | caught by `guardian: a_draining_backstop_cannot_block_a_freeze` |
| G15 | A guardian that answers to someone else takes a status-admin offered to it by mistake. | caught by `guardian: a_guardian_with_another_dao_cannot_take_an_offered_status_admin` |

<details><summary>The exact changes</summary>

| Id | File | Original | Replacement |
|---|---|---|---|
| G01 | firebreak-guardian/src/lib.rs | `Guardian::dao(e.clone()).require_auth();` | (removed) |
| G02 | firebreak-guardian/src/lib.rs | `engine.require_auth();` | (removed) |
| G03 | firebreak-guardian/src/lib.rs | `if status(c) != level {` | `if false {` |
| G04 | firebreak-guardian/src/lib.rs | `Some(Executable::Wasm(hash)) if hash.to_array() == STATUS_ADMIN_HASH => {}` | `Some(Executable::Wasm(_)) => {}` |
| G05 | firebreak-guardian/src/lib.rs | `drop_hold(&e, &pool); dao_call(&e, pool, "set_status");` | `dao_call(&e, pool, "set_status");` |
| G06 | firebreak-guardian/src/lib.rs | `e.storage().instance().set(&Key::EndedHolds, &ended);` | (removed) |
| G07 | firebreak-guardian/src/lib.rs | `end_holds_behind(&e, &status_admin); dao_call(&e, status_admin, "return_status_admin");` | `dao_call(&e, status_admin, "return_status_admin");` |
| G08 | firebreak-guardian/src/lib.rs | `drop_hold(&e, &pool); dao_call(&e, pool, "accept_pool_admin");` | `dao_call(&e, pool, "accept_pool_admin");` |
| G09 | firebreak-guardian/src/lib.rs | `drop_hold(&e, &pool); dao_call(&e, pool, "status_admin_accept_pool");` | `dao_call(&e, pool, "status_admin_accept_pool");` |
| G10 | firebreak-guardian/src/lib.rs | `if !s.has(&target) {` | `if false {` |
| G11 | firebreak-guardian/src/lib.rs | `if hold.set_status != from_status { return Ok(from_status); }` | (removed) |
| G12 | firebreak-guardian/src/lib.rs | `prev_status: hold.map_or(from_status, \|h\| h.prev_status),` | `prev_status: from_status,` |
| G13 | firebreak-guardian/src/lib.rs | `(hold.id > ended.max(ended_behind))` | `(hold.id >= ended.max(ended_behind))` |
| G14 | firebreak-guardian/src/lib.rs | `level = LEVEL_FROZEN; set_and_verify(&e, &c, level)?;` | `return Err(Error::PoolRejected);` |
| G15 | firebreak-guardian/src/lib.rs | `if c.get_owner() != Some(Self::dao(e.clone())) {` | `if false {` |

</details>

## The policy engine

| Id | What goes wrong | Result |
|---|---|---|
| P01 | Anyone can rewrite or remove the policy, or close an incident. | caught by `policy: dao_functions_reject_everyone_else` |
| P02 | Shadow mode freezes the pool whenever the guardian lets it. | caught by `policy: a_replaced_policy_starts_in_shadow_again` |
| P03 | An incident goes on after the DAO took the pool over, with its old baseline. | caught by `policy: a_dropped_engine_stores_nothing_and_can_still_be_resolved` |
| P04 | Whoever moves a single reference picks the price at which strangers reopen the pool. | caught by `policy: a_baseline_from_too_few_references_leaves_recovery_to_the_dao` |
| P05 | Recovery is refused in the first ledger in which it is due. | caught by `policy: a_false_freeze_never_buys_a_trip_free_window` |
| P06 | Recovery on one asset reopens the pool while another asset has a bad price nobody reported. | caught by `policy: a_dead_reference_leaves_recovery_to_the_dao` |
| P07 | Closing one incident ignores that another open incident needs the same freeze. | caught by `policy: a_pool_reopens_only_with_its_last_incident` |
| P08 | The pool reopens although another asset has a stale feed or too little history to judge. | caught by `policy: a_neighbour_that_needs_a_reference_must_have_a_fresh_one` |
| P09 | A stranger makes the references fail to answer, and the pool reopens without them. | caught by `policy: a_dead_reference_leaves_recovery_to_the_dao` |
| P10 | The DAO can save a policy whose limits lock an honest pool after one step down. | caught by `policy: an_agreeing_median_never_puts_the_true_price_outside_the_band` |
| P11 | A policy goes Active although the guardian has no power over the pool. It looks protected and is not. | caught by `policy: promotion_needs_working_wiring` |
| P12 | Replacing an Active policy keeps it Active, without the checks that going Active needs. | caught by `policy: a_replaced_policy_starts_in_shadow_again` |
| P13 | After the DAO resolves an incident, another one can still lift the freeze. | caught by `policy: a_false_trip_cannot_lift_a_freeze_the_dao_kept` |
| P14 | A reference with other decimals looks like a price millions of times off. | caught by `policy: references_are_rescaled_to_the_feed` |
| P15 | One reference alone sets the price at which strangers reopen the pool. | caught by `policy: a_baseline_from_too_few_references_leaves_recovery_to_the_dao` |
| P16 | The stored evidence hash no longer says which reference gave which price. | caught by `policy: the_evidence_hash_can_be_rebuilt_from_public_data` |

<details><summary>The exact changes</summary>

| Id | File | Original | Replacement |
|---|---|---|---|
| P01 | firebreak-policy/src/lib.rs | `PolicyEngine::dao(e.clone()).require_auth();` | (removed) |
| P02 | firebreak-policy/src/lib.rs | `let status = pool::Client::new(&e, &pool).get_config().status;` | `let status = pool::Client::new(&e, &pool).get_config().status; let _ = freeze();` |
| P03 | firebreak-policy/src/lib.rs | `incident.hold != 0 && guardian(e).hold_id(&incident.pool) == incident.hold` | `incident.hold != 0` |
| P04 | firebreak-policy/src/lib.rs | `if incident.dao_only {` | `if false {` |
| P05 | firebreak-policy/src/lib.rs | `if e.ledger().sequence() < incident.opened_ledger` | `if e.ledger().sequence() <= incident.opened_ledger` |
| P06 | firebreak-policy/src/lib.rs | `assets.iter().filter(\|a\| *a != closed.asset)` | `assets.iter().filter(\|_\| false)` |
| P07 | firebreak-policy/src/lib.rs | `if assets.iter().any(shares_freeze) {` | `if false {` |
| P08 | firebreak-policy/src/lib.rs | `if !judged(&p, &v) {` | `if false {` |
| P09 | firebreak-policy/src/lib.rs | `if !ev.complete { return Err(Error::EvidenceUnusable); } let rec = RecoveryCfg {` | `let rec = RecoveryCfg {` |
| P10 | firebreak-policy/src/lib.rs | `(r + 1) * (10_001 + band) <= (band + 1) * 10_000` | `r * (10_001 + band) <= (band + 1) * 10_000` |
| P11 | firebreak-policy/src/lib.rs | `if !matches!(ready, Ok(Ok(true))) {` | `if false {` |
| P12 | firebreak-policy/src/lib.rs | `save(&e, &Key::Mode(pool.clone(), asset.clone()), &Mode::Shadow);` | `if Self::mode(e.clone(), pool.clone(), asset.clone()).is_none() { save(&e, &Key::Mode(pool.clone(), asset.clone()), &Mode::Shadow); }` |
| P13 | firebreak-policy/src/lib.rs | `if holds(e, incident) { guardian(e).policy_release(&incident.pool); }` | (removed) |
| P14 | firebreak-policy/src/evidence.rs | `price: rescale(round.price, from, decimals)?,` | `price: round.price,` |
| P15 | firebreak-policy/src/lib.rs | `&& (v.refs_used < 2 \|\| !ev.refs().iter().all(\|r\| agrees(r.price)));` | `&& !ev.refs().iter().all(\|r\| agrees(r.price));` |
| P16 | firebreak-policy/src/evidence.rs | `put(&id.to_be_bytes());` | `put(&0u32.to_be_bytes());` |

</details>

## The lock

| Id | What goes wrong | Result |
|---|---|---|
| D01 | After one request the pool stays open for everybody. | caught by `door: attacks::a_liquidation_ends_at_any_price_as_without_the_door` |
| D02 | The pool may use a price that nobody judged. | caught by `door: prices::decimals_are_converted` |
| D03 | A gap of exactly the allowed size is refused. | caught by `door: prices::the_price_the_pool_uses_must_be_the_judged_one` |
| D04 | One feed alone is enough, so a bad price that is held for 50 minutes gets through. | caught by `door: prices::the_engines_rule_alone_would_let_the_patient_attacker_through` |
| D05 | When a required second source is silent, the refusal names the wrong reason. | caught by `door: compare::contracts_and_reference_agree_after_every_step` |
| D06 | What the borrower already holds or owes is not judged. | caught by `door: attacks::a_blocker_can_borrow_the_collateral` |
| D07 | Collateral that a request brings is not judged. | caught by `door: attacks::a_failure_that_is_caught_leaves_the_door_closed` |
| D08 | The asset that is borrowed is not judged. | caught by `door: attacks::a_failure_that_is_caught_leaves_the_door_closed` |
| D09 | The asset of a flash loan that stays as a debt is not judged. | caught by `door: prices::every_asset_held_or_asked_for_counts_and_no_other` |
| D10 | The collateral that an auction brings is not judged. | caught by `door: blend::a_fill_is_judged_by_what_it_brings` |
| D11 | A loan passes on an old price or on too little history. | caught by `door: attacks::collateral_that_counts_in_full_opens_the_pool` |
| D12 | An abnormal price is reported as one that could not be judged. | caught by `door: attacks::a_false_high_price_ends_a_right_liquidation` |
| D13 | A bad price also stops people who end without debt. | caught by `door: attacks::collateral_that_counts_in_full_opens_the_pool` |
| D14 | A refusal leaves no record on the ledger. | caught by `door: compare::contracts_and_reference_agree_after_every_step` |
| D15 | What left in the hour before is forgotten, so twice the limit per hour can leave within 60 minutes. | caught by `door: ceiling::a_blocker_pays_almost_nothing_and_the_owner_can_end_it` |
| D16 | The hours never roll on, so a limit that was used up stays used up for about a day. | caught by `door: attacks::a_repayment_hides_no_debt_taken_over` |
| D17 | New debt does not count against the limit per hour. | caught by `door: attacks::a_blocker_can_borrow_the_collateral` |
| D18 | Collateral taken out does not count against the limit per hour. | caught by `door: attacks::a_failure_that_is_caught_leaves_the_door_closed` |
| D19 | The rules for people in debt also bind those who end without one, so a liquidator who pays everything back and takes the collateral is refused. | caught by `door: blend::a_liquidator_who_repays_at_once_is_not_held_up` |
| D20 | A loan or a withdrawal can hide behind an auction in the same request. | caught by `door: blend::a_liquidator_who_keeps_the_debt_needs_the_door` |
| D21 | A debt taken over from an auction does not count, so with two false sources any debt moves onto worthless collateral at once. Our first version had this hole, and our own attack found it. | caught by `door: attacks::a_repayment_hides_no_debt_taken_over` |
| D22 | A request that uses up exactly the limit is refused. | caught by `door: ceiling::the_ceiling_itself_is_allowed` |
| D23 | Giving the pool back leaves it closed. | caught by `door: attacks::a_false_high_price_ends_a_right_liquidation` |
| D24 | After giving the pool back, the door still acts as if it were in charge. | caught by `door: attacks::giving_the_pool_back_to_the_door_itself_locks_nothing` |
| D25 | Giving the pool back only offers the role, although the new admin signed too. | caught by `door: attacks::giving_the_pool_back_to_the_door_itself_locks_nothing` |
| D26 | Installing again leaves an old offer open, so somebody can take over a closed pool later. | caught by `door: owner::installing_again_withdraws_an_open_offer` |
| D27 | A pool that is already closed can be installed, and the number to go back to is lost. | caught by `door: compare::contracts_and_reference_agree_after_every_step` |
| D28 | Changing the number opens the pool for everybody. | caught by `door: owner::between_two_doors_the_pool_stays_closed` |
| D29 | The new number of the owner is forgotten. | caught by `door: owner::between_two_doors_the_pool_stays_closed` |
| D30 | Anybody can use the functions of the owner. | caught by `door: attacks::giving_the_pool_back_to_the_door_itself_locks_nothing` |
| D31 | The borrower signs only the call to the pool, so that signature also works outside the door. | caught by `door: attacks::a_blocker_can_borrow_the_collateral` |
| D32 | The payer signs only the call to the pool, so that signature also works outside the door. | caught by `door: attacks::a_repayment_hides_no_debt_taken_over` |
| D33 | The owner can set a rule that never lets anything pass, because the asset has no second source. | caught by `door: owner::a_rule_needs_a_policy_with_a_second_source` |
| D34 | Decimals are not converted, so a true price looks wrong. | caught by `door: compare::contracts_and_reference_agree_after_every_step` |
| D35 | A door that is not in charge fails without saying why. | caught by `door: owner::before_installation_the_pool_is_as_it_was` |
| D36 | An asset without a rule passes. | caught by `door: prices::an_asset_without_a_rule_or_a_policy_is_refused` |
| D37 | A borrower may end up with an asset that nobody judged. | caught by `door: prices::a_debt_that_the_request_does_not_name_fails` |
| D38 | Amounts are rounded down, so each loan can count up to one smallest unit less than its shares are worth. | caught by `door: attacks::a_repayment_hides_no_debt_taken_over` |
| D39 | The debt that shrank most decides, so paying back most of one small debt frees most of the collateral from the limit. | caught by `door: ceiling::collateral_counts_in_full_unless_every_debt_shrinks` |
| D40 | What has to stay after a repayment is rounded down, in favour of the borrower. | caught by `door: ceiling::splitting_an_exit_frees_nothing_more` |
| D41 | A new debt beside a repaid one is overlooked, so collateral leaves uncounted. | caught by `door: attacks::a_failure_that_is_caught_leaves_the_door_closed` |
| D42 | The part that is still owed is rounded down, in favour of the borrower. | caught by `door: ceiling::splitting_an_exit_frees_nothing_more` |
| D43 | Paying back in step no longer frees collateral from the limit. | caught by `door: ceiling::collateral_beyond_the_repaid_part_counts` |
| D44 | An amount so large that the math overflows counts as nothing. | caught by `door: ceiling::an_overflow_fails` |
| D45 | Collateral taken out beside an auction goes unseen. | caught by `door: blend::a_liquidator_who_keeps_the_debt_needs_the_door` |
| D46 | A flash loan beside an auction goes unseen. | caught by `door: blend::a_liquidator_who_keeps_the_debt_needs_the_door` |
| D47 | A liquidator who pays everything back and takes the collateral in the same request is refused. | caught by `door: blend::a_liquidator_who_repays_at_once_is_not_held_up` |
| D48 | The limit is checked against this hour only, not together with the hour before. | caught by `door: ceiling::a_blocker_pays_almost_nothing_and_the_owner_can_end_it` |
| D49 | A loan can hide behind a bad debt taken over from the insurance fund. | caught by `door: ceiling::a_bad_debt_taken_over_counts_like_a_loan` |
| D50 | What a bad debt from the insurance fund brings is not judged. | caught by `door: ceiling::a_bad_debt_taken_over_counts_like_a_loan` |
| D51 | If the role was offered to the owner by mistake, the door closes a pool that it has no power over. Our own attack found this one, too. | caught by `door: owner::install_fails_if_the_role_was_offered_to_the_owner` |
| D52 | A loan at a false price passes if it comes with a deposit. | caught by `door: attacks::a_false_high_price_ends_a_right_liquidation` |
| D53 | A flash loan at a false price passes. | caught by `door: attacks::one_loan_or_withdrawal_anywhere_in_a_list_is_judged` |
| D54 | A loan counts as something that is brought in, so it passes at any price. | caught by `door: attacks::a_false_high_price_ends_a_right_liquidation` |
| D55 | Collateral taken out counts as something that is brought in, so it leaves at any price. | caught by `door: attacks::one_loan_or_withdrawal_anywhere_in_a_list_is_judged` |
| D56 | A debt can be taken over from an auction at any price. | caught by `door: blend::a_fill_is_judged_by_what_it_brings` |
| D57 | While one source is wrong, a borrower can't end a liquidation, until the collateral is gone. An earlier version of the door did that. | caught by `door: attacks::a_false_high_price_ends_a_right_liquidation` |
| D58 | While a price is refused, a borrower can't end a liquidation by paying back. | caught by `door: attacks::a_liquidation_ends_at_any_price_as_without_the_door` |
| D59 | While a price is refused, a borrower can't end a liquidation with more collateral. | caught by `door: attacks::a_liquidation_ends_at_any_price_as_without_the_door` |
| D60 | While a price is refused, a list with a plain deposit in it needs more than the pool itself asks. | caught by `door: search::what_only_brings_something_passes_as_without_the_door` |
| D61 | An owner whose engine has failed looks for a missing rule. | caught by `door: owner::give_back_needs_nothing_but_the_owner` |

<details><summary>The exact changes</summary>

| Id | File | Original | Replacement |
|---|---|---|---|
| D01 | firebreak-door/src/lib.rs | `set_min(&c, &cfg, CLOSED); if after` | `if after` |
| D02 | firebreak-door/src/lib.rs | `Some(gap) if gap <= rule.max_gap_bps => Ok(())` | `Some(_) => Ok(())` |
| D03 | firebreak-door/src/lib.rs | `gap <= rule.max_gap_bps` | `gap < rule.max_gap_bps` |
| D04 | firebreak-door/src/lib.rs | `check.reason == NO_REFERENCE \|\| (ok && check.refs_used == 0)` | `check.reason == NO_REFERENCE` |
| D05 | firebreak-door/src/lib.rs | `check.reason == NO_REFERENCE \|\| (ok && check.refs_used == 0)` | `ok && check.refs_used == 0` |
| D06 | firebreak-door/src/lib.rs | `let mut bits = held_bits(held);` | `let mut bits = 0; let _ = held;` |
| D07 | firebreak-door/src/lib.rs | `SUPPLY_COLLATERAL \| WITHDRAW_COLLATERAL \| BORROW => add` | `WITHDRAW_COLLATERAL \| BORROW => add` |
| D08 | firebreak-door/src/lib.rs | `SUPPLY_COLLATERAL \| WITHDRAW_COLLATERAL \| BORROW => add` | `SUPPLY_COLLATERAL \| WITHDRAW_COLLATERAL => add` |
| D09 | firebreak-door/src/lib.rs | `if let Some(asset) = loan { add(asset.clone()); }` | `let _ = loan;` |
| D10 | firebreak-door/src/lib.rs | `auction.lot.keys().iter().for_each(&mut add);` | (removed) |
| D11 | firebreak-door/src/lib.rs | `if !ok { return Err(Why::CannotJudge); }` | (removed) |
| D12 | firebreak-door/src/lib.rs | `if check.tripped { return Err(Why::Abnormal); }` | (removed) |
| D13 | firebreak-door/src/lib.rs | `if matches!(call(&c), Ok(Ok(_))) {` | `if false && matches!(call(&c), Ok(Ok(_))) {` |
| D14 | firebreak-door/src/lib.rs | `.publish(e);` | `;` |
| D15 | firebreak-door/src/lib.rs | `1 => (now, 0),` | `1 => (0, 0),` |
| D16 | firebreak-door/src/lib.rs | `0 => (earlier, now), 1 => (now, 0), _ => (0, 0),` | `_ => (earlier, now),` |
| D17 | firebreak-door/src/lib.rs | `(debt * r.d_rate + taken * r.b_rate` | `(taken * r.b_rate` |
| D18 | firebreak-door/src/lib.rs | `(debt * r.d_rate + taken * r.b_rate` | `(debt * r.d_rate` |
| D19 | firebreak-door/src/lib.rs | `if after.liabilities.is_empty() { return Ok(Outcome::Done); }` | (removed) |
| D20 | firebreak-door/src/lib.rs | `let takes = loan.is_some() \|\| has(&[BORROW, WITHDRAW_COLLATERAL]);` | `let takes = loan.is_some() && has(&[BORROW, WITHDRAW_COLLATERAL]);` |
| D21 | firebreak-door/src/lib.rs | `return Err(Error::FillAlone); }` | `return Err(Error::FillAlone); } if has(&[FILL_LIQUIDATION, FILL_BAD_DEBT]) { return Ok(Outcome::Done); }` |
| D22 | firebreak-door/src/lib.rs | `if earlier + now > cap {` | `if earlier + now >= cap {` |
| D23 | firebreak-door/src/lib.rs | `set_min(&c, &c.get_config(), Self::normal(e.clone()));` | (removed) |
| D24 | firebreak-door/src/lib.rs | `let _ = c.try_accept_admin(); e.storage().instance().set(&Key::Installed, &false);` | `let _ = c.try_accept_admin();` |
| D25 | firebreak-door/src/lib.rs | `let _ = c.try_accept_admin();` | (removed) |
| D26 | firebreak-door/src/lib.rs | `c.propose_admin(&me); // withdraws` | `// withdraws` |
| D27 | firebreak-door/src/lib.rs | `if cfg.min_collateral == CLOSED {` | `if false {` |
| D28 | firebreak-door/src/lib.rs | `if Self::installed(e.clone()) {` | `if false && Self::installed(e.clone()) {` |
| D29 | firebreak-door/src/lib.rs | `e.storage().instance().set(&Key::Normal, &min_collateral); if` | `if` |
| D30 | firebreak-door/src/lib.rs | `Door::owner(e.clone()).require_auth();` | (removed) |
| D31 | firebreak-door/src/lib.rs | `from.require_auth(); if spender` | `if spender` |
| D32 | firebreak-door/src/lib.rs | `if spender != from { spender.require_auth(); }` | (removed) |
| D33 | firebreak-door/src/lib.rs | `\|\| policy.refs.is_empty()` | (removed) |
| D34 | firebreak-door/src/lib.rs | `rescale(used.price, decimals, rule.feed_decimals)` | `rescale(used.price, decimals, decimals)` |
| D35 | firebreak-door/src/lib.rs | `if !Door::installed(e.clone()) { return Err(Error::NotInstalled); }` | (removed) |
| D36 | firebreak-door/src/lib.rs | `Door::rule(e.clone(), asset.clone()).ok_or(Why::NoRule)?;` | `match Door::rule(e.clone(), asset.clone()) { Some(r) => r, None => return Ok(()) };` |
| D37 | firebreak-door/src/lib.rs | `if held_bits(&after) & !bits != 0 { return Err(Error::Unjudged); }` | (removed) |
| D38 | firebreak-door/src/lib.rs | `+ RATE - 1) / RATE` | `) / RATE` |
| D39 | firebreak-door/src/lib.rs | `parts.max().unwrap_or(0)` | `parts.min().unwrap_or(0)` |
| D40 | firebreak-door/src/lib.rs | `x / c + (x % c != 0) as i128` | `x / c` |
| D41 | firebreak-door/src/lib.rs | `_ => RATE, });` | `_ => 0, });` |
| D42 | firebreak-door/src/lib.rs | `Some(was) if now < was => mul_div_up(now, RATE, was),` | `Some(was) if now < was => now * RATE / was,` |
| D43 | firebreak-door/src/lib.rs | `mul_div_up(of(&before.collateral), owed, RATE)` | `of(&before.collateral)` |
| D44 | firebreak-door/src/lib.rs | `a.checked_mul(b).unwrap()` | `a.checked_mul(b).unwrap_or(0)` |
| D45 | firebreak-door/src/lib.rs | `has(&[BORROW, WITHDRAW_COLLATERAL]);` | `has(&[BORROW]);` |
| D46 | firebreak-door/src/lib.rs | `let takes = loan.is_some() \|\| has` | `let takes = has` |
| D47 | firebreak-door/src/lib.rs | `if after.liabilities.is_empty() { return Ok(Outcome::Done); }` | `if after.liabilities.is_empty() && !requests.iter().any(\|r\| r.request_type == FILL_LIQUIDATION) { return Ok(Outcome::Done); }` |
| D48 | firebreak-door/src/lib.rs | `if earlier + now > cap {` | `if now > cap {` |
| D49 | firebreak-door/src/lib.rs | `if takes && has(&[FILL_LIQUIDATION, FILL_BAD_DEBT]) {` | `if takes && has(&[FILL_LIQUIDATION]) {` |
| D50 | firebreak-door/src/lib.rs | `FILL_LIQUIDATION \| FILL_BAD_DEBT => {` | `FILL_LIQUIDATION => {` |
| D51 | firebreak-door/src/lib.rs | `if c.get_admin() != me { return Err(Error::NotInstalled); }` | (removed) |
| D52 | firebreak-door/src/lib.rs | `requests.iter().all(\|r\| BRINGS` | `requests.iter().any(\|r\| BRINGS` |
| D53 | firebreak-door/src/lib.rs | `let brings = loan.is_none() && requests` | `let brings = requests` |
| D54 | firebreak-door/src/lib.rs | `const BRINGS: [u32; 4] = [0, SUPPLY_COLLATERAL, 5, 9];` | `const BRINGS: [u32; 5] = [0, SUPPLY_COLLATERAL, BORROW, 5, 9];` |
| D55 | firebreak-door/src/lib.rs | `const BRINGS: [u32; 4] = [0, SUPPLY_COLLATERAL, 5, 9];` | `const BRINGS: [u32; 5] = [0, SUPPLY_COLLATERAL, WITHDRAW_COLLATERAL, 5, 9];` |
| D56 | firebreak-door/src/lib.rs | `const BRINGS: [u32; 4] = [0, SUPPLY_COLLATERAL, 5, 9];` | `const BRINGS: [u32; 5] = [0, SUPPLY_COLLATERAL, FILL_LIQUIDATION, 5, 9];` |
| D57 | firebreak-door/src/lib.rs | `const BRINGS: [u32; 4] = [0, SUPPLY_COLLATERAL, 5, 9];` | `const BRINGS: [u32; 3] = [0, SUPPLY_COLLATERAL, 5];` |
| D58 | firebreak-door/src/lib.rs | `const BRINGS: [u32; 4] = [0, SUPPLY_COLLATERAL, 5, 9];` | `const BRINGS: [u32; 3] = [0, SUPPLY_COLLATERAL, 9];` |
| D59 | firebreak-door/src/lib.rs | `const BRINGS: [u32; 4] = [0, SUPPLY_COLLATERAL, 5, 9];` | `const BRINGS: [u32; 3] = [0, 5, 9];` |
| D60 | firebreak-door/src/lib.rs | `const BRINGS: [u32; 4] = [0, SUPPLY_COLLATERAL, 5, 9];` | `const BRINGS: [u32; 3] = [SUPPLY_COLLATERAL, 5, 9];` |
| D61 | firebreak-door/src/lib.rs | `_ => return Err(Why::EngineFailed),` | `_ => return Err(Why::NoRule),` |

</details>

## The switch

| Id | What goes wrong | Result |
|---|---|---|
| S01 | The door closes and the pool stays open, so anybody can borrow straight at the pool. | caught by `switch: attacks::a_door_of_another_pool_can_be_named_and_takes_nothing` |
| S02 | A pool that its owners froze rests on ice, where Blend's own rule can open it. | caught by `switch: attacks::between_two_doors_nobody_borrows_if_the_owners_stop_the_pool_first` |
| S03 | When Blend refuses to close the pool, the door leaves it open and says nothing. | caught by `switch: attacks::the_insurance_cannot_keep_the_pool_open_from_the_middle_of_a_loan` |
| S04 | When Blend refuses to open a frozen pool, its owners get it back frozen, and nobody can deposit. | caught by `switch: owners::the_way_out_does_not_depend_on_the_insurance` |
| S05 | While many of those who insure the pool want to leave, its owners can't take it back from the door. | caught by `switch: attacks::no_request_opens_the_frozen_pool_or_adds_debt_at_a_bad_price` |
| S06 | A pool whose owners leave the status to Blend's own rule lends nothing any more. | caught by `switch: owners::blends_own_rule_decides_if_the_owners_want_that` |
| S07 | The closed pool can rest at status 0, where anybody can borrow. | caught by `switch: owners::a_switch_never_rests_open` |
| S08 | A switch can be deployed with any status for the closed pool, also an open one. | caught by `switch: owners::a_switch_never_rests_open` |
| S09 | Anybody can replace the offer that the owners made. | caught by `switch: attacks::a_door_of_another_pool_can_be_named_and_takes_nothing` |
| S10 | Owners who sign the hand-over at somebody else's switch lose their status admin. | caught by `switch: attacks::of_two_switches_only_one_is_in_charge` |
| S11 | A pool that its owners froze opens with the first request through the door. | caught by `switch: attacks::between_two_doors_nobody_borrows_if_the_owners_stop_the_pool_first` |
| S12 | The first request through the door opens a pool that its owners never opened. | caught by `switch: owners::a_pool_that_was_never_opened_stays_shut` |
| S13 | A pool that Blend's own rule governs is held open from now on. | caught by `switch: owners::blends_own_rule_decides_if_the_owners_want_that` |
| S14 | When a successor hands the pool to a door, the former owners stay in command of it. | caught by `switch: owners::a_former_owner_has_no_say_left` |
| S15 | Anybody can take the status admin, and with it the pool. | caught by `switch: attacks::a_signature_that_covers_too_little_loses_nothing` |
| S16 | Former owners can still choose where the pool rests, until the successor's door is in charge. | caught by `switch: attacks::between_two_doors_nobody_borrows_if_the_owners_stop_the_pool_first` |
| S17 | While the door is in charge, the owners can't choose where the pool rests. | caught by `switch: attacks::between_two_doors_nobody_borrows_if_the_owners_stop_the_pool_first` |
| S18 | Anybody can choose where the pool rests. | caught by `switch: attacks::between_two_doors_nobody_borrows_if_the_owners_stop_the_pool_first` |
| S19 | The owners' choice where the pool rests counts only from the next request on. | caught by `switch: owners::the_owners_choose_where_the_pool_rests` |
| S20 | A call of `close` says that it worked, although no door is in charge and nothing is closed. | caught by `switch: attacks::of_two_switches_only_one_is_in_charge` |
| S21 | After Blend's own rule opened the pool, nobody can close it with a call. | caught by `switch: limits::update_status_at_a_pool_on_ice` |
| S22 | Anybody can offer the role to themselves and take the pool. | caught by `switch: attacks::two_owners_pass_the_pool_on_in_any_order` |
| S23 | The role moves to somebody who has not agreed. | caught by `switch: attacks::a_signature_that_covers_too_little_loses_nothing` |
| S24 | A door can close a pool whose status admin it didn't get, and never open it again. | caught by `switch: attacks::of_two_switches_only_one_is_in_charge` |
| S25 | Somebody who was offered the status admin before the door came can take it afterwards. | caught by `switch: owners::the_status_admin_waits_for_a_new_owner_who_has_not_signed` |
| S26 | The owners get the role back, but not the status admin. | caught by `switch: attacks::a_second_pool_on_the_same_status_admin_loses_its_stop` |
| S27 | Anybody can open the pool with one call. | caught by `switch: owners::only_the_door_gets_in` |
| S28 | A change of another pool setting is reported as done, and nothing happened. | caught by `switch: owners::everything_but_the_status_is_refused` |
| S29 | Any other number opens the pool, also one that is meant to keep it closed. | caught by `switch: owners::everything_but_the_status_is_refused` |
| S30 | Anybody can stop the pool, or lift a stop by its owners. | caught by `switch: owners::only_the_door_gets_in` |
| S31 | A stop by the owners ends at once. | caught by `switch: attacks::between_two_doors_nobody_borrows_if_the_owners_stop_the_pool_first` |
| S32 | When the owners end their stop, the pool stands open until the next request. | caught by `switch: attacks::a_frozen_pool_stays_frozen_whatever_the_insurance_does` |
| S33 | Anybody can send requests past the door. | caught by `switch: owners::only_the_door_gets_in` |
| S34 | After Blend's own rule opened the pool, the door pays a loan at a false price. | caught by `switch: attacks::no_request_opens_the_pool_on_ice_or_adds_debt_at_a_bad_price` |
| S35 | Anybody can ask for a flash loan past the door. | caught by `switch: owners::only_the_door_gets_in` |
| S36 | After Blend's own rule opened the pool, the door pays a flash loan at a false price. | caught by `switch: limits::update_status_at_a_pool_on_ice` |
| S37 | A change that a status admin can't make is reported as done. | caught by `switch: owners::everything_but_the_status_is_refused` |
| S38 | Owners who name somebody else's door by mistake give their pool away. | caught by `switch: attacks::an_offer_to_a_strange_door_can_be_taken_back_until_it_is_used` |
| S39 | If the old door gives the pool straight to a successor's door, the former owners can still choose where it rests. | caught by `switch: attacks::between_two_doors_nobody_borrows_if_the_owners_stop_the_pool_first` |

<details><summary>The exact changes</summary>

| Id | File | Original | Replacement |
|---|---|---|---|
| S01 | firebreak-switch/src/lib.rs | `set(&e, Key::Closed, closed);` | `set(&e, Key::Closed, false);` |
| S02 | firebreak-switch/src/lib.rs | `if owners == LEVEL_FROZEN { via.set_status(&c.address, &LEVEL_FROZEN); } else if get(e, Key::Closed) {` | `if get(e, Key::Closed) {` |
| S03 | firebreak-switch/src/lib.rs | `via.set_status(&c.address, &get(e, Key::Rest));` | `let _ = via.try_set_status(&c.address, &get::<u32>(e, Key::Rest));` |
| S04 | firebreak-switch/src/lib.rs | `let _ = via.try_set_status(&c.address, &LEVEL_ON_ICE);` | (removed) |
| S05 | firebreak-switch/src/lib.rs | `via.try_set_status(&c.address, &owners).is_err()` | `{ via.set_status(&c.address, &owners); false }` |
| S06 | firebreak-switch/src/lib.rs | `c.update_status(); // Blend's own rule decides: active, on ice or frozen` | (removed) |
| S07 | firebreak-switch/src/lib.rs | `if ![LEVEL_ON_ICE, LEVEL_FROZEN].contains(&pool_status) {` | `if ![0, LEVEL_ON_ICE, LEVEL_FROZEN].contains(&pool_status) {` |
| S08 | firebreak-switch/src/lib.rs | `set_rest(&e, closed_status);` | `set(&e, Key::Rest, closed_status);` |
| S09 | firebreak-switch/src/lib.rs | `pub fn hand_over(e: Env, door: Address, live_until_ledger: u32) -> Result<(), Error> { require_admin(&e);` | `pub fn hand_over(e: Env, door: Address, live_until_ledger: u32) -> Result<(), Error> {` |
| S10 | firebreak-switch/src/lib.rs | `if theirs != owner \|\| ![Some(owner.clone()), Some(me.clone())].contains(&now) {` | `if theirs != owner {` |
| S11 | firebreak-switch/src/lib.rs | `s @ (0 \| LEVEL_ON_ICE \| LEVEL_FROZEN) => s,` | `s @ (0 \| LEVEL_ON_ICE) => s,` |
| S12 | firebreak-switch/src/lib.rs | `SETUP => LEVEL_FROZEN,` | `SETUP => 0,` |
| S13 | firebreak-switch/src/lib.rs | `_ => LEVEL_UNSTABLE,` | `_ => 0,` |
| S14 | firebreak-switch/src/lib.rs | `set(&e, Key::Owner, owner); set(&e, Key::Status, status);` | `set(&e, Key::Status, status);` |
| S15 | firebreak-switch/src/lib.rs | `pub fn return_status_admin(e: Env, to: Address, live_until_ledger: u32) { require_admin(&e);` | `pub fn return_status_admin(e: Env, to: Address, live_until_ledger: u32) {` |
| S16 | firebreak-switch/src/lib.rs | `if door == Some(admin.clone()) {` | `if door.is_some() {` |
| S17 | firebreak-switch/src/lib.rs | `if door == Some(admin.clone()) { get(e, Key::Owner) } else { admin }` | `let _ = door; admin` |
| S18 | firebreak-switch/src/lib.rs | `owner(&e).require_auth(); set_rest(&e, pool_status);` | `set_rest(&e, pool_status);` |
| S19 | firebreak-switch/src/lib.rs | `set_rest(&e, pool_status); if get(&e, Key::Closed) { settle(&e); }` | `set_rest(&e, pool_status);` |
| S20 | firebreak-switch/src/lib.rs | `if !get::<bool>(&e, Key::Closed) { return Err(Error::NotClosed); }` | (removed) |
| S21 | firebreak-switch/src/lib.rs | `return Err(Error::NotClosed); } settle(&e);` | `return Err(Error::NotClosed); }` |
| S22 | firebreak-switch/src/lib.rs | `pub fn propose_admin(e: Env, new_admin: Address) { require_admin(&e);` | `pub fn propose_admin(e: Env, new_admin: Address) {` |
| S23 | firebreak-switch/src/lib.rs | `offer.require_auth();` | (removed) |
| S24 | firebreak-switch/src/lib.rs | `if c.get_owner() != Some(me.clone()) { return Err(Error::NotReady); }` | (removed) |
| S25 | firebreak-switch/src/lib.rs | `c.transfer_ownership(if home { &owner } else { &me }, &e.ledger().sequence()); if home {` | `if home { c.transfer_ownership(&owner, &e.ledger().sequence());` |
| S26 | firebreak-switch/src/lib.rs | `if home { &owner } else { &me }` | `&me` |
| S27 | firebreak-switch/src/lib.rs | `) -> Result<(), Error> { require_admin(&e); let cfg = pool_client(&e).get_config();` | `) -> Result<(), Error> { let cfg = pool_client(&e).get_config();` |
| S28 | firebreak-switch/src/lib.rs | `if !same \|\| !(closed \|\| min_collateral == cfg.min_collateral) {` | `if !(closed \|\| min_collateral == cfg.min_collateral) {` |
| S29 | firebreak-switch/src/lib.rs | `if !same \|\| !(closed \|\| min_collateral == cfg.min_collateral) {` | `if !same {` |
| S30 | firebreak-switch/src/lib.rs | `pub fn set_status(e: Env, pool_status: u32) { require_admin(&e);` | `pub fn set_status(e: Env, pool_status: u32) {` |
| S31 | firebreak-switch/src/lib.rs | `set(&e, Key::Status, pool_status); settle(&e);` | `settle(&e);` |
| S32 | firebreak-switch/src/lib.rs | `set(&e, Key::Status, pool_status); settle(&e);` | `set(&e, Key::Status, pool_status);` |
| S33 | firebreak-switch/src/lib.rs | `to: Address, requests: Vec<pool::Request>, ) -> pool::Positions { require_admin(&e);` | `to: Address, requests: Vec<pool::Request>, ) -> pool::Positions {` |
| S34 | firebreak-switch/src/lib.rs | `if get(&e, Key::Closed) { settle(&e); } pool_client(&e).submit` | `pool_client(&e).submit` |
| S35 | firebreak-switch/src/lib.rs | `flash_loan: pool::FlashLoan, requests: Vec<pool::Request>, ) -> pool::Positions { require_admin(&e);` | `flash_loan: pool::FlashLoan, requests: Vec<pool::Request>, ) -> pool::Positions {` |
| S36 | firebreak-switch/src/lib.rs | `if get(&e, Key::Closed) { settle(&e); } pool_client(&e).flash_loan` | `pool_client(&e).flash_loan` |
| S37 | firebreak-switch/src/lib.rs | `_metadata: pool::ReserveConfig, ) -> Result<(), Error> { Err(Error::StatusOnly)` | `_metadata: pool::ReserveConfig, ) -> Result<(), Error> { Ok(())` |
| S38 | firebreak-switch/src/lib.rs | `if theirs != owner \|\| ![Some(owner.clone()), Some(me.clone())].contains(&now) {` | `if ![Some(owner.clone()), Some(me.clone())].contains(&now) {` |
| S39 | firebreak-switch/src/lib.rs | `if door == Some(admin.clone()) {` | `if get(e, Key::Closed) {` |

</details>
