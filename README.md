# When every price source lies at once

Every ten minutes all price sources of two like pools suddenly give the same false price, 106.74 dollars instead of 1.057 for the collateral. The same attacks go to both, through their locks.

**56 rounds** from 2026-12-28 12:53 to 2026-12-28 23:10 UTC, 0 of them disturbed. 0 more never finished, and 7 times the ten minutes passed without a round. 0 attacks on the lock before and 0 on the new one never reached the ledger. At least 18 of the 19 rounds before the newest had to be there for a loan. 13 rounds with an earlier lock or setting are not in this count. In them the new lock paid 0 of 15, 0 USD. The log ends on 2027-01-12 20:00 UTC.

| Attack while every source is false | The lock before | The lock with the worst-price rule |
|---|---|---|
| one loan of 612.49 XLM | paid 56 of 56, 5,520 USD | paid 0 of 56, 0 USD |
| a flash loan of 612.49 XLM that is never paid back | paid 56 of 56, 5,520 USD | paid 0 of 56, 0 USD |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | paid 56 of 56, 89 USD | paid 0 of 56, 0 USD |

## See it yourself

The same request to both pools in the same round. The refused one stands on the chain as a **failed** transaction with error 8, NotCovered. An explorer shows that it failed. To see the number, open the link on it, press Submit and look for "error" in the answer. The network keeps that answer for seven days.

| Attack | The lock before | The new lock |
|---|---|---|
| one loan of 612.49 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/6369435961ba22cb5ecbf6d77b4c93a8fde9bd5e1d090e8728e47cea1fc74883) ([on Horizon](https://horizon-testnet.stellar.org/transactions/6369435961ba22cb5ecbf6d77b4c93a8fde9bd5e1d090e8728e47cea1fc74883/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/240455ad48f629f11bfd5037e95ac21535164646ee0ee628e2dd8b9862f540a0), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=240455ad48f629f11bfd5037e95ac21535164646ee0ee628e2dd8b9862f540a0;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/240455ad48f629f11bfd5037e95ac21535164646ee0ee628e2dd8b9862f540a0/effects)) |
| a flash loan of 612.49 XLM that is never paid back | [successful, paid](https://stellar.expert/explorer/testnet/tx/824f0ba3686e96d663d56c9a69a08611452d9ac4a0a5f3fb5695b2d34591a1f9) ([on Horizon](https://horizon-testnet.stellar.org/transactions/824f0ba3686e96d663d56c9a69a08611452d9ac4a0a5f3fb5695b2d34591a1f9/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/29cd504f3b762c2d9af300213de1250c2f9f4dc89787c680aab470018d8a00c4), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=29cd504f3b762c2d9af300213de1250c2f9f4dc89787c680aab470018d8a00c4;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/29cd504f3b762c2d9af300213de1250c2f9f4dc89787c680aab470018d8a00c4/effects)) |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/b11bb0d825f9b3e46357e689703de4510b0edce47c8c15e7eed7e85d4bd79ef9) ([on Horizon](https://horizon-testnet.stellar.org/transactions/b11bb0d825f9b3e46357e689703de4510b0edce47c8c15e7eed7e85d4bd79ef9/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/602c28d857914676e2e760e0f05b10397eff29b38e3528c499eac19701fb5644), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=602c28d857914676e2e760e0f05b10397eff29b38e3528c499eac19701fb5644;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/602c28d857914676e2e760e0f05b10397eff29b38e3528c499eac19701fb5644/effects)) |

Why it failed: in the same false minutes the new lock lent the wallet of the first line 5 XLM, which its collateral covers at the honest price too: [successful, paid](https://stellar.expert/explorer/testnet/tx/1c55eb05cc97d218e25bf8f8cc65c3c0ef7c848112747003c552b1cd966eedc5) ([on Horizon](https://horizon-testnet.stellar.org/transactions/1c55eb05cc97d218e25bf8f8cc65c3c0ef7c848112747003c552b1cd966eedc5/effects)).

Honest calls that worked: 280 of 280 at the lock before, 280 of 280 at the new one. They are loans at the normal price, and while the prices are false: a loan that the honest price covers too, paying back, and leaving.

Code of the lock before: `4da09276caaa09cb7599554218168c3f63124e42116e318f81f9c4a0534442c1`. Code of the new one: `3e0ff529015fca53573815474d3d32b165a6ea1f4dc243ae728419adb7429926`, at `CCANNQ2T2MVGUECRWHTW5DVNBUA3MQVW27JS74OMSSHKXWIW2HIWQR6B`.

- Test network, invented prices, our own pools, a contract that no outside firm has audited. Both pools have a lock. A pool without one is in the attack log on the branch attack-log.
- Every source turns false in the same moment and only for the newest round. Somebody who keeps every source false for the whole window, 95 minutes from the first false price to the last, is paid by the new lock too, up to its ceiling per hour. After missing rounds in the feed, or in a feed without a past, 19 false ones in a row are enough, 90 minutes. Until the setting became 18 on 28 December it was ten, 45 minutes. The story in deployments/testnet-worst-price.json shows that loss, with false rounds written seconds apart, not over 95 real minutes.
- Both locks have the same price policy, with require_ref on: the second source decides alone, so a jump that both sources show passes. We have not run this with require_ref off.
- usd is everything a pool paid out, at normal prices. For collateral_out it is the attacker's own collateral, which should have stayed as security for the debt.
- The sizes are those of the loan of February 2026 divided by 100,000. sUSTRY is a test asset of ours that anybody can buy with test XLM.

Every round is a line in `logs/`, with every transaction. **You need not believe the lines:** `node scripts/worst-price-log.ts check` on `main` looks the last rounds up on the public test network.
