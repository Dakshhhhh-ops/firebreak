# Working in this repository

Firebreak is a lock that a lending pool on Blend's code puts in front of its loans: when a price is pushed, the check inside it refuses the loan. It runs on the test network only and is not audited. Start with [README.md](README.md) and the [judge guide](JUDGE.md). This page is the short map for anybody, person or program, who has to find things or change them.

## Three checks a judge runs

**1. February on real mainnet data, read-only.** No key, no install, about five seconds, Node 22.18 or newer:

```sh
node eval/mainnet-replay/replay.ts
```

Expected: the three loans of 22 February 2026 are `refused` (USTRY 106.74 against a median of 1.0574), "The three loans borrowed $10,871,337.", and for XLM "price rule refused 11 of 88958 rounds (0.012%)". The last date and the round counts grow as new rounds are recorded. [MAINNET-REPLAY.md](docs/MAINNET-REPLAY.md) explains the output.

**2. Try to steal, in the browser.** Open <https://firebreak-stellar.vercel.app/#/rob>, or `#/rob/play` for "Play it all for me". Expected: two test pools, every price source lies, the pool without the lock pays, the pool with the lock refuses, and both still pay an honest loan.

**3. `npx firebreak-check XLM`.** Needs an npm package called `firebreak-check`, and none is published: on 29 December 2026 the npm registry answered 404 for it. In this repository `firebreak-check` is a Rust library, [contracts/firebreak-check](contracts/firebreak-check/src/lib.rs), not a command line tool, and there is no `packages/cli`. The nearest thing that runs from a clone is check 1 above, which judges the real XLM feed with the same rule. How an app uses the library: [ANY-APP.md](docs/ANY-APP.md).

## Layout

| Folder | What is in it |
|---|---|
| `contracts/firebreak-door` | The lock, called `door` in the code. The default build is v3 |
| `contracts/firebreak-switch` | The lock for pools that are already open |
| `contracts/firebreak-core` | The rule for a bad price, shared by contracts, bot and evaluation |
| `contracts/firebreak-policy`, `contracts/firebreak-guardian` | The owners' rules, and the emergency stop |
| `contracts/firebreak-check` | The price check as a library for any other contract |
| `contracts/fixtures`, `fixtures`, `vendor` | Test feeds and sample apps, recorded February ledgers, Blend's own files |
| `crates` | The bot, the evaluation on real prices, February's replay |
| `packages` | TypeScript helpers (`sdk`), `adapter`, `census`, the website (`web`) |
| `scripts`, `deployments` | What we run on the test network, and its records. Deployed files and hashes: `deployments/wasm` |
| `eval` | Results, each with its data and command |
| `examples`, `experiments` | An app that borrows through the lock; earlier ideas, tested but not deployed |

Which rule is in which file: [ARCHITECTURE.md](docs/ARCHITECTURE.md). How to run every test: [CONTRIBUTING.md](CONTRIBUTING.md). Every build of the lock: [CHANGELOG.md](CHANGELOG.md).

## Claim, file, test

| Claim | File | Test (crate) |
|---|---|---|
| A price is abnormal only past the threshold, not at it | [decide.rs](contracts/firebreak-core/src/decide.rs) | `threshold_is_exclusive` (`-p firebreak-core`) |
| A price counts as normal again only after enough rounds in the band | [decide.rs](contracts/firebreak-core/src/decide.rs) | `recovery_needs_k_rounds_in_the_band` (`-p firebreak-core`) |
| A junk feed is no evidence of a price | [evidence.rs](contracts/firebreak-policy/src/evidence.rs) | `a_junk_feed_is_no_evidence` (`-p firebreak-policy`) |
| Owners can't store settings that make no sense | [policy lib.rs](contracts/firebreak-policy/src/lib.rs) | `invalid_policies_are_refused` (`-p firebreak-policy`) |
| Without a second source, no price passes the lock | [door lib.rs](contracts/firebreak-door/src/lib.rs) | `without_a_second_source_nothing_passes` (`-p firebreak-door`) |
| One false round on both sources buys nothing | [door lib.rs](contracts/firebreak-door/src/lib.rs) | `one_false_round_on_both_sources_buys_nothing_any_more` (`-p firebreak-door`) |
| Any sixty minutes stay under the hourly ceiling | [door lib.rs](contracts/firebreak-door/src/lib.rs) | `any_sixty_minutes_stay_under_the_ceiling` (`-p firebreak-door`) |
| After any call the pool is closed again | [door lib.rs](contracts/firebreak-door/src/lib.rs) | `after_any_call_the_door_is_closed` (`-p firebreak-door`) |
| In a crash, a liquidator who keeps the debt gets through | [door lib.rs](contracts/firebreak-door/src/lib.rs) | `in_a_crash_a_liquidator_who_keeps_the_debt_gets_through` (`-p firebreak-door`) |
| Every way to a loan is closed at an open pool behind the switch | [switch lib.rs](contracts/firebreak-switch/src/lib.rs) | `every_way_to_a_loan_is_closed_at_the_pool` (`-p firebreak-switch`) |
| Any app can use the check: the same false price empties the vault without it only | [firebreak-check](contracts/firebreak-check/src/lib.rs) | `the_same_false_price_empties_one_vault_and_not_the_other` (`-p sample-vault`) |
| The emergency stop holds borrowing until the price is normal again | [guardian lib.rs](contracts/firebreak-guardian/src/lib.rs) | `active_stops_borrowing_until_the_price_is_normal_again` (`-p firebreak-policy`) |

Run one with `cargo test --locked -p <crate> <test>`. Every public claim with its proof, including what is not seen yet: [CLAIMS.md](CLAIMS.md).

## Frozen files

These don't change. A change to them breaks a published result or a running test:

- `eval/thresholds.json`: the rule fixed before it met unseen prices.
- `decide` and `recovered` in `contracts/firebreak-core/src/decide.rs`, as of commit `f97b9de`, and `contracts/firebreak-core/src/math.rs`.
- `eval/results.json`: never rewritten.
- `eval/forward/RULE.md`, `eval/forward/rule.json` and `packages/web/src/lib/decide.ts`: the public forward test depends on them.
- A contract that is on the network, and its file in `deployments/wasm`. A new version gets a new address, a new file and a new record.
- Files that `node scripts/proof-table.ts` writes (the attack table, its picture, `docs/PROOF.md`): run the script, don't edit them.

Before you push: `node scripts/proof-table.ts --check`, `npm run format:check --prefix packages/web`, and the tests in [CONTRIBUTING.md](CONTRIBUTING.md). A claim goes in only with the command, file or transaction that shows it.

## Limits

Where it loses, in full: [README.md#limits](README.md#limits). Every limit: [docs/MORE.md](docs/MORE.md).
