# Does the attack on our site still work?

A robot of ours opens [the site](https://firebreak-stellar.vercel.app/#/rob) with a new browser, presses "Try to steal" with "Every source suddenly lies", and asks Stellar's test network what really happened. A run passes only if the pool without a lock paid, the pool with our lock refused, and both paid an honest loan after that. Test network, pretend money.

**5 of 5 runs passed.** The others stay in the list, with the reason. After each of them the robot asks the two test servers that the attack needs by itself. Only if one of them is down it blames the test network. We start it about once an hour, but GitHub delays and skips runs.

| When, UTC | | Without a lock | With our lock | From the press to the result | |
|---|---|---|---|---|---|
| [2026-12-29 00:54](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52420609878) | passed | [loan](https://stellar.expert/explorer/testnet/tx/7976930cc3015438b4cd3dcc61840a7a3a8c7eecb4d68575a7eb1bc199e28f91) | [refused](https://stellar.expert/explorer/testnet/tx/d07107e31fce0dbd262752dbdde09c9375ae3634c805f9dd88bdf313e5f2e12d) | 28.5 s |  |
| [2026-12-28 23:54](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52412137720) | passed | [loan](https://stellar.expert/explorer/testnet/tx/899a430fac757d4e41ed068ca19aaebe949c26569141747787954102c26bfbd9) | [refused](https://stellar.expert/explorer/testnet/tx/5292bda6fec99a1fa9856111d4d0b17822d6383ef6a6316e645663b532220b99) | 30.4 s |  |
| [2026-12-28 17:57](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52352752404) | passed | [loan](https://stellar.expert/explorer/testnet/tx/034f142fa00134511ff358ca4de31164b7330b5ec852d81764cad1f35ded2352) | [refused](https://stellar.expert/explorer/testnet/tx/659d8c30349f7149b11767913d4834fddc78957b690091c4bc75ec17564b4dbe) | 29.5 s |  |
| [2026-12-28 16:57](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52341915149) | passed | [loan](https://stellar.expert/explorer/testnet/tx/85f5d7392dedc561d5580e7cb0bedd804f3339d149848f3fa12a1e6fdccf883e) | [refused](https://stellar.expert/explorer/testnet/tx/f3f301e0425393a85735b156cd29a3fd67f34dc5cd9beb2f892752b3c847b7b0) | 27.5 s |  |
| [2026-12-28 16:54](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52341540256) | passed | [loan](https://stellar.expert/explorer/testnet/tx/93d836f875992073d75c4953c61d5e92c9e1462dfd16fee9a00b450d1777c1aa) | [refused](https://stellar.expert/explorer/testnet/tx/bb50a55489d97a201bc8343d4189755091fe1cdfd61363c8da7780471c5124ba) | 32 s |  |
