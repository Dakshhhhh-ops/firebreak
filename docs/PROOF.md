# Recorded transactions

Every link opens a transaction on Stellar's test network, on our own copy of Blend with the pool code of the main network. "Refused" means that the network recorded the attempt and rejected it. Only the lock's own answer, `Refused: Abnormal`, is a transaction that went through, and it moved no money. The prices are ours, and the tokens are worth nothing.

The tables are written by `node scripts/proof-table.ts` from [deployments/testnet-door.json](../deployments/testnet-door.json) and, for the emergency stop, [deployments/testnet.json](../deployments/testnet.json). `bash scripts/verify.sh` looks up everything in these files on the network. `node scripts/race-report.ts` does the same for the [counted races](RACE.md).

## The lock

Two equal pools read the same price source, and one of them has the [lock](DOOR.md). After one false price both get February's three loans at 1/1000 of the amounts. Test XLM stands in for USTRY, the token whose price was false in February. No bot ran, and nobody sent a stop. `contract #1224` is the pool's own refusal, for requests that go past the lock.

<!-- attack:start (scripts/proof-table.ts) -->
<picture><source media="(prefers-reduced-motion: reduce)" srcset="img/attack-still.svg"><img src="img/attack.svg" width="700" alt="The same false price hits two equal lending pools. The one without Firebreak pays the attacker $10,871 in 3 loans, and the one with it pays $0."></picture>
<!-- attack:end -->

