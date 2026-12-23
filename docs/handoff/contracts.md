# Contracts handoff

`asset` is always the pool's token address. The feed's own name for it is `policy.feed_asset`. Prices are in the feed's decimals, times in seconds.

## Build and test

```sh
cargo test -p firebreak-core -p firebreak-guardian -p firebreak-policy -p thin-market-oracle
# from the repo root, same for firebreak-policy and thin-market-oracle
stellar contract build --locked --package firebreak-guardian --out-dir <folder>
FIREBREAK_WASM_DIR=<absolute folder with the built WASMs> cargo test -p firebreak-policy
```

- soroban-sdk 30 refuses to build a contract WASM with plain `cargo build`. It needs stellar-cli 30 or newer.
- **The build is reproducible.** An earlier version of this file said the hash depends on the folder. That was wrong: my copy had its own `Cargo.lock` with soroban-sdk 30.0.0, while the repo pins 30.1.0. Rebuilds in five other folders with `--locked` gave the committed hashes. So a judge can rebuild and compare, with the same Rust version (1.100.1) and stellar-cli (30.0.1).
- Compare the file in `--out-dir`, or the "Wasm Hash" line the command prints. After an `--out-dir` build, the file in `target/wasm32v1-none/release` is the version before optimisation, with another hash.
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
| DAO, status-admin | `set_status_admin(pool, status_admin: Option<Address>)`, `accept_status_admin(status_admin)`, `return_status_admin(status_admin, to, live_until_ledger)`, `status_admin_accept_pool(status_admin, pool)` |
| Engine only | `policy_freeze(pool, level) -> (status before, status after, hold id)`, `policy_restore(pool) -> status`, `policy_release(pool)` |
| Views | `dao`, `policy_engine`, `is_target(pool)`, `hold(pool) -> Option<Hold>`, `hold_id(pool) -> u32`, `is_ready(pool, engine) -> bool`, `status_admin(pool) -> Option<Address>` |

A `Hold {id, prev_status, set_status}` is a freeze the engine may still lift. Hold id 0 means there is none: the pool was already that strict because of the DAO or Blend.

Errors: UnknownTarget 1, LevelNotAllowed 2, UnstableLevel 3, PolicyLaneDisabled 4, StatusReadbackMismatch 5, PoolRejected 6, UnknownStatusAdmin 7.

Events (first topic is the name in snake case): `dao_call [pool, func]` (for `accept_status_admin` and `return_status_admin`, `pool` is the status-admin), `engine_set {engine}`, `freeze [pool] {from_status, to_status}`, `restore [pool] {from_status, to_status}`.

## firebreak-policy

Constructor: `(dao: Address, guardian: Address)`

| Who | Functions |
|---|---|
| DAO | `set_policy(pool, asset, policy)`, `set_mode(pool, asset, mode)`, `remove_policy(pool, asset)`, `resolve(pool, asset) -> Incident` |
| Anyone | `check(pool, asset) -> Verdict`, `trigger(pool, asset) -> Incident`, `recover(pool, asset) -> Incident` |
| Views | `dao`, `guardian`, `policy(pool, asset)`, `mode(pool, asset)`, `incident(id)`, `open_incident(pool, asset)`, `incident_count`, `assets(pool)` |

Types are in `contracts/firebreak-policy/src/types.rs`. Mode: Shadow 0, Active 1. Outcome: Open 0, Recovered 1, Resolved 2, Superseded 3. Incident ids run from 1 to `incident_count`. `Incident.hold` is the guardian's hold behind the freeze (0 in Shadow). `Incident.dao_only` means `recover` will never close it.

Errors: NoPolicy 1, InvalidPolicy 2, NotTripped 3, AlreadyOpen 4, NoOpenIncident 5, HoldNotElapsed 6, NotRecovered 7, GuardianRejected 8, GuardianNotReady 9, TooManyPolicies 10, AlreadyFrozen 11, EvidenceUnusable 12, DaoOnly 13, OtherAssetTripping 14.

Events, all with topics `[name, pool, asset]`: `policy_set {policy}`, `policy_removed`, `mode_set {mode}`, `incident_opened {incident}`, `incident_refrozen {id, from_status, to_status}`, `incident_closed {incident}`.

