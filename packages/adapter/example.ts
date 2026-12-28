// An app that knows nothing of the lock borrows from a pool that has it. Blend's own toolkit, unchanged. Testnet only, with a new wallet from friendbot.
//   cd packages/adapter && npm ci && node example.ts      about three minutes, needs Node 22.18 or newer and no key
// The one line that is different from any other app: `new LockServer(...)` instead of `new rpc.Server(...)`.
// What counts as a failure is written in each `assert`, and it stops the run. Everybody shares these pools and their two test feeds:
// if it stops, somebody else may have changed the prices in between. Then run it again.
import assert from 'node:assert/strict';
import { ContractErrorType, PoolContractV2, PoolV2, RequestType, parseError, parseResult, type Positions, type Request } from '@blend-capital/blend-sdk';
import { Address, Contract, Keypair, Networks, TransactionBuilder, rpc, xdr } from '@stellar/stellar-sdk';
import record from '../../deployments/testnet-door.json' with { type: 'json' };
import { LockServer, loadPoolMetadata } from './src/index.ts';

const { open_pool, door_pool, door, token_usdc: usdc, collateral, feed_a, feed_b, flash_receiver } = record.contracts;
const network = { rpc: 'https://soroban-testnet.stellar.org', passphrase: Networks.TESTNET };
const server = new LockServer(network.rpc);

// ---------------------------------------------------------------- the app: nothing here knows about the lock
const wallet = Keypair.random(), user = wallet.publicKey();
/** What the wallet was asked to sign: the contract that is called. */
const signed: string[] = [];
let whileTheWalletIsOpen = async () => {};
async function send(operation: string): Promise<{ hash: string; positions: Positions }> {
  const tx = new TransactionBuilder(await server.getAccount(user), { fee: '1000000', networkPassphrase: network.passphrase }).addOperation(xdr.Operation.fromXDR(operation, 'base64')).setTimeout(120).build();
  const ready = await server.prepareTransaction(tx);
  await whileTheWalletIsOpen();
  signed.push(calledIn(ready.toXDR()));
  ready.sign(wallet);
  const { hash } = await server.sendTransaction(ready);
  const done = await server.pollTransaction(hash, { attempts: 60 });
  if (done.status !== 'SUCCESS') throw new Error(`${ContractErrorType[parseError(done as rpc.Api.GetFailedTransactionResponse).type]} ${link(hash)}`);
  while ((await server.getLatestLedger()).sequence <= done.ledger) await sleep(1_000); // a node that is a ledger behind would answer the next call from the old state
  return { hash, positions: parseResult(done, PoolContractV2.parsers.submit)! };
}
const submit = (pool: string, ...requests: Request[]) => send(new PoolContractV2(pool).submit({ from: user, spender: user, to: user, requests }));