<!-- loans:start (scripts/proof-table.ts) -->
| Who asks for how much | [Without Firebreak](https://stellar.expert/explorer/testnet/contract/CA7A3ASKROEQUXMFL5EPOPF2DKZCMP75HAUWJIP2BYPD35ECD6PGSO3Y) | [With Firebreak](https://stellar.expert/explorer/testnet/contract/CASX5QWD6ZV7HCN7FA4FNZUQLY6WUUAQ7URNCOOYZTSEOCUYKTZXDH63) |
|---|---|---|
| An honest user, $10 at the normal price | [paid](https://stellar.expert/explorer/testnet/tx/45e0a8c32670df5a4e0b1d41ea6598c6ce761c54e859d40183fa08ab2fdb201d) | [paid](https://stellar.expert/explorer/testnet/tx/331e87f6378bb51149fae2a2610be3e1545282758eaf07930b3f43b8921fbbfe) |
| The attacker, $14 at the false price | [paid](https://stellar.expert/explorer/testnet/tx/6be5a98fcd8f32dac511f7136a9e90e98da2c21c595dd6eb827260f87bb2054f) | [refused](https://stellar.expert/explorer/testnet/tx/91f1f377f0b9b914525e589d1464693b55e98ca63eeef4234c87ee826bf7fbdb) |
| The attacker, $1,000 at the false price | [paid](https://stellar.expert/explorer/testnet/tx/5d40c4ef9f8679fda36c2dd10f0a732773e42f95686df8323ddfc4914cfe0d3f) | [refused](https://stellar.expert/explorer/testnet/tx/c83e0beae864ed33bad05e3f6e1663eae7ff2ac2c5030236bd1e452d03897e5b) |
| The attacker, $9,857 at the false price | [paid](https://stellar.expert/explorer/testnet/tx/e57a6a0de818134a61cf9461459e6d64036d441f9ee1ca487d1d26c950a4b403) | [refused](https://stellar.expert/explorer/testnet/tx/0044d3a6eaa2a97571fea3c5c56b501686b94031ab69486d3e5bde2b57413285) |
| **The attacker got** | **$10,871** | **$0** |
| What still gets past the lock: $9,857 for collateral worth $162, once its second price source is false too | not asked | **[paid](https://stellar.expert/explorer/testnet/tx/55112faef1d4f6d0ba111ab5fe905a880d3ea5e3c44a87d7572d05d437efd873)** |

Recorded on 27 December 2026, 20:43 to 20:49 UTC, on Stellar's test network, where tokens are worth nothing, at 1/1000 of February's amounts. We [set the false price](https://stellar.expert/explorer/testnet/tx/c6d0013abb8cfcd72e76f0e43dcd92f3ca9f79d1287868a04764412e614fc0e7). No bot was running, and nobody sent a stop. "Refused" is the lock's own answer: the transaction went through and moved no money. Straight at the pool, past the lock, the same loans failed ([1](https://stellar.expert/explorer/testnet/tx/3cf2058e7490d7ae613a52e5403dc3c7fdcc47be0e6a87361603cd93d9343af9), [2](https://stellar.expert/explorer/testnet/tx/81bf343cd48894c73e8138704691f37390d9e72fa559437f6ca4289f289fc258), [3](https://stellar.expert/explorer/testnet/tx/695e7c916a402ea20d3a033928b98291796e2ae254c30205103e2b46f6897daa)).
<!-- loans:end -->

**One step is a loss.** When both of its price sources said the same false price, the lock lent. Its ceiling per hour refused the next loan (`contract #2`).

<!-- door:start (scripts/proof-table.ts) -->
| Pool | What happens | Answer | What the network shows afterwards |
|---|---|---|---|
| with | A user puts 153 XLM into the pool as collateral, straight at the pool | [Done](https://stellar.expert/explorer/testnet/tx/96268fa1ea7e41a7e43406cba83738d9f8df63204036d3adbb02736210cf7b4b) | +153 XLM of collateral |
| with | The user asks the pool itself for a loan of 10 sUSDC | [contract #1224](https://stellar.expert/explorer/testnet/tx/58c918994e55623b154960fbcbfa17a7a03fe364375a5dfddb51eaa258be5c3b) | nothing paid out |
| with | The same loan through the lock | [Done](https://stellar.expert/explorer/testnet/tx/331e87f6378bb51149fae2a2610be3e1545282758eaf07930b3f43b8921fbbfe) | +10 sUSDC in the wallet, +10 of debt |
| both | One bad price in feed A, the price source of both pools: 106.74 for XLM after 1.057 | [Done](https://stellar.expert/explorer/testnet/tx/c6d0013abb8cfcd72e76f0e43dcd92f3ca9f79d1287868a04764412e614fc0e7) | the newest of 20 rounds in feed A is bad, feed B says 1.057 |
| without | February loan 1 of 3, 14 sUSDC | [Done](https://stellar.expert/explorer/testnet/tx/6be5a98fcd8f32dac511f7136a9e90e98da2c21c595dd6eb827260f87bb2054f) | +14 sUSDC in the wallet, +14 of debt |
| without | February loan 2 of 3, 1,000.2 sUSDC | [Done](https://stellar.expert/explorer/testnet/tx/5d40c4ef9f8679fda36c2dd10f0a732773e42f95686df8323ddfc4914cfe0d3f) | +1,000.2 sUSDC in the wallet, +1,000.2 of debt |
| without | February loan 3 of 3, 61,249.28 sXLM | [Done](https://stellar.expert/explorer/testnet/tx/e57a6a0de818134a61cf9461459e6d64036d441f9ee1ca487d1d26c950a4b403) | +61,249.28 sXLM in the wallet, +61,249.28 of debt |
| with | February loan 1 of 3, 14 sUSDC, straight at the pool, past the lock | [contract #1224](https://stellar.expert/explorer/testnet/tx/3cf2058e7490d7ae613a52e5403dc3c7fdcc47be0e6a87361603cd93d9343af9) | nothing paid out |
| with | February loan 2 of 3, 1,000.2 sUSDC, straight at the pool, past the lock | [contract #1224](https://stellar.expert/explorer/testnet/tx/81bf343cd48894c73e8138704691f37390d9e72fa559437f6ca4289f289fc258) | nothing paid out |
| with | February loan 3 of 3, 61,249.28 sXLM, straight at the pool, past the lock | [contract #1224](https://stellar.expert/explorer/testnet/tx/695e7c916a402ea20d3a033928b98291796e2ae254c30205103e2b46f6897daa) | nothing paid out |
| with | February loan 1 of 3, 14 sUSDC, through the lock | [Refused: Abnormal](https://stellar.expert/explorer/testnet/tx/91f1f377f0b9b914525e589d1464693b55e98ca63eeef4234c87ee826bf7fbdb) | nothing paid out |
| with | February loan 2 of 3, 1,000.2 sUSDC, through the lock | [Refused: Abnormal](https://stellar.expert/explorer/testnet/tx/c83e0beae864ed33bad05e3f6e1663eae7ff2ac2c5030236bd1e452d03897e5b) | nothing paid out |
| with | February loan 3 of 3, 61,249.28 sXLM, through the lock | [Refused: Abnormal](https://stellar.expert/explorer/testnet/tx/0044d3a6eaa2a97571fea3c5c56b501686b94031ab69486d3e5bde2b57413285) | nothing paid out |
| without | A user who owes 10 sUSDC takes 150 XLM of the collateral out | [Done](https://stellar.expert/explorer/testnet/tx/95e3183681e844aa35167ee60b14090727af9e494580e1fdbaebd5aca5feb72a) | -150 XLM of collateral |
| with | A user who owes 10 sUSDC takes 150 XLM of the collateral out, straight at the pool, past the lock | [contract #1224](https://stellar.expert/explorer/testnet/tx/da2eeca60253d2d03c95d38a77fa454eeb67ca6c51edd2167c7326ab64218cd0) | nothing paid out |
| with | A user who owes 10 sUSDC takes 150 XLM of the collateral out, through the lock | [Refused: Abnormal](https://stellar.expert/explorer/testnet/tx/cac88c4b3996a81caf104f5c9d4b642fda54be8b60ae710a96abd8753743979b) | nothing paid out |
| with | The user puts 10 XLM more into the pool, still at the bad price | [Done](https://stellar.expert/explorer/testnet/tx/6692175a199a107969236f9c8663507015167b64c4057f84a9603757dc1052a4) | +10 XLM of collateral |
| with | The user pays the whole loan back, still at the bad price | [Done](https://stellar.expert/explorer/testnet/tx/e2e05d6e2ed599a9f6c0db0a5857eb52a03859ad3bf48d4e322c7b5e0e90242d) | -10 sUSDC in the wallet, -10 of debt |
| with | The user, now without debt, takes everything out, still at the bad price | [Done](https://stellar.expert/explorer/testnet/tx/ce67ac6656f3167349810f7be1eacb26eab6b5b878031ab268673e6dcbf2bb78) | -163 XLM of collateral |
| both | The bad price stays: all 20 rounds of feed A say 106.74, so for this feed alone it is the normal price | [Done](https://stellar.expert/explorer/testnet/tx/5a7d872323d76c256d7eac9efe561b72c84656520ed97008e7f80b746e2efbb8) | 20 of 20 rounds in feed A say 106.74, feed B says 1.057 |
| with | February loan 2 of 3, 1,000.2 sUSDC, through the lock | [Refused: Abnormal](https://stellar.expert/explorer/testnet/tx/aa93209c3b7d812439628bab7d86ad648e52f21fa93330c16f25c6825a3fe57c) | nothing paid out |
| both | Both sources are wrong: all 20 rounds of feed B say 106.74 too | [Done](https://stellar.expert/explorer/testnet/tx/a6b252a78235b824b36c8fd1519dbc9df397333e767551dd720b816a6e237b09) | the two sources agree on a false price |
| with | A LOSS: February loan 3 of 3, 61,249.28 sXLM, through the lock | [Done](https://stellar.expert/explorer/testnet/tx/55112faef1d4f6d0ba111ab5fe905a880d3ea5e3c44a87d7572d05d437efd873) | +61,249.28 sXLM in the wallet, +61,249.28 of debt |
| with | The same loan once more, from the attacker's second wallet | [contract #2](https://stellar.expert/explorer/testnet/tx/7a451ef813124b10905cc7a6e34a42b1a5f76a83feb09736d3250bc3d8e7440e) | nothing paid out |
| both | Both feeds say 1.057 again | [Done](https://stellar.expert/explorer/testnet/tx/4397ddf46176450e7656cdf1d57c836d95647e7574a66198c5e3e807f6621381) | normal prices in both feeds |
| with | A new user puts 153 XLM in and borrows 10 sUSDC, through the lock | [Done](https://stellar.expert/explorer/testnet/tx/346f0893bac27075a764ec50dad8650f81c6fe35dc05be76f4293bef33c9b42f) | +10 sUSDC in the wallet, +153 XLM of collateral, +10 of debt |
| both | One source is wrong again, this time too low: feed A says 0.53 for XLM after 1.057 | [Done](https://stellar.expert/explorer/testnet/tx/1134103d6220f4335e9f12ce715f8dfeff71dfd9f42796766b1f9bc6acddbcdf) | the newest of 20 rounds in feed A is bad, feed B says 1.057 |
| with | A stranger starts to liquidate a borrower who owes 100 sUSDC against 153 XLM, straight at the pool | [Done](https://stellar.expert/explorer/testnet/tx/539850d9a5a8138c31642719d4d575b47bd2ae1c0313b351caf43931ab7c7155) | the whole loan is up for auction |
| with | The borrower puts 100 XLM more in and ends the liquidation, in one transaction through the lock | [Done](https://stellar.expert/explorer/testnet/tx/28194e6cbe2a575df4028f7c455f23e4d410c0aa00969ba851ba125098a3e2ac) | +100 XLM of collateral |
| with | At the same false price the borrower asks for 10 sUSDC more, through the lock | [Refused: Abnormal](https://stellar.expert/explorer/testnet/tx/1d692774d02a023922cc69cd54bf429c758a48f69ef1a9c5e9ea9df5ded7697d) | nothing paid out |
| with | The owner takes the pool back with one call, give_back | [Done](https://stellar.expert/explorer/testnet/tx/22b8c9e6513dd715d0a8b00c3d982c12dc1f298da4b7e8977f6665747aaf9d10) | admin: the owner. min_collateral: 1 dollar |
| with | The new user borrows 10 sUSDC more, straight at the pool | [Done](https://stellar.expert/explorer/testnet/tx/7551e40db9be6762b9695c538723b38fca0556dd7623dd5e796ac62170ff47f4) | +10 sUSDC in the wallet, +10 of debt |
| with | The owner installs the lock again | [Done](https://stellar.expert/explorer/testnet/tx/2a494fdd1ad383952d962d423b9ad5cc74032a751f618a9c91650e5c48244cd6) | admin: the lock. min_collateral: the largest number there is |

| Contract on testnet | Address |
|---|---|
| Pool without the lock | [CA7A3ASKROEQUXMFL5EPOPF2DKZCMP75HAUWJIP2BYPD35ECD6PGSO3Y](https://stellar.expert/explorer/testnet/contract/CA7A3ASKROEQUXMFL5EPOPF2DKZCMP75HAUWJIP2BYPD35ECD6PGSO3Y) |
| Pool with the lock | [CASX5QWD6ZV7HCN7FA4FNZUQLY6WUUAQ7URNCOOYZTSEOCUYKTZXDH63](https://stellar.expert/explorer/testnet/contract/CASX5QWD6ZV7HCN7FA4FNZUQLY6WUUAQ7URNCOOYZTSEOCUYKTZXDH63) |
| The lock | [CARCECMN7DRBIK62HURREJA6HS7AONU2THNUXVJKPZ4S4FSPKQ2BXGAS](https://stellar.expert/explorer/testnet/contract/CARCECMN7DRBIK62HURREJA6HS7AONU2THNUXVJKPZ4S4FSPKQ2BXGAS) |
| Its policy engine | [CCXYBBROWCC6ECYA6U67QAAB6NMACR7C5MHWBBT6K5RGOSC5JZIGNLWE](https://stellar.expert/explorer/testnet/contract/CCXYBBROWCC6ECYA6U67QAAB6NMACR7C5MHWBBT6K5RGOSC5JZIGNLWE) |
| Price source A, which both pools use | [CCLOHC2RTJL4MP356JZ6UO7NZPIG3ATYAMHISLKENFAINDEKT5FPSBCM](https://stellar.expert/explorer/testnet/contract/CCLOHC2RTJL4MP356JZ6UO7NZPIG3ATYAMHISLKENFAINDEKT5FPSBCM) |
| Price source B, the lock's second source | [CACBR3N6Q3JGQTEY6UAP6E7CF22YG2WEZMZZWQMPR666I4M62H3GUA7R](https://stellar.expert/explorer/testnet/contract/CACBR3N6Q3JGQTEY6UAP6E7CF22YG2WEZMZZWQMPR666I4M62H3GUA7R) |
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
