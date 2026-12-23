# Security

Firebreak is **unaudited**. The testnet deployment runs on our own copy of Blend v2 with a test price feed we write by hand. Do not use it to protect real deposits. If you want to try it on a real pool, use Shadow mode first: it needs no authority over the pool and only records what it would have done.

## What Firebreak can't do, even if every caller is hostile

It can't move funds, change collateral factors, change the pool's admin, set status 0, 1 or 3 directly, block the DAO, or stop withdrawals and repayments. The guardian tests check each of these against the deployed Blend v2 pool WASM, including a property test that runs random hostile call sequences.

## Review round 1

The goal was to find ways to lift a freeze early or abuse one. It found 8.

| Finding | Status |
|---|---|
| Backstop depositors could lift a level 2 freeze by moving the pool 2 to 5 to 1 through Blend's `update_status` | Fixed in part. It still works once per incident. While an Active incident is open, `trigger` freezes the pool again under the same incident, at level 4, which depositors can't lift. A borrow made in between has happened. See "Level 2 or level 4" in `docs/handoff/contracts.md` |
| A stale open incident could reopen at a manipulated price | Fixed. A DAO decision ends the incident's claim on the pool |
| A baseline could come from fewer than two references | Fixed. Recovery is then left to the DAO (`dao_only`) |
| `resolve` did not release the freeze | Fixed. It closes the incident and hands the freeze to the DAO |
| Two price steps (down and back, or two steps up) could lock a pool without references | Not fixable on-chain: nothing says which price was the true one. Documented. Agreeing references prevent it |
| `recover` ignored another policy on the same pool that was tripping | Fixed. `recover` reopens only if no other Active policy on the pool trips |
| `set_mode(Active)` worked without usable evidence | Fixed. It needs enough fresh feed rounds and a fresh price from every reference (`EvidenceUnusable`) |
| Setting the engine to None and back revived an old engine's rights | Fixed. A change of engine ends the claim; setting the same engine again doesn't bring it back |

## Review round 2

The goal was to check the fixes and look again. No way was found for a stranger to gain DAO powers. Four issues were fixed:

- Closing a dead incident could release a live freeze that another asset had caused since. Now it leaves that freeze alone.
- Listing the same reference twice made one source count as two that agree, which defeated `dao_only`. `set_policy` now refuses two references to the same SEP-40 contract (whatever asset they name) or the same Chainlink contract and id.
- With references, a `ref_max_dev_bps` as wide as the recovery band let one step down lock a pool even when every reference was honest. `set_policy` now requires `(ref_max_dev_bps + 1) * (10001 + band_bps) <= (band_bps + 1) * 10000`. At a band of 750 the largest allowed value is 697.
- `recover` could reopen a pool while a neighbouring policy had a stale feed or too little history. Now every other Active policy on the pool must be judged and say Ok, or the pool stays frozen.

## Review round 3

The goal was to check the route for pools whose admin is a pool-status-admin contract, before it is deployed. It found nothing critical or high, two medium issues, four low ones and one note.

| Finding | Status |
|---|---|
| M1. Offering the ownership to a wrong guardian, or to one with the wrong DAO, can't be undone once it is accepted | Fixed for a wrong DAO: `accept_status_admin` refuses (`WrongOwner`) unless the status-admin's current owner is the guardian's own DAO. The proof from the review is now the test `a_guardian_with_another_dao_cannot_take_an_offered_status_admin`. An address with other code can still accept, and no code of ours can stop that. The hand-over steps include a rehearsal with a throwaway status-admin, which is tested, and repeat the checks right before the offer is signed |
| M2. `accept_status_admin` took the ownership of contracts that it could never hand back | Fixed. It and `set_status_admin` refuse any code but the vendored one (`UnknownStatusAdmin`) |
| L1. The checklist passed with an engine that someone else controls | Fixed in the steps. They now also check the engine's DAO, the guardian's engine and the status-admin's code hash |
| L2. Anyone may freeze a pool again right after the DAO lifts a freeze, while the evidence still trips | Intended, now documented. The DAO shuts the lane first, then sets the status |
| L3. The engine can still freeze between the offer and the end of the way back | Fixed in the steps. Turning the engine off now comes first |
| L4. Moving a pool the guardian administers directly behind a status-admin gives up its reserves, settings and emissions for good | Documented. Blend and the status-admin offer no way back |
| I1. The guardian's event is the same for an offer and its withdrawal | Documented. Monitors should read the status-admin's own `ownership_transfer` event |

