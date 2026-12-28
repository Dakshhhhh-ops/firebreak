# Does the attack on our site still work?

A robot of ours opens [the site](https://firebreak-stellar.vercel.app/#/rob) with a new browser, presses "Try to steal" with "Every source suddenly lies", and asks Stellar's test network what really happened. A run passes only if the pool without a lock paid, the pool with our lock refused, and both paid an honest loan after that. Test network, pretend money.

**2 of 2 runs passed.** Failed ones stay in the list. A run can also fail because the test network, GitHub or the site's host was in the way. We start it about once an hour, but GitHub delays and skips runs.

| When, UTC | | Without a lock | With our lock | From the press to the result | |
|---|---|---|---|---|---|
| [2026-12-28 16:57](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52341915149) | passed | [loan](https://stellar.expert/explorer/testnet/tx/85f5d7392dedc561d5580e7cb0bedd804f3339d149848f3fa12a1e6fdccf883e) | [refused](https://stellar.expert/explorer/testnet/tx/f3f301e0425393a85735b156cd29a3fd67f34dc5cd9beb2f892752b3c847b7b0) | 27.5 s |  |
| [2026-12-28 16:54](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52341540256) | passed | [loan](https://stellar.expert/explorer/testnet/tx/93d836f875992073d75c4953c61d5e92c9e1462dfd16fee9a00b450d1777c1aa) | [refused](https://stellar.expert/explorer/testnet/tx/bb50a55489d97a201bc8343d4189755091fe1cdfd61363c8da7780471c5124ba) | 32 s |  |
