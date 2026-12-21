# Contracts handoff

`asset` is always the pool's token address. The feed's own name for it is `policy.feed_asset`. Prices are in the feed's decimals, times in seconds.

## Build and test

```sh
cargo test -p firebreak-core -p firebreak-guardian -p firebreak-policy -p thin-market-oracle
stellar contract build --package firebreak-guardian   # same for firebreak-policy, thin-market-oracle
FIREBREAK_WASM_DIR=<absolute folder with the built WASMs> cargo test -p firebreak-policy
```

- soroban-sdk 30 refuses to build a contract WASM with plain `cargo build`. It needs stellar-cli 30 or newer.
- The WASM hash depends on the folder the repo is built in. The same source gave the hashes in `deployments/wasm` when built from this checkout, and different ones from a copy elsewhere. So `make verify` should compare the chain with the committed files, not with a judge's rebuild.
- The last command runs the policy tests on the built WASMs instead of native code. It is worth a CI step.

## firebreak-core

`decide(now, rounds_newest_first, refs, &DecideCfg) -> Verdict` and `recovered(now, rounds_newest_first, refs, baseline, &RecoveryCfg, &DecideCfg) -> bool`. Also `math::rescale`, `lane_allows` and `severity`. No dependencies unless the `contract` feature is on.

- **Shape change:** `Verdict` has one extra field, `baseline: i128`, which recovery is measured from. It is the median, or the median of the references when every fresh reference disagrees with the feed's median. Without it, a feed poisoned for its whole window would become its own idea of normal.
- `decide` ignores rounds older than `records + 1` resolutions, so pass `max(records + 1, normal_rounds)` rounds, at most 20. That is what the contract reads.
- `cfg.resolution` is the feed's `resolution()`.
- Reason codes: Ok 0, Deviation 1, RefDivergence 2, Stale 3, ShortHistory 4, NoPrice 5, BadData 6.

## firebreak-guardian

Constructor: `(dao: Address, policy_engine: Option<Address>)`

| Who | Functions |
|---|---|
| DAO, Blend's six | `propose_admin(pool, new_admin)`, `update_pool(pool, backstop_take_rate, max_positions, min_collateral)`, `queue_set_reserve(pool, asset, metadata)`, `cancel_set_reserve(pool, asset)`, `set_status(pool, pool_status)`, `set_emissions_config(pool, res_emission_metadata)` |
| DAO, setup and exit | `accept_pool_admin(pool)`, `return_admin(pool, to)`, `set_target(pool, enabled)`, `set_policy_engine(engine: Option<Address>)` |
| Engine only | `policy_freeze(pool, level) -> (status before, status after)`, `policy_restore(pool) -> status`, `policy_release(pool)` |
| Views | `dao`, `policy_engine`, `is_target(pool)`, `hold(pool) -> Option<Hold>`, `is_ready(pool, engine) -> bool` |

Errors: UnknownTarget 1, LevelNotAllowed 2, UnstableLevel 3, PolicyLaneDisabled 4, StatusReadbackMismatch 5, PoolRejected 6.

Events (first topic is the name in snake case): `dao_call [pool, func]`, `engine_set {engine}`, `freeze [pool] {from_status, to_status}`, `restore [pool] {from_status, to_status}`.

## firebreak-policy

Constructor: `(dao: Address, guardian: Address)`

| Who | Functions |
|---|---|
| DAO | `set_policy(pool, asset, policy)`, `set_mode(pool, asset, mode)`, `remove_policy(pool, asset)`, `resolve(pool, asset) -> Incident` |
| Anyone | `check(pool, asset) -> Verdict`, `trigger(pool, asset) -> Incident`, `recover(pool, asset) -> Incident` |
| Views | `dao`, `guardian`, `policy(pool, asset)`, `mode(pool, asset)`, `incident(id)`, `open_incident(pool, asset)`, `incident_count` |

Types are in `contracts/firebreak-policy/src/types.rs`. Mode: Shadow 0, Active 1. Outcome: Open 0, Recovered 1, Resolved 2, Superseded 3. Incident ids run from 1 to `incident_count`.

Errors: NoPolicy 1, InvalidPolicy 2, NotTripped 3, AlreadyOpen 4, NoOpenIncident 5, HoldNotElapsed 6, NotRecovered 7, GuardianRejected 8, GuardianNotReady 9.

