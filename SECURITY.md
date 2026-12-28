# Security

Firebreak is **unaudited**. The testnet deployment runs on our own copy of Blend v2 with a test price feed we write by hand. Do not use it to protect real deposits. It has two parts, the [lock](#the-lock) and the emergency stop. The review rounds and the limits further down are about the stop. If you want to try the stop on a real pool, use Shadow mode first: it needs no authority over the pool and only records what it would have done. The lock has no such mode.

Five checking tools made by other people read this code last on 28 December 2026, with version 2 of the lock and the switch, and every point they raised has [our answer in public](docs/OUTSIDE-CHECKS.md). They are no audit.

## The lock

[The lock](docs/DOOR.md) is a contract that takes the pool's whole admin role, so it can do what the stop can't: people in debt need it to take collateral out. On a pool whose owners can only set the status, [the switch](docs/DOOR.md#a-pool-whose-admin-can-only-set-the-status) goes in between, and [less is protected](#a-pool-whose-owners-can-only-set-the-status). The lock's owner can change every pool setting through it, and can take the pool back or give it away. It has no upgrade function.

We attacked it ourselves before anything was released. [DOOR-ATTACKS.md](docs/DOOR-ATTACKS.md) lists what we tried and what held. Four things worked against earlier versions:

| Finding | Status |
|---|---|
| A debt taken over from a liquidation didn't count against the lock's limit per hour. With both price sources false, any debt could move onto worthless collateral at once | Fixed. It counts like a loan |
| `install` believed it had the pool when the admin role had been offered to the wrong address. The pool was then closed, and the lock had no power to open it | Fixed. `install` fails and changes nothing |
| For the time between two locks we had advised the pool's status 2. It stops loans, but not collateral that leaves at a wrong price | Fixed in [the steps](docs/DOOR.md#for-the-pools-owner) |
| One wrong price source could keep a borrower from ending a liquidation, except by paying back everything, until the collateral was gone for nothing | Fixed in version 2. More collateral or a smaller debt ends it at any price, as at every Blend pool |

A program has also checked the price rule and the lock's arithmetic for every possible input within stated bounds: [15 statements](crates/firebreak-proofs/README.md), for example that in any 60 minutes no more than the ceiling leaves, as the lock counts it. That covers the source of the rule and the lock's counting. It doesn't cover Blend, the price feeds, how the contracts call each other, who may call what, or the built files.

What still gets through, or can go wrong ([the full list](docs/DOOR.md#limits)):

- **Price sources that are false together,** or that climb slowly together. With [the worst-price rule](docs/WORST-PRICE.md) such a lie paid after 95 minutes in our test with a complete price history. It can pay sooner when a price has been missing for long, at a feed without a past, or right after a real, hard price move. Without the rule a moment is enough. Then only the limit per hour is left, for each asset: [paid with the rule](https://stellar.expert/explorer/testnet/tx/434620f3166db46c70635432839d88005c714161e9f06f06ff9c461a9dff55d3), when the lock wanted at least 9 earlier prices. Today it wants 18. In [our recorded run without it](docs/PROOF.md#the-lock) the lock paid $9,857 that way, against collateral worth $162. The contract can't tell whether two sources read the same thin market. Adding another second source doesn't help against that: one that agrees is enough, so two are only as good as the weaker one.
- **Liquidations, and the sales of the pool's insurance fund.** They run straight at the pool, also at a false price, and Blend has no setting that stops them. The borrower can end one with more collateral or a smaller debt, at any price, if the pool then finds the loan covered. That request has to go through the lock.
- **Ending a liquidation that was right.** At a false high price a borrower can do that, as at every Blend pool. The false price buys no loan, and anybody can start the liquidation again ([more](docs/DOOR.md#limits)).
- **Blocking others.** Anybody with collateral can use up the limit per hour and keep new loans out for one to two hours, for little more than fees. The owner can raise the limit at once.
- **People in debt can be stuck.** If a price source goes silent, or is wrong, they can't borrow, and they get collateral back only by repaying in full. If the lock itself breaks, they also have to repay in full to end a liquidation. Both last until the prices are right again or the owner calls `give_back`.
- **Bad settings.** Whoever sets the pool up can choose badly, and the contracts don't stop it. The policy engine takes a `min_history` from 1 to 19, and with fewer than 18 fewer false prices can be enough: ten in our test, with 9 and earlier prices missing. The lock doesn't refuse a collateral factor of 100% either, and then a high enough false price gets past it. Our script `new-pool.ts --plan` refuses both, the first unless a flag accepts it. Whoever calls the contracts without it gets no warning ([more](docs/DOOR.md#limits)).
- **The owner's key.** Whoever has it has the pool. If it is lost, nobody can take the pool back.

**What an outside review should look at:** who may call what, how the hourly count rolls over and how long its records live, rounding and overflow, how old and how independent the prices are, collateral that leaves straight at a pool whose owners can only set the status, calls that come back during a request, and what a request costs on the pool in question. No such review has been made.

### A pool whose owners can only set the status

With [the switch](contracts/firebreak-switch/src/lib.rs) in between, the lock checks new loans there and nothing else. Most of the list above holds there as well. This comes on top ([the full list](docs/SWITCH.md#what-the-switch-leaves-open)):

- **Collateral can leave at a false price,** straight at the pool and through the lock. The lenders can lose all that this person owes by then. The limit per hour slows down how that debt grows, and is no limit in total.
- **The switch takes the whole status admin.** If a second pool hangs on the same one, its owners can no longer stop that pool. The contract can't see this, so the owners have to know it before they sign.
- **At status 2 Blend's own rule can open the pool.** It can lift status 2 when most of those who insure the pool queue to leave, and somebody with enough money can bring that about. Then the pool lends without the lock until somebody closes it, and anybody can. At status 4 that can't happen, but deposits have to go through the lock too.
- **It is new.** So far our own tests are all that has checked it. Three things worked against earlier versions and are fixed, one of them a loan at a false price after Blend's own rule had opened the pool ([what we tried](docs/DOOR-ATTACKS.md#the-switch)). It has run on the test network only, and no pool's owners have agreed to it or asked for it.

## What the emergency stop can't do, even if every caller is hostile

It can't move funds, change collateral factors, change the pool's admin, set status 0, 1 or 3 directly, block the DAO, or stop withdrawals and repayments. The guardian tests check each of these against the deployed Blend v2 pool WASM, including a property test that runs random hostile call sequences.

## Review round 1

The goal was to find ways to lift a freeze early or abuse one. It found 8.

| Finding | Status |
|---|---|
| Those who insure the pool could lift a level 2 freeze through Blend's own rule | Fixed in part. It still works once per incident. While an Active incident is open, `trigger` freezes the pool again under the same incident, at level 4, which that rule can't lift. A borrow made in between has happened. See "Level 2 or level 4" in `docs/handoff/contracts.md` |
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
| Can a status-admin, guardian or engine run code that someone else can swap, while its hash still matches (CAP-85)? | **Yes, and no contract can detect it.** `Address::executable()` returns the resolved hash. The guardian can't refuse it, so the pre-signing checks now read each contract's ledger entry, which does show it. A test pins this behaviour. See "Borrowed code and planted storage" in the handoff |
| Can anyone check later why the stop fired? | Yes. Each incident stores a hash of the exact evidence, with a published layout and test vector. See "Evidence hash" in the handoff |
| Does "could not judge" look like "normal"? | It did in one case: with `require_ref` and no fresh reference, `check` said Ok at any price. It now says 7, and `trigger` returns `EvidenceUnusable` instead of `NotTripped` whenever the price can't be judged |

## Review round 4

The goal was to check the last changes before the testnet deploy, and to look again at the hand-over. It found nothing that needs a change in the contracts for testnet. The changes are in the documents.

| Finding | Status |
|---|---|
| A deployer can ship their own code first, write any storage, and then switch to the published code. The contract passes every check we had documented. An engine prepared like this let a stranger freeze an honest pool. A guardian prepared like this looked ready and could never freeze. In both cases the DAO could recover | Not fixable in the contracts. Fixed in the steps: the DAO deploys both contracts itself, or someone it trusts checks the transactions that created them. The exact commands are in the handoff and were tried on mainnet and testnet |
| The command for reading a ledger entry failed on a default install | Fixed. It now names the RPC server and the network |
| The evidence hash names no pool, asset, feed or reference | Intended, now documented. Proving which feed was read also needs the `policy_set` event |
| `accept_status_admin` can report success and move nothing, if the owner had offered the status-admin to themselves | Documented. The `is_ready` check that follows catches it |

**What was checked:** the guardian and engine WASMs with the hashes `2aa1c26a…` and `52e56b12…`, together with the deployed Blend pool and status-admin WASMs. 21 tests covered the owner check in many orders of offers, acceptances and returns, the evidence hash with extreme and junk prices, "could not judge", and calls from deep in a call stack. The attacks from rounds 1 and 2 were run again: those marked as fixed no longer work, and those listed as limits still do.

**What was not checked:** Blend's own code, the price feeds and the network itself were taken as given. The review tests used a test feed and a stand-in backstop, and nothing was sent to mainnet. A real Chainlink reference was tested later, [on the code of its mainnet contracts](eval/second-sources/README.md). Like the earlier rounds, this was our own review and not an audit by an outside firm.

The steps are under "A pool whose admin is a status-admin contract" in [docs/handoff/contracts.md](docs/handoff/contracts.md).

The tests for every fix are in `contracts/firebreak-policy/src/test.rs` and `contracts/firebreak-guardian/src/test.rs`. Run them with `make test-contracts`.

## Remaining limits

These are the limits of the emergency stop. The lock's are [above](#the-lock). The full list, with numbers, is under "Limits" and "Level 2 or level 4" in [docs/handoff/contracts.md](docs/handoff/contracts.md). In short:

- **It is reactive, and on its own it doesn't reliably beat a prepared attacker.** Nothing makes a trigger land before a borrow in the same ledger. In counted races on testnet the attacker won 26 of 40 with one trigger against one attack, 3 of 20 against four triggers, and 13 of 20 when it sent four attacks too. Use it together with a price check in the pool: the check refuses a big jump for one round, and Firebreak uses that round. A bad price small enough to pass the check gives no head start. See [docs/RACE.md](docs/RACE.md).
- **Level 2 can be lifted once per incident.** Blend's own rule can lift status 2 when most of those who insure the pool queue to leave, and somebody with enough money can bring that about. Choose level 4 if a few parties could do that. Then nobody can add deposits or collateral during a stop.
- **After `resolve`, nothing freezes the pool again** unless the evidence trips again. A DAO that wants the freeze to last should set status 4 through the guardian first, then resolve.
- **False freezes are cheap on thin markets.** One trade can force one. New borrows stop until recovery. Withdraw and repay stay open.
- **Without references, a small step down and back can freeze an honest pool until the DAO acts.** Use three or more references where they exist.
- **A single reference that disagrees at the trip leaves recovery to the DAO.** One bad fresh reference also blocks recovery for as long as it keeps publishing.
- **One bad print every sixth round keeps a frozen pool frozen**, because recovery needs 6 normal rounds in a row.
- **Fresh timestamps don't prove fresh trades.** Until late February 2026 Reflector repeated the last price when nothing traded. Now it mostly publishes no price for such a round, but one small trade can still set one.
- **Slow drift, a feed poisoned for more than half its window without a reference, and a jump after a long silence are missed.**
- **Liquidations and withdrawals continue** during a freeze, at the pool's own price. Blend has no status that stops them. So someone who already has a loan can take good collateral out while a bad price makes the rest look like enough. A freeze that is in time doesn't prevent that.
- **Blend refuses to reopen while most of those who insure the pool queue to leave**, so `recover` fails until the queue drains or the DAO acts.
- **An admin change could leave an incident stuck.** If the pool's admin moved away from the guardian while an incident was open, `recover` failed with `GuardianRejected` until the DAO called `resolve`. Fixed, also in the code on testnet: proposing a new admin ends the engine's claim, like any other DAO decision. A freeze made after the proposal can still end up stuck in this way.
- **For pools behind a pool-status-admin contract:**
  - A wrong address in the hand-over is permanent if an account or a contract with other code accepts there. A genuine guardian with another DAO refuses.
  - The guardian's DAO can't be changed.
  - The hand-over covers every pool behind that status-admin, not only the one to protect.
  - Only the vendored status-admin code is supported. The guardian can't tell whether a contract owns that code or borrows it.
  - This part is unaudited, like the rest.
  - Nobody at Fixed v2.1, the pool used as the example, has agreed to anything.
- **A contract's code hash alone proves nothing.** A guardian, engine or status-admin that borrows its code (CAP-85) shows the right hash until its lender swaps the code. One that ran other code first can hold planted storage. Deploy the guardian and the engine yourself, or check the transactions that created them, and read the ledger entries before signing.
- **A pool the guardian administers directly has no `WrongOwner` check.** `accept_pool_admin` takes any pool that is offered, so a pool proposed to a guardian with another DAO goes to that DAO. Check `guardian.dao()` before `propose_admin`.
- **The evidence hash proves which numbers the contract read, not that they were true.** It doesn't name the feed; the `policy_set` event does. Rebuilding it needs the feed's rounds from that time.
- **The price feed can be upgraded by its operators.** Reflector's mainnet contract has an `update_contract` function (read on 24 Dec 2026). Firebreak trusts the feed's contract to report rounds as it does today. A changed feed could make a policy trip, or stay silent, for reasons no price explains.
- The Chainlink and RedStone sources are tested [with the code of their mainnet contracts](eval/second-sources/README.md), not on a live network. The tests of the stop use a stand-in backstop.

## Reporting an issue

Open an issue at https://github.com/Dakshhhhh-ops/firebreak/issues. Nothing here holds real funds, so a public issue is fine.
