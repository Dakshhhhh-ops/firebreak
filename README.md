# When every price source lies at once

Every ten minutes all price sources of two like pools suddenly give the same false price, 106.74 dollars instead of 1.057 for the collateral. The same attacks go to both, through their locks.

**217 rounds** from 2026-12-28 12:53 to 2026-12-30 01:20 UTC, 0 of them disturbed. 8 more broke off before the first attack, 0 never finished, and 0 times the ten minutes passed without a round. 0 attacks on the lock before and 0 on the new one never reached the ledger. At least 18 of the 19 rounds before the newest had to be there for a loan. 5 rounds with an earlier lock or setting are not in this count. In them the new lock paid 0 of 15, 0 USD. The log ends on 2027-01-12 20:00 UTC.

| Attack while every source is false | The lock before | The lock with the worst-price rule |
|---|---|---|
| one loan of 612.49 XLM | paid 217 of 217, 21,390 USD | paid 0 of 217, 0 USD |
| a flash loan of 612.49 XLM that is never paid back | paid 217 of 217, 21,390 USD | paid 0 of 217, 0 USD |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | paid 217 of 217, 345 USD | paid 0 of 217, 0 USD |

## See it yourself

The same request to both pools in the same round. The refused one stands on the chain as a **failed** transaction with error 8, NotCovered. An explorer shows that it failed. To see the number, open the link on it, press Submit and look for "error" in the answer. The network keeps that answer for seven days.

| Attack | The lock before | The new lock |
|---|---|---|
| one loan of 612.49 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/a367b9405203c33f5f70d2c401aa28c25bd9db903f4037c290ae66ca828cd50f) ([on Horizon](https://horizon-testnet.stellar.org/transactions/a367b9405203c33f5f70d2c401aa28c25bd9db903f4037c290ae66ca828cd50f/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/63e195dc2d6f615f5795657661c02685ef4f47e42d86c718411a912e1b4b6331), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=63e195dc2d6f615f5795657661c02685ef4f47e42d86c718411a912e1b4b6331;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/63e195dc2d6f615f5795657661c02685ef4f47e42d86c718411a912e1b4b6331/effects)) |
| a flash loan of 612.49 XLM that is never paid back | [successful, paid](https://stellar.expert/explorer/testnet/tx/a25704d83f1bff6b75185aefb7f0230d92c7b9aec00ecc5c870e5b8f45b52c05) ([on Horizon](https://horizon-testnet.stellar.org/transactions/a25704d83f1bff6b75185aefb7f0230d92c7b9aec00ecc5c870e5b8f45b52c05/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/baa92f797fecda705429019c273c200058252b4628f7f0d71a8a2bb74ec07eba), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=baa92f797fecda705429019c273c200058252b4628f7f0d71a8a2bb74ec07eba;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/baa92f797fecda705429019c273c200058252b4628f7f0d71a8a2bb74ec07eba/effects)) |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/dea2f45890d6f09cb37ed747735554b1e81a964a23ef86504c5ad60e7e0d7649) ([on Horizon](https://horizon-testnet.stellar.org/transactions/dea2f45890d6f09cb37ed747735554b1e81a964a23ef86504c5ad60e7e0d7649/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/2024990f365020ce80d4c4ce3b6087d88f9ecda1c40eacd3cf3269307770d0aa), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=2024990f365020ce80d4c4ce3b6087d88f9ecda1c40eacd3cf3269307770d0aa;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/2024990f365020ce80d4c4ce3b6087d88f9ecda1c40eacd3cf3269307770d0aa/effects)) |

Why it failed: in the same false minutes the new lock lent the wallet of the first line 5 XLM, which its collateral covers at the honest price too: [successful, paid](https://stellar.expert/explorer/testnet/tx/3f5d957debadceb2b02f2dea6983c5643feebc8edbd673f64d34a9cd4b7f161e) ([on Horizon](https://horizon-testnet.stellar.org/transactions/3f5d957debadceb2b02f2dea6983c5643feebc8edbd673f64d34a9cd4b7f161e/effects)).

Honest calls that worked: 1,085 of 1,085 at the lock before, 1,085 of 1,085 at the new one. They are loans at the normal price, and while the prices are false: a loan that the honest price covers too, paying back, and leaving.

Code of the lock before: `4da09276caaa09cb7599554218168c3f63124e42116e318f81f9c4a0534442c1`. Code of the new one: `3e0ff529015fca53573815474d3d32b165a6ea1f4dc243ae728419adb7429926`, at `CCANNQ2T2MVGUECRWHTW5DVNBUA3MQVW27JS74OMSSHKXWIW2HIWQR6B`.

- Test network, invented prices, our own pools, a contract that no outside firm has audited. Both pools have a lock. A pool without one is in the attack log on the branch attack-log.
- Every source turns false in the same moment and only for the newest round. Somebody who keeps every source false for the whole window, 95 minutes from the first false price to the last, is paid by the new lock too, up to its ceiling per hour. After missing rounds in the feed, or in a feed without a past, 19 false ones in a row are enough, 90 minutes. Until the setting became 18 on 28 December it was ten, 45 minutes. The story in deployments/testnet-worst-price.json shows that loss, with false rounds written seconds apart, not over 95 real minutes.
- Both locks have the same price policy, with require_ref on: the second source decides alone, so a jump that both sources show passes. We have not run this with require_ref off.
- usd is everything a pool paid out, at normal prices. For collateral_out it is the attacker's own collateral, which should have stayed as security for the debt.
- The sizes are those of the loan of February 2026 divided by 100,000. sUSTRY is a test asset of ours that anybody can buy with test XLM.

## Disturbed, broken off and unfinished rounds

- 2026-12-28 17:00: stopped early: horizon 500 for GBEOJCN2W253VXZNR3LESGNSCV6JFJTNV5R7A4IDI5PCID5AW7VC4LQF
- 2026-12-28 17:10: stopped early: horizon 500 for GB3LAHCVE6FMY64LWKTL2GMTKI7HFTNUORQCCVSM4TCSNSBNKF632MWL
- 2026-12-28 17:20: stopped early: horizon 500 for GA6G2MOF3AS3KUBS55AJDH25RPEJNWKHOSQLM6HK5CQA4QE54JSGRBD3
- 2026-12-28 17:30: stopped early: horizon 500 for GDUFJKGEWMSMWXXJN6IPQDS4EAY5C3CCYGLZS37SNOEJU7ZFSYVOPDIP
- 2026-12-28 17:40: stopped early: horizon 500 for GAVD7SIKOHXWBAEYM55MIXM7VTWJ3E6DFWFQFHXTJGYMLFDBQ4KF5BVY
- 2026-12-28 17:50: stopped early: horizon 500 for GB2EU35T525WD7JCUTR7OIZ2W4NWZXE6BLD6ZCANHWEOI5FENVZPWUDH
- 2026-12-28 18:00: stopped early: horizon 500 for GAT7P6BQY5DHUUJ3CKEYAF3XWAWZPLAQSVAUC5VTEB2LZUSDV42U4UBS
- 2026-12-28 18:10: stopped early: horizon 500 for GBICOLMQ5GYS5XF5DOZQOZ4QODA4EB4ALYHTC7UL3DVQVJEYTL4LAARY

Every round is a line in `logs/`, with every transaction. **You need not believe the lines:** `node scripts/worst-price-log.ts check` on `main` looks the last rounds up on the public test network.