Events, all with topics `[name, pool, asset]`: `policy_set {policy}`, `policy_removed`, `mode_set {mode}`, `incident_opened {incident}`, `incident_refrozen {id, from_status, to_status}`, `incident_closed {incident}`.

For the bot:
- Simulate `trigger` and send it only if the simulation succeeds. `NotTripped` and `AlreadyOpen` mean there is nothing to do.
- Keep triggering while an incident is open. If the pool has left the frozen status and the evidence still holds, `trigger` freezes it again under the same incident id.
- In Shadow mode, `new_status` is the status the pool would have had.

## Default policy

`records` 19, `min_history` 9, `max_dev_bps` 750, `max_age` 600, `ref_max_dev_bps` 750, `require_ref` false, `level` 2, `min_hold_ledgers` 360, `normal_rounds` 6, `band_bps` 750. The policy tests use exactly this.

Mainnet Reflector (`CALI2BYU2JE6WVRUFYTS6MSBNEHGJ35P4AVCZYF3B6QOE3QKOB2PLE6M`, read on 21 Dec 2026) answers `prices` for 20 records and returns nothing for 21, so 19 prior rounds plus the current one fit. It returned 21 rounds when asked for 20; the engine uses the newest 20.

## Wiring order

1. Deploy the guardian with `(dao, None)`.
2. Deploy the engine with `(dao, guardian)`. Use the same DAO; nothing on-chain checks that.
3. DAO: `guardian.set_policy_engine(Some(engine))`
4. Current pool admin: `pool.propose_admin(guardian)`
5. DAO: `guardian.accept_pool_admin(pool)`
6. DAO: `guardian.set_target(pool, true)`
7. DAO: `engine.set_policy(pool, asset, policy)`. It starts in Shadow.
8. DAO: `engine.set_mode(pool, asset, Active)`. It fails with `GuardianNotReady` unless steps 3 to 6 are done.

Shadow only: do steps 2 and 7. The guardian argument can then be any address.

## Where the code goes further than the spec

- **Recovery also needs `decide` to say Ok.** Otherwise an incident could close while the window is still poisoned, and the next caller could open one with a poisoned baseline. With `require_ref`, a reference must also be fresh.
- **An open incident keeps the policy it opened under.** Changing or removing a policy can't loosen or block its recovery. Replacing a policy always drops it to Shadow, so promote it again.
- **`resolve` on a pool's last Active incident hands the freeze to the DAO** (`policy_release`). Otherwise a cheap false trip on another asset could later lift it. The same happens on the DAO's `set_status`, `set_target(false)`, a new engine, or a new hand-over. Afterwards only the DAO can lift the freeze.
- **If Blend refuses level 2, the guardian applies Blend's own `update_status`.** Blend refuses it while 75% of the backstop is queued to leave, and its rules then set 5. Firebreak doesn't lift that.
- **A pool in setup (6) is never touched.** Restoring it would open a pool the DAO never opened.
- `band_bps` can't exceed `max_dev_bps`, and a reference can't be the feed itself.

## Limits

- Restoring sets status 0, or 3 followed by `update_status` in the same call. It only undoes the engine's own freeze.
- If an engine is replaced or the pool's admin moves while an incident is open, `recover` fails with `GuardianRejected`. The DAO uses `resolve`.
- A pool frozen at 4 for one asset stays at 4 until its last incident closes, even if the others ask for 2.
- If nobody triggers until the median itself is poisoned, the return to the true price trips with the poisoned median as baseline. The pool then stays frozen until the DAO acts. A reference avoids this.
- **Fresh timestamps don't prove fresh trades.** The feed repeats the last price while an asset doesn't trade. `max_age` only catches a feed that stopped. One trade can fill the whole median window, and after a bad print one trade near the baseline, repeated for `normal_rounds` rounds, is enough to recover. Until someone trades, the bad price repeats and the pool stays frozen.
- A feed or reference that panics or returns junk counts as no evidence. One that burns the whole instruction budget would still make `trigger` fail. The DAO picks these contracts.
- The Chainlink source assumes `latest_round(data_id, decimals)` with a timestamp in seconds. It is tested only against a stand-in.
- The tests use the real pool WASM with a stand-in backstop that reports chosen numbers.

## Requests

- Integrator: nothing in the repo uses `vendor/soroban-governor/governor.wasm`. Delete it if no one plans to.
