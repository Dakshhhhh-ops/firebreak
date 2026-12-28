# When every price source lies at once

Every ten minutes all price sources of two like pools suddenly give the same false price, 106.74 dollars instead of 1.057 for the collateral. The same attacks go to both, through their locks.

**12 rounds** from 2026-12-28 12:53 to 2026-12-28 14:40 UTC, 0 of them disturbed. 0 more never finished, and 0 times the ten minutes passed without a round. 0 attacks on the lock before and 0 on the new one never reached the ledger. At least 18 of the 19 rounds before the newest had to be there for a loan. 5 rounds with an earlier lock or setting are not in this count. The log ends on 2027-01-12 20:00 UTC.

| Attack while every source is false | The lock before | The lock with the worst-price rule |
|---|---|---|
| one loan of 612.49 XLM | paid 12 of 12, 1,183 USD | paid 0 of 12, 0 USD |
| a flash loan of 612.49 XLM that is never paid back | paid 12 of 12, 1,183 USD | paid 0 of 12, 0 USD |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | paid 12 of 12, 19 USD | paid 0 of 12, 0 USD |

## See it yourself

The same request to both pools in the same round. The refused one stands on the chain as a **failed** transaction with error 8, NotCovered. An explorer shows that it failed. To see the number, open the link on it, press Submit and look for "error" in the answer. The network keeps that answer for seven days.

| Attack | The lock before | The new lock |
|---|---|---|
| one loan of 612.49 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/418071203feb135fdaaeba305db0b7cfd71a32c932f15314d6aa394657a34b00) ([on Horizon](https://horizon-testnet.stellar.org/transactions/418071203feb135fdaaeba305db0b7cfd71a32c932f15314d6aa394657a34b00/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/15ece33f9fbf540b7ce4ffffa17b5c76d092aff8e9bc9c16eabd8320e09adefd), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=15ece33f9fbf540b7ce4ffffa17b5c76d092aff8e9bc9c16eabd8320e09adefd;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/15ece33f9fbf540b7ce4ffffa17b5c76d092aff8e9bc9c16eabd8320e09adefd/effects)) |
| a flash loan of 612.49 XLM that is never paid back | [successful, paid](https://stellar.expert/explorer/testnet/tx/c8adff8d74014cd520edce67282ec07b81f82a7fe9fbe5dfa6500ac2ea570d9a) ([on Horizon](https://horizon-testnet.stellar.org/transactions/c8adff8d74014cd520edce67282ec07b81f82a7fe9fbe5dfa6500ac2ea570d9a/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/22ddd6d41366e682b56f4575f60b021ae98be689e6f193568e08ecfac989e72d), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=22ddd6d41366e682b56f4575f60b021ae98be689e6f193568e08ecfac989e72d;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/22ddd6d41366e682b56f4575f60b021ae98be689e6f193568e08ecfac989e72d/effects)) |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/b076167e033d8188b6642791345677988b3e322f1b5723a2702bcd4ca9ddccc9) ([on Horizon](https://horizon-testnet.stellar.org/transactions/b076167e033d8188b6642791345677988b3e322f1b5723a2702bcd4ca9ddccc9/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/58323126d171ce3b078d92d6812e2374d3c82726c254d3c52ce60945b1d3999e), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=58323126d171ce3b078d92d6812e2374d3c82726c254d3c52ce60945b1d3999e;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/58323126d171ce3b078d92d6812e2374d3c82726c254d3c52ce60945b1d3999e/effects)) |

Why it failed: in the same false minutes the new lock lent the wallet of the first line 5 XLM, which its collateral covers at the honest price too: [successful, paid](https://stellar.expert/explorer/testnet/tx/67e6f163578654526ebd6f01092355fc3439a39f27915238f1fbc02a05fbd868) ([on Horizon](https://horizon-testnet.stellar.org/transactions/67e6f163578654526ebd6f01092355fc3439a39f27915238f1fbc02a05fbd868/effects)).

Honest calls that worked: 60 of 60 at the lock before, 60 of 60 at the new one. They are loans at the normal price, and while the prices are false: a loan that the honest price covers too, paying back, and leaving.

Code of the lock before: `4da09276caaa09cb7599554218168c3f63124e42116e318f81f9c4a0534442c1`. Code of the new one: `3e0ff529015fca53573815474d3d32b165a6ea1f4dc243ae728419adb7429926`, at `CCANNQ2T2MVGUECRWHTW5DVNBUA3MQVW27JS74OMSSHKXWIW2HIWQR6B`.

- Test network, invented prices, our own pools, a contract that no outside firm has audited. Both pools have a lock. A pool without one is in the attack log on the branch attack-log.
- Every source turns false in the same moment and only for the newest round. Somebody who keeps every source false for the whole window, about 95 minutes counted from the last true price, is paid by the new lock too, up to its ceiling per hour. After ten missing rounds in the feed, ten false ones can be enough. A feed without a past needs 45 minutes. The story in deployments/testnet-worst-price.json shows that loss, with false rounds written seconds apart, not over 95 real minutes.
- Both locks have the same price policy, with require_ref on: the second source decides alone, so a jump that both sources show passes. We have not run this with require_ref off.
- usd is everything a pool paid out, at normal prices. For collateral_out it is the attacker's own collateral, which should have stayed as security for the debt.
- The sizes are those of the loan of February 2026 divided by 100,000. sUSTRY is a test asset of ours that anybody can buy with test XLM.

Every round is a line in `logs/`, with every transaction. **You need not believe the lines:** `node scripts/worst-price-log.ts check` on `main` looks the last rounds up on the public test network.
