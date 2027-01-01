# The lock (called `door` in the code)

A Blend pool that gives this contract its admin role lends only through it, and only when the prices pass in the same transaction. It has not been audited and runs on the test network only.

**One source, two files on the test network:**

| Build | Is | sha256 of the file |
|---|---|---|
| the default | **The current lock, v3.** The tests in [`worst.rs`](src/test/worst.rs) belong to it. Built on Linux | `5b65c0b38cb6a8053bf00974edab5f1e328bf99f46bbb6b398cb31006fa39142` |
| the default of 28 December 2026 | Earlier lock, still running | `3e0ff529015fca53573815474d3d32b165a6ea1f4dc243ae728419adb7429926` |
| `--no-default-features` | The earlier lock, before the [worst-price rule](../../docs/WORST-PRICE.md) | `4da09276caaa09cb7599554218168c3f63124e42116e318f81f9c4a0534442c1` |

**What it uses, and why:** the price math and the refusal reasons of [`firebreak-core`](../firebreak-core), the same library the policy engine runs. It calls the policy engine through the engine's deployed file, [`deployments/wasm/firebreak_policy.wasm`](../../deployments/wasm), so it talks to the exact code on the network. How a price check runs through the code: [docs/CODE-MAP.md](../../docs/CODE-MAP.md).

## Where to read

All in [`src/lib.rs`](src/lib.rs). What anybody may call comes first, then how it works:

1. `submit` and `flash_loan` take the same arguments as Blend's own.
2. `forward` is one request from start to end: judge, open the pool, pass it on, close, count.
3. `judge` says for one asset whether its price passes, or why not.
4. `covered` is the worst-price rule: is the debt covered at the worst price of the last 95 minutes?
5. `count` holds the ceiling per hour.

## What it guarantees

If the pool runs Blend v2's code and no collateral counts at 100%:

| Rule | Shown by |
|---|---|
| Straight at the pool, debt can't grow and no one in debt gets collateral out | `at_the_maximum_debt_cannot_grow_and_collateral_cannot_leave` |
| After any call, the pool is closed again | `after_any_call_the_door_is_closed` |
| At a price that doesn't pass, nobody in debt gets anything | `nobody_in_debt_gets_anything_while_a_price_is_too_high`, `nobody_in_debt_gets_anything_while_a_price_is_too_low` |
| Whoever ends without debt is never refused for a price | `a_request_that_ends_without_debt_is_never_refused` |
| A liquidator who keeps the debt gets past a price the check calls abnormal only when every second source is fresh and agrees, and the debt is covered at the worst recent prices (v3) | `in_a_crash_a_liquidator_who_keeps_the_debt_gets_through`, `a_fill_is_judged_by_what_it_brings` |
| Collateral that leaves a debt meets the same price check and worst-price rule as a loan | `collateral_leaves_a_debt_only_at_honest_prices` |
| Without a second source, nothing passes | `without_a_second_source_nothing_passes` |
| The pool uses the price that was judged | `the_price_the_pool_uses_must_be_the_judged_one` |
| In no 60 minutes more leaves than the ceiling | `any_sixty_minutes_stay_under_the_ceiling`, proof `two_clock_hours_never_pass_more_than_the_cap` |
| One false round on both sources buys nothing (the current lock) | `one_false_round_on_both_sources_buys_nothing_any_more` |
| Nobody gets in while a request runs | `a_flash_loan_receiver_cannot_call_back` |
| A signature is good for one request only | `a_signature_covers_exactly_one_request` |
| Only the owner changes settings, and gets the pool back in one call that asks no price | `only_the_owner_gets_in`, `give_back_returns_everything_in_one_call` |

## What it does not

| Limit | Shown by |
|---|---|
| A lie on every source that lasts 95 minutes pays, up to the ceiling | `it_pays_when_the_lie_fills_the_window_and_the_ceiling_still_holds` |
| A feed that makes up its own past pays at once, if the second source agrees | `a_feed_that_makes_up_its_past_pays_at_once` |
| One false round of the first source gives honest people a worse price for 95 minutes | `one_false_round_of_the_judged_feed_alone_costs_95_minutes` |
| With a collateral factor of 100% a false price opens the pool | `collateral_that_counts_in_full_opens_the_pool` |
| Anybody can use up the ceiling, almost for free | `a_blocker_pays_almost_nothing_and_the_owner_can_end_it` |
| `install`, `give_back`, `set_rule` and `update_pool` leave no event of the lock. They are only in the transactions | The only event in [`src/lib.rs`](src/lib.rs) is `Refused` |
| A liquidator who repays at once goes through at any price, as at every Blend pool | `a_liquidator_who_repays_at_once_is_not_held_up` |
| If every source lies together, a liquidator who keeps the debt passes the price check; only the worst-price rule and the ceiling stand | `in_a_crash_a_liquidator_who_keeps_the_debt_gets_through` |
| The strict mode for second sources is off by default: one agreeing second source is enough | `require_all_refs_needs_every_reference_fresh_and_in_agreement` |

[Every limit](../../docs/DOOR.md#limits), [what we tried against it](../../docs/DOOR-ATTACKS.md), [the proofs and their bounds](../../crates/firebreak-proofs/README.md). To test and build the current lock on your machine: `make lock`, or its two lines in the [Makefile](../../Makefile). That local build has no source label, so its file differs from the deployed one. The file with sha256 `5b65c0…` is the Linux build in [evidence-same-code.yml](../../.github/workflows/evidence-same-code.yml), job `linux`, with stellar-cli 30.0.1: `stellar contract build --locked --package firebreak-door --meta source_repo=github:Dakshhhhh-ops/firebreak --out-dir built-linux/today`.
