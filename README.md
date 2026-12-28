# When every price source lies at once

Every ten minutes all price sources of two like pools suddenly give the same false price, 106.74 dollars instead of 1.057 for the collateral. The same attacks go to both, through their locks.

**32 rounds** from 2026-12-28 12:53 to 2026-12-28 19:10 UTC, 0 of them disturbed. 0 more never finished, and 7 times the ten minutes passed without a round. 0 attacks on the lock before and 0 on the new one never reached the ledger. At least 18 of the 19 rounds before the newest had to be there for a loan. 13 rounds with an earlier lock or setting are not in this count. In them the new lock paid 0 of 15, 0 USD. The log ends on 2027-01-12 20:00 UTC.

| Attack while every source is false | The lock before | The lock with the worst-price rule |
|---|---|---|
| one loan of 612.49 XLM | paid 32 of 32, 3,154 USD | paid 0 of 32, 0 USD |
| a flash loan of 612.49 XLM that is never paid back | paid 32 of 32, 3,154 USD | paid 0 of 32, 0 USD |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | paid 32 of 32, 51 USD | paid 0 of 32, 0 USD |

## See it yourself

The same request to both pools in the same round. The refused one stands on the chain as a **failed** transaction with error 8, NotCovered. An explorer shows that it failed. To see the number, open the link on it, press Submit and look for "error" in the answer. The network keeps that answer for seven days.

| Attack | The lock before | The new lock |
|---|---|---|
| one loan of 612.49 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/e1aae927282192182c082afb8af7d1967a012338e1e186ae0b160b7aaa75120f) ([on Horizon](https://horizon-testnet.stellar.org/transactions/e1aae927282192182c082afb8af7d1967a012338e1e186ae0b160b7aaa75120f/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/b54b08e695191b44a992593dfa5d8427151b59c8840026079caeba9dc1be1967), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=b54b08e695191b44a992593dfa5d8427151b59c8840026079caeba9dc1be1967;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/b54b08e695191b44a992593dfa5d8427151b59c8840026079caeba9dc1be1967/effects)) |
| a flash loan of 612.49 XLM that is never paid back | [successful, paid](https://stellar.expert/explorer/testnet/tx/5fb3f00ecdb08eeaeacb19b33adb9fa9ec98e71a222838214cc3c5680d2d5286) ([on Horizon](https://horizon-testnet.stellar.org/transactions/5fb3f00ecdb08eeaeacb19b33adb9fa9ec98e71a222838214cc3c5680d2d5286/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/bc6570a0007be07c713e06d52c169970b2fabe680478b85a1e1e1c6240d53ecb), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=bc6570a0007be07c713e06d52c169970b2fabe680478b85a1e1e1c6240d53ecb;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/bc6570a0007be07c713e06d52c169970b2fabe680478b85a1e1e1c6240d53ecb/effects)) |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/770c0a4742f7e20a234d8798e44997d0c1d3fdf24988a00e52432baf881ffafa) ([on Horizon](https://horizon-testnet.stellar.org/transactions/770c0a4742f7e20a234d8798e44997d0c1d3fdf24988a00e52432baf881ffafa/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/316f1752d3c8eb690398ca9554423b8c212e057a4b0f5a6c785f288b3bf80bd3), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=316f1752d3c8eb690398ca9554423b8c212e057a4b0f5a6c785f288b3bf80bd3;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/316f1752d3c8eb690398ca9554423b8c212e057a4b0f5a6c785f288b3bf80bd3/effects)) |

Why it failed: in the same false minutes the new lock lent the wallet of the first line 5 XLM, which its collateral covers at the honest price too: [successful, paid](https://stellar.expert/explorer/testnet/tx/c36c08b42cfddb7b8860e4ed2959ca7b8d64dbd69f2428d31cbe30248f0d5f09) ([on Horizon](https://horizon-testnet.stellar.org/transactions/c36c08b42cfddb7b8860e4ed2959ca7b8d64dbd69f2428d31cbe30248f0d5f09/effects)).

Honest calls that worked: 160 of 160 at the lock before, 160 of 160 at the new one. They are loans at the normal price, and while the prices are false: a loan that the honest price covers too, paying back, and leaving.

Code of the lock before: `4da09276caaa09cb7599554218168c3f63124e42116e318f81f9c4a0534442c1`. Code of the new one: `3e0ff529015fca53573815474d3d32b165a6ea1f4dc243ae728419adb7429926`, at `CCANNQ2T2MVGUECRWHTW5DVNBUA3MQVW27JS74OMSSHKXWIW2HIWQR6B`.

- Test network, invented prices, our own pools, a contract that no outside firm has audited. Both pools have a lock. A pool without one is in the attack log on the branch attack-log.
- Every source turns false in the same moment and only for the newest round. Somebody who keeps every source false for the whole window, 95 minutes from the first false price to the last, is paid by the new lock too, up to its ceiling per hour. After missing rounds in the feed, or in a feed without a past, 19 false ones in a row are enough, 90 minutes. Until the setting became 18 on 28 December it was ten, 45 minutes. The story in deployments/testnet-worst-price.json shows that loss, with false rounds written seconds apart, not over 95 real minutes.
- Both locks have the same price policy, with require_ref on: the second source decides alone, so a jump that both sources show passes. We have not run this with require_ref off.
- usd is everything a pool paid out, at normal prices. For collateral_out it is the attacker's own collateral, which should have stayed as security for the debt.
- The sizes are those of the loan of February 2026 divided by 100,000. sUSTRY is a test asset of ours that anybody can buy with test XLM.

Every round is a line in `logs/`, with every transaction. **You need not believe the lines:** `node scripts/worst-price-log.ts check` on `main` looks the last rounds up on the public test network.
