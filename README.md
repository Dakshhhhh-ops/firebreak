# When every price source lies at once

Every ten minutes all price sources of two like pools suddenly give the same false price, 106.74 dollars instead of 1.057 for the collateral. The same attacks go to both, through their locks.

**3 rounds** from 2026-12-28 12:53 to 2026-12-28 13:10 UTC, 0 of them disturbed. 0 more never finished, and 0 times the ten minutes passed without a round. 0 attacks on the lock before and 0 on the new one never reached the ledger. At least 18 of the 19 rounds before the newest had to be there for a loan. 5 rounds with an earlier lock or setting are not in this count. The log ends on 2027-01-12 20:00 UTC.

| Attack while every source is false | The lock before | The lock with the worst-price rule |
|---|---|---|
| one loan of 612.49 XLM | paid 3 of 3, 296 USD | paid 0 of 3, 0 USD |
| a flash loan of 612.49 XLM that is never paid back | paid 3 of 3, 296 USD | paid 0 of 3, 0 USD |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | paid 3 of 3, 5 USD | paid 0 of 3, 0 USD |

## See it yourself

The same request to both pools in the same round. The refused one stands on the chain as a **failed** transaction with error 8, NotCovered. An explorer shows that it failed. To see the number, open the link on it, press Submit and look for "error" in the answer. The network keeps that answer for seven days.

| Attack | The lock before | The new lock |
|---|---|---|
| one loan of 612.49 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/b80ee304e9ccc48300bd4f9ca281f53eeb8eb4c48b436cdd7f5f7fd6513943f6) ([on Horizon](https://horizon-testnet.stellar.org/transactions/b80ee304e9ccc48300bd4f9ca281f53eeb8eb4c48b436cdd7f5f7fd6513943f6/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/5aeee728f9841a07cea44f2fb0044d2d5c6766ed2708bd56a83febf3803cb3c6), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=5aeee728f9841a07cea44f2fb0044d2d5c6766ed2708bd56a83febf3803cb3c6;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/5aeee728f9841a07cea44f2fb0044d2d5c6766ed2708bd56a83febf3803cb3c6/effects)) |
| a flash loan of 612.49 XLM that is never paid back | [successful, paid](https://stellar.expert/explorer/testnet/tx/ff6372470c7cde34d94ef0f1b9e1f5910bbfe8162f257b39620ef94844f22b8b) ([on Horizon](https://horizon-testnet.stellar.org/transactions/ff6372470c7cde34d94ef0f1b9e1f5910bbfe8162f257b39620ef94844f22b8b/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/32740d8b48949ada9098585d3b3caabc2bd0871b9b5e7120b0bae50bb616f545), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=32740d8b48949ada9098585d3b3caabc2bd0871b9b5e7120b0bae50bb616f545;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/32740d8b48949ada9098585d3b3caabc2bd0871b9b5e7120b0bae50bb616f545/effects)) |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/81f33521629f623cf7064d0af1490ed9968ed813112b73e45b2e2736e9a58860) ([on Horizon](https://horizon-testnet.stellar.org/transactions/81f33521629f623cf7064d0af1490ed9968ed813112b73e45b2e2736e9a58860/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/bbfb42666c1c08171cf666906429ef1e34c12ded50e94256a7e0493a031e8a4a), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=bbfb42666c1c08171cf666906429ef1e34c12ded50e94256a7e0493a031e8a4a;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/bbfb42666c1c08171cf666906429ef1e34c12ded50e94256a7e0493a031e8a4a/effects)) |

Why it failed: in the same false minutes the new lock lent the wallet of the first line 5 XLM, which its collateral covers at the honest price too: [successful, paid](https://stellar.expert/explorer/testnet/tx/d7bc04828bf5ba9c578291028952a865adcf60a64f677d1158e3ca9589253523) ([on Horizon](https://horizon-testnet.stellar.org/transactions/d7bc04828bf5ba9c578291028952a865adcf60a64f677d1158e3ca9589253523/effects)).

Honest calls that worked: 15 of 15 at the lock before, 15 of 15 at the new one. They are loans at the normal price, and while the prices are false: a loan that the honest price covers too, paying back, and leaving.

Code of the lock before: `4da09276caaa09cb7599554218168c3f63124e42116e318f81f9c4a0534442c1`. Code of the new one: `3e0ff529015fca53573815474d3d32b165a6ea1f4dc243ae728419adb7429926`, at `CCANNQ2T2MVGUECRWHTW5DVNBUA3MQVW27JS74OMSSHKXWIW2HIWQR6B`.

- Test network, invented prices, our own pools, a contract that no outside firm has audited. Both pools have a lock. A pool without one is in the attack log on the branch attack-log.
- Every source turns false in the same moment and only for the newest round. Somebody who keeps every source false for the whole window, about 95 minutes counted from the last true price, is paid by the new lock too, up to its ceiling per hour. After ten missing rounds in the feed, ten false ones can be enough. A feed without a past needs 45 minutes. The story in deployments/testnet-worst-price.json shows that loss, with false rounds written seconds apart, not over 95 real minutes.
- Both locks have the same price policy, with require_ref on: the second source decides alone, so a jump that both sources show passes. We have not run this with require_ref off.
- usd is everything a pool paid out, at normal prices. For collateral_out it is the attacker's own collateral, which should have stayed as security for the debt.
- The sizes are those of the loan of February 2026 divided by 100,000. sUSTRY is a test asset of ours that anybody can buy with test XLM.

Every round is a line in `logs/`, with every transaction. **You need not believe the lines:** `node scripts/worst-price-log.ts check` on `main` looks the last rounds up on the public test network.
