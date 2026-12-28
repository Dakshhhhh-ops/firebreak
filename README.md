# When every price source lies at once

Every ten minutes all price sources of two like pools suddenly give the same false price, 106.74 dollars instead of 1.057 for the collateral. The same attacks go to both, through their locks.

**6 rounds** from 2026-12-28 12:53 to 2026-12-28 13:40 UTC, 0 of them disturbed. 0 more never finished, and 0 times the ten minutes passed without a round. 0 attacks on the lock before and 0 on the new one never reached the ledger. At least 18 of the 19 rounds before the newest had to be there for a loan. 5 rounds with an earlier lock or setting are not in this count. The log ends on 2027-01-12 20:00 UTC.

| Attack while every source is false | The lock before | The lock with the worst-price rule |
|---|---|---|
| one loan of 612.49 XLM | paid 6 of 6, 591 USD | paid 0 of 6, 0 USD |
| a flash loan of 612.49 XLM that is never paid back | paid 6 of 6, 591 USD | paid 0 of 6, 0 USD |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | paid 6 of 6, 10 USD | paid 0 of 6, 0 USD |

## See it yourself

The same request to both pools in the same round. The refused one stands on the chain as a **failed** transaction with error 8, NotCovered. An explorer shows that it failed. To see the number, open the link on it, press Submit and look for "error" in the answer. The network keeps that answer for seven days.

| Attack | The lock before | The new lock |
|---|---|---|
| one loan of 612.49 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/5cd4286c0a4c9d9ac0de615a987f90959c8ba7c9e75244f51dc47245ba9aef3d) ([on Horizon](https://horizon-testnet.stellar.org/transactions/5cd4286c0a4c9d9ac0de615a987f90959c8ba7c9e75244f51dc47245ba9aef3d/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/942fc0105d6d52fc0e7320644862582c746f8052ae5c4335a4c8d4c09b63acfb), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=942fc0105d6d52fc0e7320644862582c746f8052ae5c4335a4c8d4c09b63acfb;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/942fc0105d6d52fc0e7320644862582c746f8052ae5c4335a4c8d4c09b63acfb/effects)) |
| a flash loan of 612.49 XLM that is never paid back | [successful, paid](https://stellar.expert/explorer/testnet/tx/c9fac2c2cfac7dd2e123f46b59eb99b0d4050f6939f4fa86d31a1d76b6ca603c) ([on Horizon](https://horizon-testnet.stellar.org/transactions/c9fac2c2cfac7dd2e123f46b59eb99b0d4050f6939f4fa86d31a1d76b6ca603c/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/e420c645da333f9929b86e2b4d0259d679bc784dde35a4ee214ccd7e523cd132), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=e420c645da333f9929b86e2b4d0259d679bc784dde35a4ee214ccd7e523cd132;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/e420c645da333f9929b86e2b4d0259d679bc784dde35a4ee214ccd7e523cd132/effects)) |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/c2ddbf39272d64565644d1292d5d2d2a8f4bb97d327e592f235cb92896a56bfb) ([on Horizon](https://horizon-testnet.stellar.org/transactions/c2ddbf39272d64565644d1292d5d2d2a8f4bb97d327e592f235cb92896a56bfb/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/67cf59ddfc2b4a61cf1c379cde0bf9fa6e63a9e650547ff641de7692b1849760), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=67cf59ddfc2b4a61cf1c379cde0bf9fa6e63a9e650547ff641de7692b1849760;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/67cf59ddfc2b4a61cf1c379cde0bf9fa6e63a9e650547ff641de7692b1849760/effects)) |

Why it failed: in the same false minutes the new lock lent the wallet of the first line 5 XLM, which its collateral covers at the honest price too: [successful, paid](https://stellar.expert/explorer/testnet/tx/005371a1d32b16277c5cfbc7e01836910d7134d33686b8af3798a6aef21e3a76) ([on Horizon](https://horizon-testnet.stellar.org/transactions/005371a1d32b16277c5cfbc7e01836910d7134d33686b8af3798a6aef21e3a76/effects)).

Honest calls that worked: 30 of 30 at the lock before, 30 of 30 at the new one. They are loans at the normal price, and while the prices are false: a loan that the honest price covers too, paying back, and leaving.

Code of the lock before: `4da09276caaa09cb7599554218168c3f63124e42116e318f81f9c4a0534442c1`. Code of the new one: `3e0ff529015fca53573815474d3d32b165a6ea1f4dc243ae728419adb7429926`, at `CCANNQ2T2MVGUECRWHTW5DVNBUA3MQVW27JS74OMSSHKXWIW2HIWQR6B`.

- Test network, invented prices, our own pools, a contract that no outside firm has audited. Both pools have a lock. A pool without one is in the attack log on the branch attack-log.
- Every source turns false in the same moment and only for the newest round. Somebody who keeps every source false for the whole window, about 95 minutes counted from the last true price, is paid by the new lock too, up to its ceiling per hour. After ten missing rounds in the feed, ten false ones can be enough. A feed without a past needs 45 minutes. The story in deployments/testnet-worst-price.json shows that loss, with false rounds written seconds apart, not over 95 real minutes.
- Both locks have the same price policy, with require_ref on: the second source decides alone, so a jump that both sources show passes. We have not run this with require_ref off.
- usd is everything a pool paid out, at normal prices. For collateral_out it is the attacker's own collateral, which should have stayed as security for the debt.
- The sizes are those of the loan of February 2026 divided by 100,000. sUSTRY is a test asset of ours that anybody can buy with test XLM.

Every round is a line in `logs/`, with every transaction. **You need not believe the lines:** `node scripts/worst-price-log.ts check` on `main` looks the last rounds up on the public test network.