For the bot:
- Simulate `trigger` and send it only if the simulation succeeds. `NotTripped`, `AlreadyOpen` and `AlreadyFrozen` mean there is nothing to do.
- **Keep simulating `trigger` while an Active incident is open, whatever `check` says.** If someone other than the DAO got the pool out of the freeze, it freezes the pool again under the same incident id. This is what closes the gap in level 2 described below.
- `DaoOnly` from `recover` is final: tell the DAO. So is `EvidenceUnusable` if the feed or reference stays dead.
- In Shadow mode, `new_status` is the status the pool would have had.

## Default policy

`records` 19, `min_history` 9, `max_dev_bps` 750, `max_age` 600, `ref_max_dev_bps` 750, `require_ref` false, `level` 2, `min_hold_ledgers` 360, `normal_rounds` 6, `band_bps` 750. The policy tests use exactly this.

**With references, `ref_max_dev_bps` must be lower: at most 697 at a band of 750.** `set_policy` refuses more. The median becomes the baseline if it is within that limit of a reference, so it can sit that far below the true price. From there the true price is further away in percent, and it must still be inside the band. The exact rule is `(ref_max_dev_bps + 1) * (10001 + band_bps) <= (band_bps + 1) * 10000`; the extra 1s are there because deviations are rounded down. Steps up need no extra room. The rule assumes that the feed's honest price equals the reference's. If they normally differ by 1%, use about 600.

Mainnet Reflector (`CALI2BYU2JE6WVRUFYTS6MSBNEHGJ35P4AVCZYF3B6QOE3QKOB2PLE6M`, read on 21 Dec 2026) answers `prices` for 20 records and returns nothing for 21, so 19 prior rounds plus the current one fit. It returned 21 rounds when asked for 20; the engine uses the newest 20.

## Wiring order

1. Deploy the guardian with `(dao, None)`.
2. Deploy the engine with `(dao, guardian)`. Use the same DAO; nothing on-chain checks that.
3. DAO: `guardian.set_policy_engine(Some(engine))`
4. Current pool admin: `pool.propose_admin(guardian)`
5. DAO: `guardian.accept_pool_admin(pool)`
6. DAO: `guardian.set_target(pool, true)`
7. DAO: `engine.set_policy(pool, asset, policy)`. It starts in Shadow.
8. DAO: `engine.set_mode(pool, asset, Active)`. It fails with `GuardianNotReady` unless steps 3 to 6 are done, and with `EvidenceUnusable` unless the feed has enough fresh rounds and every reference gives a fresh price. So publish the feed history first.

Shadow only: do steps 2 and 7. The guardian argument can then be any address.

## A pool whose admin is a status-admin contract

