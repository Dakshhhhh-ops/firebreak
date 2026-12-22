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
- **An admin change can leave an incident stuck.** If the pool's admin moves away from the guardian while an incident is open, `recover` fails with `GuardianRejected` until the DAO calls `resolve`. A tested fix is on the `guardian-admin-change` branch: proposing a new admin ends the engine's claim, like any other DAO decision. It is not deployed. On 22 Dec 2026 testnet quoted about 3,868 XLM to upload a contract file it had not seen before, more than one transaction can pay, so `main` stays at the code that runs on testnet.
- The Chainlink reference source is tested only against a stand-in. The tests use a stand-in backstop.

## Reporting an issue

Open an issue at https://github.com/Dakshhhhh-ops/firebreak/issues. Nothing here holds real funds, so a public issue is fine.