// ---------------------------------------------------------------- around it
const borrow = (tokens: number): Request => ({ request_type: RequestType.Borrow, address: usdc.id, amount: BigInt(tokens * 1e7) });
const pledge: Request = { request_type: RequestType.SupplyCollateral, address: collateral.id, amount: BigInt(record.collateral) };
const calledIn = (envelope: string) => {
  const [operation] = TransactionBuilder.fromXDR(envelope, network.passphrase).operations;
  assert(operation.type === 'invokeHostFunction' && operation.func.type === 'hostFunctionTypeInvokeContract', 'one contract call');
  return Address.fromScAddress(operation.func.invokeContract.contractAddress).toString();
};
const link = (hash: string) => `https://stellar.expert/explorer/testnet/tx/${hash}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// The prices, set by a second wallet. Our two test feeds let anybody write them. `bad` makes the newest price of XLM 106.74 instead of 1.057.
const setter = Keypair.random(), plain = new rpc.Server(network.rpc);
async function stage(feed: string, bad: boolean) {
  const call = new Contract(feed).call('stage', xdr.ScVal.scvBool(bad));
  const tx = await plain.prepareTransaction(new TransactionBuilder(await plain.getAccount(setter.publicKey()), { fee: '1000000', networkPassphrase: network.passphrase }).addOperation(call).setTimeout(120).build());
  tx.sign(setter);
  const done = await plain.pollTransaction((await plain.sendTransaction(tx)).hash, { attempts: 60 });
  assert(done.status === 'SUCCESS', 'the test feed takes the price');
  while ((await plain.getLatestLedger()).sequence <= done.ledger) await sleep(1_000);
}
async function prices(bad: boolean) {
  if (!bad) await stage(feed_b.id, false); // the second source, kept fresh
  await stage(feed_a.id, bad);
  console.log(bad ? '\none false price, 106.74 for XLM instead of 1.057' : '\nnormal prices');
}
/** What the pool itself says about the user, to compare with the answer that the app got. */
const atPool = async (pool: string) => (await (await PoolV2.load(network, pool)).loadUser(user)).positions;
async function goesThrough(what: string, pool: string, callee: string, request: Promise<{ hash: string; positions: Positions }>) {
  const { hash, positions } = await request;
  assert.equal(signed.at(-1), callee, 'the wallet was shown the address that is called');
  assert.deepEqual(positions, await atPool(pool), "Blend's own parser reads the user's new positions from the answer");
  console.log(`  ${what}\n    ${link(hash)}`);
}
const REFUSED = 'Refused by the lock on this pool. No money has moved. XLM: its price has just jumped, or its two price sources disagree. Try again later.';

// One dropped connection should not end the run. This also covers the requests that the toolkits make by themselves.
const fetchOnce = globalThis.fetch;
globalThis.fetch = async (...request) => {
  for (let i = 1; ; i++) try { return await fetchOnce(...request); } catch (e) { if (i === 6) throw e; await sleep(1_000 * i); }
};

await Promise.all([server.fundAddress(user), server.fundAddress(setter.publicKey())]);
console.log(`a new wallet from friendbot: ${user}`);
try {
  await prices(false);
  assert.equal((await loadPoolMetadata(network, open_pool.id)).minCollateral, 10n ** 14n, 'without a lock: the minimum of the pool, one dollar with 14 decimals');
  assert.equal((await loadPoolMetadata(network, door_pool.id)).minCollateral, 10n ** 14n, "with a lock: the owner's own minimum, one dollar");
  await goesThrough('pool without the lock: collateral, and a loan of 10 sUSDC, paid', open_pool.id, open_pool.id, submit(open_pool.id, pledge, borrow(10)));
  await goesThrough('pool with the lock: the same, paid', door_pool.id, door.id, submit(door_pool.id, pledge, borrow(10)));
  const flash_loan = { contract: flash_receiver.id, asset: usdc.id, amount: 10_0000000n };
  await goesThrough('pool with the lock: a flash loan of 10 sUSDC that stays as debt, paid', door_pool.id, door.id, send(new PoolContractV2(door_pool.id).flashLoan({ from: user, flash_loan, requests: [] })));

  await prices(true);
  await goesThrough('pool without the lock: a loan of 1,000 sUSDC on the same collateral, PAID', open_pool.id, open_pool.id, submit(open_pool.id, borrow(1_000)));
  const [asked, owed] = [signed.length, await atPool(door_pool.id)];
  await assert.rejects(submit(door_pool.id, borrow(1_000)), (e: Error) => e.message.startsWith(REFUSED), 'the app gets the reason as an error');
  assert.equal(signed.length, asked, 'the wallet was not opened');
  console.log(`  pool with the lock: the same, stopped before signing\n    ${REFUSED}`);

  await prices(false);
  whileTheWalletIsOpen = () => prices(true);
  await assert.rejects(submit(door_pool.id, borrow(10)), (e: Error) => {
    console.log(`  pool with the lock: a loan of 10 sUSDC, the price turned false while the wallet was open\n    ${e.message}`);
    return e.message.startsWith(REFUSED);
  }, 'the app does not call this a success');
  assert.equal(signed.length, asked + 1, 'this one was signed');
  assert.deepEqual(await atPool(door_pool.id), owed, 'and nothing was lent');
  console.log('\nevery check passed');
} finally {
  whileTheWalletIsOpen = async () => {};
  await prices(false);
}
