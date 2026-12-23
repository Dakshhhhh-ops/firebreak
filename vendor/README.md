# Vendored WASMs

Unmodified contract code from Stellar mainnet. On Soroban the sha256 of a WASM is also its on-chain code hash, so anyone can check these files against the network.

| File | sha256 | Mainnet source |
|---|---|---|
| `blend-v2/pool.wasm` | `a41fc53d6753b6c04eb15b021c55052366a4c8e0e21bc72700f461264ec1350e` | Blend v2 lending pool |
| `blend-v2/pool_factory.wasm` | `31328050548831f63d2b72e37bcfd0bb7371b7907135755dbe09ed434d755ca9` | Blend v2 pool factory, `CDSYOAVXFY7SM5S64IZPPPYB4GVGGLMQVFREPSQQEZVIWXX5R23G4QSU` |
| `blend-v2/backstop.wasm` | `c1f4502a757e25c611f5a159bc1ab0eef64085adac6c68123dca66e87faffbc2` | Blend v2 backstop, `CAQQR5SWBXKIGZKPBZDH3KM5GQ5GUTPKB7JAFCINLZBC5WXPJKRG3IM7` |
| `soroban-governor/governor.wasm` | `e0c931985f9bbb4f813a4e9093fd4f999d4caa3a9a4edcd06fa55d918e3bf6f1` | Soroban Governor |
| `pool-status-admin/pool_status_admin.wasm` | `3dcd913e4583eb1bf5cf5dc0de197c5a77d944057cc7b4d7faf0379c2cb1b348` | [pool-status-admin](https://github.com/zenith-protocols/pool-status-admin) (MIT, see its `LICENSE`), `CDGQFAOSQXRZEEVAXL4CIWNJZJINYOHYRGFRUCWSNIMW2LBOVLUC3CPK` |

The status-admin was fetched again by its address on 24 Dec 2026 and matched. The other four were fetched again by hash on 21 Dec 2026 and matched. The factory and backstop addresses returned the same code. To repeat it:

```sh
sha256sum vendor/*/*.wasm
stellar contract fetch --wasm-hash <sha256> --rpc-url https://mainnet.sorobanrpc.com \
  --network-passphrase "Public Global Stellar Network ; September 2015" -o check.wasm
```

The contracts are built against `blend-v2/pool.wasm` and `pool-status-admin/pool_status_admin.wasm`, and the contract tests run on both.
