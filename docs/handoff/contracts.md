# Contracts handoff

`asset` is always the pool's token address. The feed's own name for it is `policy.feed_asset`. Prices are in the feed's decimals, times in seconds.

## Build and test

```sh
cargo test -p firebreak-core -p firebreak-guardian -p firebreak-policy -p thin-market-oracle
# from the repo root, same for firebreak-policy and thin-market-oracle
stellar contract build --locked --package firebreak-guardian --out-dir <folder>
FIREBREAK_WASM_DIR=<absolute folder with the built WASMs> cargo test -p firebreak-guardian -p firebreak-policy
```

- soroban-sdk 30 refuses to build a contract WASM with plain `cargo build`. It needs stellar-cli 30 or newer.
- **The build is reproducible.** An earlier version of this file said the hash depends on the folder. That was wrong: my copy had its own `Cargo.lock` with soroban-sdk 30.0.0, while the repo pins 30.1.0. Rebuilds in five other folders with `--locked` gave the committed hashes. So a judge can rebuild and compare on Windows, with the same Rust version (1.100.1) and stellar-cli (30.0.1). On Linux some contracts get other bytes. [GitHub does it on Windows](https://github.com/Dakshhhhh-ops/firebreak/actions/workflows/same-code.yml) whenever a contract changes.
- Compare the file in `--out-dir`, or the "Wasm Hash" line the command prints. After an `--out-dir` build, the file in `target/wasm32v1-none/release` is the version before optimisation, with another hash.
- The last command runs the guardian and policy tests on the built WASMs instead of native code. It is worth a CI step.

## firebreak-core

`decide(now, rounds_newest_first, refs, &DecideCfg) -> Verdict` and `recovered(now, rounds_newest_first, refs, baseline, &RecoveryCfg, &DecideCfg) -> bool`. Also `math::rescale`, `lane_allows` and `severity`. No dependencies unless the `contract` feature is on.

- **Shape change:** `Verdict` has one extra field, `baseline: i128`, which recovery is measured from. It is the median, or the median of the references when every fresh reference disagrees with the feed's median. Without it, a feed poisoned for its whole window would become its own idea of normal.
- `decide` ignores rounds older than `records + 1` resolutions, so pass `max(records + 1, normal_rounds)` rounds, at most 20. That is what the contract reads.
- `cfg.resolution` is the feed's `resolution()`.
- Reason codes: Ok 0, Deviation 1, RefDivergence 2, Stale 3, ShortHistory 4, NoPrice 5, BadData 6. The engine's `check` adds 7, see below.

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

Errors: UnknownTarget 1, LevelNotAllowed 2, UnstableLevel 3, PolicyLaneDisabled 4, StatusReadbackMismatch 5, PoolRejected 6, UnknownStatusAdmin 7, WrongOwner 8 (`accept_status_admin`: the status-admin's current owner is not this guardian's DAO).

Events (first topic is the name in snake case): `dao_call [pool, func]` (for `accept_status_admin` and `return_status_admin`, `pool` is the status-admin), `engine_set {engine}`, `freeze [pool] {from_status, to_status}`, `restore [pool] {from_status, to_status}`.

## firebreak-policy

Constructor: `(dao: Address, guardian: Address)`

| Who | Functions |
|---|---|
| DAO | `set_policy(pool, asset, policy)`, `set_mode(pool, asset, mode)`, `remove_policy(pool, asset)`, `resolve(pool, asset) -> Incident` |
| Anyone | `check(pool, asset) -> Check`, `trigger(pool, asset) -> Incident`, `recover(pool, asset) -> Incident` |
| Views | `dao`, `guardian`, `policy(pool, asset)`, `mode(pool, asset)`, `incident(id)`, `open_incident(pool, asset)`, `incident_count`, `assets(pool)` |

Types are in `contracts/firebreak-policy/src/types.rs`. Mode: Shadow 0, Active 1. Outcome: Open 0, Recovered 1, Resolved 2, Superseded 3. Incident ids run from 1 to `incident_count`. `Incident.hold` is the guardian's hold behind the freeze (0 in Shadow). `Incident.dao_only` means `recover` will never close it. `Incident.evidence_hash` is explained under "Evidence hash".

**`check` returns a `Check`: the fields of `Verdict`, and one more value for `reason`.** 7 means "could not judge": the policy has `require_ref` and no reference is fresh, so nothing can trip whatever the price is. `firebreak-core` says Ok (0) there. Only `reason` 0 means that the price is normal. For 3 to 7 the price could not be judged, and `tripped` is false.

`trigger` makes the same difference: `NotTripped` means that the evidence is good and the price is normal. If the price can't be judged (reasons 3 to 7), it returns `EvidenceUnusable`. In both cases nothing is stored. An open Active incident comes first: its freeze is due whatever the evidence says.

Errors: NoPolicy 1, InvalidPolicy 2, NotTripped 3, AlreadyOpen 4, NoOpenIncident 5, HoldNotElapsed 6, NotRecovered 7, GuardianRejected 8, GuardianNotReady 9, TooManyPolicies 10, AlreadyFrozen 11, EvidenceUnusable 12, DaoOnly 13, OtherAssetTripping 14.

Events, all with topics `[name, pool, asset]`: `policy_set {policy}`, `policy_removed`, `mode_set {mode}`, `incident_opened {incident}`, `incident_refrozen {id, from_status, to_status}`, `incident_closed {incident}`.

For the bot:
- Simulate `trigger` and send it only if the simulation succeeds. `NotTripped`, `AlreadyOpen` and `AlreadyFrozen` mean there is nothing to do. `EvidenceUnusable` means the asset is unprotected until the feed or reference is back, which is worth one message. Still call `recover` after it: that tidies up an incident the DAO has ended.
- **Keep simulating `trigger` while an Active incident is open, whatever `check` says.** If someone other than the DAO got the pool out of the freeze, it freezes the pool again under the same incident id. This is what closes the gap in level 2 described below.
- `DaoOnly` from `recover` is final: tell the DAO. So is `EvidenceUnusable` if the feed or reference stays dead.
- In Shadow mode, `new_status` is the status the pool would have had.

## Evidence hash

When an incident opens, the engine stores a SHA-256 of everything `decide` was given, in `Incident.evidence_hash`. It is part of `incident_opened` and `incident_closed` too. So anyone can collect the public numbers later, hash them, and run `decide` on them to see why the stop fired. A match proves which numbers the contract used. It doesn't prove that the feed told the truth.

A refreeze keeps its incident's hash: it doesn't look at the price.

### Layout

All integers are big-endian and have a fixed size. `i128` is 16 bytes in two's complement. Nothing separates the fields. R is the number of rounds and F the number of references, so the length is 76 + 24 R + 36 F bytes, 700 at most.

| Offset | Type | Value |
|---|---|---|
| 0 | 8 bytes | `FBEVID01` in ASCII |
| 8 | u64 | Ledger time of the trip, `Incident.opened_ts` |
| 16 | u32 | `records` |
| 20 | u32 | `min_history` |
| 24 | u32 | `max_dev_bps` |
| 28 | u64 | `max_age` |
| 36 | u64 | The feed's `resolution()`, 0 if it gave none |
| 44 | u32 | `ref_max_dev_bps` |
| 48 | u32 | `require_ref`, 0 or 1 |
| 52 | u32 | `level` |
| 56 | u32 | `min_hold_ledgers` |
| 60 | u32 | `normal_rounds` |
| 64 | u32 | `band_bps` |
| 68 | u32 | R, at most 20 |
| 72 | R times i128, u64 | Price and timestamp of each round, in the feed's order (newest first) |
| 72 + 24 R | u32 | F, at most 4 |
| 76 + 24 R | F times u32, i128, u64, u64 | Each reference that answered, in the policy's order: its position in `policy.refs` from 0, price, timestamp, `max_age` |

### Rebuilding it

1. Take the policy from the last `policy_set` event before the trip. It names the feed and the references. **The hash itself names no pool, asset, feed or reference**: two pools with the same numbers get the same hash. The incident names the pool and the asset. Only the `policy_set` event proves which feed and references were read, so keep that event with the incident.
2. Take the feed's rounds as `prices(feed_asset, max(normal_rounds, records + 1))` gave them at the ledger of the trip. At most 20 count. A feed may return one more or fewer than asked, so try other values of R if the hash doesn't match.
3. Take each reference's latest price at that ledger, in the feed's decimals: multiply by a power of ten, or divide and round toward zero. Chainlink prices have 18 decimals.
4. A stale reference is included, though `decide` ignores it. One that failed to answer is left out. `Incident.refs` counts the fresh ones only.

Collect the rounds soon. A feed keeps only so many, and after that you need ledger history. Changing the layout needs a new first line, `FBEVID02`.

### Worked example and test vector

Three rounds of history, then a price of 100.00, with 14 decimals. The policy has two references. The first never answers, the second says 1.00. The test `the_worked_example_of_the_evidence_hash` makes the contract produce exactly this.

```python
import hashlib, struct

ONE = 10**14
i128 = lambda v: v.to_bytes(16, "big", signed=True)
now = 1771707300
data = b"FBEVID01" + struct.pack(">Q", now)
# records, min_history, max_dev_bps, max_age, resolution
data += struct.pack(">IIIQQ", 3, 2, 750, 600, 300)
# ref_max_dev_bps, require_ref, level, min_hold_ledgers, normal_rounds, band_bps
data += struct.pack(">IIIIII", 697, 0, 2, 360, 2, 750)
rounds = [(100 * ONE, now - 20), (ONE, now - 320), (ONE * 101 // 100, now - 620), (ONE * 99 // 100, now - 920)]
data += struct.pack(">I", len(rounds))
for price, ts in rounds:
    data += i128(price) + struct.pack(">Q", ts)
refs = [(1, ONE, now, 3600)]
data += struct.pack(">I", len(refs))
for position, price, ts, max_age in refs:
    data += struct.pack(">I", position) + i128(price) + struct.pack(">QQ", ts, max_age)
print(len(data), data.hex(), hashlib.sha256(data).hexdigest())
```

The 208 bytes:

```
464245564944303100000000699a1ba40000000300000002000002ee00000000
00000258000000000000012c000002b900000000000000020000016800000002
000002ee000000040000000000000000002386f26fc1000000000000699a1b90
000000000000000000005af3107a400000000000699a1a640000000000000000
00005bdbe51f500000000000699a1938000000000000000000005a0a3bd53000
00000000699a180c0000000100000001000000000000000000005af3107a4000
00000000699a1ba40000000000000e10
```

SHA-256: `38f61197a90b0113649b9a263b2614851cc9ce5dbb43b957cf6560b2ff45bc00`

`decide` on these numbers says Deviation: 100.00 is 990,000 bps from the median 1.00.

## Default policy

`records` 19, `min_history` 9, `max_dev_bps` 750, `max_age` 600, `ref_max_dev_bps` 750, `require_ref` false, `level` 2, `min_hold_ledgers` 360, `normal_rounds` 6, `band_bps` 750. The policy tests use exactly this.

**With references, `ref_max_dev_bps` must be lower: at most 697 at a band of 750.** `set_policy` refuses more. The median becomes the baseline if it is within that limit of a reference, so it can sit that far below the true price. From there the true price is further away in percent, and it must still be inside the band. The exact rule is `(ref_max_dev_bps + 1) * (10001 + band_bps) <= (band_bps + 1) * 10000`; the extra 1s are there because deviations are rounded down. Steps up need no extra room. The rule assumes that the feed's honest price equals the reference's. If they normally differ by 1%, use about 600.

Mainnet Reflector (`CALI2BYU2JE6WVRUFYTS6MSBNEHGJ35P4AVCZYF3B6QOE3QKOB2PLE6M`, read on 21 Dec 2026) answers `prices` for 20 records and returns nothing for 21, so 19 prior rounds plus the current one fit. It returned 21 rounds when asked for 20; the engine uses the newest 20.

## Borrowed code and planted storage

**A matching code hash is not enough to trust a contract.** There are two ways around it: the code can be borrowed, or it can be new while the storage is older. Check both for the guardian, the engine and the status-admin before you sign anything.

### Borrowed code

Since protocol 28 ([CAP-85](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0085.md)) a contract can run the code that an entry of another contract names. Whoever controls that other contract can swap the code at any time. The host resolves the reference first, so `Address::executable()` returns the same `Wasm(hash)` as for a contract that owns its code, in every SDK version (we lock soroban-sdk 30.1.0). CAP-85 says this is on purpose.

**So the guardian can't refuse such a contract.** No host function tells the two apart. The test `limit_borrowed_code_looks_like_the_vendored_code_to_a_contract` shows it: the guardian accepts a status-admin with borrowed code, the lender swaps the code, and the ownership is stuck. Checking the hash again before every call would not help either: after a swap the lender controls the pool's status, whether the guardian calls or not.

The contract's ledger entry does show it:

```sh
stellar ledger entry fetch contract-data --contract <ID> --instance --output json-formatted --rpc-url https://mainnet.sorobanrpc.com --network-passphrase "Public Global Stellar Network ; September 2015"
```

- `"executable": {"wasm": "<hash>"}` with the published hash means that the contract owns its code. One look is enough for the future: none of the three imports a function that changes its own code, so it stays that way. **It says nothing about the past**, see below.
- `"executable": {"external_ref": ...}` means borrowed code. Don't use that contract, even if the hash matches today.
- A tool that prints only a hash can't tell you which of the two it is.

### Planted storage

A deployer can first deploy code of their own, write any storage with it, and then switch the contract to the published code. The ledger entry then says `wasm` with the published hash, and every view gives the right answer. Review round 4 did this twice on the built WASMs:

- **An engine with a hidden policy.** It was already Active, on a feed the deployer controls, and `assets(pool)` didn't list it. Once the hand-over was done, a stranger froze an honest pool with it. The DAO could undo that through the guardian.
- **A guardian that can never freeze.** `is_ready` was true and the rehearsal passed, but every `trigger` failed. The DAO could still take the ownership back.

Other planted entries may do other things. So don't look for them. Do one of these instead:

- **The DAO deploys the guardian and the engine itself**, from the published hash.
- **Or someone it trusts checks the transaction that created each contract.** It must create the contract directly from the published hash. Then only the published code has ever run there: the address was empty before, and that code can't change itself.

Ask the deployer for the transaction hash. If they can't give one, don't use the contract. Look it up in two steps. This needs no key and also works for old transactions:

```sh
curl -s https://horizon.stellar.org/transactions/<TX> | python -c "import json,sys; t=json.load(sys.stdin); print('successful:', t['successful'], file=sys.stderr); print(t['envelope_xdr'])" | stellar tx decode --output json-formatted
stellar contract id wasm --salt <SALT> --source-account <ADDRESS> --rpc-url https://mainnet.sorobanrpc.com --network-passphrase "Public Global Stellar Network ; September 2015"
```

On testnet use `https://horizon-testnet.stellar.org`, `https://soroban-testnet.stellar.org` and `"Test SDF Network ; September 2015"`. All of this must hold:

1. The first command prints `successful: True`.
2. The transaction's only operation is `invoke_host_function` with `create_contract_v2`. If it is `invoke_contract`, another contract did the deployment and may have done more. Don't use the result; deploy again.
3. `executable` is `{"wasm": "<published hash>"}`, not `external_ref`.
4. `constructor_args` are the expected ones: the DAO and `void` for the guardian, the DAO and the guardian for the engine, the owner for a status-admin.
5. The second command, with `address` and `salt` from `contract_id_preimage`, prints the contract's ID. This ties the transaction to the contract.

If you don't have the transaction hash, `lastModifiedLedgerSeq` in the ledger entry can help. As long as nothing has changed the entry since, it is the ledger of the creation, and `https://horizon.stellar.org/ledgers/<LEDGER>/operations?limit=200` lists that ledger's operations (page through them).

Both commands were tried on 24 Dec 2026, read-only:

| Contract | Creation transaction | Result |
|---|---|---|
| Fixed v2.1's status-admin, mainnet | `cc83e9822af57c62148d2acbe9641d1d06670a031aac20a2c19052383fdf2f6e` | Created directly from `3dcd913e…`, with today's owner. The ID matches. The ledger entry says `wasm`. |
| Our first guardian, testnet | `54a9197759ed58527ebe73bb6a575e92263bc7b814fdb1ca6a4e785f52a8c4c5` | Created directly from `dd1f021c…`, with the DAO and `void`. The ID matches. |

## Wiring order

0. The DAO does steps 1 and 2 itself, or someone it trusts checks both creation transactions as under "Planted storage". Before step 3 and again before step 4, read both ledger entries as under "Borrowed code", and check that `guardian.dao()` and `engine.dao()` are the DAO.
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

Read all three again before starting. Steps 3 to 6, 8 to 10 and 12 need `OWNER`'s signatures, and steps 1 and 2 too if `OWNER` deploys the contracts itself. Steps 1 to 9 give Firebreak no power over the pool.

1. `OWNER` deploys the guardian with `(OWNER, None)`. The DAO address can't be changed later.
2. `OWNER` deploys the engine with `(OWNER, guardian)`. Someone else may do steps 1 and 2, but then step 7 must include both creation transactions: a deployer can hide things in a contract that no other check shows, see "Planted storage".
3. `guardian.set_policy_engine(Some(engine))`
4. `guardian.set_status_admin(POOL, Some(STATUS_ADMIN))`. If the status-admin serves other pools, do the same for each: after step 10 the DAO needs the route to set their status. The engine still can't touch them without `set_target`.
5. `guardian.set_target(POOL, true)`
6. `engine.set_policy(POOL, asset, policy)` for each asset. It starts in Shadow. Watch it for as long as you like. **For this pool set `level` to 4**, see "Level 2 or level 4".
7. Check all of this:
   - `guardian.dao()` and `engine.dao()` are `OWNER`
   - `guardian.policy_engine()` is the engine, and `engine.guardian()` is the guardian
   - `guardian.status_admin(POOL)` is `STATUS_ADMIN`
   - the ledger entries of the guardian and the engine say `wasm` with the published hashes, and `STATUS_ADMIN`'s says `wasm` with `3dcd913e4583eb1bf5cf5dc0de197c5a77d944057cc7b4d7faf0379c2cb1b348`. An `external_ref` is not acceptable, see "Borrowed code"
   - unless `OWNER` deployed them: the creation transactions of the guardian and the engine pass all five points under "Planted storage"
8. Rehearse with a throwaway. Nothing is at stake, and it proves that `OWNER` really is this guardian's DAO and that the way back works:
   1. Anyone deploys `REHEARSAL` from the same code hash as `STATUS_ADMIN`, with `OWNER` as its owner. It serves no pool.
   2. `REHEARSAL.transfer_ownership(guardian, live_until_ledger)`
   3. `guardian.accept_status_admin(REHEARSAL)`
   4. `guardian.return_status_admin(REHEARSAL, OWNER, live_until_ledger)`
   5. `REHEARSAL.accept_ownership()`
   6. `REHEARSAL.get_owner()` must be `OWNER`. If any of these steps fails, stop here.
9. `STATUS_ADMIN.transfer_ownership(guardian, live_until_ledger)`. For example the current ledger plus 120,960, about a week.
   - `OWNER` must be the owner at this moment. The guardian refuses with `WrongOwner` unless the status-admin's current owner is its own DAO, so a genuine guardian with another DAO can't take the ownership.
   - **A wrong address here can still be final.** An account, or a contract with other code, doesn't make that check and can accept at once. So right before signing, read `guardian.dao()` and the guardian's ledger entry again, and copy the exact address whose creation you checked and that you rehearsed with. The rehearsal alone doesn't show planted storage.
   - Another guardian that was created from the published code with `OWNER` as its DAO is harmless: only `OWNER` can make it accept, and only `OWNER` can open a lane on it. `OWNER` can take the ownership back from it.
   - Until someone accepts, `OWNER` can withdraw the offer by calling this again with the same address and ledger 0.
10. `guardian.accept_status_admin(STATUS_ADMIN)`. From here on only the guardian can set the pool's status. If `OWNER` had offered the status-admin to itself instead, this reports success and moves nothing; step 11 catches that.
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

- **Only the vendored status-admin code is supported.** `set_status_admin` and `accept_status_admin` refuse any other code hash with `UnknownStatusAdmin`, because the guardian might not be able to hand another contract's ownership back. They can't see borrowed code, see above. A new version of that code needs a new guardian.
- **`set_status_admin` doesn't check that the route fits the pool.** A wrong one makes `is_ready` false and every status write fail. Policies that are already Active stay Active, and `trigger` then fails with `GuardianRejected`. So read `is_ready` after every change of route or ownership.
- A route is always followed, even if the guardian is the pool's admin itself. Set it to `None` in that case.
- Changing a route, even to the same address, leaves a freeze to the DAO.
- The guardian's DAO can't be changed. For another DAO, take the ownership back and use a new guardian.
- **A status-admin only comes from the DAO itself.** A new guardian can't take it straight from the old one, also with the same DAO: return it to the DAO first, then offer it again. In between, the DAO sets the status directly.
- Ownership covers every pool behind the status-admin, not only the one Firebreak protects.

## Where the code goes further than the spec

- **Recovery also needs `decide` to say Ok.** Otherwise an incident could close while the window is still poisoned, and the next caller could open one with a poisoned baseline. With `require_ref`, a reference must also be fresh.
- **A DAO decision ends the claim.** After the DAO's `set_status`, `set_target(false)`, a change of engine or a new hand-over, an open incident can neither freeze nor restore. The next `recover` closes it as Resolved without touching the pool, or the next trip replaces it (Superseded) with a new baseline. Setting the same engine again doesn't bring the claim back.
- **`resolve`, `set_policy`, `remove_policy` and `set_mode(Shadow)` close an open Active incident and leave the freeze to the DAO**, even if other incidents share it. If the DAO had already lifted that freeze and another asset has caused a new one since, the new one is left alone. The pool stays frozen until the DAO calls `guardian.set_status`. `set_policy` still drops the policy to Shadow, so promote it again.
- **While the DAO has the pool on ice, a level 2 trip stores nothing** and returns `AlreadyFrozen`. A level 4 policy may still raise it from 2 to 4, and recovery goes back to 2.
- **An open Active incident keeps its pool frozen until it closes.** `trigger` freezes the pool again even if the feed's median has come to believe the bad price.
- **Recovery is DAO-only when the baseline came from fewer than two agreeing references.** This only happens if every fresh reference disagreed with the feed's median at the trip.
- **`recover` reopens a pool only if no other Active policy on it trips right now**, reported or not, and each of them can be judged: its feed and references answer, the verdict is Ok, and with `require_ref` at least one reference is fresh. A neighbour with a stale feed or too little history holds the pool shut until it is back or the DAO acts. Otherwise it returns `OtherAssetTripping` or `EvidenceUnusable`.
- **A pool takes at most 8 policies.** With 8, each with its own feed and four references, `recover` took 57.2M instructions, 25.7 MB of memory and 119 ledger entries on the built WASMs. `trigger` took 11.0M, 6.9 MB and 31, of which the evidence hash is about 0.2M instructions and no entry. Behind a status-admin contract it was 57.7M, 26.1 MB and 122 entries, and 11.4M, 8.0 MB and 33. Mainnet allowed 400M instructions, 400 entries, 200 disk reads and 40 MiB on 22 Dec 2026. The test feed keeps its rounds in fewer entries than Reflector, whose `prices(20)` read 21. That would put 8 policies near 280 entries, which is an estimate, not a measurement.
- **Level 2 falls back to 4, not to Blend's own 5.** That happens when most of those who insure the pool queue to leave, when the pool is at 5, or when it has left the status Firebreak set.
- **A failed call is never good news.** A stranger can make our calls to other contracts fail by calling from about 95 levels deep in a call stack. So a feed or reference that doesn't answer blocks recovery, and an unreachable guardian makes the call fail.
- **A pool in setup (6) is never touched.** Restoring it would open a pool the DAO never opened.
- `band_bps` can't exceed `max_dev_bps`, and a reference can't be the feed itself. Two references can't be the same SEP-40 contract (whatever asset they name) or the same Chainlink contract and id, because one party would then count as two that agree.

## Level 2 or level 4

Level 2 (on ice) stops borrowing. Level 4 (frozen) also stops supplying, including adding collateral. Withdraw and repay work at both.

**Level 2 does not always hold.** Blend's own rule can lift status 2 when most of those who insure the pool queue to leave, and somebody with enough money can bring that about.

This works once per incident. The pool then stays open until someone calls `trigger`, which freezes it at 4, and no depositor can lift that. A borrow made in between has happened.

**After `resolve`, nothing refreezes the pool.** A level 2 freeze that the DAO has taken over can be lifted by depositors in the same way, and `trigger` only acts if the evidence trips again. If the DAO wants the freeze to last, it should call `guardian.set_status(pool, 4)` first and `resolve` after. The same goes for `set_policy`, `remove_policy` and `set_mode(Shadow)` during an incident.

Choose level 4 when one party, or a few who might act together, provide most of the insurance. The cost is that nobody can supply during a freeze. Borrowers can't add collateral, so repaying is their only way to avoid a liquidation, and liquidations go on. A false freeze costs them the same. Choose level 2 when the backstop is spread widely.

**For Fixed v2.1 we recommend level 4**, the stricter choice, with the cost above.

## Limits

- Restoring sets status 0, or 3 followed by `update_status` in the same call. It only undoes the engine's own freeze. Blend refuses both while most of those who insure the pool queue to leave, so `recover` then fails with `GuardianRejected` until the queue drains or the DAO acts.
- If the DAO proposes a new admin for the pool (`propose_admin` or `return_admin`), the freeze becomes the DAO's, as after any DAO decision: `recover` then closes the incident as Resolved and leaves the pool alone.
- A pool frozen at 4 for one asset stays at 4 until its last incident closes, even if the others ask for 2.
- **Without references, one small step down can freeze an honest pool until the DAO acts.** The price drops by 7% and stays there for about 11 rounds (55 minutes), so the median follows. Nothing trips. When the honest price returns, it is just over 7.5% above the median and trips, with the low price as the baseline. It never comes back into that band. Anyone can do this on purpose, and on a thin market it is cheap. Two small steps up have the same effect, and so does a bad price that nobody reports until the median believes it. Nothing on-chain says which price was the true one, so the engine can't fix this by itself. Agreeing references do.
- **Use three or more references.** If only one is fresh at the trip, and it disagrees with the feed, recovery is left to the DAO. So a single blip in a lone reference, or in one of two while the other is stale, freezes an honest pool until the DAO acts.
- **One bad print every sixth round keeps a frozen pool frozen** for as long as it continues, because recovery needs 6 good rounds in a row.
- **One bad fresh reference blocks recovery**, even if three others agree with the feed, for as long as it keeps publishing. The DAO can resolve the incident or replace the policy.
- A reference that is dead (not only stale) blocks recovery, also of the pool's other assets. Stale ones are ignored, as at the trip.
- A stranger who triggers from deep in a call stack can make a reference that calls another contract look silent at the trip. The baseline is then the feed's median. Recovery still needs every fresh reference to agree with the price.
- **Fresh timestamps don't prove fresh trades.** Until late February 2026 Reflector repeated the last price while an asset didn't trade; now such a round mostly has no price. `max_age` only catches a feed that stopped. One trade can fill the whole median window, and after a bad print one trade near the baseline, repeated for `normal_rounds` rounds, is enough to recover. Until someone trades, there is no new normal round and the pool stays frozen.
- A feed or reference that panics or returns junk counts as no evidence. One that burns the whole instruction budget would still make `trigger` fail. The DAO picks these contracts.
- The Chainlink source assumes `latest_round(data_id, decimals)` with a timestamp in seconds. It is tested against a stand-in, and on a copy of Chainlink's mainnet contracts (`crates/replay-lab/tests/second_sources.rs`).
- The tests use the real pool WASM with a stand-in backstop that reports chosen numbers.

## Requests

- Integrator: nothing in the repo uses `vendor/soroban-governor/governor.wasm`. Delete it if no one plans to.
