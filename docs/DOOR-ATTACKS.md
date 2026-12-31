# What we tried against the lock, and what held

[The lock](DOOR.md) is a contract that has not been audited. So we attacked it ourselves, with tests written separately from the contract, against Blend's deployed pool code. This is the list, with what worked.

"Refused" and "held" mean that our tests found no way through. Lines in **bold** worked, now or in an earlier version of the contract. Every test is in [`contracts/firebreak-door/src/test`](../contracts/firebreak-door/src/test). [The switch](#the-switch), which lets the lock work where a pool's admin can only set the status, has a list of its own further down.

## Past the lock

| What we tried | What happened | Test |
|---|---|---|
| Borrow, take collateral out while in debt, or keep a flash loan, straight at the pool | Refused by Blend | `at_the_maximum_debt_cannot_grow_and_collateral_cannot_leave` |
| The same with Blend's third way in, `submit_with_allowance` | Refused by Blend | `submit_with_allowance_is_closed_too` |
| Every kind of request, alone and in every pair, from below zero to the largest amount, while a price is far too high or too low. At the pool, with an allowance, as a flash loan and at the lock. By somebody in debt, somebody without one, and somebody who is being liquidated | Nobody who still owed something had got a loan or collateral, in 118,800 calls, run twice: on the native code and on the built files | `nobody_in_debt_gets_anything_while_a_price_is_too_high`, `..._too_low` |

## In the middle of a request

| What we tried | What happened | Test |
|---|---|---|
| Call the pool, the lock, the policy engine and the price feed from inside a flash loan, 26 calls | Only the question for a price got an answer | `nothing_can_be_called_in_the_middle_of_a_flash_loan`, `a_flash_loan_receiver_cannot_call_back` |
| The same calls from a wallet that is a contract, while the lock asks for its signature | The pool was still closed. Five calls worked that need no price, such as taking back a deposit that is no collateral | `a_wallet_contract_finds_the_pool_closed_while_it_signs` |
| The same calls from a token or a price feed that has code of its own, while a list that only brings something runs through the lock | Only the question for a price got an answer | `a_token_or_a_feed_with_its_own_code_gets_no_further` |
| Make the lock fail or refuse in eight ways, catch the error, and go on at the pool in the same transaction | Closed after each | `a_failure_that_is_caught_leaves_the_door_closed` |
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
| **Start somebody's liquidation at a false price, then keep one source wrong, so that they can't end it** | **Worked in an earlier version.** Only paying back everything helped, and after about 33 minutes the collateral went for nothing. Now more collateral or a smaller debt ends it at any price, as without the lock | `one_wrong_source_keeps_nobody_from_ending_a_liquidation`, `a_liquidation_ends_at_any_price_as_without_the_door` |
| Compare what only brings something in (deposits, more collateral, repayments, the end of one's own liquidation) with the same pool without a lock, at true, false and old prices | The same answer and the same balances for every list, 140,592 lists on the native code and as many on the built files | `what_only_brings_something_passes_as_without_the_door` |
| Hide one loan or one withdrawal in a list of requests that need no price, at the start, in the middle and at the end | Refused | `one_loan_or_withdrawal_anywhere_in_a_list_is_judged` |
| The same with every kind of request that takes something, at every place, while a price is false | Nobody who still owed something had got a loan or collateral | `one_request_that_takes_is_found_at_every_place` |
| **End a liquidation that is right, while the pool reads a false high price** | **Works, as at every Blend pool.** It buys no loan, and anybody can start the liquidation again | `a_false_high_price_ends_a_right_liquidation` |
| **Feed and second source wrong together** | **Passes.** So does a second source that only repeats the feed, which the engine can't see. Then only the hourly ceiling is left | `a_slow_climb_that_fools_both_sources_meets_the_ceiling` |

### The same false price, again and again

At YieldBlox on 22 February 2026 the pool's own check refused the bad price once, then took it when it came again. Here the same February lie, 100 times the price, comes every round, with a complete history. After each round, 100 USTRY that are good for a $67 loan ask for $68:

| Rounds in a row | Second source honest | Both lie, second source decides | Both lie, jump check alone |
|---|---|---|---|
| 1 to 10 | Refused | Not covered | Refused |
| 11 to 19 | Refused | Not covered | Not covered |
| 20, 95 minutes after the first | Refused | **Paid** | **Paid** |
| up to 60 | Refused | | |

Until the 20th the lowest price of the window is still a true one. Test: `the_same_false_price_n_times_in_a_row` in [`worst.rs`](../contracts/firebreak-door/src/test/worst.rs).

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
| **Install the lock after the role was offered to the owner by mistake** | **Worked in an earlier version, and closed a pool that the lock had no power over.** Now `install` refuses | `install_fails_if_the_role_was_offered_to_the_owner` |
| Do something with the offer before `install` | Nobody but the owner can, and the lock does nothing until then | `nothing_happens_between_the_offer_and_install` |
| Give the pool back to the lock itself, or in the middle of a liquidation | Nothing gets stuck, and the liquidation goes on | `giving_the_pool_back_to_the_door_itself_locks_nothing`, `giving_back_during_a_liquidation_changes_nothing_in_it` |
| **Take collateral out while one lock replaces another at a wrong price** | **Worked with our earlier advice, which was to stop the pool in between.** With the steps in DOOR.md it stays closed | `between_two_doors_the_pool_stays_closed` |
| Eight assets in one request, the most that the policy engine can judge for one pool | It fits: 62 of 400 million instructions, 121 of 400 ledger entries and 19 of 40 MiB of memory, on the built contract files, with our light test feeds. We haven't measured eight with real price contracts, which [need more](SWITCH.md#costs-and-checks). People in debt can't use a ninth asset | `eight_assets_at_once_still_fit_into_a_transaction` |
| Amounts too large for the lock's arithmetic | The call fails, they never count as nothing. Stellar's own assets have 7 decimals and don't get there. With 18 decimals it takes more than 170 million tokens in one position, which can then only repay everything and leave | `an_overflow_fails` |

## The switch

Some pools have an admin that can only set the pool's status. There the lock can't use the minimum collateral. [A second contract, the switch](../contracts/firebreak-switch/src/lib.rs), stands between the two and closes the pool by its status, at one of two levels, on ice or frozen, as the owners choose. We attacked it at both levels, together with the lock, Blend's deployed pool code and the deployed status admin. Every test is in [`contracts/firebreak-switch/src/test`](../contracts/firebreak-switch/src/test).

A status stops less than the lock's own number. The first two lines say what that means.

| What we tried | What happened | Test |
|---|---|---|
| **Whether a status protects collateral as the lock's own number does** | **It doesn't.** While a price is false, people in debt can still take some out. The lenders can lose what people already owe, also what the lock lent them before at good prices, but nothing on top of it. The hourly ceiling limits how fast that debt grows, not how much it becomes | `collateral_still_leaves_at_a_false_price`, `the_ceiling_limits_debt_by_the_hour_not_in_total` |
| **Whether anything but the switch can lift the closed status** | **On ice, Blend's own rule can.** Then anybody can close the pool again, and so does the next request through the lock. We found nothing that lifts a frozen pool | `update_status_at_a_pool_on_ice`, `a_frozen_pool_stays_frozen_whatever_the_insurance_does` |
| **Ask the lock for a loan at a false price while the ice is lifted** | **It paid in an earlier version, and left the pool open.** Now the switch closes the pool first | `update_status_at_a_pool_on_ice` |
| **Lock somebody in whose loan is being liquidated,** by keeping one of the two price sources wrong | **Worked in an earlier version.** Now they can repay, add collateral and end it at any price, if nothing leaves the pool in the same request | `whoever_is_liquidated_can_pay_back_or_add_collateral_at_any_price` |
| **End a liquidation that was right, while the pool's price is too high** | **Works, as at every Blend pool.** Anybody can start it again | `a_false_high_price_ends_a_right_liquidation` |
| Borrow, or keep a flash loan, straight at the pool, before and after a request through the lock | Refused by Blend, in every way its code has | `every_way_to_a_loan_is_closed_at_the_pool`, `a_kept_flash_loan_needs_the_door` |
| Call every other function of the pool as a stranger | None lends, moves a token or opens the pool | `no_other_function_lends_or_opens_the_pool` |
| Every kind of request, alone and in every pair, from below zero to the largest amount, while a price is far too high or too low. In five ways, by somebody in debt, somebody without one, and somebody who is being liquidated | The pool stayed closed, all debts together never grew, and what may only bring something took nothing out, in 121,440 calls at each level | `no_request_opens_the_pool_on_ice_or_adds_debt_at_a_bad_price`, `no_request_opens_the_frozen_pool_...` |
| Every three calls after each other in one transaction, by somebody who goes on when one fails | Closed after each, in 18,018 transactions | `no_calls_in_a_row_open_the_pool` |
| 31 calls at every contract around the pool, from inside a flash loan | Two questions got an answer | `nothing_can_be_called_in_the_middle_of_a_flash_loan` |
| Calls from a token, and from a wallet that is a contract, also while the pool is active for a deposit at a false price | The pool, the lock and the switch are busy, or still closed | `a_token_or_a_receiver_finds_everything_busy`, `an_account_is_asked_before_anything_opens` |
| Keep Blend from closing the pool again, from inside a flash loan | On ice, nothing of that loan has happened then. A frozen pool closes all the same | `the_insurance_cannot_keep_the_pool_open_from_the_middle_of_a_loan` |
| Use a signature for more, for another receiver, at the pool or the switch, twice, or again after a refusal when the price is good | Worth nothing | `a_signature_covers_exactly_one_request` |
| Compare what only brings something in with the same pool without the switch, at false prices and with every wish of the owners | The same answers and the same balances, in 47,248 lists | `what_only_brings_something_passes_as_without_the_switch` |
| Find anything else that works without the switch and no longer with it | Only a loan, and at a refused price a request that both brings and takes. In two requests that works too. A frozen pool takes deposits only through the lock | the two tests with every kind of request |
| Random calls by everybody in any order, 33,400 cases | No loan at a bad price, none without the lock, and none above the hourly ceiling. With the hole of line 3 put back, the same test finds it | `only_the_door_lends` |
| Eight assets in one request | It fits: 70 of 400 million instructions and 127 of 400 ledger entries, on the built files, with our light test feeds. Real price contracts [need more](SWITCH.md#costs-and-checks) | `eight_assets_at_once_still_fit_into_a_transaction` |

### Its owners

| What we tried | What happened | Test |
|---|---|---|
| **Sign the hand-over at a switch that somebody else commands** | **It took the status admin in an earlier version.** Now it fails, even with every signature | `nothing_is_handed_over_halfway` |
| **Keep a say after the pool went to new owners** | **In an earlier version the former ones could still choose the level.** Now they can't. A new owner who doesn't start with `hand_over` can't either, until they do | `a_former_owner_has_no_say_left` |
| **Name somebody else's lock in the hand-over** | Refused, because the switch asks the lock whose it is. **A contract that lies about that gets in, and so does any lock that is named in `propose_admin`.** The owners can take such an offer back until it is used. Then the pool is somebody else's to open and close | `an_offer_to_a_strange_door_can_be_taken_back_until_it_is_used` |
| **Two pools behind one status admin** | **The owners can't stop the second one while the switch is in charge of the first** | `a_second_pool_on_the_same_status_admin_loses_its_stop` |
| Borrow at a false price while one lock replaces another | Refused if the owners stop the pool first. **Without that it is open in between.** The next lock should get the pool with `hand_over`, not directly from the last one, or the owners can't choose the level any more | `between_two_doors_nobody_borrows_if_the_owners_stop_the_pool_first` |
| Two owners with a lock each who pass the pool on in any order, make offers and take them back, 33,400 random series of up to 80 steps | Nobody got in without having been asked, only whoever was in charge chose the level, and they could always leave without anybody's help | `two_owners_pass_the_pool_on_in_any_order` |
| Hand over in the wrong order, with a date that is over or too far away, or to a lock that was made for another pool | Fails, or changes nothing | `nothing_is_handed_over_halfway`, `a_hand_over_with_an_impossible_date_changes_nothing`, `a_door_of_another_pool_can_be_named_and_takes_nothing` |
| Sign too little when taking the pool back | One more call brings the status admin home | `a_signature_that_covers_too_little_loses_nothing` |
| Take the pool back in the middle of a liquidation, and hand it over again | The liquidation goes on | `giving_back_during_a_liquidation_changes_nothing_in_it` |
| Two switches for one pool | Only the one that owns the status admin can do anything | `of_two_switches_only_one_is_in_charge` |
| Leave the switch unused until the ledger puts it away | That takes about 30 days without a request. Then anybody can bring it back | `a_request_through_the_door_renews_the_switch` |

`cargo test --locked -p firebreak-switch` runs all of this, with fewer random calls and without the pairs. It is all about the file `4957c2ba…` and its built form `0ac97002…`, behind the lock `55fd5a2a…` and `4da09276…`. The numbers above are from a workflow that is now part of [`evidence-long-searches.yml`](../.github/workflows/evidence-long-searches.yml), [the run of 27 December 2026](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52179227412), and stand for the native code. It did the same on the built files:

| Search | Native code (`4957c2ba…`) | Built files (`0ac97002…`) |
|---|---|---|
| Every kind of request at the switch, alone and in every pair | 121,440 calls at each level | 121,440 calls at each level |
| Lists that only bring something, with and without the switch | 47,248 lists | 47,248 lists |
| Every three calls in one transaction | 18,018 transactions | 18,018 transactions |
| Random calls by everybody | 33,400 cases of up to 40 calls. Through the lock 16,943 paid, 18,529 were refused and 84,488 failed | 16,600 cases of up to 40 calls. Through the lock 8,425 paid, 9,100 were refused and 42,039 failed |
| Two owners who pass the pool on | 33,400 cases of up to 80 steps | 16,600 cases |

The first three counts are from [a run that prints and checks the totals](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52186826272). They are the same on both, and only the random ones differ. Of the lists, 39,500 fail, with the same answer without the switch. We found no other way past the switch in any of them. The run also put three holes in, two of them ones that the switch had had, and the tests found each. The attacks also ran on the pool code of BLNT, a fork of Blend, all but the one with eight assets, and without the pairs. All of them passed.

## A second program with the same rules

Is every answer right, also the refusals? Ten simulated users acted at random on the pool with the lock in charge, and in a second program with the same rules at the same time: 1,085,309 calls on the native build and 720,697 on the built files. We found no difference. Whoever wrote the second program had read version 1 of the lock, not version 2, which is the one compared. The first long run was disturbed by an overflow in the test itself. [MODEL.md](MODEL.md) has both runs, and what the comparison can't see.

## Open, and not tried

**Open by Blend's own design:** the start of a liquidation, a fill that repays at once, and the sales of the pool's insurance fund run straight at the pool, also at a wrong price. The lock doesn't see them (a fill that keeps the debt goes through the lock, see [when a price really crashes](DOOR.md#when-a-price-really-crashes)), and Blend has no setting that stops them. A pool with the lock still needs somebody who bids, as every Blend pool does.

**Not tried:** these tests ran on a simulated ledger, not on a network with its fees, its order of transactions and its archived entries. The simplest of the attacks also run on Stellar's test network, every few minutes until 12 January 2027 ([ATTACK-LOG.md](ATTACK-LOG.md)). Small stand-ins took the place of Blend's real insurance fund, and all tokens but one were Stellar's own kind, not contracts with code of their own. We did not try an owner who steals, and nobody outside this project has audited the contract.

## Run it yourself

```sh
cargo test --locked -p firebreak-door
```

This runs all of the above, with every kind of request alone and 16 cases of random calls, always the same ones.

It takes about 7 minutes on GitHub's machines ([a run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52166437985)). They also did a longer search, by a workflow that is now part of [`evidence-long-searches.yml`](../.github/workflows/evidence-long-searches.yml): [the run of 27 December 2026](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52169658305). It did everything twice, on the contract's native code and on the built files in [`deployments/wasm`](../deployments/wasm), which are the ones on the test network.

These counts are for the earlier lock, and for no other. The first characters of each file's SHA-256 stand beside them. An earlier version had a longer search, and its counts are not added here.

| Search | Native code | Built files |
|---|---|---|
| SHA-256 of the file | `lib.rs`, `55fd5a2a765ee1f2` | `firebreak_door.wasm`, `4da09276caaa09cb` |
| Every kind of request, alone and in every pair | 118,800 calls | 118,800 calls |
| One request that takes something, hidden in a list | 67,776 lists | 67,776 lists |
| Lists that only bring something, with and without the lock | 140,592 lists | 140,592 lists |
| Random calls by five people | 260,629 calls in 17,800 cases | 165,018 calls in 11,250 cases |

Most of these lists fail, and that is part of the test: 66,384 of the 67,776, and 130,194 of the 140,592 ([a run that prints and checks the totals](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52186826272)). The second kind fails without the lock too, list by list.

We found no way past the lock in any of them. The run also puts the hole back that we had, to see whether the random calls find it. They do, in half a minute. Then it puts in two mistakes that the lock never had, a withdrawal or a loan that counts as bringing something in. The lists find both.

GitHub marks this run as failed, because of one other test. That one ran the lock on a copy of the pool code of BLNT Fixed, where 82 of 83 tests passed. In the last one we swap a token's code, and that pool then refused a request which the test expected to go through. Nothing got out. The mistake was in the set-up of our test. We corrected that, and then [all 83 passed](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52178293903), with the lock unchanged. The long search did not run on BLNT Fixed's code.

The log of the run names the seed of every 50 random cases, so each of them can be repeated. The same on your own machine:

```sh
export CARGO_PROFILE_DEV_OPT_LEVEL=2 # faster, because the tests interpret contract files
DOOR_PAIRS=1 cargo test --locked -p firebreak-door --no-default-features -- --skip no_call_opens_more_debt # about an hour
PROPTEST_CASES=50 PROPTEST_RNG_SEED=20000 cargo test --locked -p firebreak-door --no-default-features no_call_opens_more_debt
FIREBREAK_WASM_DIR=$PWD/deployments/wasm cargo test --locked -p firebreak-door --no-default-features # on the built files
```
