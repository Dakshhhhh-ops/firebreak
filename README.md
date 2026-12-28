# When every price source lies at once

Every ten minutes all price sources of two like pools suddenly give the same false price, 106.74 dollars instead of 1.057 for the collateral. The same attacks go to both, through their locks.

**2 rounds** from 2026-12-28 12:04 to 2026-12-28 12:10 UTC, 0 of them disturbed. 0 more never finished. The log ends on 2027-01-12 20:00 UTC.

| Attack while every source is false | The lock before | The lock with the worst-price rule |
|---|---|---|
| one loan of 612.49 XLM | paid 2 of 2, 197 USD | paid 0 of 2, 0 USD |
| a flash loan of 612.49 XLM that is never paid back | paid 2 of 2, 197 USD | paid 0 of 2, 0 USD |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | paid 2 of 2, 3 USD | paid 0 of 2, 0 USD |

## See it yourself

The same request to both pools in the same round. The refused one stands on the chain as a **failed** transaction with error 8, NotCovered. An explorer shows that it failed. To see the number, open the link on it, press Submit and look for "error" in the answer. The network keeps that answer for seven days.

| Attack | The lock before | The new lock |
|---|---|---|
| one loan of 612.49 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/e245de34593e193960b91caea67abf72808c55be0918c85b2d12c1ad1e387f60) ([on Horizon](https://horizon-testnet.stellar.org/transactions/e245de34593e193960b91caea67abf72808c55be0918c85b2d12c1ad1e387f60/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/b2ab78144eb5e95a889fb0c584763ddc968447ead25e2592076226bba6ad3b9f), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=b2ab78144eb5e95a889fb0c584763ddc968447ead25e2592076226bba6ad3b9f;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/b2ab78144eb5e95a889fb0c584763ddc968447ead25e2592076226bba6ad3b9f/effects)) |
| a flash loan of 612.49 XLM that is never paid back | [successful, paid](https://stellar.expert/explorer/testnet/tx/b6d26b20e2e6e48c0efb3f9c885d246aec4e7db61a265d4edd56fe1256c028bd) ([on Horizon](https://horizon-testnet.stellar.org/transactions/b6d26b20e2e6e48c0efb3f9c885d246aec4e7db61a265d4edd56fe1256c028bd/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/6864b3de666d6f9bb16d332a9293df1afbc3c426f67b4cb922ba4ad63e8b9c39), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=6864b3de666d6f9bb16d332a9293df1afbc3c426f67b4cb922ba4ad63e8b9c39;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/6864b3de666d6f9bb16d332a9293df1afbc3c426f67b4cb922ba4ad63e8b9c39/effects)) |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/25af9ccc72afce99ece05dada323c5cc7aacdd47509511e9619962c7a4c992c8) ([on Horizon](https://horizon-testnet.stellar.org/transactions/25af9ccc72afce99ece05dada323c5cc7aacdd47509511e9619962c7a4c992c8/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/06561928f2eb1375f08ac41fe9f065602be7b541ad272152aa91bc18a472eaa2), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=06561928f2eb1375f08ac41fe9f065602be7b541ad272152aa91bc18a472eaa2;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/06561928f2eb1375f08ac41fe9f065602be7b541ad272152aa91bc18a472eaa2/effects)) |

Why it failed: in the same false minutes the new lock lent the wallet of the first line 5 XLM, which its collateral covers at the honest price too: [successful, paid](https://stellar.expert/explorer/testnet/tx/7f1a167fa98cfa4a59ccad7a7feb04497d3a83d091e3741505ca8f645024e381) ([on Horizon](https://horizon-testnet.stellar.org/transactions/7f1a167fa98cfa4a59ccad7a7feb04497d3a83d091e3741505ca8f645024e381/effects)).

Honest calls that worked: 10 of 10 at the lock before, 10 of 10 at the new one. They are loans at the normal price, and while the prices are false: a loan that the honest price covers too, paying back, and leaving.

Code of the lock before: `4da09276caaa09cb7599554218168c3f63124e42116e318f81f9c4a0534442c1`. Code of the new one: `3e0ff529015fca53573815474d3d32b165a6ea1f4dc243ae728419adb7429926`, at `CCANNQ2T2MVGUECRWHTW5DVNBUA3MQVW27JS74OMSSHKXWIW2HIWQR6B`.

- Test network, invented prices, our own pools, a contract that no outside firm has audited. Both pools have a lock. A pool without one is in the attack log on the branch attack-log.
- Every source turns false in the same moment and only for the newest round. Somebody who keeps every source false for the whole window, about 95 minutes counted from the last true price, is paid by the new lock too, up to its ceiling per hour. After ten missing rounds in the feed, ten false ones can be enough. A feed without a past needs 45 minutes. The story in deployments/testnet-worst-price.json shows that loss, with false rounds written seconds apart, not over 95 real minutes.
- Both locks have the same price policy, with require_ref on: the second source decides alone, so a jump that both sources show passes. We have not run this with require_ref off.
- usd is everything a pool paid out, at normal prices. For collateral_out it is the attacker's own collateral, which should have stayed as security for the debt.
- The sizes are those of the loan of February 2026 divided by 100,000. sUSTRY is a test asset of ours that anybody can buy with test XLM.

Every round is a line in `logs/`, with every transaction. **You need not believe the lines:** `node scripts/worst-price-log.ts check` on `main` looks the last rounds up on the public test network.
