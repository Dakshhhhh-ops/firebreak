# Judge guide

**What it is:** a lock for a Blend lending pool. The lock is a contract that the pool's admin is set to. It checks the prices before it passes a request on to the pool. When someone fakes a sudden price jump, the lock refuses the loan, and no money leaves the pool.

The top of [README.md](README.md) (for a pool's owner, four ways in, what we tested) is not repeated here.

<!-- read:start (scripts/proof-table.ts) -->
**The product is 3 contracts and the library two of them share ([CORE.md](CORE.md)); the other folders in contracts/ are not the product. What to read, 6 of the repo's 1285 files:**

1. [README.md](README.md): what it is, how to run it, where it loses
2. [CLAIMS.md](CLAIMS.md): each claim with the link or command that proves it
3. [contracts/firebreak-door/src/lib.rs](contracts/firebreak-door/src/lib.rs): the lock
4. [contracts/owner-delay/src/lib.rs](contracts/owner-delay/src/lib.rs): the contract that makes the owner's changes wait
5. [eval/mainnet-replay/replay.ts](eval/mainnet-replay/replay.ts): the replay on real mainnet prices, read-only
6. [docs/ADOPT.md](docs/ADOPT.md): what a pool's owner does and pays, and what breaks for each caller

The rest: the website (302 files), the evidence (273 files in eval/, and 1657 saved copies of test-network transactions in deployments/evidence/), the other contracts and tools, and 51 GitHub workflows that check it again.
<!-- read:end -->

## Scope for an auditor

The product is these contracts ([CORE.md](CORE.md)); everything else is tests and evidence. Lines and hashes are written by `node scripts/proof-table.ts` from the source files and from `deployments/wasm`.

<!-- scope:start (scripts/proof-table.ts) -->
| Contract | What it is | Source lines, tests left out | Deployed file on testnet, sha256 |
|---|---|---|---|
| [firebreak-door](contracts/firebreak-door/src/lib.rs) | The lock, v3 | 777 | `5b65c0b38cb6a8053bf00974edab5f1e328bf99f46bbb6b398cb31006fa39142` ([firebreak_door_v3.wasm](deployments/wasm/firebreak_door_v3.wasm), [record](deployments/testnet-lock-v3.json)) |
| [firebreak-policy](contracts/firebreak-policy/src/lib.rs) | The policy engine, which the lock asks whether a price is normal | 953 | `52e56b1268d4677697d0d3d15fedf25517358d7c953ed31d5003216508642ec5` ([firebreak_policy.wasm](deployments/wasm/firebreak_policy.wasm), [record](deployments/testnet-lock-v3.json)) |
| [firebreak-core](contracts/firebreak-core/src/lib.rs) | A library inside both: the price rule and its math | 333 | built into the two above |
| [owner-delay](contracts/owner-delay/src/lib.rs) | Optional: the owner that makes changes wait, version 4 | 371 | `f2b7bf23f0bdd604769e27f2ca7add06a1a8cad62da40c1fff07323833b87e54` ([firebreak_owner_delay_v4.wasm](deployments/wasm/firebreak_owner_delay_v4.wasm), [record](deployments/testnet-owner-delay-v4.json)) |
<!-- scope:end -->

The Kani proofs run on the source lines themselves. On the lock's current source, lock v3's, [a run on main](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52850641421) proved v3's worst-price check (`the_range_is_the_lowest_and_highest_price`, `covered_at_the_worst_prices_means_covered_at_any`), the hourly ceiling and `the_door_is_closed_after_every_request`. The price rule and its arithmetic were proven earlier, and their source has not changed since ([what is proven](crates/firebreak-proofs/README.md), [CLAIMS.md](CLAIMS.md#the-lock)). Not proven, as that page lists it: the contracts' storage, who may call what and calls between contracts; the rest of the lock, which requests it lets pass and turning Blend's shares into tokens; the worst-price check with more assets, larger amounts, other decimals or Blend's real products; Blend itself; the price feeds and the network; and whether the owners' limits are good ones, or a stop comes in time. The tests cover those parts, and they caught every planted mistake in lock v3 that compiled ([lock v3's tests](CLAIMS.md#the-lock)).

### What is proven, and what is only tested

| Property | Shown by |
|---|---|
| Lock v3's worst-price check: a loan covered at the lowest and the highest price is covered at any price between | [Kani](crates/firebreak-proofs/README.md) within the bounds it states, tests, [planted bugs](eval/planted-bugs/README.md) |
| The hourly ceiling: two clock hours never let more through than the cap | Kani, tests, planted bugs |
| The door is closed again after every request | Kani, tests |
| The price rule and its math: distances, rounding, a stop is never loosened | Kani, tests, planted bugs |
| A loan at a lying price is undone, end to end, inside Blend's real pool code | Tests on Blend's published wasm, and the recorded testnet transactions (`node scripts/verify-claims.ts`) |
| The owner delay: freezing is at once; every other change, including any that lifts a freeze, waits the delay | Tests only: no proof, and not in the planted-bug runs |
| Storage, who may call what, calls between contracts, and which requests the lock lets pass | Tests only ([not proven](crates/firebreak-proofs/README.md#what-is-not-proven)) |
| Blend itself, the price feeds, the network, and whether an owner's limits are good ones | Neither: outside this code ([Limits](README.md#limits)) |

## More to run

**First, replay the real attack** (Git, Node 22.18 or newer, no key, no install, under a minute):

```sh
git clone https://github.com/Dakshhhhh-ops/firebreak && cd firebreak
node eval/mainnet-replay/replay.ts
```

It uses real prices from Stellar's main network, saved in the repo, so it needs no network. It should print `refused` for each of the three loans. The lock's loan rule refuses all three loans of the 22 February 2026 attack. Since then it has refused an honest price at 11 of 88,958 rounds (0.012%). The replay covers the loan rule only, not v3's change to liquidations.

**Second, try to steal from it:** open https://firebreak-stellar.vercel.app/#/rob. It uses pretend money and needs no wallet. Two equal test pools get your false price. The one without the lock pays out, and the one with the lock refuses.

**Third, ask the lock's price check about XLM:**

```sh
npx --yes firebreak-check XLM
```

It answers in a few seconds whether the lock would let XLM's price through now, and why. `--yes` skips npm's install question.

**Then, all of it step by step** (what to install, what each command prints, what to do when one fails): [RUN-IT.md](docs/RUN-IT.md). With `make`: `make judge` runs the replay, the claim check and the price check in one go.

## What the lock's owner can do

`install-lock.ts` refuses a real install without `--owner-delay`; `--no-owner-protection-test-only` lets one key own the lock on test pools, with a loud warning, and then no call waits. With [`contracts/owner-delay`](contracts/owner-delay/src/lib.rs) as the owner, freezing is at once; every other change, including any that lifts a freeze, waits the delay. We recommend a multisig as the delay's admin and a delay of a day or more ([ADOPT](docs/ADOPT.md#what-you-keep-and-how-to-take-it-out)). Every call here takes only the owner's signature: a test for each in [owner.rs](contracts/firebreak-door/src/test/owner.rs) signs the call first as a stranger, which is refused, then as the owner alone (`mock_auths` for one signer, not `mock_all_auths`).

| Owner call of the lock | What it can do to depositors | Waits with one key as owner (test pools only) | Waits with the owner delay | Test that only the owner's signature works |
|---|---|---|---|---|
| `install` | Takes the pool's admin role and closes the pool to loans that skip the lock | No | Yes (`install_waits_the_delay_too`) | `install_takes_only_the_owners_signature` |
| `give_back(to)` | Hands the pool to any address and turns the lock off at once. Asks no price | No | Yes (`give_back_waits_too`) | `give_back_takes_only_the_owners_signature` |
| `set_rule` | Changes an asset's hourly ceiling and the price gap it allows. A high ceiling lets more leave in an hour at a false price | No | Yes (`a_change_runs_only_after_the_delay`) | `set_rule_takes_only_the_owners_signature` |
| `set_require_all_refs` | Makes the second-source check stricter or looser | No | Yes | `set_require_all_refs_takes_only_the_owners_signature` |
| `update_pool` | Changes Blend's pool settings, as the pool's admin can. While the lock is in, the pool stays closed to loans that skip it | No | Yes | `update_pool_takes_only_the_owners_signature` |
| `set_status` | Sets the pool's status: can stop new loans, or deposits too, or let them start again | No | Yes, except freezing (`freeze_runs_at_once`, `lifting_a_freeze_waits_the_delay`) | `set_status_takes_only_the_owners_signature` |
| `queue_set_reserve` | Queues a change to an asset's settings in the pool, such as how much it counts as collateral | No | Yes | `queue_set_reserve_takes_only_the_owners_signature` |
| `cancel_set_reserve` | Cancels such a queued change | No | Yes | `cancel_set_reserve_takes_only_the_owners_signature` |
| `set_emissions_config` | Changes how the pool's rewards are split between its assets | No | Yes | `set_emissions_config_takes_only_the_owners_signature` |

The rows that only say "Yes" are covered by `every_owner_call_waits_the_delay_and_then_runs`. In the owner delay, only its admin can queue or cancel (`only_the_admin_queues_and_cancels`), the delay's admin can't call the lock directly (`the_admin_cannot_call_the_lock_directly`), and a new admin waits the delay too (`set_admin_runs_only_after_the_delay`); all in [contracts/owner-delay/src/test.rs](contracts/owner-delay/src/test.rs). No call changes the lock's owner after the install.

The policy engine has its own owner, its DAO. With `--owner-delay`, `install-lock.ts` makes the owner delay the engine's DAO and guardian too, so these calls also wait the delay ([the list it accepts](contracts/owner-delay/src/lib.rs), `engine_set_policy_runs_only_after_the_delay`, `the_admin_cannot_call_the_engine_directly`). Only the DAO can make them (`dao_functions_reject_everyone_else` in [the engine's tests](contracts/firebreak-policy/src/test.rs)).

| DAO call of the engine | What it does to loans |
|---|---|
| `set_policy` | Writes an asset's price rule and its second sources: it can swap the second source or loosen the rule. A new rule starts in Shadow |
| `remove_policy` | Removes an asset's rule. The lock then refuses that asset's requests that need a price (`NoRule`) |
| `set_mode` | Switches the engine's own emergency stop for an asset between Shadow and Active. The lock's loan check needs only Shadow |
| `resolve` | Closes an open incident of the engine by hand. The pool's status stays as it is |

The attacks that remain, and where each is explained: [a lie that lasts 95 minutes](docs/JUDGE-MORE.md#the-proof-a-full-lie), [a liquidation started at the pool](docs/MORE.md#liquidations), [one borrower using up the hourly ceiling](docs/JUDGE-MORE.md#hard-questions).

## How a depositor checks who owns the lock

1. Call [`owner()`](contracts/firebreak-door/src/lib.rs#L344) on the lock. It returns the owner's address. With the Stellar CLI, as a dry run that signs nothing: `stellar contract invoke --id <lock> --network testnet --send=no --source-account <any funded G… address> -- owner`.
2. Fetch that contract's file with the [Stellar CLI](https://developers.stellar.org/docs/tools/cli) (`stellar contract fetch --id <owner> --network testnet -o owner.wasm`) and compare its hash with the owner delay's in [the scope table](#scope-for-an-auditor). If it differs, or the owner is an account, nothing makes the owner's changes wait.
3. Read the owner delay's admin, delay and grace. It has no getters for them: they sit in its instance storage under the keys `Admin`, `Delay` and `Grace` ([the contract](contracts/owner-delay/src/lib.rs)), the delay and grace in seconds. Check that the admin is a multisig and that the delay is long enough for you to react. Under the owner delay, freezing is at once; every other change, including any that lifts a freeze, waits the delay.

The lock's constructor and `give_back` do not force a delay: the constructor takes any owner, and `give_back` hands the pool to any address. Only `scripts/install-lock.ts` refuses an install without `--owner-delay`.

## The rest, in docs/JUDGE-MORE.md

- [More ways in](docs/JUDGE-MORE.md#more-ways-in): the full install in Actions, risk, what is real, words in plain terms, why an owner would install it, the four criteria
- [What a pool can do today](docs/JUDGE-MORE.md#what-a-pool-can-do-today)
- [Hard questions](docs/JUDGE-MORE.md#hard-questions)
- [When something breaks](docs/JUDGE-MORE.md#when-something-breaks)
- [Take it, it is yours](docs/JUDGE-MORE.md#take-it-it-is-yours)
- [If you want more](docs/JUDGE-MORE.md#if-you-want-more): no wallet, more to run, coverage, proofs
- [The same false price, stored N times](docs/JUDGE-MORE.md#the-same-false-price-stored-n-times)
