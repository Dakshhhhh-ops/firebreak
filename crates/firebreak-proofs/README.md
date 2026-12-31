# What is proven

A test tries examples. A proof covers every input at once. [Kani](https://github.com/model-checking/kani), Amazon's checker for Rust code, turns our code into one large formula and asks a solver for any input that breaks a statement. "Proven" on this page means that there is none, within the bounds in the table.

[This run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52399576510) took 37 minutes on GitHub's computers, waiting for machines included, and [anybody can repeat it](#run-it-yourself). The proofs run on the source lines of the contracts, not on a copy or a model of them. That run was on version 2 of the lock, whose file `lib.rs` has the SHA-256 hash `691fb2c289fafab98321404536ef4d9ae07ce4e2e9c7f316f46fcf4aee42e3a8`. [A newer run on main](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52850641421) proved the worst-price check, the hourly ceiling and the closed door (the first row and the last three rows of [the lock](#the-lock)) on the lock's current source, lock v3. The source of the rule and the price math has not changed since the first run. Each run prints the hashes of all four files.

This page is about logic and arithmetic. [PROOF.md](../../docs/PROOF.md) lists recorded transactions, and [scripts/mutants/README.md](../../scripts/mutants/README.md) the mistakes we planted to test our tests.

## The rule

Data is "usable" if the newest price is above zero, dated at most 60 seconds ahead and not older than the owners allow, and if there is enough history. A second source is "fresh" by the same test of its own price and time. "Too far" always means further than the owners' limit: exactly at the limit is still normal.

| What is proven | For which inputs | Proof |
|---|---|---|
| **Borrowing stops exactly when a limit is broken.** That is when the data is usable and either every fresh second source (at least one) is too far from the price, or the price is too far from the middle of its own history. The history alone doesn't count if the owners always ask for a second source. If the data is usable and no limit is broken, the rule says "normal". If the data isn't usable, it says neither. It never crashes. | Any prices, times and settings, 0 to 20 rounds of prices, 0 to 4 second sources. The contract takes no more. | [`stops_exactly_when_a_limit_is_broken`](src/rule.rs#L105) |
| **A price is judged by earlier rounds only.** Each has a real price and is older than the one used before it. None is older than the owners' window, and there are never more than they ask for. | The same | [`a_price_is_judged_by_earlier_rounds_only`](src/rule.rs#L167) |
| **A stop ends only when the price is back, and then it does end.** The rule must say "normal" now, every fresh second source must agree with the newest price, and the newest rounds, as many as the owners ask for, must be in order, on time and close to the price from before the stop. If the owners always ask for a second source, one must be fresh. | The same, and 0 to 20 good rounds asked for. With 0 a stop never ends. | [`a_stop_ends_only_when_the_price_is_back`](src/rule.rs#L204) |
| **A stop is never loosened.** The guardian's quick lane can only set the pool to "on ice" or "frozen", and never to something milder than what it is now. | All 2^32 x 2^32 pairs of numbers | [`a_stop_is_never_loosened`](src/math.rs#L10) |

## The price math

| What is proven | For which inputs | Proof |
|---|---|---|
| **A minority of wrong prices can't move the median** (the middle price, or halfway between the two middle ones). If more than half of the prices lie in some range, the median lies there too. | 1 to 19 prices above zero, sorted | [`a_minority_cannot_move_the_median`](src/math.rs#L29) |
| **The distance between two prices is exact**, in basis points (hundredths of a percent), rounded down. Anything above 4,294,967,295 reads as that number. | Prices up to 1.7 x 10^34 apart | [`the_distance_is_exact`](src/math.rs#L49) |
| **For larger numbers it is never too low, and at most one basis point too high.** | All prices further apart than that | [`a_huge_distance_is_at_most_one_too_high`](src/math.rs#L71) |
| **There is a distance exactly when both prices are above zero.** | All pairs of 128-bit numbers | [`the_distance_needs_two_real_prices`](src/math.rs#L97) |
| **Changing the number of decimals is exact, rounded toward zero**, or gives no answer if the result doesn't fit in 128 bits or there are more than 38 decimals. | All prices, any decimals | [`changing_decimals_is_exact_or_refused`](src/math.rs#L135), [`the_table_of_powers_is_right`](src/math.rs#L127) |

## The lock

The lock counts what leaves the pool in each asset and compares it with a ceiling that the owners set.

| What is proven | For which inputs | Proof |
|---|---|---|
| **In any 60 minutes at most the ceiling leaves**, as the lock counts it. If the owners change the ceiling, the one at the latest request holds. | Any number of requests, any amounts, times and ceilings. The network's clock never goes back. | [`two_clock_hours_never_pass_more_than_the_cap`](src/door.rs#L251), [`sixty_minutes_touch_two_clock_hours_at_most`](src/door.rs#L224) |
| **Whatever leaves out of step counts in full.** New debt counts. Collateral may leave only in step with the debt that was paid back, measured by the debt that is paid back least, and the rest counts. | Up to 8 assets, amounts up to 1.7 x 10^26, counted in the smallest unit of Blend's shares. Larger amounts are not covered. | [`whatever_leaves_out_of_step_counts`](src/door.rs#L193) |
| **Nothing counts for an asset if its debt didn't grow and its collateral didn't shrink**, whatever happens in the other assets. Version 2 of the lock relies on this. | The same | [`adding_and_paying_back_never_count`](src/door.rs#L176) |
| **Rounding goes up, by less than one unit.** | All amounts whose product fits in 128 bits. Otherwise the call fails. | [`rounding_up_is_exact`](src/door.rs#L132) |
| **The worst prices are the lowest and the highest of the last rounds.** For each asset the lock takes the rounds the policy judges, the newest included, and the range is the lowest and the highest real price among them. Both are prices of those rounds, so the range is never wider than that. With no real price there is no range, and the loan is refused. | 0 to 20 rounds, the policy asking for 1 to 20. The function only compares prices, so prices 0 to 20 give every order that 20 prices can come in; that covers all prices. | [`the_range_is_the_lowest_and_highest_price`](src/worst.rs#L255) |
| **Covered at the worst prices means covered at every mix of prices.** If the collateral, at the lowest price of each range, covers the debt, at the highest, then it covers it at any one price per asset from inside the ranges. So when some mix of prices from the last rounds leaves the debt uncovered, the check says no. | 2 assets, amounts up to 2^40 shares, Blend's rates 1 to 10 and factors 0 to 1, feed with 14 decimals and token with 7. A product of two numbers is any answer that a product could give (below). | [`covered_at_the_worst_prices_means_covered_at_any`](src/worst.rs#L307) |
| **The door is closed again after every request.** `forward()` itself: the pool's `min_collateral` is at `CLOSED` whenever it ends well, the pool sees the owner's number in at most one call, and when that call leaves a debt and something counts against a ceiling, the request ends well only if the worst-price check said yes. A request that fails is undone by Soroban, the number included. | 0 to 3 reserves and 0 to 3 requests in a list. Every answer of the pool, the engine, the feeds, the clock and the checks it calls is "any answer". | [`the_door_is_closed_after_every_request`](src/forward.rs#L321) |

## One thing we found

The comment above `deviation_bps` in [math.rs](../../contracts/firebreak-core/src/math.rs) says "rounded down". For prices more than 1.7 x 10^34 apart, that is inexact. The price 209538722480143798173951514256770914 is 750 basis points from 226552840826190721347120244628359999, and the function says 751. No real price comes near these numbers, and the error is on the strict side: with a limit of 750 the rule would stop borrowing one step too early. The file is frozen until 29 December, 16:00 UTC, so the comment is still there. `cargo test -p firebreak-proofs` runs this example.

## What the proofs take for granted

- That Kani and its solvers (cvc5 and Bitwuzla) work. Kani's translator has a fault that makes true statements about multiplication fail with Bitwuzla. [prove.sh](prove.sh) repairs it with one line.
- That the deployed files do what the source says. The proofs look at the source. [Another job](../../.github/workflows/evidence-same-code.yml) checks that the deployed files are built from it.
- That Rust's own sorting works, and that Rust keeps code without `unsafe` inside its memory. Our contracts have no `unsafe`.
- Small stand-ins. The proofs of the rule replace the price math by "any answer it could give", and the price math has its own proofs. The proofs of the lock replace Stellar's lists, storage and clock.
- That a product behaves like one, in the worst-price proof: zero if a factor is zero, of the right sign, and growing with one factor when the other is positive. Solvers can't yet prove statements about products of two unknown 128-bit numbers in reasonable time, so that proof uses these rules and not the multiplication itself. The answers stay under 2^120.

## What is not proven

- The contracts' storage, who may call what, and calls between contracts.
- The rest of the lock: which requests it lets pass, and turning Blend's shares into tokens.
- The worst-price check with more than 2 assets, larger amounts, other decimals, or Blend's real 256-bit products. The tests check those.
- Blend itself. That supplying, repaying or cancelling a liquidation never grows a debt or takes collateral is Blend's behaviour. We test it and don't prove it.
- The price feeds and the network.
- That the owners' limits are good ones, or that a stop comes in time.

## The proofs can fail

A proof that can't fail says nothing. So every statement also has to reach an interesting example, such as 19 prices of which 9 are wrong. And on every run [broken.sh](broken.sh) puts eight mistakes into the code, one at a time, for example `>=` instead of `>` at the owners' limit. For each one the matching proof has to fail.

## Run it yourself

Fork the repository, open Actions, choose "proofs" and press "Run workflow". Or on Linux, with [cvc5 1.5.0](https://github.com/cvc5/cvc5/releases/tag/cvc5-1.5.0) and [Bitwuzla 0.11.1](https://github.com/bitwuzla/bitwuzla/releases/tag/0.11.1) installed:

```sh
cargo install --locked kani-verifier --version 0.69.0 && cargo kani setup
bash crates/firebreak-proofs/prove.sh
```

Add a word to run only the proofs with that word in their name, for example `prove.sh median`.
