# When every price source lies at once

Every ten minutes all price sources of two like pools suddenly give the same false price, 106.74 dollars instead of 1.057 for the collateral. The same attacks go to both, through their locks.

**512 rounds** from 2026-12-28 12:53 to 2027-01-01 01:10 UTC, 0 of them disturbed. 8 more broke off before the first attack, 0 never finished, and 0 times the ten minutes passed without a round. 0 attacks on the lock before and 0 on the new one never reached the ledger. At least 18 of the 19 rounds before the newest had to be there for a loan. 5 rounds with an earlier lock or setting are not in this count. In them the new lock paid 0 of 15, 0 USD. The log ends on 2027-01-12 20:00 UTC.

| Attack while every source is false | The lock before | The lock with the worst-price rule |
|---|---|---|
| one loan of 612.49 XLM | paid 512 of 512, 50,468 USD | paid 0 of 512, 0 USD |
| a flash loan of 612.49 XLM that is never paid back | paid 512 of 512, 50,468 USD | paid 0 of 512, 0 USD |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | paid 512 of 512, 814 USD | paid 0 of 512, 0 USD |

## See it yourself

The same request to both pools in the same round. The refused one stands on the chain as a **failed** transaction with error 8, NotCovered. An explorer shows that it failed. To see the number, open the link on it, press Submit and look for "error" in the answer. The network keeps that answer for seven days.

| Attack | The lock before | The new lock |
|---|---|---|
| one loan of 612.49 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/8366ca07185e7e8e5240cf687f1a72b4605653afb5e294ba6822d95ce855f56d) ([on Horizon](https://horizon-testnet.stellar.org/transactions/8366ca07185e7e8e5240cf687f1a72b4605653afb5e294ba6822d95ce855f56d/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/e30f75d4fd8be35c417fbea96264d8e652ddefa0ffdf2f31600e5341d6d0d91d), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=e30f75d4fd8be35c417fbea96264d8e652ddefa0ffdf2f31600e5341d6d0d91d;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/e30f75d4fd8be35c417fbea96264d8e652ddefa0ffdf2f31600e5341d6d0d91d/effects)) |
| a flash loan of 612.49 XLM that is never paid back | [successful, paid](https://stellar.expert/explorer/testnet/tx/184698823ad23bb1aee2891c73b9e32518bbd67fba14e6202742892d3ce7cec1) ([on Horizon](https://horizon-testnet.stellar.org/transactions/184698823ad23bb1aee2891c73b9e32518bbd67fba14e6202742892d3ce7cec1/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/ef57ddb9eef8b84016f2662d9fadc77aed813c378611892034b0eb0c019c6978), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=ef57ddb9eef8b84016f2662d9fadc77aed813c378611892034b0eb0c019c6978;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/ef57ddb9eef8b84016f2662d9fadc77aed813c378611892034b0eb0c019c6978/effects)) |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/46afe5810909ad60d45391b219523b814ce15488421db00b3f4a81742564e02b) ([on Horizon](https://horizon-testnet.stellar.org/transactions/46afe5810909ad60d45391b219523b814ce15488421db00b3f4a81742564e02b/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/93ed611f2623f96651ce8e334d85ea103e08ec17fecc3a1cd3392ecea482729f), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=93ed611f2623f96651ce8e334d85ea103e08ec17fecc3a1cd3392ecea482729f;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/93ed611f2623f96651ce8e334d85ea103e08ec17fecc3a1cd3392ecea482729f/effects)) |

Why it failed: in the same false minutes the new lock lent the wallet of the first line 5 XLM, which its collateral covers at the honest price too: [successful, paid](https://stellar.expert/explorer/testnet/tx/f8e0d76ec13e9d6f4b9cf8e578533ee4ca500c7a2711d9e4cd67df8d26f86b12) ([on Horizon](https://horizon-testnet.stellar.org/transactions/f8e0d76ec13e9d6f4b9cf8e578533ee4ca500c7a2711d9e4cd67df8d26f86b12/effects)).

Honest calls that worked: 2,560 of 2,560 at the lock before, 2,560 of 2,560 at the new one. They are loans at the normal price, and while the prices are false: a loan that the honest price covers too, paying back, and leaving.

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
