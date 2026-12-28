# When every price source lies at once

Every ten minutes all price sources of two like pools suddenly give the same false price, 106.74 dollars instead of 1.057 for the collateral. The same attacks go to both, through their locks.

**38 rounds** from 2026-12-28 12:53 to 2026-12-28 20:10 UTC, 0 of them disturbed. 0 more never finished, and 7 times the ten minutes passed without a round. 0 attacks on the lock before and 0 on the new one never reached the ledger. At least 18 of the 19 rounds before the newest had to be there for a loan. 13 rounds with an earlier lock or setting are not in this count. In them the new lock paid 0 of 15, 0 USD. The log ends on 2027-01-12 20:00 UTC.

| Attack while every source is false | The lock before | The lock with the worst-price rule |
|---|---|---|
| one loan of 612.49 XLM | paid 38 of 38, 3,746 USD | paid 0 of 38, 0 USD |
| a flash loan of 612.49 XLM that is never paid back | paid 38 of 38, 3,746 USD | paid 0 of 38, 0 USD |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | paid 38 of 38, 60 USD | paid 0 of 38, 0 USD |

## See it yourself

The same request to both pools in the same round. The refused one stands on the chain as a **failed** transaction with error 8, NotCovered. An explorer shows that it failed. To see the number, open the link on it, press Submit and look for "error" in the answer. The network keeps that answer for seven days.

| Attack | The lock before | The new lock |
|---|---|---|
| one loan of 612.49 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/d647a36a9b20ba798cb0e7888cad87b59f89517b1a5a6ba499fca6113a4a84e8) ([on Horizon](https://horizon-testnet.stellar.org/transactions/d647a36a9b20ba798cb0e7888cad87b59f89517b1a5a6ba499fca6113a4a84e8/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/737d6f6bf0f6fb1c1127fa5e55959cfa3d845aa02141166070d6b99f4514ff18), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=737d6f6bf0f6fb1c1127fa5e55959cfa3d845aa02141166070d6b99f4514ff18;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/737d6f6bf0f6fb1c1127fa5e55959cfa3d845aa02141166070d6b99f4514ff18/effects)) |
| a flash loan of 612.49 XLM that is never paid back | [successful, paid](https://stellar.expert/explorer/testnet/tx/764f4d02adab511e35a9f5d44462de8f772c6616fae69ad664027d7584d9c57b) ([on Horizon](https://horizon-testnet.stellar.org/transactions/764f4d02adab511e35a9f5d44462de8f772c6616fae69ad664027d7584d9c57b/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/5d1df289784716f541e9ebaf0ccc35ec2ac8ebcae488d4252129dae16f0d04ab), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=5d1df289784716f541e9ebaf0ccc35ec2ac8ebcae488d4252129dae16f0d04ab;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/5d1df289784716f541e9ebaf0ccc35ec2ac8ebcae488d4252129dae16f0d04ab/effects)) |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/99eaa64635beca34bdb6fb7e08ce37f1e1a0789a3a0b0eda289cfce99f821ad4) ([on Horizon](https://horizon-testnet.stellar.org/transactions/99eaa64635beca34bdb6fb7e08ce37f1e1a0789a3a0b0eda289cfce99f821ad4/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/d5b2205a893b9601c1bd0351aaba80a510a9fd6fc61330bc12814ed310074165), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=d5b2205a893b9601c1bd0351aaba80a510a9fd6fc61330bc12814ed310074165;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/d5b2205a893b9601c1bd0351aaba80a510a9fd6fc61330bc12814ed310074165/effects)) |

Why it failed: in the same false minutes the new lock lent the wallet of the first line 5 XLM, which its collateral covers at the honest price too: [successful, paid](https://stellar.expert/explorer/testnet/tx/0c913f9dd2cc4d2aa0c480b8503ce320e99e286bb5ca39dd0646c8767ebdc3f0) ([on Horizon](https://horizon-testnet.stellar.org/transactions/0c913f9dd2cc4d2aa0c480b8503ce320e99e286bb5ca39dd0646c8767ebdc3f0/effects)).

Honest calls that worked: 190 of 190 at the lock before, 190 of 190 at the new one. They are loans at the normal price, and while the prices are false: a loan that the honest price covers too, paying back, and leaving.

Code of the lock before: `4da09276caaa09cb7599554218168c3f63124e42116e318f81f9c4a0534442c1`. Code of the new one: `3e0ff529015fca53573815474d3d32b165a6ea1f4dc243ae728419adb7429926`, at `CCANNQ2T2MVGUECRWHTW5DVNBUA3MQVW27JS74OMSSHKXWIW2HIWQR6B`.

- Test network, invented prices, our own pools, a contract that no outside firm has audited. Both pools have a lock. A pool without one is in the attack log on the branch attack-log.
- Every source turns false in the same moment and only for the newest round. Somebody who keeps every source false for the whole window, 95 minutes from the first false price to the last, is paid by the new lock too, up to its ceiling per hour. After missing rounds in the feed, or in a feed without a past, 19 false ones in a row are enough, 90 minutes. Until the setting became 18 on 28 December it was ten, 45 minutes. The story in deployments/testnet-worst-price.json shows that loss, with false rounds written seconds apart, not over 95 real minutes.
- Both locks have the same price policy, with require_ref on: the second source decides alone, so a jump that both sources show passes. We have not run this with require_ref off.
- usd is everything a pool paid out, at normal prices. For collateral_out it is the attacker's own collateral, which should have stayed as security for the debt.
- The sizes are those of the loan of February 2026 divided by 100,000. sUSTRY is a test asset of ours that anybody can buy with test XLM.

Every round is a line in `logs/`, with every transaction. **You need not believe the lines:** `node scripts/worst-price-log.ts check` on `main` looks the last rounds up on the public test network.
