# When every price source lies at once

Every ten minutes all price sources of two like pools suddenly give the same false price, 106.74 dollars instead of 1.057 for the collateral. The same attacks go to both, through their locks.

**7 rounds** from 2026-12-28 12:53 to 2026-12-28 13:50 UTC, 0 of them disturbed. 0 more never finished, and 0 times the ten minutes passed without a round. 0 attacks on the lock before and 0 on the new one never reached the ledger. At least 18 of the 19 rounds before the newest had to be there for a loan. 5 rounds with an earlier lock or setting are not in this count. The log ends on 2027-01-12 20:00 UTC.

| Attack while every source is false | The lock before | The lock with the worst-price rule |
|---|---|---|
| one loan of 612.49 XLM | paid 7 of 7, 690 USD | paid 0 of 7, 0 USD |
| a flash loan of 612.49 XLM that is never paid back | paid 7 of 7, 690 USD | paid 0 of 7, 0 USD |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | paid 7 of 7, 11 USD | paid 0 of 7, 0 USD |

## See it yourself

The same request to both pools in the same round. The refused one stands on the chain as a **failed** transaction with error 8, NotCovered. An explorer shows that it failed. To see the number, open the link on it, press Submit and look for "error" in the answer. The network keeps that answer for seven days.

| Attack | The lock before | The new lock |
|---|---|---|
| one loan of 612.49 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/7b02993a59dccd10620fdbee6579f27d61442d7856882200265e8703e53a19b4) ([on Horizon](https://horizon-testnet.stellar.org/transactions/7b02993a59dccd10620fdbee6579f27d61442d7856882200265e8703e53a19b4/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/cf4838f1780b0c23c5a1b09e9aa77340da7675c66dd75dc548d985803aedd52f), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=cf4838f1780b0c23c5a1b09e9aa77340da7675c66dd75dc548d985803aedd52f;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/cf4838f1780b0c23c5a1b09e9aa77340da7675c66dd75dc548d985803aedd52f/effects)) |
| a flash loan of 612.49 XLM that is never paid back | [successful, paid](https://stellar.expert/explorer/testnet/tx/211be6656fa749782a1b5ebb3eb685661334a7c536ebbd5abc9f1cbc2f402d33) ([on Horizon](https://horizon-testnet.stellar.org/transactions/211be6656fa749782a1b5ebb3eb685661334a7c536ebbd5abc9f1cbc2f402d33/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/87f22ea65458436492d71241a118b8a6ecabe658e264098a35e4d0d7a7fa2793), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=87f22ea65458436492d71241a118b8a6ecabe658e264098a35e4d0d7a7fa2793;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/87f22ea65458436492d71241a118b8a6ecabe658e264098a35e4d0d7a7fa2793/effects)) |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/a583f5783ba3968b3e8a5ee17eb52c3f3c4722c117dbbaf64d5bb735944b1255) ([on Horizon](https://horizon-testnet.stellar.org/transactions/a583f5783ba3968b3e8a5ee17eb52c3f3c4722c117dbbaf64d5bb735944b1255/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/0d9e220aa5ee03f9a172ebc580055383290590a3bc4d69e419ae888b21b1d6e6), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=0d9e220aa5ee03f9a172ebc580055383290590a3bc4d69e419ae888b21b1d6e6;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/0d9e220aa5ee03f9a172ebc580055383290590a3bc4d69e419ae888b21b1d6e6/effects)) |

Why it failed: in the same false minutes the new lock lent the wallet of the first line 5 XLM, which its collateral covers at the honest price too: [successful, paid](https://stellar.expert/explorer/testnet/tx/f80dd864753dc2909bb2db2c98a8e3b9d2e1e13d2b661d89ae39ff1ae3bb8c44) ([on Horizon](https://horizon-testnet.stellar.org/transactions/f80dd864753dc2909bb2db2c98a8e3b9d2e1e13d2b661d89ae39ff1ae3bb8c44/effects)).

Honest calls that worked: 35 of 35 at the lock before, 35 of 35 at the new one. They are loans at the normal price, and while the prices are false: a loan that the honest price covers too, paying back, and leaving.

Code of the lock before: `4da09276caaa09cb7599554218168c3f63124e42116e318f81f9c4a0534442c1`. Code of the new one: `3e0ff529015fca53573815474d3d32b165a6ea1f4dc243ae728419adb7429926`, at `CCANNQ2T2MVGUECRWHTW5DVNBUA3MQVW27JS74OMSSHKXWIW2HIWQR6B`.

- Test network, invented prices, our own pools, a contract that no outside firm has audited. Both pools have a lock. A pool without one is in the attack log on the branch attack-log.
- Every source turns false in the same moment and only for the newest round. Somebody who keeps every source false for the whole window, about 95 minutes counted from the last true price, is paid by the new lock too, up to its ceiling per hour. After ten missing rounds in the feed, ten false ones can be enough. A feed without a past needs 45 minutes. The story in deployments/testnet-worst-price.json shows that loss, with false rounds written seconds apart, not over 95 real minutes.
- Both locks have the same price policy, with require_ref on: the second source decides alone, so a jump that both sources show passes. We have not run this with require_ref off.
- usd is everything a pool paid out, at normal prices. For collateral_out it is the attacker's own collateral, which should have stayed as security for the debt.
- The sizes are those of the loan of February 2026 divided by 100,000. sUSTRY is a test asset of ours that anybody can buy with test XLM.

Every round is a line in `logs/`, with every transaction. **You need not believe the lines:** `node scripts/worst-price-log.ts check` on `main` looks the last rounds up on the public test network.
