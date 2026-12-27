# Vendored WASMs

Unmodified contract code from Stellar mainnet. On Soroban the sha256 of a WASM is also its on-chain code hash, so anyone can check these files against the network.

| File | sha256 | Mainnet source |
|---|---|---|
| `blend-v2/pool.wasm` | `a41fc53d6753b6c04eb15b021c55052366a4c8e0e21bc72700f461264ec1350e` | Blend v2 lending pool |
| `blend-v2/pool_factory.wasm` | `31328050548831f63d2b72e37bcfd0bb7371b7907135755dbe09ed434d755ca9` | Blend v2 pool factory, `CDSYOAVXFY7SM5S64IZPPPYB4GVGGLMQVFREPSQQEZVIWXX5R23G4QSU` |
| `blend-v2/backstop.wasm` | `c1f4502a757e25c611f5a159bc1ab0eef64085adac6c68123dca66e87faffbc2` | Blend v2 backstop, `CAQQR5SWBXKIGZKPBZDH3KM5GQ5GUTPKB7JAFCINLZBC5WXPJKRG3IM7` |
| `soroban-governor/governor.wasm` | `e0c931985f9bbb4f813a4e9093fd4f999d4caa3a9a4edcd06fa55d918e3bf6f1` | Soroban Governor |
| `pool-status-admin/pool_status_admin.wasm` | `3dcd913e4583eb1bf5cf5dc0de197c5a77d944057cc7b4d7faf0379c2cb1b348` | [pool-status-admin](https://github.com/zenith-protocols/pool-status-admin) (MIT, see its `LICENSE`), `CDGQFAOSQXRZEEVAXL4CIWNJZJINYOHYRGFRUCWSNIMW2LBOVLUC3CPK` |
| `blnt-v3/pool.wasm` | `0e4f8f45b94e6b0d017a496ac5620ad0e3f866533cf45acd2b070bedda1e7356` | BLNT V3 lending pool, a fork of Blend v2 ([source](https://github.com/BLNT-Protocol/blnt-contracts-v3/tree/5d055ca89afc9ed443d36b7ad34e3de59b487764), AGPL-3.0, see its `LICENSE`), here the pool BLNT Fixed, `CACSQWCMKG45TUHCQ3LXHOB7YEEJH4W376ZHQPXH2IZ3TE4NJHFZMCY7` |
| `blnt-v3/pool_status_admin.wasm` | `74d5899a70b7184ea9ed6b9f2de5d7483cb141c7c78977cdd3956594dd2570d1` | The admin of BLNT Fixed: another build of pool-status-admin (MIT, see above), `CAEV4AKHVMUV3OKKVJBMDRF4JSQS4C5ZBIVWXPASQC3QVZJVIDEPMTEE` |
| `blnt-v3/backstop.wasm` | `0469cfb445bedd87478274f265c8776b32cde1e8840fca4684ffa1dc4d5a750f` | BLNT V3 backstop (source and licence as the pool), `CAHCUKBPTW5DR5RNXOHCTJD5U76A6EEZXYZAQFRQEEQRXQ3CRUZ6Z3MO` |
| `blnt-v3/pool_factory.wasm` | `985d7eda4b610f28103edcb28faa52408169f455ac9a880c4a39f58ecc0c2135` | BLNT V3 pool factory (source and licence as the pool), for the record on the test network, `CAKLFWAHB2RIYRBSPUL6EH43AIQ5ILBEM7HTMWYSJRL7PHZQ676KMCV5` |
| `blnt-v3/comet.wasm` | `d735c3395f59510172cf5cf838823a1389b97cfec6bf24e580e9bd77d2b3e687` | [Comet](https://github.com/CometDEX/comet-contracts-v1/tree/b3a2d827ed6c158341f8e67ea91eb3b0395d3871) token pool (AGPL-3.0, the same `LICENSE`). The backstop values its tokens by two of them, `CDQMIKIHKA5UY3FQJ2UDTLNX3GOPD3GPNZWSPTOBVOHEUMQJQXOPC7Y3` and `CA5HX3D47PQZWC2E7VWXCKH4534P2NOJEOIXAWU47MI4QV2FQUYY3FLC` |
| `blnt-v3/oracle_aggregator.wasm` | `41df04894bf2d8291492326f7a6ab9c90a90cc9828e31990ce8aeeab42680bfd` | The price contract of BLNT Fixed: [oracle-aggregator](https://github.com/blend-capital/oracle-aggregator/releases/tag/v2.0.0_oracle-aggregator_cli22.0.1) v2.0.0 (MIT, see `LICENSE-oracle-aggregator`), `CCVTVW2CVA7JLH4ROQGP3CU4T3EXVCK66AZGSM4MUQPXAI4QHCZPOATS` |
| `precept/pool.wasm` | `acf7a128074d4d9c34b4ac4e8ab46cc1148eb353eb3908ad0faf922851728086` | Precept's lending pool, another fork of Blend v2: the file of [its release v0.1.1](https://github.com/Templar-Protocol/precept/releases/tag/v0.1.1) (MIT, see its `LICENSE`). [Its team lists](https://github.com/Templar-Protocol/precept/blob/main/registry/mainnet.jsonl) seven pools that run it, for example `CDOU4OEOBWACSNAH7T72IAR4JXJDNS4ZFVHT7TWILVKVBOR3DZT3VSK2`. Six of them were opened |

The status-admin was fetched again by its address on 24 Dec 2026 and matched. The other four were fetched again by hash on 21 Dec 2026 and matched. The factory and backstop addresses returned the same code. The files in `blnt-v3` were fetched by address on 27 Dec 2026 and matched; the pool and its admin also by hash, from a second provider. The pool of Precept was fetched by the addresses of its pools and by hash, from two providers, on the same day. The hashes of the pool and the backstop are the ones [BLNT published](https://github.com/BLNT-Protocol/blnt-contracts-v3/blob/main/deployments/mainnet-v3-production-wasm.sha256), and the price contract is the file of its release. The admin of BLNT Fixed has the same code as the one above; only the build notes in the file differ. To repeat it:

```sh
sha256sum vendor/*/*.wasm
stellar contract fetch --wasm-hash <sha256> --rpc-url https://mainnet.sorobanrpc.com \
  --network-passphrase "Public Global Stellar Network ; September 2015" -o check.wasm
```

The contracts are built against `blend-v2/pool.wasm` and `pool-status-admin/pool_status_admin.wasm`, and the contract tests run on both. The files in `blnt-v3` and `precept` are for tests only: `FIREBREAK_POOL=blnt-v3 cargo test -p firebreak-switch` runs the switch's tests on the first, and `cargo test -p firebreak-switch precept` a short series on the second.
