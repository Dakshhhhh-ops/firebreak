# When every price source lies at once

Every ten minutes all price sources of two like pools suddenly give the same false price, 106.74 dollars instead of 1.057 for the collateral. The same attacks go to both, through their locks.

**24 rounds** from 2026-12-28 12:53 to 2026-12-28 16:40 UTC, 0 of them disturbed. 0 more never finished, and 0 times the ten minutes passed without a round. 0 attacks on the lock before and 0 on the new one never reached the ledger. At least 18 of the 19 rounds before the newest had to be there for a loan. 5 rounds with an earlier lock or setting are not in this count. The log ends on 2027-01-12 20:00 UTC.

| Attack while every source is false | The lock before | The lock with the worst-price rule |
|---|---|---|
| one loan of 612.49 XLM | paid 24 of 24, 2,366 USD | paid 0 of 24, 0 USD |
| a flash loan of 612.49 XLM that is never paid back | paid 24 of 24, 2,366 USD | paid 0 of 24, 0 USD |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | paid 24 of 24, 38 USD | paid 0 of 24, 0 USD |

## See it yourself

The same request to both pools in the same round. The refused one stands on the chain as a **failed** transaction with error 8, NotCovered. An explorer shows that it failed. To see the number, open the link on it, press Submit and look for "error" in the answer. The network keeps that answer for seven days.

| Attack | The lock before | The new lock |
|---|---|---|
| one loan of 612.49 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/be87f6ddda5858f5055ab2dfd0d94c18951142034261973f97bdd5a0eab029d8) ([on Horizon](https://horizon-testnet.stellar.org/transactions/be87f6ddda5858f5055ab2dfd0d94c18951142034261973f97bdd5a0eab029d8/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/9cdea59b20e6923cc837550cde05cbdc05e79e6b2a12cd756c9545726d8ba29f), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=9cdea59b20e6923cc837550cde05cbdc05e79e6b2a12cd756c9545726d8ba29f;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/9cdea59b20e6923cc837550cde05cbdc05e79e6b2a12cd756c9545726d8ba29f/effects)) |
| a flash loan of 612.49 XLM that is never paid back | [successful, paid](https://stellar.expert/explorer/testnet/tx/cc5f3fa6f5d782777b7720f0a7526c7f4ff6261ed734d89195f50540588d8772) ([on Horizon](https://horizon-testnet.stellar.org/transactions/cc5f3fa6f5d782777b7720f0a7526c7f4ff6261ed734d89195f50540588d8772/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/1c80310874b6193ffaa0d211ffa80517913e88b3e32264f33e1bfbade943f013), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=1c80310874b6193ffaa0d211ffa80517913e88b3e32264f33e1bfbade943f013;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/1c80310874b6193ffaa0d211ffa80517913e88b3e32264f33e1bfbade943f013/effects)) |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/7347483da10fc143e7a4b279bf8255172bdae5965ccefc4394cf2b0daf6e7f80) ([on Horizon](https://horizon-testnet.stellar.org/transactions/7347483da10fc143e7a4b279bf8255172bdae5965ccefc4394cf2b0daf6e7f80/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/154425b384ed437eaecb6e7ba6935139fd29dad134c037f4975636df5c61ad65), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=154425b384ed437eaecb6e7ba6935139fd29dad134c037f4975636df5c61ad65;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/154425b384ed437eaecb6e7ba6935139fd29dad134c037f4975636df5c61ad65/effects)) |

Why it failed: in the same false minutes the new lock lent the wallet of the first line 5 XLM, which its collateral covers at the honest price too: [successful, paid](https://stellar.expert/explorer/testnet/tx/5def11f0b776ed9a264634eab907d30f2358a951289b985d5afc3e3a7d9a7b49) ([on Horizon](https://horizon-testnet.stellar.org/transactions/5def11f0b776ed9a264634eab907d30f2358a951289b985d5afc3e3a7d9a7b49/effects)).

Honest calls that worked: 120 of 120 at the lock before, 120 of 120 at the new one. They are loans at the normal price, and while the prices are false: a loan that the honest price covers too, paying back, and leaving.

Code of the lock before: `4da09276caaa09cb7599554218168c3f63124e42116e318f81f9c4a0534442c1`. Code of the new one: `3e0ff529015fca53573815474d3d32b165a6ea1f4dc243ae728419adb7429926`, at `CCANNQ2T2MVGUECRWHTW5DVNBUA3MQVW27JS74OMSSHKXWIW2HIWQR6B`.

- Test network, invented prices, our own pools, a contract that no outside firm has audited. Both pools have a lock. A pool without one is in the attack log on the branch attack-log.
- Every source turns false in the same moment and only for the newest round. Somebody who keeps every source false for the whole window, about 95 minutes counted from the last true price, is paid by the new lock too, up to its ceiling per hour. After ten missing rounds in the feed, ten false ones can be enough. A feed without a past needs 45 minutes. The story in deployments/testnet-worst-price.json shows that loss, with false rounds written seconds apart, not over 95 real minutes.
- Both locks have the same price policy, with require_ref on: the second source decides alone, so a jump that both sources show passes. We have not run this with require_ref off.
- usd is everything a pool paid out, at normal prices. For collateral_out it is the attacker's own collateral, which should have stayed as security for the debt.
- The sizes are those of the loan of February 2026 divided by 100,000. sUSTRY is a test asset of ours that anybody can buy with test XLM.

Every round is a line in `logs/`, with every transaction. **You need not believe the lines:** `node scripts/worst-price-log.ts check` on `main` looks the last rounds up on the public test network.
