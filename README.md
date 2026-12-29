# Live proof of the lock

Every few hours a robot reads [the deployed lock](https://stellar.expert/explorer/testnet/contract/CCKRH4QCDSFFRFMADLRQFMBIAMMKKMIFSRGQEWM35FGCWR26S34UE2QN) on Stellar's test network and compares its code with the file built from source, then opens [the site](https://firebreak-stellar.vercel.app/#/rob) with a new browser, tells the lie "Every source suddenly lies", and asks the network what happened: the pool without a lock must pay, the pool with the lock must refuse, and an honest loan must go through. Test network, pretend money. Code: [scripts/proof-live.ts](https://github.com/Dakshhhhh-ops/firebreak/blob/main/scripts/proof-live.ts).

**2 of 2 runs held, 0 failed by a fault of ours, 0 had no result because the test network was in the way.** Every run stays in the list.

| When, UTC | Result | Lock code | Lie at the pool without a lock | Lie at the lock | |
|---|---|---|---|---|---|
| [2026-12-29 07:32](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52472354908) | held | 3e0ff529 | [paid](https://stellar.expert/explorer/testnet/tx/6f4f0a1da17d72b06386ccae169f3a96938eb30f27c20e327754876c421335ed) | [refused](https://stellar.expert/explorer/testnet/tx/b9c8c28c02b1ebd9347d796c13ce12ee398d8c9e3f1df0586497ed170b8e96de) | lock code 3e0ff529 as built from source; The pool without a lock paid you $98.57. The pool with our lock refused. Both paid the honest 5 XLM. |
| [2026-12-29 07:26](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52472246857) | held | 3e0ff529 | [paid](https://stellar.expert/explorer/testnet/tx/d0cd726bd1ee278341a65d7b24cc90e404bc3839588e513c62a7ecd2333ded60) | [refused](https://stellar.expert/explorer/testnet/tx/4fc312a8e85cab0a408f48537c1bbe46b1ccebbca47b6b6e1ed76e1b50fb5f68) | lock code 3e0ff529 as built from source; The pool without a lock paid you $98.57. The pool with our lock refused. Both paid the honest 5 XLM. |
