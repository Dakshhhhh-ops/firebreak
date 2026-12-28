# When every price source lies at once

Every ten minutes all price sources of two like pools suddenly give the same false price, 106.74 dollars instead of 1.057 for the collateral. The same attacks go to both, through their locks.

**4 rounds** from 2026-12-28 12:04 to 2026-12-28 12:30 UTC, 0 of them disturbed. 0 more never finished. The log ends on 2027-01-12 20:00 UTC.

| Attack while every source is false | The lock before | The lock with the worst-price rule |
|---|---|---|
| one loan of 612.49 XLM | paid 4 of 4, 394 USD | paid 0 of 4, 0 USD |
| a flash loan of 612.49 XLM that is never paid back | paid 4 of 4, 394 USD | paid 0 of 4, 0 USD |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | paid 4 of 4, 6 USD | paid 0 of 4, 0 USD |

## See it yourself

The same request to both pools in the same round. The refused one stands on the chain as a **failed** transaction with error 8, NotCovered. An explorer shows that it failed. To see the number, open the link on it, press Submit and look for "error" in the answer. The network keeps that answer for seven days.

| Attack | The lock before | The new lock |
|---|---|---|
| one loan of 612.49 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/e89b3c67aed17021fd4300d5eb32a9565a118310687b89a9827ff97557e217d5) ([on Horizon](https://horizon-testnet.stellar.org/transactions/e89b3c67aed17021fd4300d5eb32a9565a118310687b89a9827ff97557e217d5/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/af9502b99db3af2104ff17814bd46bd3bf252ceeed29be72abdf1e59ca3ff92d), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=af9502b99db3af2104ff17814bd46bd3bf252ceeed29be72abdf1e59ca3ff92d;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/af9502b99db3af2104ff17814bd46bd3bf252ceeed29be72abdf1e59ca3ff92d/effects)) |
| a flash loan of 612.49 XLM that is never paid back | [successful, paid](https://stellar.expert/explorer/testnet/tx/a839302cc55f068c03d9d3cca31e993084cb0ae320dbfbff80685566389bbf30) ([on Horizon](https://horizon-testnet.stellar.org/transactions/a839302cc55f068c03d9d3cca31e993084cb0ae320dbfbff80685566389bbf30/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/7eae930b38f96127a0b0938e9c87bfdbacb1ff9d821311f5d6282898965322e0), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=7eae930b38f96127a0b0938e9c87bfdbacb1ff9d821311f5d6282898965322e0;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/7eae930b38f96127a0b0938e9c87bfdbacb1ff9d821311f5d6282898965322e0/effects)) |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/4ffa6d1d47ba7a5f90876867269ff5a56655738d9e0a047da065893299cc8bb8) ([on Horizon](https://horizon-testnet.stellar.org/transactions/4ffa6d1d47ba7a5f90876867269ff5a56655738d9e0a047da065893299cc8bb8/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/eb45ede44d60faa64c559fd2995f82b3dd54b5b72931bfd890a87854105a8991), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=eb45ede44d60faa64c559fd2995f82b3dd54b5b72931bfd890a87854105a8991;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/eb45ede44d60faa64c559fd2995f82b3dd54b5b72931bfd890a87854105a8991/effects)) |

Why it failed: in the same false minutes the new lock lent the wallet of the first line 5 XLM, which its collateral covers at the honest price too: [successful, paid](https://stellar.expert/explorer/testnet/tx/6fbb97dd59c3da7b4c77fd8362dc5a6e3c8e6ef8ea125ced9dd3395286bebb0e) ([on Horizon](https://horizon-testnet.stellar.org/transactions/6fbb97dd59c3da7b4c77fd8362dc5a6e3c8e6ef8ea125ced9dd3395286bebb0e/effects)).

Honest calls that worked: 20 of 20 at the lock before, 20 of 20 at the new one. They are loans at the normal price, and while the prices are false: a loan that the honest price covers too, paying back, and leaving.

Code of the lock before: `4da09276caaa09cb7599554218168c3f63124e42116e318f81f9c4a0534442c1`. Code of the new one: `3e0ff529015fca53573815474d3d32b165a6ea1f4dc243ae728419adb7429926`, at `CCANNQ2T2MVGUECRWHTW5DVNBUA3MQVW27JS74OMSSHKXWIW2HIWQR6B`.

- Test network, invented prices, our own pools, a contract that no outside firm has audited. Both pools have a lock. A pool without one is in the attack log on the branch attack-log.
- Every source turns false in the same moment and only for the newest round. Somebody who keeps every source false for the whole window, about 95 minutes counted from the last true price, is paid by the new lock too, up to its ceiling per hour. After ten missing rounds in the feed, ten false ones can be enough. A feed without a past needs 45 minutes. The story in deployments/testnet-worst-price.json shows that loss, with false rounds written seconds apart, not over 95 real minutes.
- Both locks have the same price policy, with require_ref on: the second source decides alone, so a jump that both sources show passes. We have not run this with require_ref off.
- usd is everything a pool paid out, at normal prices. For collateral_out it is the attacker's own collateral, which should have stayed as security for the debt.
- The sizes are those of the loan of February 2026 divided by 100,000. sUSTRY is a test asset of ours that anybody can buy with test XLM.

Every round is a line in `logs/`, with every transaction. **You need not believe the lines:** `node scripts/worst-price-log.ts check` on `main` looks the last rounds up on the public test network.
