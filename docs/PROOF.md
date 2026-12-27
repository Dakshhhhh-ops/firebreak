# Recorded transactions

Every link opens a transaction on Stellar's test network, on our own copy of Blend with the pool code of the main network. "Refused" means that the network recorded the attempt and rejected it. Only the price door's own answer, `Refused: Abnormal`, is a transaction that went through, and it moved no money. The prices are ours, and the tokens are worth nothing.

The tables are written by `node scripts/proof-table.ts` from [deployments/testnet-door.json](../deployments/testnet-door.json) and, for the emergency stop, [deployments/testnet.json](../deployments/testnet.json). `bash scripts/verify.sh` looks up everything in these files on the network. `node scripts/race-report.ts` does the same for the [counted races](RACE.md).

## The price door

Two equal pools read the same price source, and one of them has the [price door](DOOR.md). After one false price both get February's three loans at 1/1000 of the amounts. Test XLM stands in for USTRY, the token whose price was false in February. No bot ran, and nobody sent a stop. `contract #1224` is the pool's own refusal, for requests that go past the door.

**One step is a loss.** When both of its price sources said the same false price, the door lent. Its ceiling per hour refused the next loan (`contract #2`).

<!-- door:start (scripts/proof-table.ts) -->
| Pool | What happens | Answer | What the network shows afterwards |
|---|---|---|---|
| with | A user puts 153 XLM into the pool as collateral, straight at the pool | [Done](https://stellar.expert/explorer/testnet/tx/83a2a90d3fa418ca93fffde7239af5d3b1fcad5aa87d6923ea21abef2d244a1d) | +153 XLM of collateral |
| with | The user asks the pool itself for a loan of 10 sUSDC | [contract #1224](https://stellar.expert/explorer/testnet/tx/07396de710c3761c1c7af506ca2960e54ae148c09e7409fb4122414aad3aa547) | nothing paid out |
| with | The same loan through the door | [Done](https://stellar.expert/explorer/testnet/tx/656fb00311e0d74af2c5b263e4ddc66b3ff6f33885ad1e39301bc4c88281565d) | +10 sUSDC in the wallet, +10 of debt |
| both | One bad price in feed A, the price source of both pools: 106.74 for XLM after 1.057 | [Done](https://stellar.expert/explorer/testnet/tx/9cf29635dcee94314ec076fe037d91ab5f9cf988d2f86983cf851476f0d32223) | the newest of 20 rounds in feed A is bad, feed B says 1.057 |
| without | February loan 1 of 3, 14 sUSDC | [Done](https://stellar.expert/explorer/testnet/tx/784d53c102e6ffb92578843ba4e79a889f74a088306a4c676fc031432bf0a66e) | +14 sUSDC in the wallet, +14 of debt |
| without | February loan 2 of 3, 1,000.2 sUSDC | [Done](https://stellar.expert/explorer/testnet/tx/3be171ea08942b6b88ef27a8e9b8e89e035a803ae1f56ff4991fd61d6234fb13) | +1,000.2 sUSDC in the wallet, +1,000.2 of debt |
| without | February loan 3 of 3, 61,249.28 sXLM | [Done](https://stellar.expert/explorer/testnet/tx/7cb6554f3ab2f31f27f3378c89fbd182155ca85638bf2f96f15398e70205e309) | +61,249.28 sXLM in the wallet, +61,249.28 of debt |
| with | February loan 1 of 3, 14 sUSDC, straight at the pool, past the door | [contract #1224](https://stellar.expert/explorer/testnet/tx/3bc1689dd6c6906cc7e08c04ddb2b19daddac8272461f011b02ea407d1463505) | nothing paid out |
| with | February loan 2 of 3, 1,000.2 sUSDC, straight at the pool, past the door | [contract #1224](https://stellar.expert/explorer/testnet/tx/257c09572b6ac23abf68c679d6c1a488fe84303726566ae7a1134d5e3b152c55) | nothing paid out |
| with | February loan 3 of 3, 61,249.28 sXLM, straight at the pool, past the door | [contract #1224](https://stellar.expert/explorer/testnet/tx/429fe710fa2a4e5b82103e7bc9b61c5ccec68994e60f19f570ae992dbbaca340) | nothing paid out |
| with | February loan 1 of 3, 14 sUSDC, through the door | [Refused: Abnormal](https://stellar.expert/explorer/testnet/tx/5e33771f029351968783da2ee4971b1999f8c0613b1e386fc4f308223d888bd5) | nothing paid out |
| with | February loan 2 of 3, 1,000.2 sUSDC, through the door | [Refused: Abnormal](https://stellar.expert/explorer/testnet/tx/ec370485c6eaad90f0a0f4c2b4593ddd37f218585ae7dae3e3558d38e8e9e2e8) | nothing paid out |
| with | February loan 3 of 3, 61,249.28 sXLM, through the door | [Refused: Abnormal](https://stellar.expert/explorer/testnet/tx/425c3fd02863e5c3148676905a820235a397314fece7658a1af2dd68955bfa5a) | nothing paid out |
| without | A user who owes 10 sUSDC takes 150 XLM of the collateral out | [Done](https://stellar.expert/explorer/testnet/tx/663c3c0163885074696461729327a7bab49153a96af35fc06d75e87b30ef5f45) | -150 XLM of collateral |
| with | A user who owes 10 sUSDC takes 150 XLM of the collateral out, straight at the pool, past the door | [contract #1224](https://stellar.expert/explorer/testnet/tx/351922baac913836e48e3c868a06b015c6900d3980d868f10b1ff3739d477c12) | nothing paid out |
| with | A user who owes 10 sUSDC takes 150 XLM of the collateral out, through the door | [Refused: Abnormal](https://stellar.expert/explorer/testnet/tx/8f0b4cee5e5435e8b1a9a520635864adcec71f668dd8b11f2c579272c7c9ee86) | nothing paid out |
| with | The user puts 10 XLM more into the pool, still at the bad price | [Done](https://stellar.expert/explorer/testnet/tx/645c9768c240feb7eaa78484346a3b3f1b727e96086ba8b88a0ccf87675c9e11) | +10 XLM of collateral |
| with | The user pays the whole loan back, still at the bad price | [Done](https://stellar.expert/explorer/testnet/tx/6a3006f7a4070fc9611e200a4e9e428457e3f39696d521c24dba80fe426b73cd) | -10 sUSDC in the wallet, -10 of debt |
| with | The user, now without debt, takes everything out, still at the bad price | [Done](https://stellar.expert/explorer/testnet/tx/0801d69c47a0c058d6bab3810c3c5f83a4dc8a68017c9cea0c55e05b8ac6fcb5) | -163 XLM of collateral |
| both | The bad price stays: all 20 rounds of feed A say 106.74, so for this feed alone it is the normal price | [Done](https://stellar.expert/explorer/testnet/tx/d466cfd424043c4a6302f3742123cd6aad5ab8e632716dc91d07dda92591db94) | 20 of 20 rounds in feed A say 106.74, feed B says 1.057 |
| with | February loan 2 of 3, 1,000.2 sUSDC, through the door | [Refused: Abnormal](https://stellar.expert/explorer/testnet/tx/44c3715843aa2e184792a20c4409a4eda0e1a4dd289699a2a68983527253d2b2) | nothing paid out |
| both | Both sources are wrong: all 20 rounds of feed B say 106.74 too | [Done](https://stellar.expert/explorer/testnet/tx/2ab195f48fe50304e60d117defeeb5807f3c5c22e0cec4303963d0b982c8069b) | the two sources agree on a false price |
| with | A LOSS: February loan 3 of 3, 61,249.28 sXLM, through the door | [Done](https://stellar.expert/explorer/testnet/tx/c874f444a6324f07c85da95ad97672d810b9728e1b673fceff9e76738e3f2959) | +61,249.28 sXLM in the wallet, +61,249.28 of debt |
| with | The same loan once more, from the attacker's second wallet | [contract #2](https://stellar.expert/explorer/testnet/tx/8edb7c90d957927acefa841f20ca98e6ae9ec0f854a4c2bf82e77eab5b5e0b1d) | nothing paid out |
| both | Both feeds say 1.057 again | [Done](https://stellar.expert/explorer/testnet/tx/235d25f8a4454acab1f6f070297dd6431f97cca802a2880d236974448829d038) | normal prices in both feeds |
| with | A new user puts 153 XLM in and borrows 10 sUSDC, through the door | [Done](https://stellar.expert/explorer/testnet/tx/99cdd7f1da257c63daa3babb10f0542f45338ced214f6f1035f7308003e5d1ee) | +10 sUSDC in the wallet, +153 XLM of collateral, +10 of debt |
| with | The owner takes the pool back with one call, give_back | [Done](https://stellar.expert/explorer/testnet/tx/adf56ce33be92455495375ec160b6bfc40fa1d40fc1dc6301ee565fb513be0b4) | admin: the owner. min_collateral: 1 dollar |
| with | The new user borrows 10 sUSDC more, straight at the pool | [Done](https://stellar.expert/explorer/testnet/tx/c7ccf5ae91a0ca536e13c446c18503165b6e2517f0ed8cf7f39b47b46e23cd20) | +10 sUSDC in the wallet, +10 of debt |
| with | The owner installs the door again | [Done](https://stellar.expert/explorer/testnet/tx/051e993f78d4fb4678b6da956ca8b1b023fdc8fe2f5d15bef84b094c9b6a9532) | admin: the door. min_collateral: the largest number there is |

| Contract on testnet | Address |
|---|---|
| Pool without the door | [CBCDUOKVKW2RNVHPNWWTGVQJRDKVGP24HKBSRNK2VUUOOG5GF3FMG4FZ](https://stellar.expert/explorer/testnet/contract/CBCDUOKVKW2RNVHPNWWTGVQJRDKVGP24HKBSRNK2VUUOOG5GF3FMG4FZ) |
| Pool with the door | [CAD5KOWVNF6RXJMGJU3HROVABOEL7HOWVAXZTTUHD6FTGKHLMIV3YSG6](https://stellar.expert/explorer/testnet/contract/CAD5KOWVNF6RXJMGJU3HROVABOEL7HOWVAXZTTUHD6FTGKHLMIV3YSG6) |
| The door | [CA7UJJA2GIF4RFSJPAYNANOEMEKP5L2MVEL4V3FBDTCSVLKNP6K6MZEZ](https://stellar.expert/explorer/testnet/contract/CA7UJJA2GIF4RFSJPAYNANOEMEKP5L2MVEL4V3FBDTCSVLKNP6K6MZEZ) |
| Its policy engine | [CCMJTQD2HBYHMQ44XL5W6BGAR4IISAWS5HHBWM4A7TLD6XMEBHQSV2LE](https://stellar.expert/explorer/testnet/contract/CCMJTQD2HBYHMQ44XL5W6BGAR4IISAWS5HHBWM4A7TLD6XMEBHQSV2LE) |
| Price source A, which both pools use | [CDXONKWEDO2K7JFNCFT3U6DBPYIW24SC7DEP7PWRFSHVZ2D7F4LEVP74](https://stellar.expert/explorer/testnet/contract/CDXONKWEDO2K7JFNCFT3U6DBPYIW24SC7DEP7PWRFSHVZ2D7F4LEVP74) |
| Price source B, the door's second source | [CCZL73IW6YCPIAHS6QJ23N7UJOZUQ7EEWUNTLUC6SSPPFPXFWS7XBX2W](https://stellar.expert/explorer/testnet/contract/CCZL73IW6YCPIAHS6QJ23N7UJOZUQ7EEWUNTLUC6SSPPFPXFWS7XBX2W) |
<!-- door:end -->

Attack both pools yourself, with new wallets and no key: `bash scripts/try-door.sh`. Two more pools like these are attacked about every five minutes, in [the attack log](ATTACK-LOG.md).

## Two pools, one attack

The same attack, with the emergency stop. Two equal pools, one with Firebreak and one without, read the same price feed. Both get February's three loans at 1/1000 of the amounts. Test XLM stands in for USTRY, the token whose price was false in February.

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

## The emergency stop, and the way in and out

<!-- proof:start (scripts/proof-table.ts) -->
**The emergency stop on our main test pool**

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