Some pools have a [pool-status-admin](https://github.com/zenith-protocols/pool-status-admin) contract as their admin. It can only accept a pool's admin role and set a pool's status, both for its owner. The pool's admin can then never change, but the owner can. So the guardian becomes the owner instead of the admin, and the old owner becomes the guardian's DAO.

`set_status_admin` stores a route per pool. Every status write for that pool (`set_status`, `policy_freeze`, `policy_restore`) then goes through the status-admin. Status reads, the check after each write, and Blend's public `update_status` still go to the pool itself. The engine needs no change.

### Hand-over, with Fixed v2.1 as the example

This is what its owners would have to do. **Nobody has agreed to it, and nothing here says they know about or use Firebreak.** Addresses as read from mainnet on 24 Dec 2026:

- `POOL` = `CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO` (status 0)
- `STATUS_ADMIN` = `CDGQFAOSQXRZEEVAXL4CIWNJZJINYOHYRGFRUCWSNIMW2LBOVLUC3CPK`, the pool's admin
- `OWNER` = `GBCAS7XIGDRZY4BMABJMGGW7J3YTITRRV5BTEMFQE5ZZSSVWHHX2ZSS4`, its owner

Read all three again before starting. Steps 3 to 6, 8 to 10 and 12 need `OWNER`'s signatures. Steps 1 to 9 give Firebreak no power over the pool.

1. Anyone deploys the guardian with `(OWNER, None)`. The DAO address can't be changed later.
2. Anyone deploys the engine with `(OWNER, guardian)`.
3. `guardian.set_policy_engine(Some(engine))`
4. `guardian.set_status_admin(POOL, Some(STATUS_ADMIN))`. If the status-admin serves other pools, do the same for each: after step 10 the DAO needs the route to set their status. The engine still can't touch them without `set_target`.
5. `guardian.set_target(POOL, true)`
6. `engine.set_policy(POOL, asset, policy)` for each asset. It starts in Shadow. Watch it for as long as you like.
7. Check all of this:
   - `guardian.dao()` and `engine.dao()` are `OWNER`
   - `guardian.policy_engine()` is the engine, and `engine.guardian()` is the guardian
   - `guardian.status_admin(POOL)` is `STATUS_ADMIN`
   - the code hashes of the guardian and the engine are the published ones, and `STATUS_ADMIN`'s is `3dcd913e4583eb1bf5cf5dc0de197c5a77d944057cc7b4d7faf0379c2cb1b348`
8. Rehearse with a throwaway. Nothing is at stake, and it proves that `OWNER` really is this guardian's DAO and that the way back works:
   1. Anyone deploys `REHEARSAL` from the same code hash as `STATUS_ADMIN`, with `OWNER` as its owner. It serves no pool.
   2. `REHEARSAL.transfer_ownership(guardian, live_until_ledger)`
   3. `guardian.accept_status_admin(REHEARSAL)`
   4. `guardian.return_status_admin(REHEARSAL, OWNER, live_until_ledger)`
   5. `REHEARSAL.accept_ownership()`
   6. `REHEARSAL.get_owner()` must be `OWNER`. If any of these steps fails, stop here.
9. `STATUS_ADMIN.transfer_ownership(guardian, live_until_ledger)`. For example the current ledger plus 120,960, about a week.
   - **A wrong address here can't be undone once the offer is accepted.** A guardian with the same code but another DAO can accept at once, and then only that DAO rules the pool's status. So right before signing, read `guardian.dao()` and the guardian's code hash again, and copy the exact address you checked and rehearsed with.
   - Until someone accepts, `OWNER` can withdraw the offer by calling this again with the same address and ledger 0.
10. `guardian.accept_status_admin(STATUS_ADMIN)`. From here on only the guardian can set the pool's status.
11. Read `guardian.is_ready(POOL, engine)`. It must be `true`.
12. `engine.set_mode(POOL, asset, Active)` for each asset.

### Overruling Firebreak

While the evidence still trips, anyone may call `trigger` and freeze the pool again right after the DAO lifts a freeze. So shut the lane first:

1. `guardian.set_target(POOL, false)`, or `guardian.set_policy_engine(None)` for every pool of this guardian
2. `guardian.set_status(POOL, status)`
3. When the price is normal again: `guardian.set_target(POOL, true)`, or set the engine again

This holds for any pool, also without a status-admin.

### Way back

1. `guardian.set_policy_engine(None)`. The engine can then make no new freeze, on any pool of this guardian.
2. `guardian.return_status_admin(STATUS_ADMIN, OWNER, live_until_ledger)`
3. `STATUS_ADMIN.accept_ownership()`, signed by `OWNER`
4. `STATUS_ADMIN.set_status(POOL, status)` if the pool is still frozen

This needs no engine, open lane or route. Step 2 works without step 1 and also ends the engine's hold on every pool behind the status-admin, but the engine could then still freeze them until step 3. If the offer expires, the guardian is still the owner: repeat step 2.

To watch a hand-over, read the status-admin's own events: `ownership_transfer {old_owner, new_owner, live_until_ledger}` and `ownership_transfer_completed {new_owner}`. The guardian's `dao_call` looks the same for an offer and its withdrawal, and doesn't name the new owner.

### What the owner can do before and after

| Power | Before | After |
|---|---|---|
| Set the status | `STATUS_ADMIN.set_status` | `guardian.set_status`, same signatures. Direct calls fail, so tools must change. |
| Take on another pool | `STATUS_ADMIN.accept_admin` | `guardian.status_admin_accept_pool` |
| Hand ownership on | `transfer_ownership` | `guardian.return_status_admin`, to any address |
| Renounce ownership | `renounce_ownership` | **Not possible while the guardian is the owner.** Take ownership back first. |
| Be the only one who sets the status | Yes, besides Blend's own backstop rules | **No.** The engine can also set 2 or 4, and lift its own freezes. |

`renounce_ownership` is left out on purpose: nobody could ever set the status of those pools again. `status_admin_accept_pool` exists because the owner has that power today and would lose it. It can't be undone: a status-admin can't pass a pool's admin role on.

**Don't use it on a pool the guardian administers directly unless you mean it.** The DAO then gives up everything but the status for good: reserves, pool settings, emissions and the choice of another admin.

The owner gains no power over the pool's reserves, oracle or other settings. The guardian's other Blend wrappers (`update_pool`, `queue_set_reserve`, `propose_admin` and so on) fail for such a pool, because the guardian isn't its admin.

### Limits

- **Only the vendored status-admin code is supported.** `set_status_admin` and `accept_status_admin` refuse any other code hash with `UnknownStatusAdmin`, because the guardian might not be able to hand another contract's ownership back. A new version of that code needs a new guardian.
- **`set_status_admin` doesn't check that the route fits the pool.** A wrong one makes `is_ready` false and every status write fail. Policies that are already Active stay Active, and `trigger` then fails with `GuardianRejected`. So read `is_ready` after every change of route or ownership.
- A route is always followed, even if the guardian is the pool's admin itself. Set it to `None` in that case.
- Changing a route, even to the same address, leaves a freeze to the DAO.
- The guardian's DAO can't be changed. For another DAO, take the ownership back and use a new guardian.
- Ownership covers every pool behind the status-admin, not only the one Firebreak protects.

## Where the code goes further than the spec

- **Recovery also needs `decide` to say Ok.** Otherwise an incident could close while the window is still poisoned, and the next caller could open one with a poisoned baseline. With `require_ref`, a reference must also be fresh.
- **A DAO decision ends the claim.** After the DAO's `set_status`, `set_target(false)`, a change of engine or a new hand-over, an open incident can neither freeze nor restore. The next `recover` closes it as Resolved without touching the pool, or the next trip replaces it (Superseded) with a new baseline. Setting the same engine again doesn't bring the claim back.
- **`resolve`, `set_policy`, `remove_policy` and `set_mode(Shadow)` close an open Active incident and leave the freeze to the DAO**, even if other incidents share it. If the DAO had already lifted that freeze and another asset has caused a new one since, the new one is left alone. The pool stays frozen until the DAO calls `guardian.set_status`. `set_policy` still drops the policy to Shadow, so promote it again.
- **While the DAO has the pool on ice, a level 2 trip stores nothing** and returns `AlreadyFrozen`. A level 4 policy may still raise it from 2 to 4, and recovery goes back to 2.
- **An open Active incident keeps its pool frozen until it closes.** `trigger` freezes the pool again even if the feed's median has come to believe the bad price.
- **Recovery is DAO-only when the baseline came from fewer than two agreeing references.** This only happens if every fresh reference disagreed with the feed's median at the trip.
- **`recover` reopens a pool only if no other Active policy on it trips right now**, reported or not, and each of them can be judged: its feed and references answer, the verdict is Ok, and with `require_ref` at least one reference is fresh. A neighbour with a stale feed or too little history holds the pool shut until it is back or the DAO acts. Otherwise it returns `OtherAssetTripping` or `EvidenceUnusable`.
- **A pool takes at most 8 policies.** With 8, each with its own feed and four references, `recover` took 57.0M instructions, 25.7 MB of memory and 119 ledger entries on the built WASMs. `trigger` took 10.8M. Behind a status-admin contract it was 57.5M, 26.1 MB and 122 entries, and 11.2M. Mainnet allowed 400M instructions and 400 entries on 21 Dec 2026. The test feed keeps its rounds in fewer entries than Reflector, whose `prices(20)` read 21. That would put 8 policies near 280 entries, which is an estimate, not a measurement.
- **Level 2 falls back to 4, not to Blend's own 5.** That happens when 75% of the backstop is queued, when the pool is at 5, or when it has left the status Firebreak set.
- **A failed call is never good news.** A stranger can make our calls to other contracts fail by calling from about 95 levels deep in a call stack. So a feed or reference that doesn't answer blocks recovery, and an unreachable guardian makes the call fail.
- **A pool in setup (6) is never touched.** Restoring it would open a pool the DAO never opened.
- `band_bps` can't exceed `max_dev_bps`, and a reference can't be the feed itself. Two references can't be the same SEP-40 contract (whatever asset they name) or the same Chainlink contract and id, because one party would then count as two that agree.

## Level 2 or level 4

Level 2 (on ice) stops borrowing. Level 4 (frozen) also stops supplying, including adding collateral. Withdraw and repay work at both.

**Level 2 does not hold against backstop depositors who can bring the withdrawal queue to 75%.** They can queue, call `update_status` (2 to 5), unqueue, call it again (5 to 1) and borrow, all in one transaction. What others have already queued counts towards the 75%: with 29% queued, an attacker's 46% was enough in our test.

This works once per incident. The pool then stays open until someone calls `trigger`, which freezes it at 4, and no depositor can lift that. A borrow made in between has happened.

**After `resolve`, nothing refreezes the pool.** A level 2 freeze that the DAO has taken over can be lifted by depositors in the same way, and `trigger` only acts if the evidence trips again. If the DAO wants the freeze to last, it should call `guardian.set_status(pool, 4)` first and `resolve` after. The same goes for `set_policy`, `remove_policy` and `set_mode(Shadow)` during an incident.

Choose level 4 when one party, or a few who might act together, could bring the queue to 75%. The cost is that borrowers can't add collateral during a freeze, though they can still repay. Choose level 2 when the backstop is spread widely.

## Limits

- Restoring sets status 0, or 3 followed by `update_status` in the same call. It only undoes the engine's own freeze. Blend refuses both while 75% of the backstop is queued, so `recover` then fails with `GuardianRejected` until the queue drains or the DAO acts.
- If the DAO proposes a new admin for the pool (`propose_admin` or `return_admin`), the freeze becomes the DAO's, as after any DAO decision: `recover` then closes the incident as Resolved and leaves the pool alone.
- A pool frozen at 4 for one asset stays at 4 until its last incident closes, even if the others ask for 2.
- **Without references, one small step down can freeze an honest pool until the DAO acts.** The price drops by 7% and stays there for about 11 rounds (55 minutes), so the median follows. Nothing trips. When the honest price returns, it is just over 7.5% above the median and trips, with the low price as the baseline. It never comes back into that band. Anyone can do this on purpose, and on a thin market it is cheap. Two small steps up have the same effect, and so does a bad price that nobody reports until the median believes it. Nothing on-chain says which price was the true one, so the engine can't fix this by itself. Agreeing references do.
- **Use three or more references.** If only one is fresh at the trip, and it disagrees with the feed, recovery is left to the DAO. So a single blip in a lone reference, or in one of two while the other is stale, freezes an honest pool until the DAO acts.
- **One bad print every sixth round keeps a frozen pool frozen** for as long as it continues, because recovery needs 6 good rounds in a row.
- **One bad fresh reference blocks recovery**, even if three others agree with the feed, for as long as it keeps publishing. The DAO can resolve the incident or replace the policy.
- A reference that is dead (not only stale) blocks recovery, also of the pool's other assets. Stale ones are ignored, as at the trip.
- A stranger who triggers from deep in a call stack can make a reference that calls another contract look silent at the trip. The baseline is then the feed's median. Recovery still needs every fresh reference to agree with the price.
- **Fresh timestamps don't prove fresh trades.** The feed repeats the last price while an asset doesn't trade. `max_age` only catches a feed that stopped. One trade can fill the whole median window, and after a bad print one trade near the baseline, repeated for `normal_rounds` rounds, is enough to recover. Until someone trades, the bad price repeats and the pool stays frozen.
- A feed or reference that panics or returns junk counts as no evidence. One that burns the whole instruction budget would still make `trigger` fail. The DAO picks these contracts.
- The Chainlink source assumes `latest_round(data_id, decimals)` with a timestamp in seconds. It is tested only against a stand-in.
- The tests use the real pool WASM with a stand-in backstop that reports chosen numbers.

## Requests

- Integrator: nothing in the repo uses `vendor/soroban-governor/governor.wasm`. Delete it if no one plans to.
