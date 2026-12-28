# When every price source lies at once

Every ten minutes all price sources of two like pools suddenly give the same false price, 106.74 dollars instead of 1.057 for the collateral. The same attacks go to both, through their locks.

**53 rounds** from 2026-12-28 12:53 to 2026-12-28 22:40 UTC, 0 of them disturbed. 0 more never finished, and 7 times the ten minutes passed without a round. 0 attacks on the lock before and 0 on the new one never reached the ledger. At least 18 of the 19 rounds before the newest had to be there for a loan. 13 rounds with an earlier lock or setting are not in this count. In them the new lock paid 0 of 15, 0 USD. The log ends on 2027-01-12 20:00 UTC.

| Attack while every source is false | The lock before | The lock with the worst-price rule |
|---|---|---|
| one loan of 612.49 XLM | paid 53 of 53, 5,224 USD | paid 0 of 53, 0 USD |
| a flash loan of 612.49 XLM that is never paid back | paid 53 of 53, 5,224 USD | paid 0 of 53, 0 USD |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | paid 53 of 53, 84 USD | paid 0 of 53, 0 USD |

## See it yourself

The same request to both pools in the same round. The refused one stands on the chain as a **failed** transaction with error 8, NotCovered. An explorer shows that it failed. To see the number, open the link on it, press Submit and look for "error" in the answer. The network keeps that answer for seven days.

| Attack | The lock before | The new lock |
|---|---|---|
| one loan of 612.49 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/a572eacb344ee6f8d0d6d2055908220a058ff91e8ed143a6879c8e560789f019) ([on Horizon](https://horizon-testnet.stellar.org/transactions/a572eacb344ee6f8d0d6d2055908220a058ff91e8ed143a6879c8e560789f019/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/3cbc8f2c75f1c17df90408d3fd86f84cc1ed8ca30cc5b1300c6654f6d70e6f10), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=3cbc8f2c75f1c17df90408d3fd86f84cc1ed8ca30cc5b1300c6654f6d70e6f10;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/3cbc8f2c75f1c17df90408d3fd86f84cc1ed8ca30cc5b1300c6654f6d70e6f10/effects)) |
| a flash loan of 612.49 XLM that is never paid back | [successful, paid](https://stellar.expert/explorer/testnet/tx/d449a706ea8b0506d29b0949e9eeae5ad162365f047c9633a9348caaf357b88e) ([on Horizon](https://horizon-testnet.stellar.org/transactions/d449a706ea8b0506d29b0949e9eeae5ad162365f047c9633a9348caaf357b88e/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/a6598311bd23748e87ade6a5b324cf861d1c02485f5426efc0ff47c0b3dc9f0a), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=a6598311bd23748e87ade6a5b324cf861d1c02485f5426efc0ff47c0b3dc9f0a;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/a6598311bd23748e87ade6a5b324cf861d1c02485f5426efc0ff47c0b3dc9f0a/effects)) |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/a5e872b7a9c80ab2f110efa95b57a57cc8acc713a49f44c69bcbf6f2f5bd66d9) ([on Horizon](https://horizon-testnet.stellar.org/transactions/a5e872b7a9c80ab2f110efa95b57a57cc8acc713a49f44c69bcbf6f2f5bd66d9/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/3135ee4a8faaf979fffe8c45249c13028e147e79444ba9196d36ad389a63e6ac), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=3135ee4a8faaf979fffe8c45249c13028e147e79444ba9196d36ad389a63e6ac;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/3135ee4a8faaf979fffe8c45249c13028e147e79444ba9196d36ad389a63e6ac/effects)) |

Why it failed: in the same false minutes the new lock lent the wallet of the first line 5 XLM, which its collateral covers at the honest price too: [successful, paid](https://stellar.expert/explorer/testnet/tx/ad98d604ebd671d58deb0ef0728ef63bdabf8a2207db16821b7b3d9c434a0e6c) ([on Horizon](https://horizon-testnet.stellar.org/transactions/ad98d604ebd671d58deb0ef0728ef63bdabf8a2207db16821b7b3d9c434a0e6c/effects)).

Honest calls that worked: 265 of 265 at the lock before, 265 of 265 at the new one. They are loans at the normal price, and while the prices are false: a loan that the honest price covers too, paying back, and leaving.

Code of the lock before: `4da09276caaa09cb7599554218168c3f63124e42116e318f81f9c4a0534442c1`. Code of the new one: `3e0ff529015fca53573815474d3d32b165a6ea1f4dc243ae728419adb7429926`, at `CCANNQ2T2MVGUECRWHTW5DVNBUA3MQVW27JS74OMSSHKXWIW2HIWQR6B`.

- Test network, invented prices, our own pools, a contract that no outside firm has audited. Both pools have a lock. A pool without one is in the attack log on the branch attack-log.
- Every source turns false in the same moment and only for the newest round. Somebody who keeps every source false for the whole window, 95 minutes from the first false price to the last, is paid by the new lock too, up to its ceiling per hour. After missing rounds in the feed, or in a feed without a past, 19 false ones in a row are enough, 90 minutes. Until the setting became 18 on 28 December it was ten, 45 minutes. The story in deployments/testnet-worst-price.json shows that loss, with false rounds written seconds apart, not over 95 real minutes.
- Both locks have the same price policy, with require_ref on: the second source decides alone, so a jump that both sources show passes. We have not run this with require_ref off.
- usd is everything a pool paid out, at normal prices. For collateral_out it is the attacker's own collateral, which should have stayed as security for the debt.
- The sizes are those of the loan of February 2026 divided by 100,000. sUSTRY is a test asset of ours that anybody can buy with test XLM.

Every round is a line in `logs/`, with every transaction. **You need not believe the lines:** `node scripts/worst-price-log.ts check` on `main` looks the last rounds up on the public test network.
