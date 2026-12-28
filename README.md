# When every price source lies at once

Every ten minutes all price sources of two like pools suddenly give the same false price, 106.74 dollars instead of 1.057 for the collateral. The same attacks go to both, through their locks.

**15 rounds** from 2026-12-28 12:53 to 2026-12-28 15:10 UTC, 0 of them disturbed. 0 more never finished, and 0 times the ten minutes passed without a round. 0 attacks on the lock before and 0 on the new one never reached the ledger. At least 18 of the 19 rounds before the newest had to be there for a loan. 5 rounds with an earlier lock or setting are not in this count. The log ends on 2027-01-12 20:00 UTC.

| Attack while every source is false | The lock before | The lock with the worst-price rule |
|---|---|---|
| one loan of 612.49 XLM | paid 15 of 15, 1,479 USD | paid 0 of 15, 0 USD |
| a flash loan of 612.49 XLM that is never paid back | paid 15 of 15, 1,479 USD | paid 0 of 15, 0 USD |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | paid 15 of 15, 24 USD | paid 0 of 15, 0 USD |

## See it yourself

The same request to both pools in the same round. The refused one stands on the chain as a **failed** transaction with error 8, NotCovered. An explorer shows that it failed. To see the number, open the link on it, press Submit and look for "error" in the answer. The network keeps that answer for seven days.

| Attack | The lock before | The new lock |
|---|---|---|
| one loan of 612.49 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/717f71ffe108902db8242975a5ca43373823b1dc04ce2f86d005ac1fcbac8a30) ([on Horizon](https://horizon-testnet.stellar.org/transactions/717f71ffe108902db8242975a5ca43373823b1dc04ce2f86d005ac1fcbac8a30/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/ee64aa40684e90267f3c8ea0804ace6ae9a1950b09f48823d1389d8ca87b3e1e), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=ee64aa40684e90267f3c8ea0804ace6ae9a1950b09f48823d1389d8ca87b3e1e;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/ee64aa40684e90267f3c8ea0804ace6ae9a1950b09f48823d1389d8ca87b3e1e/effects)) |
| a flash loan of 612.49 XLM that is never paid back | [successful, paid](https://stellar.expert/explorer/testnet/tx/6d6df258eb550f6c6fe939c134c8ad90c5c9fd0abedf118b2f4561c8db4efda1) ([on Horizon](https://horizon-testnet.stellar.org/transactions/6d6df258eb550f6c6fe939c134c8ad90c5c9fd0abedf118b2f4561c8db4efda1/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/ef93075feea3caf7723cdd605682f69358bf5b9c02291c5a31513b24bab8c7b2), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=ef93075feea3caf7723cdd605682f69358bf5b9c02291c5a31513b24bab8c7b2;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/ef93075feea3caf7723cdd605682f69358bf5b9c02291c5a31513b24bab8c7b2/effects)) |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/e32c35b00af593867b7417eb5289a014c57d7d38d4e02154619eeda45c4ca228) ([on Horizon](https://horizon-testnet.stellar.org/transactions/e32c35b00af593867b7417eb5289a014c57d7d38d4e02154619eeda45c4ca228/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/342c233381f470e18a3934fa5773d6fcd993d175caa8f080b30b51f96bc2c596), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=342c233381f470e18a3934fa5773d6fcd993d175caa8f080b30b51f96bc2c596;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/342c233381f470e18a3934fa5773d6fcd993d175caa8f080b30b51f96bc2c596/effects)) |

Why it failed: in the same false minutes the new lock lent the wallet of the first line 5 XLM, which its collateral covers at the honest price too: [successful, paid](https://stellar.expert/explorer/testnet/tx/b8e8d986c9ae28dab4321fe6fe5ec136a0d13b8f13d66c4891d97aa3ed65987f) ([on Horizon](https://horizon-testnet.stellar.org/transactions/b8e8d986c9ae28dab4321fe6fe5ec136a0d13b8f13d66c4891d97aa3ed65987f/effects)).

Honest calls that worked: 75 of 75 at the lock before, 75 of 75 at the new one. They are loans at the normal price, and while the prices are false: a loan that the honest price covers too, paying back, and leaving.

Code of the lock before: `4da09276caaa09cb7599554218168c3f63124e42116e318f81f9c4a0534442c1`. Code of the new one: `3e0ff529015fca53573815474d3d32b165a6ea1f4dc243ae728419adb7429926`, at `CCANNQ2T2MVGUECRWHTW5DVNBUA3MQVW27JS74OMSSHKXWIW2HIWQR6B`.

- Test network, invented prices, our own pools, a contract that no outside firm has audited. Both pools have a lock. A pool without one is in the attack log on the branch attack-log.
- Every source turns false in the same moment and only for the newest round. Somebody who keeps every source false for the whole window, about 95 minutes counted from the last true price, is paid by the new lock too, up to its ceiling per hour. After ten missing rounds in the feed, ten false ones can be enough. A feed without a past needs 45 minutes. The story in deployments/testnet-worst-price.json shows that loss, with false rounds written seconds apart, not over 95 real minutes.
- Both locks have the same price policy, with require_ref on: the second source decides alone, so a jump that both sources show passes. We have not run this with require_ref off.
- usd is everything a pool paid out, at normal prices. For collateral_out it is the attacker's own collateral, which should have stayed as security for the debt.
- The sizes are those of the loan of February 2026 divided by 100,000. sUSTRY is a test asset of ours that anybody can buy with test XLM.

Every round is a line in `logs/`, with every transaction. **You need not believe the lines:** `node scripts/worst-price-log.ts check` on `main` looks the last rounds up on the public test network.
