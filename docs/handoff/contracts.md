# The contracts of the emergency stop

What a caller, a pool's owner or a reviewer needs beyond the source. [The long version](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/docs/handoff/contracts.md) has the reasons, every step of a hand-over and the worked example's bytes, as of 28 December 2026.

`asset` is always the pool's token address, and `policy.feed_asset` the feed's own name for it. Prices are in the feed's decimals, times in seconds.

## Build and test

```sh
cargo test -p firebreak-core -p firebreak-guardian -p firebreak-policy -p thin-market-oracle
stellar contract build --locked --package firebreak-guardian --out-dir <folder>   # the same for firebreak-policy and thin-market-oracle
FIREBREAK_WASM_DIR=<absolute folder with the built WASMs> cargo test -p firebreak-guardian -p firebreak-policy
```

It takes stellar-cli 30.0.1 and Rust 1.100.1. The build is reproducible on Windows, with `--locked`: compare the file in `--out-dir`, not the one in `target`. On Linux some contracts get other bytes. [GitHub compares on Windows](https://github.com/Dakshhhhh-ops/firebreak/actions/workflows/evidence-same-code.yml) whenever a contract changes.

## firebreak-core

`decide(now, rounds_newest_first, refs, &DecideCfg) -> Verdict` and `recovered(now, rounds_newest_first, refs, baseline, &RecoveryCfg, &DecideCfg) -> bool`. `Verdict.baseline` is what recovery is measured from: the median, or the median of the references when every fresh reference disagrees with the feed's median. Pass `max(records + 1, normal_rounds)` rounds, at most 20.

Reason codes: Ok 0, Deviation 1, RefDivergence 2, Stale 3, ShortHistory 4, NoPrice 5, BadData 6. The engine's `check` adds 7, "could not judge": the policy has `require_ref` and no reference is fresh. Only 0 means that the price is normal.

## firebreak-guardian

Constructor: `(dao: Address, policy_engine: Option<Address>)`

| Who | Functions |
|---|---|
| DAO, Blend's six | `propose_admin`, `update_pool`, `queue_set_reserve`, `cancel_set_reserve`, `set_status`, `set_emissions_config`, each with the pool first |
| DAO, setup and exit | `accept_pool_admin(pool)`, `return_admin(pool, to)`, `set_target(pool, enabled)`, `set_policy_engine(engine: Option<Address>)` |
| DAO, status-admin | `set_status_admin(pool, status_admin: Option<Address>)`, `accept_status_admin(status_admin)`, `return_status_admin(status_admin, to, live_until_ledger)`, `status_admin_accept_pool(status_admin, pool)` |
| Engine only | `policy_freeze(pool, level)`, `policy_restore(pool)`, `policy_release(pool)` |
| Views | `dao`, `policy_engine`, `is_target`, `hold`, `hold_id`, `is_ready(pool, engine)`, `status_admin(pool)` |

A `Hold` is a freeze the engine may still lift. Id 0 means none: the pool was already that strict because of the DAO or Blend. Errors: UnknownTarget 1, LevelNotAllowed 2, UnstableLevel 3, PolicyLaneDisabled 4, StatusReadbackMismatch 5, PoolRejected 6, UnknownStatusAdmin 7, WrongOwner 8.

## firebreak-policy

Constructor: `(dao: Address, guardian: Address)`

| Who | Functions |
|---|---|
| DAO | `set_policy(pool, asset, policy)`, `set_mode(pool, asset, mode)`, `remove_policy(pool, asset)`, `resolve(pool, asset)` |
| Anyone | `check(pool, asset) -> Check`, `trigger(pool, asset) -> Incident`, `recover(pool, asset) -> Incident` |
| Views | `dao`, `guardian`, `policy`, `mode`, `incident(id)`, `open_incident(pool, asset)`, `incident_count`, `assets(pool)` |

Types and events are in `contracts/firebreak-policy/src/types.rs`. Mode: Shadow 0, Active 1. Outcome: Open 0, Recovered 1, Resolved 2, Superseded 3. Errors: NoPolicy 1, InvalidPolicy 2, NotTripped 3, AlreadyOpen 4, NoOpenIncident 5, HoldNotElapsed 6, NotRecovered 7, GuardianRejected 8, GuardianNotReady 9, TooManyPolicies 10, AlreadyFrozen 11, EvidenceUnusable 12, DaoOnly 13, OtherAssetTripping 14.

For a bot:

- Simulate `trigger` and send it only if that succeeds. NotTripped, AlreadyOpen and AlreadyFrozen mean there is nothing to do. **EvidenceUnusable means the asset is unprotected** until the feed or reference is back.
- **Keep simulating `trigger` while an Active incident is open, whatever `check` says.** If someone other than the DAO got the pool out of the freeze, it freezes the pool again.
- DaoOnly from `recover` is final: tell the DAO.

## Evidence hash

When an incident opens, the engine stores a SHA-256 of everything `decide` was given, in `Incident.evidence_hash` and in the events. Anyone can collect the public numbers later, hash them, and run `decide` on them. **A match proves which numbers the contract used. It doesn't prove that the feed told the truth.** A refreeze keeps its incident's hash.

All integers are big-endian with a fixed size, `i128` is 16 bytes in two's complement, and nothing separates the fields. R is the number of rounds, F the number of references. The length is 76 + 24 R + 36 F bytes.

| Offset | Type | Value |
|---|---|---|
| 0 | 8 bytes | `FBEVID01` in ASCII |
| 8 | u64 | Ledger time of the trip, `Incident.opened_ts` |
| 16 | u32 each | `records`, `min_history`, `max_dev_bps` |
| 28 | u64 each | `max_age`, the feed's `resolution()` (0 if it gave none) |
| 44 | u32 each | `ref_max_dev_bps`, `require_ref` (0 or 1), `level`, `min_hold_ledgers`, `normal_rounds`, `band_bps` |
| 68 | u32 | R, at most 20 |
| 72 | R times i128, u64 | Price and timestamp of each round, in the feed's order (newest first) |
| 72 + 24 R | u32 | F, at most 4 |
| 76 + 24 R | F times u32, i128, u64, u64 | Each reference that answered: its position in `policy.refs` from 0, price, timestamp, `max_age` |

To rebuild it:

1. Take the policy from the last `policy_set` event before the trip. **The hash itself names no pool, asset, feed or reference,** so keep that event with the incident.
2. Take the feed's rounds as `prices(feed_asset, max(normal_rounds, records + 1))` gave them at the ledger of the trip, at most 20. A feed may return one more or fewer than asked.
3. Take each reference's latest price at that ledger, in the feed's decimals, rounded toward zero. A stale one is included, one that failed to answer is left out.

A feed keeps only so many rounds, so collect them soon. The [worked example](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/docs/handoff/contracts.md#worked-example-and-test-vector) has 208 bytes and the SHA-256 `38f61197a90b0113649b9a263b2614851cc9ce5dbb43b957cf6560b2ff45bc00`. The contract test `the_worked_example_of_the_evidence_hash` produces it.

## Default policy

`records` 19, `min_history` 9, `max_dev_bps` 750, `max_age` 600, `ref_max_dev_bps` 750, `require_ref` false, `level` 2, `min_hold_ledgers` 360, `normal_rounds` 6, `band_bps` 750.

**With references, `ref_max_dev_bps` must be at most 697 at a band of 750.** `set_policy` refuses more, because the baseline could then sit so far below the true price that the true price never comes back into the band. The rule is `(ref_max_dev_bps + 1) * (10001 + band_bps) <= (band_bps + 1) * 10000`. If feed and reference normally differ by 1%, use about 600.

## Borrowed code and planted storage

**A matching code hash is not enough to trust a contract.** Check both of these for the guardian, the engine and the status-admin before you sign anything.

### Borrowed code

Since protocol 28 ([CAP-85](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0085.md)) a contract can run code that another contract's entry names, and whoever controls that contract can swap it at any time. Other contracts can't tell. **So the guardian can't refuse such a contract** (test `limit_borrowed_code_looks_like_the_vendored_code_to_a_contract`). The ledger entry does show it:

```sh
stellar ledger entry fetch contract-data --contract <ID> --instance --output json-formatted --rpc-url https://mainnet.sorobanrpc.com --network-passphrase "Public Global Stellar Network ; September 2015"
```

`"wasm": "<published hash>"` means that the contract owns its code, and none of the three can change it. That says nothing about the past, see below. `"external_ref"` means borrowed code: don't use that contract, even if the hash matches today.

### Planted storage

A deployer can first deploy code of their own, write any storage with it, and then switch the contract to the published code. Every view then gives the right answer. Our review did this twice on the built files: **an engine with a hidden policy, with which a stranger froze an honest pool, and a guardian that says it is ready and can never freeze.** So don't look for planted entries. Do one of these:

- **The DAO deploys the guardian and the engine itself**, from the published hash.
- **Or someone it trusts checks the transaction that created each contract.** Without its hash, don't use the contract.

```sh
curl -s https://horizon.stellar.org/transactions/<TX> | python -c "import json,sys; t=json.load(sys.stdin); print('successful:', t['successful'], file=sys.stderr); print(t['envelope_xdr'])" | stellar tx decode --output json-formatted
stellar contract id wasm --salt <SALT> --source-account <ADDRESS> --rpc-url https://mainnet.sorobanrpc.com --network-passphrase "Public Global Stellar Network ; September 2015"
```

All of this must hold:

1. The first command prints `successful: True`.
2. The only operation is `invoke_host_function` with `create_contract_v2`. With `invoke_contract` another contract did the deployment and may have done more: deploy again.
3. `executable` is `{"wasm": "<published hash>"}`, not `external_ref`.
4. `constructor_args` are the expected ones: the DAO and `void` for the guardian, the DAO and the guardian for the engine, the owner for a status-admin.
5. The second command, with `address` and `salt` from `contract_id_preimage`, prints the contract's ID.

Tried on 24 Dec 2026: Fixed v2.1's status-admin was created directly from `3dcd913e…` in mainnet transaction `cc83e9822af57c62148d2acbe9641d1d06670a031aac20a2c19052383fdf2f6e`, with today's owner.

## Wiring order

0. Check the contracts as above, and that `guardian.dao()` and `engine.dao()` are the DAO. Nothing on-chain compares them.
1. Deploy the guardian with `(dao, None)`.
2. Deploy the engine with `(dao, guardian)`.
3. DAO: `guardian.set_policy_engine(Some(engine))`
4. Current pool admin: `pool.propose_admin(guardian)`
5. DAO: `guardian.accept_pool_admin(pool)`
6. DAO: `guardian.set_target(pool, true)`
7. DAO: `engine.set_policy(pool, asset, policy)`. It starts in Shadow. Shadow alone takes only steps 2 and 7.
8. DAO: `engine.set_mode(pool, asset, Active)`. It fails with `GuardianNotReady` unless steps 3 to 6 are done, and with `EvidenceUnusable` unless the feed has enough fresh rounds and every reference gives a fresh price.

## A pool whose admin is a status-admin contract

Some pools have a [pool-status-admin](https://github.com/zenith-protocols/pool-status-admin) contract as their admin. It can only accept a pool's admin role and set a pool's status. The guardian then becomes its owner, the old owner becomes the guardian's DAO, and every status write goes through the status-admin (`set_status_admin`).

### Hand-over, with Fixed v2.1 as the example

**Nobody there has agreed to it, and nothing here says they know about or use Firebreak.** The commands are in [INSTALL.md](../INSTALL.md), and [all twelve steps with their checks](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/docs/handoff/contracts.md#hand-over-with-fixed-v21-as-the-example) in the long version. The order:

1. The owner deploys guardian and engine. If somebody else does, check both creation transactions.
2. `set_policy_engine`, `set_status_admin` for every pool behind the status-admin, `set_target` for this pool, and `set_policy` for each asset, in Shadow. For Fixed v2.1 set `level` to 4. Up to here Firebreak has no power over the pool.
3. Read back every address and code hash.
4. Rehearse with a throwaway status-admin that serves no pool: hand it over, take it back. If a step fails, stop.
5. `STATUS_ADMIN.transfer_ownership(guardian, live_until_ledger)`. The guardian refuses with `WrongOwner` unless the present owner is its own DAO. **A wrong address here can still be final:** an account, or a contract with other code, can accept at once. Copy the exact address that you checked and rehearsed with. Until someone accepts, the owner can withdraw the offer with ledger 0.
6. `guardian.accept_status_admin(STATUS_ADMIN)`, then `guardian.is_ready(POOL, engine)` must be `true`, then `set_mode(…, Active)` for each asset.

### Overruling Firebreak

While the evidence still trips, anyone may freeze the pool again right after the DAO lifts a freeze. So shut the lane first: `guardian.set_target(POOL, false)`, then `guardian.set_status(POOL, status)`, and open the lane again when the price is normal. This holds for any pool.

### Way back

1. `guardian.set_policy_engine(None)`. The engine can then make no new freeze.
2. `guardian.return_status_admin(STATUS_ADMIN, OWNER, live_until_ledger)`. If the offer expires, repeat it.
3. `STATUS_ADMIN.accept_ownership()`, signed by the owner.
4. `STATUS_ADMIN.set_status(POOL, status)` if the pool is still frozen.

It needs no engine, open lane or route.

### What the owner can do before and after

| Power | Before | After |
|---|---|---|
| Set the status | `STATUS_ADMIN.set_status` | `guardian.set_status`, same signatures. Direct calls fail, so tools must change |
| Take on another pool | `accept_admin` | `guardian.status_admin_accept_pool`. It can't be undone |
| Hand ownership on | `transfer_ownership` | `guardian.return_status_admin`, to any address |
| Renounce ownership | `renounce_ownership` | **Not possible while the guardian is the owner.** Take ownership back first |
| Be the only one who sets the status | Yes, besides Blend's own backstop rules | **No.** The engine can also set 2 or 4, and lift its own freezes |

The guardian's other Blend functions fail for such a pool. **Don't use `status_admin_accept_pool` on a pool the guardian administers directly unless you mean it:** the DAO then gives up everything but the status for good.

### Limits of the status-admin route

- **Only the vendored status-admin code is supported.** Any other code hash gets `UnknownStatusAdmin`. A new version of that code needs a new guardian.
- **`set_status_admin` doesn't check that the route fits the pool.** A wrong one makes every status write fail, while Active policies stay Active. So read `is_ready` after every change of route or ownership. Changing a route leaves a freeze to the DAO.
- The guardian's DAO can't be changed. For another DAO, or a new guardian, take the ownership back to the DAO first and offer it again.
- Ownership covers every pool behind the status-admin, not only the one Firebreak protects.

## Where the code goes further than the spec

- **Recovery also needs `decide` to say Ok,** and with `require_ref` a fresh reference.
- **A DAO decision ends the claim.** After the DAO's `set_status`, `set_target(false)`, a change of engine or a new hand-over, an open incident can neither freeze nor restore.
- **`resolve`, `set_policy`, `remove_policy` and `set_mode(Shadow)` close an open Active incident and leave the freeze to the DAO.** The pool stays frozen until the DAO calls `guardian.set_status`. `set_policy` drops the policy to Shadow.
- **While the DAO has the pool on ice, a level 2 trip stores nothing** and returns `AlreadyFrozen`. A level 4 policy may still raise it to 4.
- **An open Active incident keeps its pool frozen until it closes,** even if the feed's median has come to believe the bad price.
- **Recovery is DAO-only when the baseline came from fewer than two agreeing references.** This only happens if every fresh reference disagreed with the feed's median at the trip.
- **`recover` reopens a pool only if every other Active policy on it can be judged and none trips.** A neighbour with a stale feed or too little history holds the pool shut.
- **A pool takes at most 8 policies.** With 8, each with four references, `recover` took 57.2M instructions, 25.7 MB and 119 ledger entries on the built files; mainnet allowed 400M, 40 MiB and 400 on 22 Dec 2026. With Reflector's own storage we estimate near 280 entries, not measured.
- **A failed call is never good news.** A stranger can make our calls to other contracts fail by calling from about 95 levels deep. So a feed or reference that doesn't answer blocks recovery, and an unreachable guardian makes the call fail.
- **A pool in setup (6) is never touched.** Level 2 falls back to 4, not to Blend's own 5.
- Two references can't be the same SEP-40 contract or the same Chainlink contract and id, and a reference can't be the feed itself, because one party would then count as two that agree.

## Level 2 or level 4

Level 2 (on ice) stops borrowing. Level 4 (frozen) also stops supplying, including adding collateral. Withdraw and repay work at both.

**Level 2 does not always hold.** Blend's own rule can lift it when most of those who insure the pool queue to leave, and somebody with enough money can bring that about. This works once per incident: the pool stays open until someone calls `trigger`, which freezes it at 4. A borrow made in between has happened.

**After `resolve`, nothing refreezes the pool.** If the DAO wants the freeze to last, it should call `guardian.set_status(pool, 4)` first and `resolve` after. The same goes for `set_policy`, `remove_policy` and `set_mode(Shadow)` during an incident.

Choose level 4 when a few who might act together provide most of the insurance. The cost: borrowers can't add collateral, so repaying is their only way to avoid a liquidation, and liquidations go on. A false freeze costs them the same. **For Fixed v2.1 we recommend level 4**, with that cost.

## Limits

- Blend refuses to reopen a pool while most of those who insure it queue to leave. `recover` then fails with `GuardianRejected` until the queue drains or the DAO acts.
- If the DAO proposes a new admin for the pool, the freeze becomes the DAO's.
- A pool frozen at 4 for one asset stays at 4 until its last incident closes.
- **Without references, one small step down can freeze an honest pool until the DAO acts.** The price drops by 7% for about 11 rounds, the median follows, and the honest price then trips. Anyone can do this on purpose, and on a thin market it is cheap. Two small steps up have the same effect. Agreeing references prevent it.
- **Use three or more references.** With one fresh one that disagrees with the feed, recovery is left to the DAO, so a single blip in a lone reference freezes an honest pool until the DAO acts.
- **One bad print every sixth round keeps a frozen pool frozen,** because recovery needs 6 good rounds in a row.
- **One bad fresh reference blocks recovery**, even if three others agree with the feed. A dead one blocks it too, also of the pool's other assets. Stale ones are ignored.
- A stranger who triggers from deep in a call stack can make a reference that calls another contract look silent at the trip.
- **Fresh timestamps don't prove fresh trades.** One trade can fill the whole median window, and after a bad print one trade near the baseline, repeated for `normal_rounds` rounds, is enough to recover. Until someone trades, there is no new normal round and the pool stays frozen.
- A feed or reference that burns the whole instruction budget makes `trigger` fail. The DAO picks these contracts.
- The Chainlink source is tested against a stand-in, and on a copy of Chainlink's mainnet contracts (`crates/replay-lab/tests/second_sources.rs`). The tests use the real pool WASM with a stand-in backstop.
