# Recorded transactions

Every link opens a transaction on Stellar's test network, on our own copy of Blend with the pool code of the main network. "Refused" means that the network recorded the attempt and rejected it. The prices are ours, and the tokens are worth nothing.

The tables are written by `node scripts/proof-table.ts` from [deployments/testnet.json](../deployments/testnet.json). `bash scripts/verify.sh` looks up everything in that file on the network. `node scripts/race-report.ts` does the same for the [counted races](RACE.md).

## Two pools, one attack

Two equal pools, one with Firebreak and one without, read the same price feed. Both get February's three loans at 1/1000 of the amounts. Test XLM stands in for USTRY, the token whose price was false in February.

<!-- twins:start (scripts/proof-table.ts) -->
| What happens | [Without Firebreak](https://stellar.expert/explorer/testnet/contract/CCC7Z6VA6NH3E2DLTZ3QXBPCESVRK7DLW2IOXVCWAZYGHVGYDOT7S7AR) | [With Firebreak](https://stellar.expert/explorer/testnet/contract/CD5JI5PTR3KWYQUCTBO5YEEGXHRWJXCCC3WIRPVCJ7TF3KNT7DHS23OX) |
|---|---|---|
| Bad price published once, on the feed both pools read: 106.74 after 1.057 | [published](https://stellar.expert/explorer/testnet/tx/83b9a6e8a27ab4b195b767162411ab04b9105a2e9ded2573067ae478496fe88f) | same price |
| An outsider calls `trigger` | nothing to call | [borrowing stopped](https://stellar.expert/explorer/testnet/tx/47238d051f3016dac0d50b0af268ed943d5df3f48208bde8cc856298a89790a4) |
| February loan 1 of 3: 14 sUSDC | [lent](https://stellar.expert/explorer/testnet/tx/80fde77e1bd9299518078771cbe5a28395afbd337df75a39c6b752b42abf450a) | [refused (contract #1206)](https://stellar.expert/explorer/testnet/tx/b760c0f1489ab338b9f8c4a41880d1d47f75f01d5528b1d19c3e7868cca4a02e) |
| February loan 2 of 3: 1000.196704 sUSDC | [lent](https://stellar.expert/explorer/testnet/tx/d4288b61d4514a9b1254077c083aa204e5a1a9fcee9263e43d1da332a2bb8d61) | [refused (contract #1206)](https://stellar.expert/explorer/testnet/tx/ef3f39f074881bf589eb4c4c81a2d5d994c14b80568a7f1f6af3de32af0528ec) |
| February loan 3 of 3: 61249.2783064 sXLM | [lent](https://stellar.expert/explorer/testnet/tx/9ed51a0ab516cdcab4bdd5866bb63d1f0c1bcee579d6a3b329d9f9c9bc9d0356) | [refused (contract #1206)](https://stellar.expert/explorer/testnet/tx/7eecfccceec4747aa7c678b5982db4b9d4a8bd53d5387aaf336b0b172a93df33) |
| **In total** | **lent $10,871.34, refused $0.00** | **lent $0.00, refused $10,871.34** |
| A large but ordinary move, 6.9% in one round: 1.13 after 1.057 | [published](https://stellar.expert/explorer/testnet/tx/42e46c969d44f100196b5e1334f3fb3d3bf566e010d56677e577a1420972cf6a) | same price |
| An outsider calls `trigger` | nothing to call | [refused (contract #3)](https://stellar.expert/explorer/testnet/tx/e6210f26516b3d718e1b0d193800a0cdb178180fa6d0879a472d36b4a126f5bb) |
| An ordinary loan | [lent](https://stellar.expert/explorer/testnet/tx/f4943567c0a2e3cd1202ef70cd94c84758d352229d32c1e9c5e7f8e7963c4394) | [lent](https://stellar.expert/explorer/testnet/tx/83a35761d592275960bffc8c1bcec40440257e427f9119b98ce255a734f7ae07) |

**Here we sent the trigger before the first loan.** It shows what the stop does, not that it always comes in time.

**We also recorded races on the protected pool,** one trigger against one attack. The attacker won 3 of 5: [1 refused](https://stellar.expert/explorer/testnet/tx/e33d837debf706a86effb316015fb881cfbc3efa3d110017cad9a3027d7aa39c), [2 lent](https://stellar.expert/explorer/testnet/tx/40b1a9a4d336cc08f0e8b557c634fadd59a88356cdeea740d48d4834df94ec62), [3 lent](https://stellar.expert/explorer/testnet/tx/38bb213203a9a69eac20ec5d646ec021c31ef1b6fb8530db7d448e5bb369b43c), [4 refused](https://stellar.expert/explorer/testnet/tx/e81e67a312e6cda2f4f4967ae4f77a5eb2a4214db4dfeda0958c7dc1a191ec13), [5 lent](https://stellar.expert/explorer/testnet/tx/874d97b50ad975e6b5af312f0aca7e081e01e386d41aaf75248cf1986ed4077d). These rounds are a demonstration. The 80 counted rounds in [RACE.md](RACE.md) are the measurement.
<!-- twins:end -->

Run it yourself, with no key, in about 75 seconds: `bash scripts/try-twins.sh`.

## The brake, and the way in and out

<!-- proof:start (scripts/proof-table.ts) -->
**The brake on our main test pool**

| What happens | The network's answer | Transaction |
|---|---|---|
| At a normal price nobody can trigger | refused (contract #3) | [46c95432](https://stellar.expert/explorer/testnet/tx/46c9543246cb7cb69e136a9f59efad8726434ece415323ea5c850cd366316377) |
| After a bad price an outsider stops new borrowing | accepted | [0e03b418](https://stellar.expert/explorer/testnet/tx/0e03b4184eca856b9cfcbfc428d890bb6808ae658a088c6474b519da9d4ba32b) |
| The 50,000 tUSDC loan that a dry run still allowed before the stop | refused (contract #1206) | [28db3de8](https://stellar.expert/explorer/testnet/tx/28db3de833c6a8eed15ba8fe1223c2fed37e002f98ef35c0e4ffcbb103f6426e) |
| A supplier still gets money out | accepted | [e8b6aeea](https://stellar.expert/explorer/testnet/tx/e8b6aeea677ababa08c480041186127cfbc3c4c3dfe257fda87f54c0fee18606) |
| An outsider tries to lift the stop | refused (auth invalid_action) | [9cf17d48](https://stellar.expert/explorer/testnet/tx/9cf17d48a4824428fa395a8cc0d4f789df33b84b46d63cfe25878112ec9106fc) |
| After 6 normal prices and about 30 minutes an outsider reopens the pool | accepted | [4ab04a38](https://stellar.expert/explorer/testnet/tx/4ab04a38cc44d16ba0aa3aba89b1848d6e441e36ceec68efbf39ad2710be8fc8) |

**The route for Fixed v2.1**, on our own pool with the same admin contract code as mainnet and a real 4-of-7 multisig

| What happens | The network's answer | Transaction |
|---|---|---|
| A guardian with other owners tries to take a spare admin contract | refused (contract #8) | [2ec5c699](https://stellar.expert/explorer/testnet/tx/2ec5c699d4f859b1dcaf4c14239fe13b464ddc91b5b4f8b9994ec8071eb15eb8) |
| Three of seven signatures try to hand the pool over | refused (contract #5) | [a4fb5c78](https://stellar.expert/explorer/testnet/tx/a4fb5c78dd898afd26709c945ea9a774f9d8daa5cb290e072487686793aad47e) |
| Four signatures complete the hand-over | accepted | [5eae13c9](https://stellar.expert/explorer/testnet/tx/5eae13c947c8d7a223ba336d7405e4cd1ed88fab0afc0499b859e9a42b2645b6) |
| An outsider stops borrowing through the pool's own admin contract | accepted | [fafba131](https://stellar.expert/explorer/testnet/tx/fafba13151df8048877f4b7fcb287cce62ec9a5e0438bd23bc4ba9efd3516df7) |
| The loan after the stop | refused (contract #1206) | [a88355a8](https://stellar.expert/explorer/testnet/tx/a88355a820db1283b2ede53894cd2dc80a83124b573461f72421b8970fd21be4) |
| The owners overrule Firebreak | accepted | [cbb5512c](https://stellar.expert/explorer/testnet/tx/cbb5512cd50dd123da51086c3117d7267fa538c6064ac7c55ac9e65638a06f37) |
| The owners take full control back | accepted | [8f52eec4](https://stellar.expert/explorer/testnet/tx/8f52eec4d48ff69156d77cca646f1f7f33e5c93c0b96db19c013d95bded4c4f7) |

| Contract on testnet | Address |
|---|---|
| Main pool | [CB57TVALZB6MPGGDCLX4HZ4AXZQINMIPZQ5OGBLQOUN5GAKOKW3EU7EA](https://stellar.expert/explorer/testnet/contract/CB57TVALZB6MPGGDCLX4HZ4AXZQINMIPZQ5OGBLQOUN5GAKOKW3EU7EA) |
| Its guardian | [CA4L2JGHNT7H2Q4WCVVJRBSRXJ7TQX5YQAPJNATYFRW6I4JOUSQBZ62L](https://stellar.expert/explorer/testnet/contract/CA4L2JGHNT7H2Q4WCVVJRBSRXJ7TQX5YQAPJNATYFRW6I4JOUSQBZ62L) |
| Its policy engine | [CBQF2NJP2IZ5TRNX34PP7YHB6XZPXPXXCDML5ZLA3C7XGPPOLBT5XTP3](https://stellar.expert/explorer/testnet/contract/CBQF2NJP2IZ5TRNX34PP7YHB6XZPXPXXCDML5ZLA3C7XGPPOLBT5XTP3) |
| Pool behind a status-only admin | [CACS3KGOIPMAA65KDL7XQC3NXTABOZL7FBI2WLGIJ2JV24DGRANO7F5X](https://stellar.expert/explorer/testnet/contract/CACS3KGOIPMAA65KDL7XQC3NXTABOZL7FBI2WLGIJ2JV24DGRANO7F5X) |
| Public sandbox pool | [CDYWEQKTZHGID3XKSQ43YA6VZ5TWHB76NZDAT5GOSLRPVXGEXH3U4LVR](https://stellar.expert/explorer/testnet/contract/CDYWEQKTZHGID3XKSQ43YA6VZ5TWHB76NZDAT5GOSLRPVXGEXH3U4LVR) |
<!-- proof:end -->
