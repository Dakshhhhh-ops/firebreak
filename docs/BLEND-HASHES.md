# Blend's own code, byte for byte

Blend v2 pool code: the same wasm hash as Blend's published code.

Blend publishes the hash of each contract's code in [blend-utils `testnet.contracts.json`](https://github.com/blend-capital/blend-utils/blob/3e719416a3c8c3ada8cc1e82ac088953c087205d/testnet.contracts.json). `node scripts/blend-hashes.ts` reads, from the test network's RPC, the hash of the code each Blend contract in our records runs, and compares it with Blend's. It exits 1 if one differs. Our copies of the files are hashed too.

| Contract | Blend's published hash | Our file | Blend's own on testnet |
|---|---|---|---|
| Pool (`lendingPoolV2`) | `a41fc53d6753b6c04eb15b021c55052366a4c8e0e21bc72700f461264ec1350e` | `vendor/blend-v2/pool.wasm` | [`CCEBVDYM…`](https://stellar.expert/explorer/testnet/contract/CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF) |
| Pool factory (`poolFactoryV2`) | `31328050548831f63d2b72e37bcfd0bb7371b7907135755dbe09ed434d755ca9` | `vendor/blend-v2/pool_factory.wasm` | [`CDV6RX4C…`](https://stellar.expert/explorer/testnet/contract/CDV6RX4CGPCOKGTBFS52V3LMWQGZN3LCQTXF5RVPOOCG4XVMHXQ4NTF6) |
| Backstop (`backstopV2`) | `c1f4502a757e25c611f5a159bc1ab0eef64085adac6c68123dca66e87faffbc2` | `vendor/blend-v2/backstop.wasm` | [`CBDVWXT4…`](https://stellar.expert/explorer/testnet/contract/CBDVWXT433PRVTUNM56C3JREF3HIZHRBA64NB2C3B2UNCKIS65ZYCLZA) |
| Emitter | `438a5528cff17ede6fe515f095c43c5f15727af17d006971485e52462e7e7b89` | `deployments/wasm/emitter.wasm` | [`CC3WJVJI…`](https://stellar.expert/explorer/testnet/contract/CC3WJVJINN4E3LPMNTWKK7LQZLYDQMZHZA7EZGXATPHHBPKNZRIO3KZ6) |
| Exchange pool (`comet`) | `8abc28913035c07411ed5d134e6bfeab4723d97ddd4d1a22a0605d35c94d1a36` | `deployments/wasm/comet.wasm` | [`CA5UTUUP…`](https://stellar.expert/explorer/testnet/contract/CA5UTUUPHYL5K22UBRUVC37EARZUGYOSGK3IKIXG2JLCC5ZZLI4BDWDM) |

On 31 Dec 2026 every row of the script's table said `same`: our files, Blend's own contracts, and every pool, factory and backstop in `deployments/*.json`. Left out: `testnet-switch-blnt.json`, whose pool runs BLNT's v3 code, and entries under `copies`, which are mainnet addresses.

## A pool from Blend's own factory, with lock v3

Most of our test pools come from our own copy of Blend's factory, because we need to pay its backstop. `node scripts/blend-factory.ts` makes one with Blend's own testnet factory instead, and puts lock v3 (`5b65c0b3…`) in front of it with `scripts/install-lock.ts`. The record is `deployments/testnet-blend-factory.json`.

- Blend's factory says `is_pool` for the new pool, and the pool runs `a41fc53d…`.
- Through the lock, an honest deposit is Done and a borrow at our false price is refused (`Abnormal`).
- No honest loan is paid there. Blend lends only in an Active pool, and a pool is Active only when its backstop holds enough BLND and USDC (Blend's `backstop/src/backstop/pool.rs`: BLND⁴ × USDC of at least 10²⁵, in whole tokens). A Friendbot wallet can't get those on testnet, so the pool stays On Ice and Blend refuses the honest borrow with #1206 (a dry run). The honest loans paid in our other runs are on pools from our copy of the factory, which runs the same code.

The pool's price source and the lock's second source here are our test feeds.
