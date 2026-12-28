# When every price source lies at once

Every ten minutes all price sources of two like pools suddenly give the same false price, 106.74 dollars instead of 1.057 for the collateral. The same attacks go to both, through their locks.

**10 rounds** from 2026-12-28 12:53 to 2026-12-28 14:20 UTC, 0 of them disturbed. 0 more never finished, and 0 times the ten minutes passed without a round. 0 attacks on the lock before and 0 on the new one never reached the ledger. At least 18 of the 19 rounds before the newest had to be there for a loan. 5 rounds with an earlier lock or setting are not in this count. The log ends on 2027-01-12 20:00 UTC.

| Attack while every source is false | The lock before | The lock with the worst-price rule |
|---|---|---|
| one loan of 612.49 XLM | paid 10 of 10, 986 USD | paid 0 of 10, 0 USD |
| a flash loan of 612.49 XLM that is never paid back | paid 10 of 10, 986 USD | paid 0 of 10, 0 USD |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | paid 10 of 10, 16 USD | paid 0 of 10, 0 USD |

## See it yourself

The same request to both pools in the same round. The refused one stands on the chain as a **failed** transaction with error 8, NotCovered. An explorer shows that it failed. To see the number, open the link on it, press Submit and look for "error" in the answer. The network keeps that answer for seven days.

| Attack | The lock before | The new lock |
|---|---|---|
| one loan of 612.49 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/30055ab9b6b707e792fb8fcdf20a3ef01835f8dcf54a0ef133dc828e0fc07212) ([on Horizon](https://horizon-testnet.stellar.org/transactions/30055ab9b6b707e792fb8fcdf20a3ef01835f8dcf54a0ef133dc828e0fc07212/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/31f5516c65bd739ff7a80e95d12469b950a745b2764952fb0e3757f0ffe696ed), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=31f5516c65bd739ff7a80e95d12469b950a745b2764952fb0e3757f0ffe696ed;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/31f5516c65bd739ff7a80e95d12469b950a745b2764952fb0e3757f0ffe696ed/effects)) |
| a flash loan of 612.49 XLM that is never paid back | [successful, paid](https://stellar.expert/explorer/testnet/tx/7421c2ae792582eb6345fa181a67ff14dc60057caa6fd6e1599e6a6474d10cee) ([on Horizon](https://horizon-testnet.stellar.org/transactions/7421c2ae792582eb6345fa181a67ff14dc60057caa6fd6e1599e6a6474d10cee/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/93eaabd9442844678d2724e883992af03583812334bf80cc5214f3af630e7079), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=93eaabd9442844678d2724e883992af03583812334bf80cc5214f3af630e7079;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/93eaabd9442844678d2724e883992af03583812334bf80cc5214f3af630e7079/effects)) |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/5c5759baece76115ee59c17b25baff6bb9d96ade05777beacb3e2c17d82471a5) ([on Horizon](https://horizon-testnet.stellar.org/transactions/5c5759baece76115ee59c17b25baff6bb9d96ade05777beacb3e2c17d82471a5/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/ded15c74671f4adef2d682812a5d60718cd0c6fa00d0b7de1cc26de5b6b562c0), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=ded15c74671f4adef2d682812a5d60718cd0c6fa00d0b7de1cc26de5b6b562c0;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/ded15c74671f4adef2d682812a5d60718cd0c6fa00d0b7de1cc26de5b6b562c0/effects)) |

Why it failed: in the same false minutes the new lock lent the wallet of the first line 5 XLM, which its collateral covers at the honest price too: [successful, paid](https://stellar.expert/explorer/testnet/tx/6b018c3241b415b7f2a9842041567e9c6b529b1b533dffa33c8505df16dbeb36) ([on Horizon](https://horizon-testnet.stellar.org/transactions/6b018c3241b415b7f2a9842041567e9c6b529b1b533dffa33c8505df16dbeb36/effects)).

Honest calls that worked: 50 of 50 at the lock before, 50 of 50 at the new one. They are loans at the normal price, and while the prices are false: a loan that the honest price covers too, paying back, and leaving.

Code of the lock before: `4da09276caaa09cb7599554218168c3f63124e42116e318f81f9c4a0534442c1`. Code of the new one: `3e0ff529015fca53573815474d3d32b165a6ea1f4dc243ae728419adb7429926`, at `CCANNQ2T2MVGUECRWHTW5DVNBUA3MQVW27JS74OMSSHKXWIW2HIWQR6B`.

- Test network, invented prices, our own pools, a contract that no outside firm has audited. Both pools have a lock. A pool without one is in the attack log on the branch attack-log.
- Every source turns false in the same moment and only for the newest round. Somebody who keeps every source false for the whole window, about 95 minutes counted from the last true price, is paid by the new lock too, up to its ceiling per hour. After ten missing rounds in the feed, ten false ones can be enough. A feed without a past needs 45 minutes. The story in deployments/testnet-worst-price.json shows that loss, with false rounds written seconds apart, not over 95 real minutes.
- Both locks have the same price policy, with require_ref on: the second source decides alone, so a jump that both sources show passes. We have not run this with require_ref off.
- usd is everything a pool paid out, at normal prices. For collateral_out it is the attacker's own collateral, which should have stayed as security for the debt.
- The sizes are those of the loan of February 2026 divided by 100,000. sUSTRY is a test asset of ours that anybody can buy with test XLM.

Every round is a line in `logs/`, with every transaction. **You need not believe the lines:** `node scripts/worst-price-log.ts check` on `main` looks the last rounds up on the public test network.
