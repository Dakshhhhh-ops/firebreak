# Which page answers which question

The [README](../README.md) is the short version. You need the pages below only for a closer look. In the code, and in file names, the lock is called `door`, after its contract `firebreak-door`. The switch is its helper contract for pools that are already open. The emergency stop is an older, separate tool: it ends new loans after a bad price, and a prepared attacker [can be faster](RACE.md). We are not the other Stellar project called Firebreak.

| Your question | Page |
|---|---|
| Can I try it in five minutes? | [Judge guide](../JUDGE.md) |
| How do I run each part myself, what do I install, and what should it print? | [RUN-IT.md](RUN-IT.md) |
| Which part of the code does what, and how does one price check run through it? | [CODE-MAP.md](CODE-MAP.md) |
| Where does a number come from, and how do I check it? | [CLAIMS.md](../CLAIMS.md) |
| What is open or unsafe? | [SECURITY.md](../SECURITY.md) |
| How do I beat it? | [HOW-TO-BEAT-FIREBREAK.md](HOW-TO-BEAT-FIREBREAK.md) |

**The lock**

| Your question | Page |
|---|---|
| Are the second price sources independent? What if one fails? How often does it refuse honest people? | [SOURCES.md](SOURCES.md) |
| I build on Soroban. How do I add Firebreak without reading the whole repo? | [INTEGRATE.md](INTEGRATE.md): a Blend pool, your own contract, or your app |
| I own a pool. Should it take the lock: steps, cost, what changes for whom, how to leave? | [ADOPT.md](ADOPT.md), one page |
| How do I put the lock in front of my pool, and take it out? | [NEW-POOL.md](NEW-POOL.md), one command |
| I am opening a pool. What do I do? | [Test your plan](https://firebreak-stellar.vercel.app/#/plan) in the browser, then [NEW-POOL.md](NEW-POOL.md) |
| How many honest loans does it refuse? | [REHEARSAL.md](REHEARSAL.md#how-many-honest-loans-the-lock-refuses) |
| What would the pool I plan do at a missing, old or false price, with or without the lock? | [The quick test](https://firebreak-stellar.vercel.app/#/plan) in the browser, or [TEST-YOUR-POOL.md](TEST-YOUR-POOL.md), one command |
| Can GitHub check my pool's settings in every pull request? | [TEST-YOUR-POOL.md, three lines to copy](TEST-YOUR-POOL.md#check-it-on-every-pull-request) |
| Who is it for first, and what speaks against it? | [FIRST-MARKET.md](FIRST-MARKET.md) |
| Who needs it, and does it fit my open pool? | [WHO-NEEDS-IT.md](WHO-NEEDS-IT.md) |
| How does it work, and what are all its limits? | [DOOR.md](DOOR.md) |
| Isn't a better price feed enough? | [WHY-NOT-A-FEED.md](WHY-NOT-A-FEED.md) |
| Who else on Stellar relies on a price feed? | [WHO-READS-PRICES.md](WHO-READS-PRICES.md) |
| Which second price source? | [eval/second-sources/README.md](../eval/second-sources/README.md) |
| What if every price source lies at once? | [WORST-PRICE.md](WORST-PRICE.md), and [what that rule costs](../eval/worst-price/README.md) |
| What would it do to the two pools that lend? | [REHEARSAL.md](REHEARSAL.md) |
| My app or script pays out by a price. How do I ask your rule first? | [USE-IT.md, four ways](USE-IT.md) |
| My own contract pays out by a price, without a Blend pool. Can it use the check? | [ANY-APP.md](ANY-APP.md) |
| My app borrows from a pool. What changes? | [DOOR.md, for an app](DOOR.md#for-an-app), and [our library](../packages/adapter/README.md) |

**How it was tested**

| Your question | Page |
|---|---|
| Which transactions show it? | [PROOF.md](PROOF.md) |
| Is it attacked all the time? | [ATTACK-LOG.md](ATTACK-LOG.md) |
| Does the attack on the site still work for a newcomer? | [What our robot found](https://github.com/Dakshhhhh-ops/firebreak/tree/newcomer), every few hours |
| What would its price rule have said to famous thefts? | [Run them again](https://firebreak-stellar.vercel.app/#/famous) in the browser, and [every case](../eval/attacks-elsewhere/README.md) |
| How many simulated lies and requests did it get, and what got through? | [eval/big-tests/README.md](../eval/big-tests/README.md) |
| What would its price rule say to today's real loans? | [The log of new loans](../eval/real-loans/README.md#the-public-log-of-new-loans) |
| What did you try against it? | [DOOR-ATTACKS.md](DOOR-ATTACKS.md) |
| Do the tests notice a mistake in the code? | [scripts/mutants/README.md](../scripts/mutants/README.md) |
| What happens when ten people use a pool for hours? | [TEN-USERS.md](TEN-USERS.md) |
| Does a second program give the same answers? | [MODEL.md](MODEL.md) |
| What is proven for every input? | [crates/firebreak-proofs/README.md](../crates/firebreak-proofs/README.md) |
| What do other people's tools say? | [OUTSIDE-CHECKS.md](OUTSIDE-CHECKS.md) |
| Does the website hold up with ten people on it? | [scripts/ten-visitors/README.md](../scripts/ten-visitors/README.md) |
| What did you test, with what result, and how do I repeat it? | [VERIFICATION.md](VERIFICATION.md) |
| How often is the price rule wrong? | [eval/README.md](../eval/README.md) |

## Earlier versions

The earlier lock compared the newest price with the ones before it and with a second source. When both sources told the same lie, it paid. [Its loans](PROOF.md#the-lock) and [the count of attacks on it](ATTACK-LOG.md) stay public. Before it came the emergency stop:

| Your question | Page |
|---|---|
| How does it work, and how do others compare? | [DETAILS.md](DETAILS.md) |
| What are the exact rules? | [SPEC.md](SPEC.md) |
| Can it win the race against an attacker? | [RACE.md](RACE.md) |
| How would a pool install it, and what does it cost? | [INSTALL.md](INSTALL.md) |
| Why would owners sign that? | [INSTALL.md](INSTALL.md#why-would-four-owners-sign-this) |
| Who runs the bot, and what if it fails? | [OPERATIONS.md](OPERATIONS.md), [resilience](OPERATIONS.md#resilience-and-recovery) |
| I lend in Fixed v2.1. Can I get a warning? | [ALERTS.md](ALERTS.md) |
| Which rule is in which file? | [Below](#where-everything-is) |
| Where are the older records and the long versions? | [Below](#what-left-the-main-branch) |
| I want to work on the code | [CONTRIBUTING.md](../CONTRIBUTING.md), and for [the contracts](handoff/contracts.md), [the bot](handoff/bot.md) and [the test network](handoff/chain-tools.md) |

## Where everything is

**The product is [the current lock](../contracts/firebreak-door/README.md)**, the default build of `contracts/firebreak-door`. That is v3, `CCQLTOYU4SFDXSCOEI7EHPMBRAY5NZRIIERUHCLP2JEYQNFUTNCPUE3Z` on the test network. The lock of 28 December 2026: earlier lock, still running. The code calls it `door`. `cargo test -p firebreak-door` tests it, `make lock` also builds it. With `--no-default-features` the same source gives the earlier lock, which we keep only because its test pools and its public log still run. What the lock promises, and what it can't do: [DOOR.md](DOOR.md).

### One loan, from file to file

1. An app calls the lock instead of the pool, with Blend's own arguments. [`adapter`](../packages/adapter/README.md) changes that one address for it.
2. The lock asks the policy engine about every asset that the borrower holds, owes or asks for.
3. The engine reads the judged feed and the second sources, and puts them to the price rule in `firebreak-core`.
4. If all pass, the lock opens Blend's pool, hands the request on and closes the pool again.
5. With the positions that the pool then has, the lock checks its two other rules: the worst prices, and the ceiling per hour. If one fails, the network undoes everything.

### Which rule is in which file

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

### Where a rule is written twice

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

## What left the main branch

On 29 December 2026 we took out records that no program, test or running job reads, and the long versions of documents that are now short. Nothing was deleted from the history. Commit [`ab98881`](https://github.com/Dakshhhhh-ops/firebreak/tree/ab98881398de95210327efcbdd7dbcca0dccd8ae) holds all of it, and its links don't change.

| What | Where it is now |
|---|---|
| Our first pools on the test network, 22 and 23 December, and version 1 of the lock, with every transaction as the network returned it. The record of the first attacked pools is still here | [deployments/archive](https://github.com/Dakshhhhh-ops/firebreak/tree/ab98881398de95210327efcbdd7dbcca0dccd8ae/deployments/archive) |
| The main network's answers about February's theft, one file for each transaction | [fixtures/yieldblox-2026-02/horizon](https://github.com/Dakshhhhh-ops/firebreak/tree/ab98881398de95210327efcbdd7dbcca0dccd8ae/fixtures/yieldblox-2026-02/horizon) |
| Older readings of the pools on the main network, and each reading as tables | [packages/census/snapshots](https://github.com/Dakshhhhh-ops/firebreak/tree/ab98881398de95210327efcbdd7dbcca0dccd8ae/packages/census/snapshots) |
| Every change of a pool's status since April 2025, line by line | [the table](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/packages/census/demand/demand-2026-12-28.md#every-change) |
| Every planted mistake with the exact change | [as one table](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/scripts/mutants/README.md) |
| The two sample reports of the pool test | [one source](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/examples/pool-test/one-source.report.md), [three sources](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/examples/pool-test/majority.report.md) |
| Screenshots of Blend's own app with the lock | [examples/blend-ui](https://github.com/Dakshhhhh-ops/firebreak/tree/ab98881398de95210327efcbdd7dbcca0dccd8ae/examples/blend-ui) |

To have one of these folders again in your copy: `git checkout ab98881 -- deployments/archive`.

### The long versions

These pages are shorter now. What we claim, what goes wrong and what we don't know is still on the page itself. The long version has more explanation, tables and dates.

| Page | The long version |
|---|---|
| Every claim with its full explanation | [CLAIMS.md](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/CLAIMS.md) |
| The lock, at full length | [docs/DOOR.md](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/docs/DOOR.md) |
| The four review rounds of the emergency stop, finding by finding | [SECURITY.md](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/SECURITY.md) |
| Handoff notes: contracts | [docs/handoff/contracts.md](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/docs/handoff/contracts.md) |
| Handoff notes: the test network | [docs/handoff/chain-tools.md](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/docs/handoff/chain-tools.md) |
| Handoff notes: the bot | [docs/handoff/bot.md](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/docs/handoff/bot.md) |
| How often the price rule is wrong, with a row for each asset | [eval/README.md](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/eval/README.md) |
| Second price sources | [eval/second-sources/README.md](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/eval/second-sources/README.md) |
| How the emergency stop works and compares | [docs/DETAILS.md](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/docs/DETAILS.md) |
| The specification, with the state of each pool | [docs/SPEC.md](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/docs/SPEC.md) |
| The outside checks, with every run | [docs/OUTSIDE-CHECKS.md](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/docs/OUTSIDE-CHECKS.md) |
| Example settings: Etherfuse | [eval/etherfuse-example.md](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/eval/etherfuse-example.md) |
| Example settings: Fixed v2.1 | [eval/fixed-v2.1-example.md](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/eval/fixed-v2.1-example.md) |

The rules that we wrote before a test are not among them. They stand word for word at their old place, because they show that we fixed them before we saw a result.
