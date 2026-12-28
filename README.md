# When every price source lies at once

Every ten minutes all price sources of two like pools suddenly give the same false price, 106.74 dollars instead of 1.057 for the collateral. The same attacks go to both, through their locks.

**13 rounds** from 2026-12-28 12:53 to 2026-12-28 14:50 UTC, 0 of them disturbed. 0 more never finished, and 0 times the ten minutes passed without a round. 0 attacks on the lock before and 0 on the new one never reached the ledger. At least 18 of the 19 rounds before the newest had to be there for a loan. 5 rounds with an earlier lock or setting are not in this count. The log ends on 2027-01-12 20:00 UTC.

| Attack while every source is false | The lock before | The lock with the worst-price rule |
|---|---|---|
| one loan of 612.49 XLM | paid 13 of 13, 1,281 USD | paid 0 of 13, 0 USD |
| a flash loan of 612.49 XLM that is never paid back | paid 13 of 13, 1,281 USD | paid 0 of 13, 0 USD |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | paid 13 of 13, 21 USD | paid 0 of 13, 0 USD |

## See it yourself

The same request to both pools in the same round. The refused one stands on the chain as a **failed** transaction with error 8, NotCovered. An explorer shows that it failed. To see the number, open the link on it, press Submit and look for "error" in the answer. The network keeps that answer for seven days.

| Attack | The lock before | The new lock |
|---|---|---|
| one loan of 612.49 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/3c4519212823c03bfc633d172fa10410bf80695104691bbf613894ecd1401b13) ([on Horizon](https://horizon-testnet.stellar.org/transactions/3c4519212823c03bfc633d172fa10410bf80695104691bbf613894ecd1401b13/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/0f76184ef5ae9c951511e6b848c60559575a8fefc5ecf2ae18e0c7a042f9727f), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=0f76184ef5ae9c951511e6b848c60559575a8fefc5ecf2ae18e0c7a042f9727f;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/0f76184ef5ae9c951511e6b848c60559575a8fefc5ecf2ae18e0c7a042f9727f/effects)) |
| a flash loan of 612.49 XLM that is never paid back | [successful, paid](https://stellar.expert/explorer/testnet/tx/6306454d0a14d76b16262f4e1489e8017478f590d7c496b304aa5c66b9d12c8d) ([on Horizon](https://horizon-testnet.stellar.org/transactions/6306454d0a14d76b16262f4e1489e8017478f590d7c496b304aa5c66b9d12c8d/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/21aa18fb62d62da69834735e6344872f4209995a5003b3bb9e7c6a14327c1d14), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=21aa18fb62d62da69834735e6344872f4209995a5003b3bb9e7c6a14327c1d14;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/21aa18fb62d62da69834735e6344872f4209995a5003b3bb9e7c6a14327c1d14/effects)) |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/f0530521fd5f320e8f0199131b874627df4bbcd2b178bc066086000f8fea825f) ([on Horizon](https://horizon-testnet.stellar.org/transactions/f0530521fd5f320e8f0199131b874627df4bbcd2b178bc066086000f8fea825f/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/1b4c4ba7422e398070e8d3ea7a69647841913470fc2e9725840293b9f3362e8c), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=1b4c4ba7422e398070e8d3ea7a69647841913470fc2e9725840293b9f3362e8c;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/1b4c4ba7422e398070e8d3ea7a69647841913470fc2e9725840293b9f3362e8c/effects)) |

Why it failed: in the same false minutes the new lock lent the wallet of the first line 5 XLM, which its collateral covers at the honest price too: [successful, paid](https://stellar.expert/explorer/testnet/tx/60c8ce8dfcb23648eabcb1d32daf2b35d6e625aa7762c9fed6a3236b854453b4) ([on Horizon](https://horizon-testnet.stellar.org/transactions/60c8ce8dfcb23648eabcb1d32daf2b35d6e625aa7762c9fed6a3236b854453b4/effects)).

Honest calls that worked: 65 of 65 at the lock before, 65 of 65 at the new one. They are loans at the normal price, and while the prices are false: a loan that the honest price covers too, paying back, and leaving.

Code of the lock before: `4da09276caaa09cb7599554218168c3f63124e42116e318f81f9c4a0534442c1`. Code of the new one: `3e0ff529015fca53573815474d3d32b165a6ea1f4dc243ae728419adb7429926`, at `CCANNQ2T2MVGUECRWHTW5DVNBUA3MQVW27JS74OMSSHKXWIW2HIWQR6B`.

- Test network, invented prices, our own pools, a contract that no outside firm has audited. Both pools have a lock. A pool without one is in the attack log on the branch attack-log.
- Every source turns false in the same moment and only for the newest round. Somebody who keeps every source false for the whole window, about 95 minutes counted from the last true price, is paid by the new lock too, up to its ceiling per hour. After ten missing rounds in the feed, ten false ones can be enough. A feed without a past needs 45 minutes. The story in deployments/testnet-worst-price.json shows that loss, with false rounds written seconds apart, not over 95 real minutes.
- Both locks have the same price policy, with require_ref on: the second source decides alone, so a jump that both sources show passes. We have not run this with require_ref off.
- usd is everything a pool paid out, at normal prices. For collateral_out it is the attacker's own collateral, which should have stayed as security for the debt.
- The sizes are those of the loan of February 2026 divided by 100,000. sUSTRY is a test asset of ours that anybody can buy with test XLM.

Every round is a line in `logs/`, with every transaction. **You need not believe the lines:** `node scripts/worst-price-log.ts check` on `main` looks the last rounds up on the public test network.
