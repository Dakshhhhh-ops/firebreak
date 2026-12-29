# The switch: the lock at a pool whose admin can only set the status

Of the 15 opened pools we found on Blend and its forks, two allowed borrowing on 27 December 2026: Fixed v2.1 and BLNT Fixed. In both, the admin is a small contract, the **status admin**. All it can do is set the pool's status, which says whether the pool lends. Nobody there can change `min_collateral`, so [the lock](DOOR.md) can't be installed by itself.

A second small contract, the **switch**, brings the lock's check of new loans to such a pool: [`contracts/firebreak-switch`](../contracts/firebreak-switch/src/lib.rs). It becomes the owner of the status admin and stands between the lock and the pool. The lock takes it for a pool, so the lock's code is the same file, to the byte. When the lock closes, the switch sets a status in which Blend refuses every new loan. For each request that the lock allows, it opens the pool and closes it again, in the same transaction. The borrower signs one call, as with the lock alone.

**It stops less than the lock alone.** On such a pool the lock checks every new loan. It can't stop people in debt from taking collateral out at a false price, because the status admin has no right that would. The lenders can then lose what those people owe, also debt that was built up through the lock at good prices. [The ceiling](DOOR.md#the-ceiling) is no limit for that loss. It only slows down how fast debt can be built up: for each asset by at most the ceiling in any 60 minutes, so after some hours several ceilings may be owed. On a pool whose admin has every right, the lock alone closes this, because collateral then needs it too. [More below](#what-the-switch-leaves-open).

This is the same lock, for pools that are already open. It has not been audited, it runs on the test network only, and nobody uses it. Nobody at Fixed v2.1 or BLNT Fixed has agreed to it or asked for it.

The owners choose the status of the closed pool: 2, which Blend calls "on ice", or 4, "frozen".

| Request | Straight to the pool on ice | Straight to the frozen pool | Through the lock |
|---|---|---|---|
| Borrow, or take a flash loan, also if it is repaid at once | Refused | Refused | Only if the prices pass |
| Deposit, add collateral | Works | Refused | Works, at any price |
| Repay, withdraw a deposit, leave without a debt | Works | Works | Works, at any price |
| Cancel a liquidation of your own loan | Refused | Refused | Works, at any price, if the pool then finds the loan covered. The same request may repay or add collateral |
| Start a liquidation, or take one over | Works | Works | Not needed |
| **Withdraw collateral while in debt** | **Works, also at a false price** | **Works, also at a false price** | **Works, also at a false price** |

While a price is refused, send as two requests what puts money in and takes money out. In one, a frozen pool refuses it if it holds a deposit or more collateral, and both refuse it if it cancels a liquidation.

**Which of the two?** On ice, everything but loans goes on straight at the pool, so an app that only takes deposits needs no change. But Blend's own rule can lift status 2 when most of those who insure the pool queue to leave, and somebody with enough money can bring that about. Then the pool lends without the lock, and without its ceiling, until somebody closes it. Anybody can, with one call of `close`, and the next request through the lock does it as well. Frozen, that rule changes nothing, and only the switch can open the pool. The price of it: every app has to call the lock for deposits, too. **For a pool with much more to lend than its insurance holds, we recommend frozen.**

## In and out

Deploying the engine, the switch and the lock needs no right at the pool. Everything else the pool's owners sign:

