# What we tried against the door, and what held

[The door](DOOR.md) is a contract that has not been audited. So we attacked it ourselves, with tests written separately from the contract, against Blend's deployed pool code. This is the list, with what worked.

"Refused" and "held" mean that our tests found no way through. Lines in **bold** worked, now or in an earlier version of the contract. Every test is in [`contracts/firebreak-door/src/test`](../contracts/firebreak-door/src/test).

## Past the door

| What we tried | What happened | Test |
|---|---|---|
| Borrow, take collateral out while in debt, or keep a flash loan, straight at the pool | Refused by Blend | `at_the_maximum_debt_cannot_grow_and_collateral_cannot_leave` |
| The same with Blend's third way in, `submit_with_allowance` | Refused by Blend | `submit_with_allowance_is_closed_too` |
| Every kind of request, alone and in every pair, from below zero to the largest amount, while a price is far too high or too low. At the pool, with an allowance, as a flash loan and at the door. By somebody in debt, somebody without one, and somebody who is being liquidated | Nobody who still owed something had got a loan or collateral, in 118,800 calls, run twice: on the native code and on the built files | `nobody_in_debt_gets_anything_while_a_price_is_too_high`, `..._too_low` |

## In the middle of a request

| What we tried | What happened | Test |
|---|---|---|
| Call the pool, the door, the policy engine and the price feed from inside a flash loan, 26 calls | Only the question for a price got an answer | `nothing_can_be_called_in_the_middle_of_a_flash_loan`, `a_flash_loan_receiver_cannot_call_back` |
| The same calls from a wallet that is a contract, while the door asks for its signature | The pool was still closed. Five calls worked that need no price, such as taking back a deposit that is no collateral | `a_wallet_contract_finds_the_pool_closed_while_it_signs` |
| The same calls from a token or a price feed that has code of its own, while a list that only brings something runs through the door | Nothing worked | `a_token_or_a_feed_with_its_own_code_gets_no_further` |
| Make the door fail or refuse in eight ways, catch the error, and go on at the pool in the same transaction | Closed after each | `a_failure_that_is_caught_leaves_the_door_closed` |
| Use a signature for more, for another receiver, at the pool, or twice | Worth nothing | `a_signature_covers_exactly_one_request` |

## Wrong prices

