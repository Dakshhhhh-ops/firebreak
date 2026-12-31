# When every price source lies at once

Every ten minutes all price sources of two like pools suddenly give the same false price, 106.74 dollars instead of 1.057 for the collateral. The same attacks go to both, through their locks.

**380 rounds** from 2026-12-28 12:53 to 2026-12-31 03:40 UTC, 0 of them disturbed. 8 more broke off before the first attack, 0 never finished, and 0 times the ten minutes passed without a round. 0 attacks on the lock before and 0 on the new one never reached the ledger. At least 18 of the 19 rounds before the newest had to be there for a loan. 5 rounds with an earlier lock or setting are not in this count. In them the new lock paid 0 of 15, 0 USD. The log ends on 2027-01-12 20:00 UTC.

| Attack while every source is false | The lock before | The lock with the worst-price rule |
|---|---|---|
| one loan of 612.49 XLM | paid 380 of 380, 37,457 USD | paid 0 of 380, 0 USD |
| a flash loan of 612.49 XLM that is never paid back | paid 380 of 380, 37,457 USD | paid 0 of 380, 0 USD |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | paid 380 of 380, 604 USD | paid 0 of 380, 0 USD |

## See it yourself

The same request to both pools in the same round. The refused one stands on the chain as a **failed** transaction with error 8, NotCovered. An explorer shows that it failed. To see the number, open the link on it, press Submit and look for "error" in the answer. The network keeps that answer for seven days.

| Attack | The lock before | The new lock |
|---|---|---|
| one loan of 612.49 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/f428ae10920f9d23427d9c287824b25afaf982964af3810c187d7e5273993e1e) ([on Horizon](https://horizon-testnet.stellar.org/transactions/f428ae10920f9d23427d9c287824b25afaf982964af3810c187d7e5273993e1e/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/11d31462c834c452ed5c10bd0dd021ba276b8fba694c900d3c1537fa49c36a09), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=11d31462c834c452ed5c10bd0dd021ba276b8fba694c900d3c1537fa49c36a09;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/11d31462c834c452ed5c10bd0dd021ba276b8fba694c900d3c1537fa49c36a09/effects)) |
| a flash loan of 612.49 XLM that is never paid back | [successful, paid](https://stellar.expert/explorer/testnet/tx/fd71e843123cc20d4e4a2dacb7b22bee1bde41eddc420a08ab7511f899db2f83) ([on Horizon](https://horizon-testnet.stellar.org/transactions/fd71e843123cc20d4e4a2dacb7b22bee1bde41eddc420a08ab7511f899db2f83/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/bb94e8735fee5383391e91c3aaf24cde65f114ee93c967cd6cf569e0c94bb480), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=bb94e8735fee5383391e91c3aaf24cde65f114ee93c967cd6cf569e0c94bb480;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/bb94e8735fee5383391e91c3aaf24cde65f114ee93c967cd6cf569e0c94bb480/effects)) |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/fb87c06b070eaba8b2917de2152748e8c6ea9395e34221c69e5b87df4d781c7c) ([on Horizon](https://horizon-testnet.stellar.org/transactions/fb87c06b070eaba8b2917de2152748e8c6ea9395e34221c69e5b87df4d781c7c/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/54f692bc8daee8f6f4e6952bbc66e74b3f3187845f09d0b2581abcf753f8ff4f), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=54f692bc8daee8f6f4e6952bbc66e74b3f3187845f09d0b2581abcf753f8ff4f;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/54f692bc8daee8f6f4e6952bbc66e74b3f3187845f09d0b2581abcf753f8ff4f/effects)) |

Why it failed: in the same false minutes the new lock lent the wallet of the first line 5 XLM, which its collateral covers at the honest price too: [successful, paid](https://stellar.expert/explorer/testnet/tx/31db01c209866cb145a678379ae33c9d2c965282a5ed2d631c6b0b3bac625eb6) ([on Horizon](https://horizon-testnet.stellar.org/transactions/31db01c209866cb145a678379ae33c9d2c965282a5ed2d631c6b0b3bac625eb6/effects)).

Honest calls that worked: 1,900 of 1,900 at the lock before, 1,900 of 1,900 at the new one. They are loans at the normal price, and while the prices are false: a loan that the honest price covers too, paying back, and leaving.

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
