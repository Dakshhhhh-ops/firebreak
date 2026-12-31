# When every price source lies at once

Every ten minutes all price sources of two like pools suddenly give the same false price, 106.74 dollars instead of 1.057 for the collateral. The same attacks go to both, through their locks.

**378 rounds** from 2026-12-28 12:53 to 2026-12-31 03:20 UTC, 0 of them disturbed. 8 more broke off before the first attack, 0 never finished, and 0 times the ten minutes passed without a round. 0 attacks on the lock before and 0 on the new one never reached the ledger. At least 18 of the 19 rounds before the newest had to be there for a loan. 5 rounds with an earlier lock or setting are not in this count. In them the new lock paid 0 of 15, 0 USD. The log ends on 2027-01-12 20:00 UTC.

| Attack while every source is false | The lock before | The lock with the worst-price rule |
|---|---|---|
| one loan of 612.49 XLM | paid 378 of 378, 37,259 USD | paid 0 of 378, 0 USD |
| a flash loan of 612.49 XLM that is never paid back | paid 378 of 378, 37,259 USD | paid 0 of 378, 0 USD |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | paid 378 of 378, 601 USD | paid 0 of 378, 0 USD |

## See it yourself

The same request to both pools in the same round. The refused one stands on the chain as a **failed** transaction with error 8, NotCovered. An explorer shows that it failed. To see the number, open the link on it, press Submit and look for "error" in the answer. The network keeps that answer for seven days.

| Attack | The lock before | The new lock |
|---|---|---|
| one loan of 612.49 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/d261fd7a4324d924f77e33c2033de7f32d7f0967b8ac264f570f9483c88af63a) ([on Horizon](https://horizon-testnet.stellar.org/transactions/d261fd7a4324d924f77e33c2033de7f32d7f0967b8ac264f570f9483c88af63a/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/0ef6d3da1a76b5d21d82d229b9cc56d5b26bc33f5519039825529586f4dc000c), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=0ef6d3da1a76b5d21d82d229b9cc56d5b26bc33f5519039825529586f4dc000c;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/0ef6d3da1a76b5d21d82d229b9cc56d5b26bc33f5519039825529586f4dc000c/effects)) |
| a flash loan of 612.49 XLM that is never paid back | [successful, paid](https://stellar.expert/explorer/testnet/tx/9f72b69f09c23a3622e070a670621a4acf7fe2ac9ce1d61c2deda2962ed67f95) ([on Horizon](https://horizon-testnet.stellar.org/transactions/9f72b69f09c23a3622e070a670621a4acf7fe2ac9ce1d61c2deda2962ed67f95/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/b9ab09d2d585ecb4ac48f149d7677d47bc0154b35529c7fbed4f5f0cebb5b119), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=b9ab09d2d585ecb4ac48f149d7677d47bc0154b35529c7fbed4f5f0cebb5b119;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/b9ab09d2d585ecb4ac48f149d7677d47bc0154b35529c7fbed4f5f0cebb5b119/effects)) |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/7ab348fbf8568a3a309093179f7bdc7fa81e96e9242331a1c010b68a708574c6) ([on Horizon](https://horizon-testnet.stellar.org/transactions/7ab348fbf8568a3a309093179f7bdc7fa81e96e9242331a1c010b68a708574c6/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/1cad60fbbcc885376373200693c63558c05798cc2b12d39bbbf1b44571e892f5), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=1cad60fbbcc885376373200693c63558c05798cc2b12d39bbbf1b44571e892f5;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/1cad60fbbcc885376373200693c63558c05798cc2b12d39bbbf1b44571e892f5/effects)) |

Why it failed: in the same false minutes the new lock lent the wallet of the first line 5 XLM, which its collateral covers at the honest price too: [successful, paid](https://stellar.expert/explorer/testnet/tx/e4f18b611db6c3d35f9d1cc0d486dd7f1d3d625413b825565f1a93ac93ddca83) ([on Horizon](https://horizon-testnet.stellar.org/transactions/e4f18b611db6c3d35f9d1cc0d486dd7f1d3d625413b825565f1a93ac93ddca83/effects)).

Honest calls that worked: 1,890 of 1,890 at the lock before, 1,890 of 1,890 at the new one. They are loans at the normal price, and while the prices are false: a loan that the honest price covers too, paying back, and leaving.

Code of the lock before: `4da09276caaa09cb7599554218168c3f63124e42116e318f81f9c4a0534442c1`. Code of the new one: `3e0ff529015fca53573815474d3d32b165a6ea1f4dc243ae728419adb7429926`, at `CCANNQ2T2MVGUECRWHTW5DVNBUA3MQVW27JS74OMSSHKXWIW2HIWQR6B`.

- Test network, invented prices, our own pools, a contract that no outside firm has audited. Both pools have a lock. A pool without one is in the attack log on the branch attack-log.
- Every source turns false in the same moment and only for the newest round. Somebody who keeps every source false for the whole window, 95 minutes from the first false price to the last, is paid by the new lock too, up to its ceiling per hour. After missing rounds in the feed, or in a feed without a past, 19 false ones in a row are enough, 90 minutes. Until the setting became 18 on 28 December it was ten, 45 minutes. The story in deployments/testnet-worst-price.json shows that loss, with false rounds written seconds apart, not over 95 real minutes.
- Both locks have the same price policy, with require_ref on: the second source decides alone, so a jump that both sources show passes. We have not run this with require_ref off.
- usd is everything a pool paid out, at normal prices. For collateral_out it is the attacker's own collateral, which should have stayed as security for the debt.
- The sizes are those of the loan of February 2026 divided by 100,000. sUSTRY is a test asset of ours that anybody can buy with test XLM.

## Disturbed, broken off and unfinished rounds

- 2026-12-28 17:00: stopped early: horizon 500 for GBEOJCN2W253VXZNR3LESGNSCV6JFJTNV5R7A4IDI5PCID5AW7VC4LQF
- 2026-12-28 17:10: stopped early: horizon 500 for GB3LAHCVE6FMY64LWKTL2GMTKI7HFTNUORQCCVSM4TCSNSBNKF632MWL
- 2026-12-28 17:20: stopped early: horizon 500 for GA6G2MOF3AS3KUBS55AJDH25RPEJNWKHOSQLM6HK5CQA4QE54JSGRBD3
- 2026-12-28 17:30: stopped early: horizon 500 for GDUFJKGEWMSMWXXJN6IPQDS4EAY5C3CCYGLZS37SNOEJU7ZFSYVOPDIP
- 2026-12-28 17:40: stopped early: horizon 500 for GAVD7SIKOHXWBAEYM55MIXM7VTWJ3E6DFWFQFHXTJGYMLFDBQ4KF5BVY
- 2026-12-28 17:50: stopped early: horizon 500 for GB2EU35T525WD7JCUTR7OIZ2W4NWZXE6BLD6ZCANHWEOI5FENVZPWUDH
- 2026-12-28 18:00: stopped early: horizon 500 for GAT7P6BQY5DHUUJ3CKEYAF3XWAWZPLAQSVAUC5VTEB2LZUSDV42U4UBS
- 2026-12-28 18:10: stopped early: horizon 500 for GBICOLMQ5GYS5XF5DOZQOZ4QODA4EB4ALYHTC7UL3DVQVJEYTL4LAARY

Every round is a line in `logs/`, with every transaction. **You need not believe the lines:** `node scripts/worst-price-log.ts check` on `main` looks the last rounds up on the public test network.
