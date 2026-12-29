# Mainnet dry run: installing the lock on the two pools that lend today

Simulated on mainnet at ledger 66250607. Nothing signed or sent. A yes means mainnet accepts the call and what it costs today, not that the owners agree. That loans are then refused is shown on testnet copies.

On real mainnet data, read-only. The page: [#/dry-run](https://firebreak-stellar.vercel.app/#/dry-run).

## What was asked

For the two pools that lend today, Fixed v2.1 and BLNT Fixed (`packages/census/demand/demand-2026-12-28.fit.json`), the script reads the pool's admin from its instance storage and its settings with `get_config`, then asks mainnet's `simulateTransaction`, with the pool's admin as the source (or, where the admin is a contract, the account that owns it):

1. Upload of the exact lock code: `deployments/wasm/firebreak_door_v3.wasm` (sha256 `5b65c0b3…`), and the first lock, `deployments/wasm/firebreak_door.wasm` (sha256 `4da09276…`). The script refuses to run if either file has another hash.
2. `propose_admin(lock)`: offers the pool to the lock. The lock's address is a stand-in, `CAAAAAAA…` (32 zero bytes), where no contract lives. A real install names the lock that the pool's admin created.
3. `update_pool` with the pool's own `bstop_rate` and `max_positions` and `min_collateral` at the largest i128: how the lock keeps loans that skip it shut.
4. Their admin is a status-only admin contract (pool-status-admin), so also `transfer_ownership(lock, ledger + 17,280)` on that contract, the hand-over the [switch](SWITCH.md) needs.

Each call is asked twice: once recording who must approve it, then with those approvals attached and mainnet checking them (`authMode: enforce`). Both answers are saved in full, with the unsigned transaction in each request, ready to paste into Stellar Lab.

```
node scripts/mainnet-dryrun.ts                    # the two pools that lend today
node --test scripts/mainnet-dryrun.test.ts        # fails if the script names a way to send or sign
```

We also simulated the same calls at 12 other pools on Blend's code and its forks, at the same ledger. **At 4 of the 12, mainnet accepted both install calls that can be simulated, `propose_admin` and `update_pool`,** asked as each pool's own admin: there the lock goes in fully, as on our [test pool](NEW-POOL.md#our-run), if the owners agree. They have not been asked, and nothing was sent. At the other 8 at least one of the two calls was refused, or the admin is a contract that has to agree first. Which pool is which stays private, so that no pool team is named. The two that lend today have admins that can only set the status, by their own design, so there the lock goes in through the [switch](SWITCH.md), for new loans only.

## The answers

| Pool | Call | Accepted? | Fee (XLM) | Signatures needed | Proof |
|---|---|---|---|---|---|
| Any pool | Upload the lock's code (v3) | Yes | 48.19 | any one account | [RPC answer](../eval/mainnet-dryrun/66250607/fixedv2-1.upload-lock-v3.json) |
| Any pool | Upload the first lock's code | Yes | 38.50 | any one account | [RPC answer](../eval/mainnet-dryrun/66250607/fixedv2-1.upload-first-lock.json) |
| FixedV2.1 | Offer the pool to the lock (`propose_admin`) | No: its admin only sets the status | – | admin contract, its owner: 4 of 7 keys | [RPC answer](../eval/mainnet-dryrun/66250607/fixedv2-1.propose-admin.json) |
| FixedV2.1 | Shut loans that skip the lock (`update_pool`) | No: its admin only sets the status | – | admin contract, its owner: 4 of 7 keys | [RPC answer](../eval/mainnet-dryrun/66250607/fixedv2-1.update-pool-closed.json) |
| FixedV2.1 | Hand the status admin over (`transfer_ownership`) | Yes | 0.00120 | admin contract, its owner: 4 of 7 keys | [RPC answer](../eval/mainnet-dryrun/66250607/fixedv2-1.transfer-ownership.json) |
| BLNT Fixed | Offer the pool to the lock (`propose_admin`) | No: its admin only sets the status | – | admin contract, its owner: 1 of 1 key | [RPC answer](../eval/mainnet-dryrun/66250607/blnt-fixed.propose-admin.json) |
| BLNT Fixed | Shut loans that skip the lock (`update_pool`) | No: its admin only sets the status | – | admin contract, its owner: 1 of 1 key | [RPC answer](../eval/mainnet-dryrun/66250607/blnt-fixed.update-pool-closed.json) |
| BLNT Fixed | Hand the status admin over (`transfer_ownership`) | Yes | 0.00120 | admin contract, its owner: 1 of 1 key | [RPC answer](../eval/mainnet-dryrun/66250607/blnt-fixed.transfer-ownership.json) |

Fees are the minimum resource fee plus the base fee of 100 stroops, as mainnet quoted them at that ledger.

## Limits

- **A simulation is a question.** It doesn't check the envelope's signatures; the signatures needed are counted from Horizon instead: the keys with weight and how many reach the account's medium threshold. Which keys they are is not recorded here.
- **Calls are asked alone**, each from the same ledger's state, not one after the other. The lock's `install` after `propose_admin`, and the switch's own calls after `transfer_ownership`, need contracts that don't exist on mainnet, so they can't be simulated here; they run on [testnet copies](DOOR.md).
- **Status-only admins** (both pools that lend today): their admin contract can only set the status, so `propose_admin` and `update_pool` are refused. The lock goes in through the switch after `transfer_ownership`, which mainnet accepts.
- **Uploads** are the same for every pool and need any one account; the page shows them once. Code uploaded once can serve every pool.
- Fees change with the network's prices and with archived entries that need restoring. RPC servers forget simulations, so the raw answers are kept in `eval/mainnet-dryrun/<ledger>/`.