| What we tried | What happened | Test |
|---|---|---|
| A price that is wrong for one round, too high or too low | Refused | `a_bad_price_is_refused_and_recorded`, `a_low_price_is_refused_too` |
| Hold it for two and a half hours, until the feed's own history calls it normal | Refused, because the second source disagrees | `a_bad_price_held_for_hours_never_passes` |
| Hide the asset with the wrong price in new collateral, an old debt, a flash loan or an auction | Refused | `every_asset_held_or_asked_for_counts_and_no_other`, `a_fill_is_judged_by_what_it_brings` |
| No price, an old price, too little history, a silent second source, a silent price source of the pool | Refused | `missing_stale_or_too_little_history_is_refused`, `without_a_second_source_nothing_passes`, `a_silent_pool_oracle_is_refused` |
| Let the pool use another price than the one that was judged, or other decimals | Refused | `the_price_the_pool_uses_must_be_the_judged_one`, `decimals_are_converted` |
| Two honest sources that differ by almost as much as the rule allows, both times in the borrower's favour | The loan is larger, 773 dollars instead of 675 against 1,000. The collateral still covers it | `honest_sources_that_differ_leave_no_debt_open` |
| **Two second sources, one of them wrong together with the feed** | **Passes.** One that agrees is enough for the engine, so two are only as good as the weaker one. They help when one goes silent | `of_two_second_sources_the_weaker_one_decides` |
| **Move only one of the two sources, so that honest people in debt are refused** | **Works, for as long as the two disagree.** Deposits, repayments, ending one's own liquidation and leaving without a debt go on | `a_bad_price_is_refused_and_recorded`, `a_request_that_ends_without_debt_is_never_refused` |
| **Start somebody's liquidation at a false price, then keep one source wrong, so that they can't end it** | **Worked in an earlier version.** Only paying back everything helped, and after about 33 minutes the collateral went for nothing. Now more collateral or a smaller debt ends it at any price, as without the door | `one_wrong_source_keeps_nobody_from_ending_a_liquidation`, `a_liquidation_ends_at_any_price_as_without_the_door` |
| Compare what only brings something in (deposits, more collateral, repayments, the end of one's own liquidation) with the same pool without a door, at true, false and missing prices | The same answer and the same balances for every list, 140,592 lists on the native code and as many on the built files | `what_only_brings_something_passes_as_without_the_door` |
| Hide one loan or one withdrawal in a list of requests that need no price, at the start, in the middle and at the end | Refused | `one_loan_or_withdrawal_anywhere_in_a_list_is_judged`, `one_request_that_takes_is_found_at_every_place` |
| **End a liquidation that is right, while the pool reads a false high price** | **Works, as at every Blend pool.** It buys no loan, and anybody can start the liquidation again | `a_false_high_price_ends_a_right_liquidation` |
| **Feed and second source wrong together** | **Passes.** So does a second source that only repeats the feed, which the engine can't see. Then only the hourly ceiling is left | `a_slow_climb_that_fools_both_sources_meets_the_ceiling` |

## Past the ceiling, with both sources wrong

| What we tried | What happened | Test |
|---|---|---|
| **Move a debt onto worthless collateral through a liquidation** | **Worked in an earlier version, because such a debt didn't count.** Now it counts like a loan | `a_debt_taken_over_counts_like_a_loan` |
| The same in slices, from three debts and by three people | Together they won less than was counted | `debts_taken_over_in_slices_share_one_ceiling` |
| Hide a loan, a withdrawal or a flash loan beside such a debt | Refused | `a_liquidator_who_keeps_the_debt_needs_the_door` |
| Hide such a debt behind a repayment, made before it or by somebody else | It counts | `a_repayment_hides_no_debt_taken_over` |
| Take over a bad debt from the pool's insurance fund and keep it | It counts like a loan | `a_bad_debt_taken_over_counts_like_a_loan` |
| Split an exit into steps, or shrink one debt and not the other, 4,000 random cases each | No more is free than the exact part | `what_is_not_counted_never_leaves_a_debt_worse_covered`, `splitting_an_exit_frees_nothing_more` |
| Repay or deposit, to make room for another loan | It makes none. What only brings something isn't counted either way | `what_only_brings_something_leaves_the_ceiling_alone` |
| Loans so small that rounding might lose them | All of them counted | `many_tiny_loans_add_up` |
| Borrow just before and just after the full hour, or wait until the count expires | No 60 minutes above the ceiling. The count is kept for a day and needed for two hours | `any_sixty_minutes_stay_under_the_ceiling`, `the_count_lives_longer_than_it_is_needed` |
| Five people who set both prices as they like and make random calls together, 425,647 calls in 29,050 cases | No call left more debt without cover than the ceiling counted. Left out are the people whose auction is being filled, because what that takes from them is Blend's own rule. With the hole above put back, the same test finds it by itself | `no_call_opens_more_debt_than_the_ceiling_counted` |
| **Use the ceiling up, so that nobody else can borrow** | **Works, for one to two hours, for little more than fees.** It takes no money of one's own if another pool lends the collateral. A higher ceiling ends it at once | `a_blocker_pays_almost_nothing_and_the_owner_can_end_it`, `a_blocker_can_borrow_the_collateral` |

## The owner's functions, and size

| What we tried | What happened | Test |
|---|---|---|
| Call them as a stranger | Refused | `only_the_owner_gets_in` |
| **Install the door after the role was offered to the owner by mistake** | **Worked in an earlier version, and closed a pool that the door had no power over.** Now `install` refuses | `install_fails_if_the_role_was_offered_to_the_owner` |
| Do something with the offer before `install` | Nobody but the owner can, and the door does nothing until then | `nothing_happens_between_the_offer_and_install` |
| Give the pool back to the door itself, or in the middle of a liquidation | Nothing gets stuck, and the liquidation goes on | `giving_the_pool_back_to_the_door_itself_locks_nothing`, `giving_back_during_a_liquidation_changes_nothing_in_it` |
| **Take collateral out while one door replaces another at a wrong price** | **Worked with our earlier advice, which was to stop the pool in between.** With the steps in DOOR.md it stays closed | `between_two_doors_the_pool_stays_closed` |
| Eight assets in one request, the most that the policy engine can judge for one pool | It fits: 62 of 400 million instructions, 121 of 400 ledger entries and 19 of 40 MiB of memory, on the built contract files. People in debt can't use a ninth asset | `eight_assets_at_once_still_fit_into_a_transaction` |
| Amounts too large for the door's arithmetic | The call fails, they never count as nothing. Stellar's own assets have 7 decimals and don't get there. With 18 decimals it takes more than 170 million tokens in one position, which can then only repay everything and leave | `an_overflow_fails` |

## Open, and not tried

**Open by Blend's own design:** liquidations, and the sales of the pool's insurance fund, run straight at the pool, also at a wrong price. The door doesn't see them, and Blend has no setting that stops them. A pool with the door still needs somebody who bids, as every Blend pool does.

**Not tried:** these tests ran on a simulated ledger, not on a network with its fees, its order of transactions and its archived entries. The simplest of the attacks also run on Stellar's test network, every few minutes until 12 January 2027 ([ATTACK-LOG.md](ATTACK-LOG.md)). Small stand-ins took the place of Blend's real insurance fund, and all tokens but one were Stellar's own kind, not contracts with code of their own. We did not try an owner who steals, and nobody outside this project has audited the contract.

## Run it yourself

```sh
cargo test --locked -p firebreak-door
```

This runs all of the above, with every kind of request alone and 16 cases of random calls, always the same ones.

It takes about 7 minutes on GitHub's machines ([a run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52166437985)). They also did a longer search, by [`door-long-runs.yml`](../.github/workflows/door-long-runs.yml): [the run of 27 December 2026](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52169658305). It did everything twice, on the contract's native code and on the built files in [`deployments/wasm`](../deployments/wasm), which are the ones on the test network.

These counts are for the present version of the door, and for no other. The first characters of each file's SHA-256 stand beside them. An earlier version had a longer search, and its counts are not added here.

| Search | Native code | Built files |
|---|---|---|
| SHA-256 of the file | `lib.rs`, `55fd5a2a765ee1f2` | `firebreak_door.wasm`, `4da09276caaa09cb` |
| Every kind of request, alone and in every pair | 118,800 calls | 118,800 calls |
| One request that takes something, hidden in a list | 67,776 lists | 67,776 lists |
| Lists that only bring something, with and without the door | 140,592 lists | 140,592 lists |
| Random calls by five people | 260,629 calls in 17,800 cases | 165,018 calls in 11,250 cases |

Most of these lists fail, and that is part of the test: 66,384 of the 67,776, and 130,194 of the 140,592. The second kind fails without the door too, list by list.

We found no way past the door in any of them. The run also puts the hole back that we had, to see whether the random calls find it. They do, in half a minute. Then it puts in two mistakes that the door never had, a withdrawal or a loan that counts as bringing something in. The lists find both.

GitHub marks this run as failed, because of one other test. That one ran the door on a copy of the pool code of BLNT Fixed, where 82 of 83 tests passed. In the last one we swap a token's code, and that pool then refused a request which the test expected to go through. Nothing got out. The mistake was in the set-up of our test. We corrected that, and then [all 83 passed](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52178293903), with the door unchanged. The long search did not run on BLNT Fixed's code.

The log of the run names the seed of every 50 random cases, so each of them can be repeated. The same on your own machine:

```sh
export CARGO_PROFILE_DEV_OPT_LEVEL=2 # faster, because the tests interpret contract files
DOOR_PAIRS=1 cargo test --locked -p firebreak-door -- --skip no_call_opens_more_debt # about an hour
PROPTEST_CASES=50 PROPTEST_RNG_SEED=20000 cargo test --locked -p firebreak-door no_call_opens_more_debt
FIREBREAK_WASM_DIR=$PWD/deployments/wasm cargo test --locked -p firebreak-door # on the built files
```
