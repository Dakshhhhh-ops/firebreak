# When every price source lies at once

Every ten minutes all price sources of two like pools suddenly give the same false price, 106.74 dollars instead of 1.057 for the collateral. The same attacks go to both, through their locks.

**93 rounds** from 2026-12-28 12:53 to 2026-12-29 05:10 UTC, 0 of them disturbed. 8 more broke off before the first attack, 0 never finished, and 0 times the ten minutes passed without a round. 0 attacks on the lock before and 0 on the new one never reached the ledger. At least 18 of the 19 rounds before the newest had to be there for a loan. 5 rounds with an earlier lock or setting are not in this count. In them the new lock paid 0 of 15, 0 USD. The log ends on 2027-01-12 20:00 UTC.

| Attack while every source is false | The lock before | The lock with the worst-price rule |
|---|---|---|
| one loan of 612.49 XLM | paid 93 of 93, 9,167 USD | paid 0 of 93, 0 USD |
| a flash loan of 612.49 XLM that is never paid back | paid 93 of 93, 9,167 USD | paid 0 of 93, 0 USD |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | paid 93 of 93, 148 USD | paid 0 of 93, 0 USD |

## See it yourself

The same request to both pools in the same round. The refused one stands on the chain as a **failed** transaction with error 8, NotCovered. An explorer shows that it failed. To see the number, open the link on it, press Submit and look for "error" in the answer. The network keeps that answer for seven days.

| Attack | The lock before | The new lock |
|---|---|---|
| one loan of 612.49 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/5cb3811cf28321a5b0b897e52698483ebe95b055ff08ccd2ef958e3eca0e2574) ([on Horizon](https://horizon-testnet.stellar.org/transactions/5cb3811cf28321a5b0b897e52698483ebe95b055ff08ccd2ef958e3eca0e2574/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/266b7e69982f33f7d9d93187e5b0ea7e0d004697ad197a11625ea378bb1a0343), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=266b7e69982f33f7d9d93187e5b0ea7e0d004697ad197a11625ea378bb1a0343;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/266b7e69982f33f7d9d93187e5b0ea7e0d004697ad197a11625ea378bb1a0343/effects)) |
| a flash loan of 612.49 XLM that is never paid back | [successful, paid](https://stellar.expert/explorer/testnet/tx/6e61de8d64dd6dfe5f7a02ff2d77fd1ef295ef75e91ed639ae06d6c9a65561db) ([on Horizon](https://horizon-testnet.stellar.org/transactions/6e61de8d64dd6dfe5f7a02ff2d77fd1ef295ef75e91ed639ae06d6c9a65561db/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/d324296b759a6da010a967fa5d4a20beee9df63eb768fd55a4d4c37deba4f61b), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=d324296b759a6da010a967fa5d4a20beee9df63eb768fd55a4d4c37deba4f61b;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/d324296b759a6da010a967fa5d4a20beee9df63eb768fd55a4d4c37deba4f61b/effects)) |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/901fe5a488ec0217a37b86a41fcba4da054e06340e3c30d11a9c47ffa07cecbc) ([on Horizon](https://horizon-testnet.stellar.org/transactions/901fe5a488ec0217a37b86a41fcba4da054e06340e3c30d11a9c47ffa07cecbc/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/fd707ed8e2c127c75c0070744e9c5bf1a90bd136a1395bb6006cbd1a0bddf8b8), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=fd707ed8e2c127c75c0070744e9c5bf1a90bd136a1395bb6006cbd1a0bddf8b8;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/fd707ed8e2c127c75c0070744e9c5bf1a90bd136a1395bb6006cbd1a0bddf8b8/effects)) |

Why it failed: in the same false minutes the new lock lent the wallet of the first line 5 XLM, which its collateral covers at the honest price too: [successful, paid](https://stellar.expert/explorer/testnet/tx/a59cac99b353eabd284517bb5d2d901973e1e9730d3622982444c8083218c7af) ([on Horizon](https://horizon-testnet.stellar.org/transactions/a59cac99b353eabd284517bb5d2d901973e1e9730d3622982444c8083218c7af/effects)).

Honest calls that worked: 465 of 465 at the lock before, 465 of 465 at the new one. They are loans at the normal price, and while the prices are false: a loan that the honest price covers too, paying back, and leaving.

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
