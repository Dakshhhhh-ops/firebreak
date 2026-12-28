# Loan boxes

**For a pool whose admin can only set its status** ([why that matters](DOOR.md#what-the-switch-leaves-open)). There, debtors can take collateral out straight at the pool, at any price. With boxes, collateral can't leave the box at a false price while its owner owes money.

Nobody has audited it, and it is deployed nowhere.

## How it works

- Each borrower gets a small contract, the **box**. It holds their collateral and debt, and the pool asks it for consent.
- The box obeys its user alone. `submit` goes through [the lock](DOOR.md), which checks the prices. `submit_direct` goes straight to the pool, but fails if collateral leaves or debt comes while a debt is left.
- Repaying and leaving without a debt need no lock. If the owners take the lock off, `submit_direct` allows everything.
- The switch makes the boxes and lends only to them. `box_of` names a user's box.
- `claim` sends rewards to the user, `collect` any token that landed in the box.

## What stays open

- **Debts from before** the lock are in no box. Their collateral can leave as today.
- **Liquidations and bad debt.** Debt taken over straight at the pool is not in a box any more, so its collateral can leave as today.
- **False prices that the lock believes.** The box is only as good as its price check.
- **Apps have to know the box's address.** Blend's own page shows nothing of it.
- The box pays its user's own address, even if that account is frozen.
- For `claim` the user's account needs a trustline for the reward token.
- In a pool with permissions, the box's address needs them too.

## Check it

Four people at three boxes made 88,604 random calls on Blend's pool code, in [this run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52290508697). We found no way past a box. A loan with three assets took 14.5 of the 41.9 MB of memory that the network allows, with light price feeds of ours. With real ones it takes more, and we haven't measured that.

```sh
cargo test -p firebreak-switch -p firebreak-door --features boxes,worst-price boxes
```