## Last changes before the final testnet deploy

| Question | Result |
|---|---|
| Can a status-admin, guardian or engine run code that someone else can swap, while its hash still matches (CAP-85)? | **Yes, and no contract can detect it.** `Address::executable()` returns the resolved hash. The guardian can't refuse it, so the pre-signing checks now read each contract's ledger entry, which does show it. A test pins this behaviour. See "Borrowed code" in the handoff |
| Can anyone check later why the brake fired? | Yes. Each incident stores a hash of the exact evidence, with a published layout and test vector. See "Evidence hash" in the handoff |
| Does "could not judge" look like "normal"? | It did in one case: with `require_ref` and no fresh reference, `check` said Ok at any price. It now says 7, and `trigger` returns `EvidenceUnusable` instead of `NotTripped` whenever the price can't be judged |

The steps are under "A pool whose admin is a status-admin contract" in [docs/handoff/contracts.md](docs/handoff/contracts.md).

The tests for every fix are in `contracts/firebreak-policy/src/test.rs` and `contracts/firebreak-guardian/src/test.rs`. Run them with `make test-contracts`.

## Remaining limits

The full list, with numbers, is under "Limits" and "Level 2 or level 4" in [docs/handoff/contracts.md](docs/handoff/contracts.md). In short:

- **It is reactive.** Nothing makes a trigger land before a borrow in the same ledger.
- **Level 2 can be lifted once per incident** by backstop depositors who can bring the withdrawal queue to 75%. Choose level 4 if a few parties could do that.
- **After `resolve`, nothing freezes the pool again** unless the evidence trips again. A DAO that wants the freeze to last should set status 4 through the guardian first, then resolve.
- **False freezes are cheap on thin markets.** One trade can force one. New borrows stop until recovery. Withdraw and repay stay open.
- **Without references, a small step down and back can freeze an honest pool until the DAO acts.** Use three or more references where they exist.
- **A single reference that disagrees at the trip leaves recovery to the DAO.** One bad fresh reference also blocks recovery for as long as it keeps publishing.
- **One bad print every sixth round keeps a frozen pool frozen**, because recovery needs 6 normal rounds in a row.
- **Fresh timestamps don't prove fresh trades.** The feed repeats the last price when nothing trades.
- **Slow drift, a feed poisoned for more than half its window without a reference, and a jump after a long silence are missed.**
- **Liquidations continue** at the pool's own price. Blend has no status that stops them.
- **Blend refuses to reopen while 75% of the backstop is queued**, so `recover` fails until the queue drains or the DAO acts.
- **An admin change could leave an incident stuck.** If the pool's admin moved away from the guardian while an incident was open, `recover` failed with `GuardianRejected` until the DAO called `resolve`. The fix is on `main`: proposing a new admin ends the engine's claim, like any other DAO decision. The code on testnet doesn't have it yet; it ships with the next testnet deploy. A freeze made after the proposal can still end up stuck in this way.
- **For pools behind a pool-status-admin contract:**
  - A wrong address in the hand-over is permanent if an account or a contract with other code accepts there. A genuine guardian with another DAO refuses.
  - The guardian's DAO can't be changed.
  - The hand-over covers every pool behind that status-admin, not only the one to protect.
  - Only the vendored status-admin code is supported. The guardian can't tell whether a contract owns that code or borrows it.
  - This part is unaudited, like the rest.
  - Nobody at Fixed v2.1, the pool used as the example, has agreed to anything.
- **A contract's code hash alone proves nothing.** A guardian, engine or status-admin that borrows its code (CAP-85) shows the right hash until its lender swaps the code. Read the ledger entry before signing.
- **A pool the guardian administers directly has no `WrongOwner` check.** `accept_pool_admin` takes any pool that is offered, so a pool proposed to a guardian with another DAO goes to that DAO. Check `guardian.dao()` before `propose_admin`.
- **The evidence hash proves what the contract read, not that it was true.** Rebuilding it needs the feed's rounds from that time.
- **The price feed can be upgraded by its operators.** Reflector's mainnet contract has an `update_contract` function (read on 24 Dec 2026). Firebreak trusts the feed's contract to report rounds as it does today. A changed feed could make a policy trip, or stay silent, for reasons no price explains.
- The Chainlink reference source is tested only against a stand-in. The tests use a stand-in backstop.

## Reporting an issue

Open an issue at https://github.com/Dakshhhhh-ops/firebreak/issues. Nothing here holds real funds, so a public issue is fine.
