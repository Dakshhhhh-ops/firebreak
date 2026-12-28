# Loan boxes

**An experiment, not a part of the lock. Not audited, deployed nowhere.** The network allows 41.94 MB of memory for one transaction. On copies of two real pools, the heaviest of 83 real transactions would need 35.88 MB with a box: a sum of two measurements, not one run. Two requests about all three assets don't fit into one transaction.

It is for a pool whose admin can only set its status ([why that matters](DOOR.md#what-the-switch-leaves-open)). There, debtors can take collateral out at any price. With boxes, collateral can't leave the box at a false price while its owner owes money.

## How it works

- Each borrower gets a small contract, the **box**. It holds their collateral and debt.
- The box obeys its user alone. `submit` goes through [the lock](DOOR.md). `submit_direct` goes straight to the pool, but fails if collateral leaves or debt comes while a debt is left.
- Repaying and leaving without a debt need no lock. If the owners take the lock off, `submit_direct` allows everything.
- The switch makes the boxes and lends only to them.
- `claim` sends rewards to the user, `collect` any token that landed in the box.

## What stays open

- **Debts from before** the lock are in no box. Their collateral can leave as today.
- **Liquidations and bad debt.** Debt taken over straight at the pool is not in a box any more, so its collateral can leave as today.
- **False prices that the lock believes.** The box is only as good as its price check.
- **Apps have to know the box's address** (`box_of`).
- The box pays only its user's own account, even a frozen one. For `claim` it needs a trustline.
- **No flash loans.** In a pool with permissions, the box's address needs them too.

## Check it

Four people at three boxes made 88,604 random calls on Blend's pool code, in [this run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52290508697). We found no way past a box.

```sh
cargo test -p firebreak-switch -p firebreak-door --features boxes,worst-price boxes
```
