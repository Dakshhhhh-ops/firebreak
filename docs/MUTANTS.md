# Breaking the contracts on purpose

Passing tests only mean something if they fail when the code is wrong. So we put real mistakes into the contracts, one at a time, and check whether a test notices. A mistake that no test notices has "survived". It is either harmless or a missing test, and every one is listed below.

| Contract | Mistakes | Caught | Survived | Didn't compile | Timed out | Not run yet |
|---|---|---|---|---|---|---|
| The rule (firebreak-core) | 23 | 23 | 0 | 0 | 0 | 0 |
| The guardian | 15 | 15 | 0 | 0 | 0 | 0 |
| The policy engine | 16 | 16 | 0 | 0 | 0 | 0 |

Run from 2026-12-24T01:31Z to 2026-12-24T01:35Z (UTC), on commit `aaf1fa2`, plus the tests we added for the mistakes nobody noticed at first. The raw results on the final contract code are in `scripts/mutants/results.jsonl`; the first core run was on an earlier round and is not in there.

We picked the 54 mistakes by hand. The counts say how the tests do on these. They are not a coverage figure. A mistake that doesn't compile or times out doesn't count as caught. The named test is the first one that failed; others may fail too.

Before any result counts, the unbroken code has to pass and a known mistake has to be caught. A mistake that gets past the native tests also has to get past the same tests on the built WASMs. Run it with `node scripts/mutants/run.ts`: it works on a copy and never changes the repo's contracts. The list is `scripts/mutants/list.ts`, and the script writes this file.

## Nobody noticed at first

12 of the 54 got past the tests we had when they were first tried.

- **C03. A price dated up to an hour in the future counts as fresh.** A missing test. The tests only tried a price dated thousands of years ahead, never one just past the 60 second limit. Now caught by `core: a_price_dated_more_than_a_minute_ahead_is_junk`.
- **C06. With exactly the required history the brake stays off for one more round.** A missing test. The history was always far too short or more than enough, never exactly the minimum. Now caught by `core: exactly_the_required_history_is_enough`.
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

## The rule (firebreak-core)

| Id | What goes wrong | Result |
|---|---|---|
| C01 | A move of exactly the allowed size stops the pool. | caught by `core: threshold_is_exclusive` |
| C02 | A stale price is judged as if it were current. | caught by `core: unusable_feeds_never_trip` |
| C03 | A price dated up to an hour in the future counts as fresh. | caught by `core: a_price_dated_more_than_a_minute_ahead_is_junk` |
| C04 | One record sent many times fills the history, so one bad print owns the median. | caught by `core: a_gap_or_repeated_timestamps_do_not_count_as_history` |
| C05 | After a gap in the feed, day-old prices decide what is normal. | caught by `core: a_gap_or_repeated_timestamps_do_not_count_as_history` |
| C06 | With exactly the required history the brake stays off for one more round. | caught by `core: exactly_the_required_history_is_enough` |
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
| G14 | Depositors who queue 75% of the backstop can block every freeze. | caught by `guardian: a_draining_backstop_cannot_block_a_freeze` |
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
