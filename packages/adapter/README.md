# Adapter: an app borrows from a locked pool with 8 added lines

A pool with [our lock](../../docs/DOOR.md) lends only through the lock, so every app had to change. In Blend's own web app that took [120 lines](../../examples/blend-ui/README.md). With this library (201 lines) it takes 8, and 4 go: [7 in two files](blend-ui/app.patch), one in `package.json`.

```ts
const stellarRpc = new LockServer(network.rpc, network.opts);   // was: new rpc.Server(...)
const operation = await stellarRpc.route(operationForThePool);  // not needed with prepareTransaction
const metadata = await loadPoolMetadata(network, poolId);       // was: PoolMetadata.load(...)
```

- **It finds the lock on the chain:** the pool's admin, if we know its code and it serves this pool. Other calls stay untouched.
- **Before signing,** a refusal becomes an error with the reason. It also stops if the lock asks for more rights than the request needs.
- **The wallet shows the lock's address.**
- **It knows two locks,** by the sha256 of their code: [the deployed one](../../docs/DOOR.md) and the one with [the worst-price rule](../../docs/WORST-PRICE.md). If that rule refuses, the borrower reads what helps: ask for a little less, or bring more collateral.

It talks only to the app's RPC server and holds no key.

**Tried on the test network:** Blend's app [passed all 19 steps](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52263800144) ([log](blend-ui/run.json)): an honest loan [paid](https://stellar.expert/explorer/testnet/tx/ba0b08cecc8efc23a93785847fdf9cb9d437ca0aebb8bf13c42cba75a87f0edd), one at a false price refused before signing. So did [a script](example.ts), after one stop: we had expected a minimum with 7 decimals, and it has 14. Hostile locks, and the lock with the worst-price rule, we tried only in [tests](test/adapter.test.ts), not in Blend's app.

## Test

```sh
cd packages/adapter && npm ci
npm test    # the types, then test/*.test.ts offline: recorded test network answers, and made-up hostile pools and locks
```

`src/index.ts` is the whole library. It uses nothing from the other packages here, only Blend's toolkit and the Stellar SDK, which a Blend app already has. The two lock code hashes in it are those of the deployed locks, listed in [the lock's README](../../contracts/firebreak-door/README.md). Where it sits among the other parts: [docs/CODE-MAP.md](../../docs/CODE-MAP.md). `test/adapter.test.ts` runs it against [`test/testnet.json`](test/testnet.json) and against locks that ask for more rights than a request needs. `test/planted.test.ts` holds the tests for the mistakes that Stryker planted and that no other test noticed ([the run](../../eval/planted-bugs/README.md)). [`example.ts`](example.ts) and [`blend-ui/run.ts`](blend-ui/run.ts) run on the test network itself, so they are not part of `npm test`.

## What it can't do

- Show how much may still leave the pool this hour.
- Find a lock behind [the switch](../../docs/SWITCH.md), or one with other code.
- Agree with the network, where a refused loan counts as a success. The app is told `FAILED`.
- Leave Blend's toolkit alone: our sentences go into its table of error names.
- Help contracts that borrow, or wallets that build loans.

It isn't on npm. We tried no real wallet. Nobody at Blend asked for this or has reviewed it.
