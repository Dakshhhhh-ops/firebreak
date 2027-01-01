# When every price source lies at once

Every ten minutes all price sources of two like pools suddenly give the same false price, 106.74 dollars instead of 1.057 for the collateral. The same attacks go to both, through their locks.

**557 rounds** from 2026-12-28 12:53 to 2027-01-01 08:30 UTC, 0 of them disturbed. 8 more broke off before the first attack, 0 never finished, and 0 times the ten minutes passed without a round. 0 attacks on the lock before and 0 on the new one never reached the ledger. At least 18 of the 19 rounds before the newest had to be there for a loan. 5 rounds with an earlier lock or setting are not in this count. In them the new lock paid 0 of 15, 0 USD. The log ends on 2027-01-12 20:00 UTC.

| Attack while every source is false | The lock before | The lock with the worst-price rule |
|---|---|---|
| one loan of 612.49 XLM | paid 557 of 557, 54,903 USD | paid 0 of 557, 0 USD |
| a flash loan of 612.49 XLM that is never paid back | paid 557 of 557, 54,903 USD | paid 0 of 557, 0 USD |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | paid 557 of 557, 886 USD | paid 0 of 557, 0 USD |

## See it yourself

The same request to both pools in the same round. The refused one stands on the chain as a **failed** transaction with error 8, NotCovered. An explorer shows that it failed. To see the number, open the link on it, press Submit and look for "error" in the answer. The network keeps that answer for seven days.

| Attack | The lock before | The new lock |
|---|---|---|
| one loan of 612.49 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/7a4afcba9741e9367b06d21f98061ab56fab3653cb2001c5855b9b170664eb3b) ([on Horizon](https://horizon-testnet.stellar.org/transactions/7a4afcba9741e9367b06d21f98061ab56fab3653cb2001c5855b9b170664eb3b/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/58ac687794ba699b73e7b8e6b2d65e9092fbb6340564503761fe07709b6ad4f2), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=58ac687794ba699b73e7b8e6b2d65e9092fbb6340564503761fe07709b6ad4f2;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/58ac687794ba699b73e7b8e6b2d65e9092fbb6340564503761fe07709b6ad4f2/effects)) |
| a flash loan of 612.49 XLM that is never paid back | [successful, paid](https://stellar.expert/explorer/testnet/tx/c1aaed3ad4d84405332edce5bdf4ea8fda4a6bbb93c48dc637402d7e78d37102) ([on Horizon](https://horizon-testnet.stellar.org/transactions/c1aaed3ad4d84405332edce5bdf4ea8fda4a6bbb93c48dc637402d7e78d37102/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/c9403fb4c9827ee949e29317acd14a754575a4a3ebdca5ee95fabeb6c071532f), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=c9403fb4c9827ee949e29317acd14a754575a4a3ebdca5ee95fabeb6c071532f;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/c9403fb4c9827ee949e29317acd14a754575a4a3ebdca5ee95fabeb6c071532f/effects)) |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/8d45fedc9dca2c3ccffe0b4d6947e68fa8dc76bf3e74edd4b6ed445573139eaf) ([on Horizon](https://horizon-testnet.stellar.org/transactions/8d45fedc9dca2c3ccffe0b4d6947e68fa8dc76bf3e74edd4b6ed445573139eaf/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/82bc53eb0337b492073a3831da88d60af1c813cebdcda45cf3c8e3f010601a50), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=82bc53eb0337b492073a3831da88d60af1c813cebdcda45cf3c8e3f010601a50;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/82bc53eb0337b492073a3831da88d60af1c813cebdcda45cf3c8e3f010601a50/effects)) |

Why it failed: in the same false minutes the new lock lent the wallet of the first line 5 XLM, which its collateral covers at the honest price too: [successful, paid](https://stellar.expert/explorer/testnet/tx/e15d6d4d7af1791f9a81eaa2275468bcd6e7b3b047853a729387f909f866cc78) ([on Horizon](https://horizon-testnet.stellar.org/transactions/e15d6d4d7af1791f9a81eaa2275468bcd6e7b3b047853a729387f909f866cc78/effects)).

Honest calls that worked: 2,785 of 2,785 at the lock before, 2,785 of 2,785 at the new one. They are loans at the normal price, and while the prices are false: a loan that the honest price covers too, paying back, and leaving.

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
