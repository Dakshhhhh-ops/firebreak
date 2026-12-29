# When every price source lies at once

Every ten minutes all price sources of two like pools suddenly give the same false price, 106.74 dollars instead of 1.057 for the collateral. The same attacks go to both, through their locks.

**183 rounds** from 2026-12-28 12:53 to 2026-12-29 19:40 UTC, 0 of them disturbed. 8 more broke off before the first attack, 0 never finished, and 0 times the ten minutes passed without a round. 0 attacks on the lock before and 0 on the new one never reached the ledger. At least 18 of the 19 rounds before the newest had to be there for a loan. 5 rounds with an earlier lock or setting are not in this count. In them the new lock paid 0 of 15, 0 USD. The log ends on 2027-01-12 20:00 UTC.

| Attack while every source is false | The lock before | The lock with the worst-price rule |
|---|---|---|
| one loan of 612.49 XLM | paid 183 of 183, 18,038 USD | paid 0 of 183, 0 USD |
| a flash loan of 612.49 XLM that is never paid back | paid 183 of 183, 18,038 USD | paid 0 of 183, 0 USD |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | paid 183 of 183, 291 USD | paid 0 of 183, 0 USD |

## See it yourself

The same request to both pools in the same round. The refused one stands on the chain as a **failed** transaction with error 8, NotCovered. An explorer shows that it failed. To see the number, open the link on it, press Submit and look for "error" in the answer. The network keeps that answer for seven days.

| Attack | The lock before | The new lock |
|---|---|---|
| one loan of 612.49 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/459d0e8a552dadf6db5b917edc9b521299ff7bb6fa3b33f8611a6739f326de12) ([on Horizon](https://horizon-testnet.stellar.org/transactions/459d0e8a552dadf6db5b917edc9b521299ff7bb6fa3b33f8611a6739f326de12/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/a7708d6d7ebf3b7e259a5888f1dc4ad55780e0c1943dd9e76fe4e273a9cd1687), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=a7708d6d7ebf3b7e259a5888f1dc4ad55780e0c1943dd9e76fe4e273a9cd1687;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/a7708d6d7ebf3b7e259a5888f1dc4ad55780e0c1943dd9e76fe4e273a9cd1687/effects)) |
| a flash loan of 612.49 XLM that is never paid back | [successful, paid](https://stellar.expert/explorer/testnet/tx/e7af83ce1daa10f3847d499b7627cf61a8fd4b50a0d2195f89bec59d5484227b) ([on Horizon](https://horizon-testnet.stellar.org/transactions/e7af83ce1daa10f3847d499b7627cf61a8fd4b50a0d2195f89bec59d5484227b/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/dffb42856cf6349e4e3633e5452fd7b4214478c54c18b91e47bdf0422553d1b4), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=dffb42856cf6349e4e3633e5452fd7b4214478c54c18b91e47bdf0422553d1b4;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/dffb42856cf6349e4e3633e5452fd7b4214478c54c18b91e47bdf0422553d1b4/effects)) |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/72cf1cfd5bb8e289b8f84ce904f38715c0f3f95f539555765acd5df2ba3b6338) ([on Horizon](https://horizon-testnet.stellar.org/transactions/72cf1cfd5bb8e289b8f84ce904f38715c0f3f95f539555765acd5df2ba3b6338/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/06d0746600861fb4534e7563da0d5fe7bcb677c90bf1646c75835dc97486b742), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=06d0746600861fb4534e7563da0d5fe7bcb677c90bf1646c75835dc97486b742;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/06d0746600861fb4534e7563da0d5fe7bcb677c90bf1646c75835dc97486b742/effects)) |

Why it failed: in the same false minutes the new lock lent the wallet of the first line 5 XLM, which its collateral covers at the honest price too: [successful, paid](https://stellar.expert/explorer/testnet/tx/229ac81646a64d9b5a3abd744fa967abf560c3058135d1a0f46e780028a3000b) ([on Horizon](https://horizon-testnet.stellar.org/transactions/229ac81646a64d9b5a3abd744fa967abf560c3058135d1a0f46e780028a3000b/effects)).

Honest calls that worked: 915 of 915 at the lock before, 915 of 915 at the new one. They are loans at the normal price, and while the prices are false: a loan that the honest price covers too, paying back, and leaving.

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