1. A policy at the engine and a rule at the lock for each asset, as [for the lock alone](DOOR.md#for-the-pools-owner). The policy is filed under the switch's address, because the lock takes the switch for the pool.
2. `hand_over` at the switch, with the lock's address. The status admin now belongs to the switch. The pool keeps its status. The call fails unless the status admin and the lock are the owners' own.
3. `install` at the lock. The pool is closed.

For a pool with three assets, like Fixed v2.1, that makes 8 calls, each with 4 of 7 signatures there. **The way out is one call,** `give_back` at the lock: the status admin belongs to the owners again, and the pool gets the status that they last chose. It asks no price. It also works while Blend refuses to open the pool, which then stays on ice or frozen.

While the lock is in charge:

- `set_status` at the lock is the owners' own stop. 2 and 4 hold through every request, and 0 ends them.
- `set_closed_status` at the switch changes where the closed pool rests. It counts at once. On the code of Precept's pools nothing leads out of status 4. A switch there must rest at 2, and may only take over a pool that was opened before.
- The lock's other admin functions fail, because a status admin can't do these things.

To replace a lock, [the way with `min_collateral`](DOOR.md#for-the-pools-owner) doesn't work here. Call `set_status(4)` at the old lock, then `give_back`. Then `hand_over` to the new lock, `install`, and `set_status(0)` there. No loan gets through in between. The old lock could also give the pool straight to the new one. But the switch then doesn't know whose lock that is, and `set_closed_status` works for nobody until the owners have the pool back. If the pool goes to new owners, they start with `hand_over` as well. The former owners have no say left, whichever way it went.

An app finds the lock like this: the pool's admin is the status admin, whose `get_owner` names the switch, whose `get_admin` names the lock. Check the code of all three. The switch's is sha256 `0ac9700246d7326e366e81c35fe4975716465bff3720c3fedc10160d6c078b51`. Such a pool always says that it is on ice or frozen. Whether the lock lends is in `owners_status` at the switch: 0 means yes, 3 leaves it to Blend's own rule.

## What the switch leaves open

Each of these has a test, in [`limits.rs`](../contracts/firebreak-switch/src/test/limits.rs) or [`owners.rs`](../contracts/firebreak-switch/src/test/owners.rs).

- **Collateral can still leave at a false price,** straight at the pool and through the lock. No status stops that. The lenders can lose everything that person owes by then. The hourly ceiling slows down how that grows and does not limit the sum (test `the_ceiling_limits_debt_by_the_hour_not_in_total`). In our test somebody owes 600 USDC against 1,000 USTRY. At 100 times the true price they take 990 out, and 590 dollars of the debt are lost. On the test network somebody who owed 100 took [75 of 153 XLM](https://stellar.expert/explorer/testnet/tx/22afc3a18155221133a864e61d705b907412e2a27cdd862a523af6aab3554588) straight at the pool and [75 more](https://stellar.expert/explorer/testnet/tx/adc6e9495451fd9c0452a5be289e3393a8677dce6e93d62dcf2b9b4ae55bf7e5) through the lock. 17.55 test dollars of the debt had no cover after the first, 96.83 after the second. The lock alone stops this. The same false price buys no new loan. Without the lock it bought one of 60,000 USDC in the same test.
- **Liquidations stay open,** also at a false price, as with the lock alone. The borrower can answer at any price, though: repay or add collateral and cancel, in one request through the lock. Then the pool only has to find the loan covered at the price it reads. The other side of it: while that price is false and high, a borrower can cancel a liquidation that was right. That is so in every Blend pool, and anybody can start it again.
- **A loan that is repaid in the same request needs a good price, too.** Blend refuses it at both statuses without looking at the rest of the request. The lock alone lets it through at any price. That also stops a liquidator who wants to pay with a flash loan from the same pool.
- **Blend can refuse to open the pool, or to put it on ice,** when many of those who insure it want to leave. If it doesn't open, the lock lends nothing, as Blend would without it. If a pool on ice can't be closed again, no request gets through the lock at all, not even a repayment. Repaying and withdrawing go on straight at the pool. The owners can end that with one call: `set_closed_status(4)`, which Blend always allows.
- **Blend's own page and other apps can't lend from such a pool** until they call the lock. If it is frozen, they can't take deposits either.
- **It excludes the emergency stop.** Both need to own the status admin.
- **The status admin has to serve this pool alone.** The switch takes all of it, so the owners of a second pool behind it could no longer stop that one. A status admin keeps no list of its pools, so its owners have to know this before `hand_over`. At Fixed v2.1 and at BLNT Fixed we found no second pool ([our reading of 28 December](../packages/census/demand/demand-2026-12-28.json), `now.admin`).
- What [the lock's limits](DOOR.md#limits) say about the prices, the ceiling, the engine and lost keys holds here, too. One thing doesn't count for the ceiling: debt that somebody takes over from a liquidation or buys from the insurance fund, because neither needs the lock here. No new money leaves the pool that way.

## Which opened pool can take what

These are the 15 opened pools we found on Blend and its forks on 27 December 2026. We read the rights of their admins from the function lists of the admin contracts, and we tested the code of the pools on our own copies. We tried nothing on a real pool. No owner of any of them has agreed to the lock or was asked to install it.

| Pools | Pool code | The lock alone | The lock with the switch |
|---|---|---|---|
| **Fixed v2.1, lends today** | Blend v2 | No. Its admin can only set the status | **Yes, for new loans** |
| **BLNT Fixed, lends today** | BLNT V3 | No, for the same reason | **Yes, for new loans** |
| YieldBloxV2, Orbit, Forex, Etherfuse, Spectra PTs | Blend v2 | Yes | Not needed |
| YieldBlent | BLNT V3 | Yes | Not needed |
| Precept deJAAA, USPC, XLM | Precept | No. This code refuses `update_pool` to everybody, and the lock closes a pool with it | Yes, for new loans, if the pool rests on ice (2). But the owners would first have to give up every other right at the pool, for good. We don't recommend that |
| Precept deJAAA (old), earnUSDC, XLM (old) | Precept | No | No. They are at status 4, and [on this code nothing leads out of it](https://github.com/Templar-Protocol/precept/blob/d819beb432d196b09b4410864fba408999cb8ae3/docs/emergency-runbooks/blend/02-blend-pool-admins.md#L77-L82) |
| FixedV2 | Blend v2 | No. Its admin can't change anything any more | No |

"Yes" means that the pool's code and its admin's rights allow it. It says nothing about second price sources, which every asset needs.

What we tested on each of the three codes ([GitHub's run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52195879232)):

| Pool code | Opened pools | Tests of the switch with the lock | One request, straight at the pool | The same through switch and lock |
|---|---|---|---|---|
| Blend v2 | 7 | 60 of 60 | 6.6 million instructions | 33.9 million |
| BLNT V3 | 2 | 59 of 60. One is left out, see below | 13.1 million | 62.4 million |
| Precept | 6 | 10 of the 10 written for this code. The other 60 don't run on it | 7.0 million | 34.3 million |

The request adds collateral, borrows two assets and takes collateral out, on the built contract files. The network allows 400 million instructions. Our price feeds and tokens are stand-ins. Real price contracts take more: on [copies of the two pools that lend](REHEARSAL.md) one loan took up to 74.7 million.

- **The one left out on BLNT V3** is `the_emergency_stop_and_the_door_exclude_each_other`. Our emergency stop accepts one exact build of the status admin. BLNT Fixed has another build, so the stop refuses it before the test gets to its point. The run is green because it leaves this test out by name ([`second-pool.yml`](../.github/workflows/second-pool.yml)).
- **The lock alone on BLNT V3's code** passed all 83 of its tests, both when the pool reads our feed itself and with the price contract of BLNT Fixed in between. For the second, the test clock had to follow that contract, and one answer differs: when the true price comes back after hours of a bad one, loans go on one round (five minutes) later. A test of its own, [`a_price_contract_that_waits_or_lags_opens_nothing`](../contracts/firebreak-door/src/test/prices.rs), checks that nobody gets a loan while that contract has no price, or on an older price that it hands on, unless the second source is just as late. Then a price up to ten minutes old passes, as at every pool with the lock.
- **BLNT Fixed's price contract** gives no price for an asset in the first round after a jump of more than 20% (60% for XLM), with or without the lock. In that round nobody who holds the asset there can borrow. If the next round says the same, the pool takes the price.
- **Nothing ran on Precept's code on a network.** We don't recommend the switch to these pools: what their owners would have to give up can't be taken back.

## Costs and checks

One request that deposits, borrows two assets and takes collateral out, like the one [of the lock alone](DOOR.md#what-it-costs), and a deposit at a price that doesn't pass. The pool rests frozen. Measured on built contract files, not on a network.

| Per transaction | Paid | Refused | Deposit at a bad price | Mainnet allows |
|---|---|---|---|---|
| Instructions | 33.9 million | 15.3 million | 11.9 million | 400 million |
| Memory | 11.3 MB | 7.9 MB | 7.3 MB | 41.9 MB |
| Ledger entries, read and written | 67 | 26 | 27 | 400 |
| Written among them | 16 | 2 | 7 | 200 |

The test is `the_whole_transaction_fits_with_room_to_spare` in [`loans.rs`](../contracts/firebreak-switch/src/test/loans.rs). Its price feeds are light ones of ours. With the real price contracts, on [copies of the two pools](REHEARSAL.md), one loan took up to 26.7 MB of memory and 74.7 million instructions. The heaviest real transaction, with everything else in it, would need 35.5 MB and 122.7 million.

**On the test network** we recorded the whole story on 27 December 2026, on a pool of our own that is built like Fixed v2.1, with 4 of 7 signatures. All prices and coins are test ones. With one false price, February's second loan, 1,000.2 test dollars, was [paid](https://stellar.expert/explorer/testnet/tx/504af984c75031c4c14d72e39d3a8293efce2c29a3cf12e5ea8511d9bf8e768c) before the switch came. After that the pool [refused it](https://stellar.expert/explorer/testnet/tx/1791bd7f0f501c130f033a604614318c6ecae0327e7e8f34f36abd0f292774de), and so [did the lock](https://stellar.expert/explorer/testnet/tx/03cdf0c67a6f34cfdddb93de13750b14bc2ea6565b3112a83545dc2df2017781). The owners went in with [one call](https://stellar.expert/explorer/testnet/tx/e919a35085def9a350f254f6d86717684883be875402e1f0ab37789696f3b055) and [a second](https://stellar.expert/explorer/testnet/tx/7284cfffe0fa51a8e5fa4a44fc1fb7c82792f76b57668ce0c91c0e182b03022b), and out with [one](https://stellar.expert/explorer/testnet/tx/0197421aa4848cb55c69b4d910a3cd8c2820a7522fb02bd61844fcdfbd186290). All 37 steps with their transactions are in [`testnet-switch.json`](../deployments/testnet-switch.json).

**The same on a copy of BLNT Fixed's published code,** set up by us on the test network. It is not that pool. The pool, its price contract, its insurance fund and its status admin run the published code, byte for byte. The tokens, the prices and the owners are ours. The same 37 steps came out the same, and three more were needed because of that price contract: in the first bad round the pool [paid nothing](https://stellar.expert/explorer/testnet/tx/62921eb248261e619a9e038bc16cf5fd0d175ed2653c0d811c3b36c75c17e1d1), and five minutes later it [paid February's second loan](https://stellar.expert/explorer/testnet/tx/f5747d1d369281f85b053662a0dd5a6ea06d73ba774bf7612903ebbd87b81acc). With the lock in charge the pool [refused it](https://stellar.expert/explorer/testnet/tx/a1c7783763a13c606fffe565f8f7f35e668f3443252ec1944b4ae54918c849fa), and so [did the lock](https://stellar.expert/explorer/testnet/tx/2dfe4b5511a4453bb505f45f45da20ba9cdaa468323a4273d46114f3c74da7b6). Collateral could still leave at the false price, [straight](https://stellar.expert/explorer/testnet/tx/59b8d2f1b01e779654f6a9e225fc2e707b84a2576edc057800ec46ed1ba88ede) and [through the lock](https://stellar.expert/explorer/testnet/tx/7ce1e8f492de361587a2017fb8090ce3fa3e628dc6da2c26698203ee76f4126f). All 40 steps are in [`testnet-switch-blnt.json`](../deployments/testnet-switch-blnt.json).

The same small loan at the first of the two pools, once straight at it before and once through the lock:

| One loan of 10 test dollars | [Plain pool](https://stellar.expert/explorer/testnet/tx/e1e96e059dbfa61c4f52ad76c5732ef8c9aedadb34a46bb8ce637d9d362b129e) | [Lock and switch](https://stellar.expert/explorer/testnet/tx/6f7bdf55269f4b94d6187f103bb4d404c3eb34d1e7df6e3e64900a84087b8cf4) |
|---|---|---|
| Fee paid, in XLM | 0.0112 | 0.0131 |
| Instructions | 4.8 million | 31.2 million |
| Ledger entries, read | 18 | 39 |
| Ledger entries, written | 4 | 7 |

```sh
cargo test -p firebreak-switch
```

We put [39 mistakes into the switch](../scripts/mutants/README.md), one at a time, and a test noticed each one. We chose them ourselves, so this says nothing about mistakes we didn't think of.
