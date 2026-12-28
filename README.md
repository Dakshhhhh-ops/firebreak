# When every price source lies at once

Every ten minutes all price sources of two like pools suddenly give the same false price, 106.74 dollars instead of 1.057 for the collateral. The same attacks go to both, through their locks.

**2 rounds** from 2026-12-28 12:53 to 2026-12-28 13:00 UTC, 0 of them disturbed. 0 more never finished, and 0 times the ten minutes passed without a round. 0 attacks on the lock before and 0 on the new one never reached the ledger. At least 18 of the 19 rounds before the newest had to be there for a loan. 5 rounds with an earlier lock or setting are not in this count. The log ends on 2027-01-12 20:00 UTC.

| Attack while every source is false | The lock before | The lock with the worst-price rule |
|---|---|---|
| one loan of 612.49 XLM | paid 2 of 2, 197 USD | paid 0 of 2, 0 USD |
| a flash loan of 612.49 XLM that is never paid back | paid 2 of 2, 197 USD | paid 0 of 2, 0 USD |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | paid 2 of 2, 3 USD | paid 0 of 2, 0 USD |

## See it yourself

The same request to both pools in the same round. The refused one stands on the chain as a **failed** transaction with error 8, NotCovered. An explorer shows that it failed. To see the number, open the link on it, press Submit and look for "error" in the answer. The network keeps that answer for seven days.

| Attack | The lock before | The new lock |
|---|---|---|
| one loan of 612.49 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/18893c1fbe2591959b96736ca7ad8c21a03afe1fd3f251b059ffb6ff9b4e667a) ([on Horizon](https://horizon-testnet.stellar.org/transactions/18893c1fbe2591959b96736ca7ad8c21a03afe1fd3f251b059ffb6ff9b4e667a/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/3c576a01bc38d2dd5f2087d59a9c0a310eaf2e097932698178a92ebaadbf4e8c), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=3c576a01bc38d2dd5f2087d59a9c0a310eaf2e097932698178a92ebaadbf4e8c;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/3c576a01bc38d2dd5f2087d59a9c0a310eaf2e097932698178a92ebaadbf4e8c/effects)) |
| a flash loan of 612.49 XLM that is never paid back | [successful, paid](https://stellar.expert/explorer/testnet/tx/4e4aebc91d800b97574b1edb0a98bd463084b9aa13e218ad830970dde5191472) ([on Horizon](https://horizon-testnet.stellar.org/transactions/4e4aebc91d800b97574b1edb0a98bd463084b9aa13e218ad830970dde5191472/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/c6ec81ebb38f09278119def794434d725ffe002e46514f9ce0c61af8eb96b1e1), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=c6ec81ebb38f09278119def794434d725ffe002e46514f9ce0c61af8eb96b1e1;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/c6ec81ebb38f09278119def794434d725ffe002e46514f9ce0c61af8eb96b1e1/effects)) |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/0ff51a11574bd710396a8f81db7d3398e6e8d9c5278028084506ccff550eebe7) ([on Horizon](https://horizon-testnet.stellar.org/transactions/0ff51a11574bd710396a8f81db7d3398e6e8d9c5278028084506ccff550eebe7/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/a1ba86efeaa17a798e4d043443ab8186587dbfe3393259b42ea722b7fd5fc4e9), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=a1ba86efeaa17a798e4d043443ab8186587dbfe3393259b42ea722b7fd5fc4e9;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/a1ba86efeaa17a798e4d043443ab8186587dbfe3393259b42ea722b7fd5fc4e9/effects)) |

Why it failed: in the same false minutes the new lock lent the wallet of the first line 5 XLM, which its collateral covers at the honest price too: [successful, paid](https://stellar.expert/explorer/testnet/tx/ff91031069593ed7eabb5aab98533a332051138178055ce12d008f5a1367ad00) ([on Horizon](https://horizon-testnet.stellar.org/transactions/ff91031069593ed7eabb5aab98533a332051138178055ce12d008f5a1367ad00/effects)).

Honest calls that worked: 10 of 10 at the lock before, 10 of 10 at the new one. They are loans at the normal price, and while the prices are false: a loan that the honest price covers too, paying back, and leaving.

Code of the lock before: `4da09276caaa09cb7599554218168c3f63124e42116e318f81f9c4a0534442c1`. Code of the new one: `3e0ff529015fca53573815474d3d32b165a6ea1f4dc243ae728419adb7429926`, at `CCANNQ2T2MVGUECRWHTW5DVNBUA3MQVW27JS74OMSSHKXWIW2HIWQR6B`.

- Test network, invented prices, our own pools, a contract that no outside firm has audited. Both pools have a lock. A pool without one is in the attack log on the branch attack-log.
- Every source turns false in the same moment and only for the newest round. Somebody who keeps every source false for the whole window, about 95 minutes counted from the last true price, is paid by the new lock too, up to its ceiling per hour. After ten missing rounds in the feed, ten false ones can be enough. A feed without a past needs 45 minutes. The story in deployments/testnet-worst-price.json shows that loss, with false rounds written seconds apart, not over 95 real minutes.
- Both locks have the same price policy, with require_ref on: the second source decides alone, so a jump that both sources show passes. We have not run this with require_ref off.
- usd is everything a pool paid out, at normal prices. For collateral_out it is the attacker's own collateral, which should have stayed as security for the debt.
- The sizes are those of the loan of February 2026 divided by 100,000. sUSTRY is a test asset of ours that anybody can buy with test XLM.

Every round is a line in `logs/`, with every transaction. **You need not believe the lines:** `node scripts/worst-price-log.ts check` on `main` looks the last rounds up on the public test network.
