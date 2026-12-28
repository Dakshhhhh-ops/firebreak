# When every price source lies at once

Every ten minutes all price sources of two like pools suddenly give the same false price, 106.74 dollars instead of 1.057 for the collateral. The same attacks go to both, through their locks.

**13 rounds** from 2026-12-28 12:04 to 2026-12-28 18:10 UTC, 8 of them disturbed. 0 more never finished, and 25 times the ten minutes passed without a round. 0 attacks on the lock before and 0 on the new one never reached the ledger. At least 9 of the 19 rounds before the newest had to be there for a loan. 25 rounds with an earlier lock or setting are not in this count. The log ends on 2027-01-12 20:00 UTC.

| Attack while every source is false | The lock before | The lock with the worst-price rule |
|---|---|---|
| one loan of 612.49 XLM | paid 5 of 5, 493 USD | paid 0 of 5, 0 USD |
| a flash loan of 612.49 XLM that is never paid back | paid 5 of 5, 493 USD | paid 0 of 5, 0 USD |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | paid 5 of 5, 8 USD | paid 0 of 5, 0 USD |

## See it yourself

The same request to both pools in the same round. The refused one stands on the chain as a **failed** transaction with error 8, NotCovered. An explorer shows that it failed. To see the number, open the link on it, press Submit and look for "error" in the answer. The network keeps that answer for seven days.

| Attack | The lock before | The new lock |
|---|---|---|
| one loan of 612.49 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/a927b1f6ae8bc0970638becd86b90eff5076fad946d3fe9cd12c2ccc09faaa61) ([on Horizon](https://horizon-testnet.stellar.org/transactions/a927b1f6ae8bc0970638becd86b90eff5076fad946d3fe9cd12c2ccc09faaa61/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/4a3a1c8e522a3ad57c825ea5dcea38bae6d4b48e755b44734d2a4564eb03daca), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=4a3a1c8e522a3ad57c825ea5dcea38bae6d4b48e755b44734d2a4564eb03daca;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/4a3a1c8e522a3ad57c825ea5dcea38bae6d4b48e755b44734d2a4564eb03daca/effects)) |
| a flash loan of 612.49 XLM that is never paid back | [successful, paid](https://stellar.expert/explorer/testnet/tx/a4779dd3065a601c0f84e4bc5287ad018732c31162e717f1e44bda906bfe9259) ([on Horizon](https://horizon-testnet.stellar.org/transactions/a4779dd3065a601c0f84e4bc5287ad018732c31162e717f1e44bda906bfe9259/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/a0f08e54b642f4cddcbd5d164c2a40956ce9cd1fe5b61e8a18af2069e20e0de0), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=a0f08e54b642f4cddcbd5d164c2a40956ce9cd1fe5b61e8a18af2069e20e0de0;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/a0f08e54b642f4cddcbd5d164c2a40956ce9cd1fe5b61e8a18af2069e20e0de0/effects)) |
| 1.5 of 1.53 sUSTRY collateral taken out while owing 5 XLM | [successful, paid](https://stellar.expert/explorer/testnet/tx/fb29fb20dab5ca4e234df061f8d72b43a4641caa6c380460e0b34e0763b94896) ([on Horizon](https://horizon-testnet.stellar.org/transactions/fb29fb20dab5ca4e234df061f8d72b43a4641caa6c380460e0b34e0763b94896/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/b8c95741cd76fd267e450ba75f972ef74e244162fb537c681d3057b10f6c473e), [error 8](https://lab.stellar.org/endpoints/rpc/get-transaction?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&xdrFormat=json&endpoints$params$transaction=b8c95741cd76fd267e450ba75f972ef74e244162fb537c681d3057b10f6c473e;;) ([on Horizon](https://horizon-testnet.stellar.org/transactions/b8c95741cd76fd267e450ba75f972ef74e244162fb537c681d3057b10f6c473e/effects)) |

Why it failed: in the same false minutes the new lock lent the wallet of the first line 5 XLM, which its collateral covers at the honest price too: [successful, paid](https://stellar.expert/explorer/testnet/tx/f279ff1eba87775f8c0acf0355967f908f6fc46802dd0fb03d1ae5e8dc05e75c) ([on Horizon](https://horizon-testnet.stellar.org/transactions/f279ff1eba87775f8c0acf0355967f908f6fc46802dd0fb03d1ae5e8dc05e75c/effects)).

Honest calls that worked: 25 of 25 at the lock before, 25 of 25 at the new one. They are loans at the normal price, and while the prices are false: a loan that the honest price covers too, paying back, and leaving.

Code of the lock before: `4da09276caaa09cb7599554218168c3f63124e42116e318f81f9c4a0534442c1`. Code of the new one: `3e0ff529015fca53573815474d3d32b165a6ea1f4dc243ae728419adb7429926`, at `CCANNQ2T2MVGUECRWHTW5DVNBUA3MQVW27JS74OMSSHKXWIW2HIWQR6B`.

- Test network, invented prices, our own pools, a contract that no outside firm has audited. Both pools have a lock. A pool without one is in the attack log on the branch attack-log.
- Every source turns false in the same moment and only for the newest round. Somebody who keeps every source false for the whole window, about 95 minutes counted from the last true price, is paid by the new lock too, up to its ceiling per hour. After ten missing rounds in the feed, ten false ones can be enough. A feed without a past needs 45 minutes. The story in deployments/testnet-worst-price.json shows that loss, with false rounds written seconds apart, not over 95 real minutes.
- Both locks have the same price policy, with require_ref on: the second source decides alone, so a jump that both sources show passes. We have not run this with require_ref off.
- usd is everything a pool paid out, at normal prices. For collateral_out it is the attacker's own collateral, which should have stayed as security for the debt.
- The sizes are those of the loan of February 2026 divided by 100,000. sUSTRY is a test asset of ours that anybody can buy with test XLM.

## Disturbed and unfinished rounds

- 2026-12-28 17:00: stopped early: horizon 500 for GBEOJCN2W253VXZNR3LESGNSCV6JFJTNV5R7A4IDI5PCID5AW7VC4LQF
- 2026-12-28 17:10: stopped early: horizon 500 for GB3LAHCVE6FMY64LWKTL2GMTKI7HFTNUORQCCVSM4TCSNSBNKF632MWL
- 2026-12-28 17:20: stopped early: horizon 500 for GA6G2MOF3AS3KUBS55AJDH25RPEJNWKHOSQLM6HK5CQA4QE54JSGRBD3
- 2026-12-28 17:30: stopped early: horizon 500 for GDUFJKGEWMSMWXXJN6IPQDS4EAY5C3CCYGLZS37SNOEJU7ZFSYVOPDIP
- 2026-12-28 17:40: stopped early: horizon 500 for GAVD7SIKOHXWBAEYM55MIXM7VTWJ3E6DFWFQFHXTJGYMLFDBQ4KF5BVY
- 2026-12-28 17:50: stopped early: horizon 500 for GB2EU35T525WD7JCUTR7OIZ2W4NWZXE6BLD6ZCANHWEOI5FENVZPWUDH
- 2026-12-28 18:00: stopped early: horizon 500 for GAT7P6BQY5DHUUJ3CKEYAF3XWAWZPLAQSVAUC5VTEB2LZUSDV42U4UBS
- 2026-12-28 18:10: stopped early: horizon 500 for GBICOLMQ5GYS5XF5DOZQOZ4QODA4EB4ALYHTC7UL3DVQVJEYTL4LAARY

Every round is a line in `logs/`, with every transaction. **You need not believe the lines:** `node scripts/worst-price-log.ts check` on `main` looks the last rounds up on the public test network.
