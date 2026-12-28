# When every price source lies at once

Every ten minutes all price sources of two like pools suddenly give the same false price, 106.74 dollars instead of 1.057 for the collateral. The same attacks go to both, through their locks.

**3 rounds** from 2026-12-28 12:04 to 2026-12-28 12:20 UTC, 0 of them disturbed. 0 more never finished. The log ends on 2027-01-12 20:00 UTC.

| Attack while every source is false | The lock before | The lock with the worst-price rule |
|---|---|---|
| one loan of 612.49 XLM | paid 3 of 3, 296 USD | paid 0 of 3, 0 USD |
| a flash loan of 612.49 XLM that is never paid back | paid 3 of 3, 296 USD | paid 0 of 3, 0 USD |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | paid 3 of 3, 5 USD | paid 0 of 3, 0 USD |

## See it yourself

The same request to both pools in the same round. The refused one stands on the chain as a **failed** transaction with error 8, NotCovered. An explorer shows that it failed. To see the number, open the link on it, press Submit and look for "error" in the answer. The network keeps that answer for seven days.

| Attack | The lock before | The new lock |
|---|---|---|
| one loan of 612.49 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/1403531e0dc6553477eb4a08540bf25d5c10f5625a8891a840fd0c3830ac0353) ([on Horizon](https://horizon-testnet.stellar.org/transactions/1403531e0dc6553477eb4a08540bf25d5c10f5625a8891a840fd0c3830ac0353/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/a98be1ad42b8dfe2de1476df9c57f505e47cb80a16484cc2282e8e03b4071dd3), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=a98be1ad42b8dfe2de1476df9c57f505e47cb80a16484cc2282e8e03b4071dd3;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/a98be1ad42b8dfe2de1476df9c57f505e47cb80a16484cc2282e8e03b4071dd3/effects)) |
| a flash loan of 612.49 XLM that is never paid back | [successful, paid](https://stellar.expert/explorer/testnet/tx/0985de814d427a7b00da6dc63226d4ba9a24d84d91c9bbdce330c83505234a82) ([on Horizon](https://horizon-testnet.stellar.org/transactions/0985de814d427a7b00da6dc63226d4ba9a24d84d91c9bbdce330c83505234a82/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/5129c0b956842bff47610f372e84ffae8b1c0f78bd653ec255236eb457ff22f1), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=5129c0b956842bff47610f372e84ffae8b1c0f78bd653ec255236eb457ff22f1;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/5129c0b956842bff47610f372e84ffae8b1c0f78bd653ec255236eb457ff22f1/effects)) |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/74376576e6a4d8faacd14635867bc3e292c952019359b37e527a6a3ad443639a) ([on Horizon](https://horizon-testnet.stellar.org/transactions/74376576e6a4d8faacd14635867bc3e292c952019359b37e527a6a3ad443639a/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/f12db1196394340ed082a778f303635461de39fb6e81b6987c094d307269fab6), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=f12db1196394340ed082a778f303635461de39fb6e81b6987c094d307269fab6;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/f12db1196394340ed082a778f303635461de39fb6e81b6987c094d307269fab6/effects)) |

Why it failed: in the same false minutes the new lock lent the wallet of the first line 5 XLM, which its collateral covers at the honest price too: [successful, paid](https://stellar.expert/explorer/testnet/tx/da39587fe7e4c4c91c2cef1f5cbb1b6b8bd1d2e6aa995b89df458b41f9b0bd0f) ([on Horizon](https://horizon-testnet.stellar.org/transactions/da39587fe7e4c4c91c2cef1f5cbb1b6b8bd1d2e6aa995b89df458b41f9b0bd0f/effects)).

Honest calls that worked: 15 of 15 at the lock before, 15 of 15 at the new one. They are loans at the normal price, and while the prices are false: a loan that the honest price covers too, paying back, and leaving.

Code of the lock before: `4da09276caaa09cb7599554218168c3f63124e42116e318f81f9c4a0534442c1`. Code of the new one: `3e0ff529015fca53573815474d3d32b165a6ea1f4dc243ae728419adb7429926`, at `CCANNQ2T2MVGUECRWHTW5DVNBUA3MQVW27JS74OMSSHKXWIW2HIWQR6B`.

- Test network, invented prices, our own pools, a contract that no outside firm has audited. Both pools have a lock. A pool without one is in the attack log on the branch attack-log.
- Every source turns false in the same moment and only for the newest round. Somebody who keeps every source false for the whole window, about 95 minutes counted from the last true price, is paid by the new lock too, up to its ceiling per hour. After ten missing rounds in the feed, ten false ones can be enough. A feed without a past needs 45 minutes. The story in deployments/testnet-worst-price.json shows that loss, with false rounds written seconds apart, not over 95 real minutes.
- Both locks have the same price policy, with require_ref on: the second source decides alone, so a jump that both sources show passes. We have not run this with require_ref off.
- usd is everything a pool paid out, at normal prices. For collateral_out it is the attacker's own collateral, which should have stayed as security for the debt.
- The sizes are those of the loan of February 2026 divided by 100,000. sUSTRY is a test asset of ours that anybody can buy with test XLM.

Every round is a line in `logs/`, with every transaction. **You need not believe the lines:** `node scripts/worst-price-log.ts check` on `main` looks the last rounds up on the public test network.
