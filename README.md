# When every price source lies at once

Every ten minutes all price sources of two like pools suddenly give the same false price, 106.74 dollars instead of 1.057 for the collateral. The same attacks go to both, through their locks.

**46 rounds** from 2026-12-28 12:53 to 2026-12-28 21:30 UTC, 0 of them disturbed. 0 more never finished, and 7 times the ten minutes passed without a round. 0 attacks on the lock before and 0 on the new one never reached the ledger. At least 18 of the 19 rounds before the newest had to be there for a loan. 13 rounds with an earlier lock or setting are not in this count. In them the new lock paid 0 of 15, 0 USD. The log ends on 2027-01-12 20:00 UTC.

| Attack while every source is false | The lock before | The lock with the worst-price rule |
|---|---|---|
| one loan of 612.49 XLM | paid 46 of 46, 4,534 USD | paid 0 of 46, 0 USD |
| a flash loan of 612.49 XLM that is never paid back | paid 46 of 46, 4,534 USD | paid 0 of 46, 0 USD |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | paid 46 of 46, 73 USD | paid 0 of 46, 0 USD |

## See it yourself

The same request to both pools in the same round. The refused one stands on the chain as a **failed** transaction with error 8, NotCovered. An explorer shows that it failed. To see the number, open the link on it, press Submit and look for "error" in the answer. The network keeps that answer for seven days.

| Attack | The lock before | The new lock |
|---|---|---|
| one loan of 612.49 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/8546c85f681c680c7abe3f8164c8a674d00bd6d14b1303f69e376037701604c6) ([on Horizon](https://horizon-testnet.stellar.org/transactions/8546c85f681c680c7abe3f8164c8a674d00bd6d14b1303f69e376037701604c6/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/e15069aef85958069633321f7cac3b3c01111354e966a2b9816d68a48ca116c3), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=e15069aef85958069633321f7cac3b3c01111354e966a2b9816d68a48ca116c3;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/e15069aef85958069633321f7cac3b3c01111354e966a2b9816d68a48ca116c3/effects)) |
| a flash loan of 612.49 XLM that is never paid back | [successful, paid](https://stellar.expert/explorer/testnet/tx/1364538199dab0f5ad6720531aed70a9dc85fba613e66a6f18d9b2d0a01698a5) ([on Horizon](https://horizon-testnet.stellar.org/transactions/1364538199dab0f5ad6720531aed70a9dc85fba613e66a6f18d9b2d0a01698a5/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/61a735b06b04567618a93c0436b95d028156b2a45843f8e8e2a0d2341003e898), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=61a735b06b04567618a93c0436b95d028156b2a45843f8e8e2a0d2341003e898;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/61a735b06b04567618a93c0436b95d028156b2a45843f8e8e2a0d2341003e898/effects)) |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/e53786fdcef0bcbd5dc1402f7b0f87968055a0ebd818b1baf997be775c2b9394) ([on Horizon](https://horizon-testnet.stellar.org/transactions/e53786fdcef0bcbd5dc1402f7b0f87968055a0ebd818b1baf997be775c2b9394/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/a79c6216a54ff82c1002b582e73ac1ea09c8765262bc35cadaea217bfa6218af), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=a79c6216a54ff82c1002b582e73ac1ea09c8765262bc35cadaea217bfa6218af;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/a79c6216a54ff82c1002b582e73ac1ea09c8765262bc35cadaea217bfa6218af/effects)) |

Why it failed: in the same false minutes the new lock lent the wallet of the first line 5 XLM, which its collateral covers at the honest price too: [successful, paid](https://stellar.expert/explorer/testnet/tx/ea2fa9d07700d1b393dd6a442c0f6da4bb14e974149d0ab11df7376ed9f80bd6) ([on Horizon](https://horizon-testnet.stellar.org/transactions/ea2fa9d07700d1b393dd6a442c0f6da4bb14e974149d0ab11df7376ed9f80bd6/effects)).

Honest calls that worked: 230 of 230 at the lock before, 230 of 230 at the new one. They are loans at the normal price, and while the prices are false: a loan that the honest price covers too, paying back, and leaving.

Code of the lock before: `4da09276caaa09cb7599554218168c3f63124e42116e318f81f9c4a0534442c1`. Code of the new one: `3e0ff529015fca53573815474d3d32b165a6ea1f4dc243ae728419adb7429926`, at `CCANNQ2T2MVGUECRWHTW5DVNBUA3MQVW27JS74OMSSHKXWIW2HIWQR6B`.

- Test network, invented prices, our own pools, a contract that no outside firm has audited. Both pools have a lock. A pool without one is in the attack log on the branch attack-log.
- Every source turns false in the same moment and only for the newest round. Somebody who keeps every source false for the whole window, 95 minutes from the first false price to the last, is paid by the new lock too, up to its ceiling per hour. After missing rounds in the feed, or in a feed without a past, 19 false ones in a row are enough, 90 minutes. Until the setting became 18 on 28 December it was ten, 45 minutes. The story in deployments/testnet-worst-price.json shows that loss, with false rounds written seconds apart, not over 95 real minutes.
- Both locks have the same price policy, with require_ref on: the second source decides alone, so a jump that both sources show passes. We have not run this with require_ref off.
- usd is everything a pool paid out, at normal prices. For collateral_out it is the attacker's own collateral, which should have stayed as security for the debt.
- The sizes are those of the loan of February 2026 divided by 100,000. sUSTRY is a test asset of ours that anybody can buy with test XLM.

Every round is a line in `logs/`, with every transaction. **You need not believe the lines:** `node scripts/worst-price-log.ts check` on `main` looks the last rounds up on the public test network.
