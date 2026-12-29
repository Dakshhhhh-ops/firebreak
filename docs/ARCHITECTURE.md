# Where everything is

**The product is [the current lock](../contracts/firebreak-door/README.md)**, the default build of `contracts/firebreak-door`. That is v3, `CCQLTOYU4SFDXSCOEI7EHPMBRAY5NZRIIERUHCLP2JEYQNFUTNCPUE3Z` on the test network. The lock of 28 December 2026: earlier lock, still running. The code calls it `door`. `cargo test -p firebreak-door` tests it, `make lock` also builds it. With `--no-default-features` the same source gives the earlier lock, which we keep only because its test pools and its public log still run. What the lock promises, and what it can't do: [DOOR.md](DOOR.md).

## One loan, from file to file

1. An app calls the lock instead of the pool, with Blend's own arguments. [`adapter`](../packages/adapter/README.md) changes that one address for it.
2. The lock asks the policy engine about every asset that the borrower holds, owes or asks for.
3. The engine reads the judged feed and the second sources, and puts them to the price rule in `firebreak-core`.
4. If all pass, the lock opens Blend's pool, hands the request on and closes the pool again.
5. With the positions that the pool then has, the lock checks its two other rules: the worst prices, and the ceiling per hour. If one fails, the network undoes everything.

## Which rule is in which file

| Rule | File | A test that shows it |
|---|---|---|
| When is a price abnormal, and when normal again? | [`decide`, `recovered`](../contracts/firebreak-core/src/decide.rs) | `threshold_is_exclusive`, `recovery_needs_k_rounds_in_the_band` |
| What counts as a price from a feed? | [`evidence.rs`](../contracts/firebreak-policy/src/evidence.rs) | `a_junk_feed_is_no_evidence` |
| The owners' settings for each asset, and the answer to "is it normal now?" | [`check`](../contracts/firebreak-policy/src/lib.rs) | `invalid_policies_are_refused` |
| Does the lock accept this price? | [`judge`](../contracts/firebreak-door/src/lib.rs) | `without_a_second_source_nothing_passes` |
| Is the debt covered at the worst prices of the last rounds? | `price_range` and `covered`, same file | `one_false_round_on_both_sources_buys_nothing_any_more` |
| How much may leave in an hour? | `counted` and `count`, same file | `any_sixty_minutes_stay_under_the_ceiling` |
| Open the pool, pass the request on, close it | `forward`, same file | `after_any_call_the_door_is_closed` |
| The same for a pool that is already open | [`firebreak-switch`](../contracts/firebreak-switch/src/lib.rs), [SWITCH.md](SWITCH.md) | `every_way_to_a_loan_is_closed_at_the_pool` |
| The price check for any other contract | [`firebreak-check`](../contracts/firebreak-check/src/lib.rs), [ANY-APP.md](ANY-APP.md) | `the_same_false_price_empties_one_vault_and_not_the_other` |
| The emergency stop, a product of its own | [`firebreak-guardian`](../contracts/firebreak-guardian/src/lib.rs), [SPEC.md](SPEC.md) | `active_stops_borrowing_until_the_price_is_normal_again` |

## Where a rule is written twice

On purpose, and something compares each pair.

| Copy | For what | Compared by |
|---|---|---|
| [`reference.rs`](../contracts/firebreak-door/src/test/reference.rs), all of the lock | To find a mistake that the tests share with the code | `contracts_and_reference_agree`, [MODEL.md](MODEL.md) |
| [`decide.ts`](../packages/web/src/lib/decide.ts), the price rule | The site and the scripts judge without a network | `decide.test.ts` |
| [`loan.ts`](../packages/web/src/lib/loan.ts), the worst-price rule | The site says how large a loan can be | `loan.test.ts`, with cases that the contract answered |
| [`plan.ts`](../packages/web/src/lib/plan.ts), a whole pool | [The test of a plan](TEST-YOUR-POOL.md) in the browser | `plan.test.ts`, with counts from the Rust code |
| [`recompute.ts`](../eval/second-sources/recompute.ts), [`worst-price.ts`](../eval/worst-price/worst-price.ts) | The studies on recorded prices | The tests next to them |

[`packages/web/rule`](../packages/web/rule/src/lib.rs) is no copy: it is `firebreak-core` itself, built for the browser.

What each folder holds, and how to run the checks: [CONTRIBUTING.md](../CONTRIBUTING.md).
