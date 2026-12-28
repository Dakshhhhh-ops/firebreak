// Tests for the mistakes that Stryker planted and that no other test noticed: eval/planted-bugs/README.md
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { ContractErrorType, PoolContractV2, RequestType, parseError, parseResult } from '@blend-capital/blend-sdk';
import { Account, Address, Asset, Contract, Networks, Operation, TransactionBuilder, rpc, xdr } from '@stellar/stellar-sdk';
import record from '../../../deployments/testnet-door.json' with { type: 'json' };
import { LockServer } from '../src/index.ts';
import recorded from './testnet.json' with { type: 'json' };

const { door_pool, open_pool, door, token_usdc, collateral } = record.contracts;
const { user, simulated, sent, entries } = recorded;
const [pool, lock, plain] = [door_pool.id, door.id, open_pool.id];
const HOSTILE = Address.contract(new Uint8Array(32).fill(7)).toString();
const URL = 'https://rpc.example';
const [server, original] = [new LockServer(URL), new rpc.Server(URL)];

// ---------------------------------------------------------------- a stand-in for the RPC server
const footprint = (id: string) => new Contract(id).getFootprint().toXdr('base64');
let ledger: Record<string, string>, simulation: object, transaction: object, simulatedTx: string[];
beforeEach(async () => {
  ledger = { [footprint(pool)]: entries.pool, [footprint(lock)]: entries.lock, [footprint(plain)]: entries.open_pool, [footprint(collateral.id)]: entries.xlm };
  [simulation, transaction, simulatedTx] = [simulated.done, sent.paid, []];
  await server.route(submit(pool)); // the adapter knows the lock from here on
});
globalThis.fetch = async (_url, init) => {
  const { id, method, params } = JSON.parse(String(init!.body));
  if (method === 'simulateTransaction') simulatedTx.push(params.transaction);
  const found = () => (params.keys as string[]).filter((key) => ledger[key]).map((key) => ({ key, xdr: ledger[key], lastModifiedLedgerSeq: 1 }));
  const result = method === 'getLedgerEntries' ? { entries: found(), latestLedger: 1 } : method === 'simulateTransaction' ? simulation : method === 'getTransaction' ? transaction : assert.fail(`the adapter asked for ${method}`);
  return new Response(JSON.stringify({ jsonrpc: '2.0', id, result }), { headers: { 'content-type': 'application/json' } });
};

const requests = [{ request_type: RequestType.Borrow, address: token_usdc.id, amount: 1_0000000n }];
const submit = (to: string) => xdr.Operation.fromXdr(new PoolContractV2(to).submit({ from: user, spender: user, to: user, requests }), 'base64');
const build = (...operations: xdr.Operation[]) => {
  const b = new TransactionBuilder(new Account(user, '1'), { fee: '2000', networkPassphrase: Networks.TESTNET });
  for (const o of operations) b.addOperation(o);
  return b.setTimeout(0).build();
};
const simulate = async () => server.simulateTransaction(build(submit(lock)));
const shown = (answer: object) => ContractErrorType[parseError(answer as rpc.Api.SimulateTransactionErrorResponse).type];
const refused = (why: number, asset = collateral.id) => ({ ...simulated.done, stateChanges: [], results: [{ auth: simulated.done.results[0].auth, xdr: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Refused'), new Address(asset).toScVal(), xdr.ScVal.scvU32(why)]).toXdr('base64') }] });

// ---------------------------------------------------------------- what the user reads
test('each reason of the lock has its own sentence, and a new one its number', async () => {
  const sentences: Record<number, string> = {
    1: 'the owner of this pool has set no price rule for it.',
    2: 'its price has just jumped, or its two price sources disagree. Try again later.',
    3: 'its price is missing or too old. Try again in a few minutes.',
    4: 'its second price source did not answer in time. Try again in a few minutes.',
    5: 'the pool still uses another price than the one that was checked. Try again in a few minutes.',
    6: 'the contract that checks prices failed. Try again later.',
    9: 'reason 9.',
  };
  for (const [why, sentence] of Object.entries(sentences)) {
    simulation = refused(Number(why));
    assert.equal(shown(await simulate()), `Refused by the lock on this pool. No money has moved. XLM: ${sentence}`);
  }
  simulation = refused(2, HOSTILE);
  assert.match(shown(await simulate()), new RegExp(` ${HOSTILE}: its price has just jumped`), 'a token without a name keeps its address');
});
test("each of the lock's errors has its own sentence, and an error from deeper down is not one of them", async () => {
  const sentences: Record<number, string> = {
    1: 'The lock on this pool was taken off a moment ago. Try again.',
    2: 'This is more of one asset than may leave the pool within an hour. Try less, or try again later.',
    3: 'Taking over a debt and borrowing or withdrawing need two separate transactions at this pool.',
    6: 'The pool failed and gave no reason.',
    7: 'This would leave you with an asset whose price was not checked. Try again.',
  };
  const { error, ...rest } = simulated.ceiling;
  for (const [n, sentence] of Object.entries(sentences)) {
    simulation = { ...rest, error: error.replace(/#\d+/, `#${n}`) };
    assert.equal(shown(await simulate()), sentence);
  }
  for (const other of ['HostError: Error(Contract, #12)', 'HostError: Error(Contract, #4)', 'failed inside: HostError: Error(Contract, #2)', 'out of memory']) {
    simulation = { ...rest, error: other };
    assert.equal(((await simulate()) as rpc.Api.SimulateTransactionErrorResponse).error, other);
  }
});

// ---------------------------------------------------------------- what the user signs
test('the list of rights may be shorter than usual, but never of another kind', async () => {
  const [{ auth, ...result }] = simulated.done.results;
  const { credentials, rootInvocation } = xdr.SorobanAuthorizationEntry.fromXdr(auth[0], 'base64');
  const asks = (root: xdr.SorobanAuthorizedInvocation) => ({ ...simulated.done, results: [{ ...result, auth: [new xdr.SorobanAuthorizationEntry({ credentials, rootInvocation: root }).toXdr('base64')] }] });
  simulation = asks(new xdr.SorobanAuthorizedInvocation({ function: rootInvocation.function, subInvocations: [] }));
  assert(rpc.Api.isSimulationSuccess(await simulate()), 'only the call to the lock');
  const deploy = new xdr.CreateContractArgs({
    contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(new xdr.ContractIdPreimageFromAddress({ address: new Address(user).toScAddress(), salt: new Uint8Array(32) })),
    executable: xdr.ContractExecutable.contractExecutableStellarAsset(),
  });
  simulation = asks(new xdr.SorobanAuthorizedInvocation({ function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeCreateContractHostFn(deploy), subInvocations: [] }));
  assert.match(shown(await simulate()), /^Stopped before signing/, 'a new contract in the user\'s name');
});
test('operations that are no call of a pool pass through, and so does a transaction with several of them', async () => {
  const payment = Operation.payment({ destination: user, asset: Asset.native(), amount: '1' });
  const upload = Operation.uploadContractWasm({ wasm: new Uint8Array(4) });
  for (const operation of [payment, upload]) assert.equal(await server.route(operation), operation);
  for (const tx of [build(submit(pool), payment), build(submit(plain))]) {
    simulatedTx = [];
    await server.prepareTransaction(tx).catch(() => {});
    assert.deepEqual(simulatedTx, [tx.toXdr()], 'asked about exactly this transaction');
  }
  const bumped = TransactionBuilder.buildFeeBumpTransaction(user, '9000', build(submit(pool)), Networks.TESTNET);
  const outcome = async (s: rpc.Server) => { simulatedTx = []; const r = await s.prepareTransaction(bumped).then((t) => t.toXdr(), (e) => String(e)); return [r, simulatedTx]; };
  assert.deepEqual(await outcome(server), await outcome(original));
});
test('a contract that keeps nothing is no lock and has none', async () => {
  const { contractData: d } = xdr.expectUnionVariant(xdr.LedgerEntryData.fromXdr(entries.lock, 'base64'), 'contractData');
  const { executable } = xdr.expectUnionVariant(d.val, 'scvContractInstance').instance;
  const empty = xdr.LedgerEntryData.contractData(new xdr.ContractDataEntry({ ext: d.ext, contract: d.contract, key: d.key, durability: d.durability, val: xdr.ScVal.scvContractInstance(new xdr.ScContractInstance({ executable, storage: null })) }));
  ledger[footprint(pool)] = empty.toXdr('base64');
  const operation = submit(pool);
  assert.equal(await server.route(operation), operation);
});

// ---------------------------------------------------------------- the answers
const debt = (answer: object) => [...parseResult(answer as rpc.Api.GetSuccessfulTransactionResponse, PoolContractV2.parsers.submit)!.liabilities.values()];
test('an answer without a result, without changes, or with something deleted', async () => {
  simulation = { ...simulated.done, results: [] };
  assert.equal(((await simulate()) as rpc.Api.SimulateTransactionSuccessResponse).result, undefined);
  const { stateChanges, ...silent } = simulated.done;
  simulation = silent;
  assert.deepEqual(debt(await simulate()), []);
  const gone = { type: 'deleted', key: footprint(HOSTILE), before: stateChanges.find((c) => c.after)!.after, after: null };
  simulation = { ...simulated.done, stateChanges: [gone, ...stateChanges] };
  assert.equal(debt(await simulate()).length, 1);
});
test('after the transaction: deleted entries, a sponsor who paid the fee, and everything that is not the lock\'s', async () => {
  const before = debt(await server.getTransaction(sent.paid.txHash));
  assert.equal(before.length, 1);

  const meta = xdr.TransactionMeta.fromXdr(sent.paid.resultMetaXdr, 'base64') as any;
  meta.value.operations[0].changes.unshift(xdr.LedgerEntryChange.ledgerEntryRemoved(new Contract(HOSTILE).getFootprint()));
  transaction = { ...sent.paid, resultMetaXdr: meta.toXdr('base64') };
  assert.deepEqual(debt(await server.getTransaction(sent.paid.txHash)), before);

  const inner = TransactionBuilder.fromXDR(sent.paid.envelopeXdr, Networks.TESTNET) as ReturnType<typeof build>;
  const bumped = TransactionBuilder.buildFeeBumpTransaction(user, '90000000', inner, Networks.TESTNET);
  transaction = { ...sent.paid, envelopeXdr: bumped.toXdr() };
  assert.deepEqual(debt(await server.getTransaction(sent.paid.txHash)), before);

  const elsewhere = build(submit(plain)).toXdr();
  for (transaction of [{ ...sent.paid, envelopeXdr: elsewhere }, { ...sent.refused, status: 'FAILED' }, { status: 'NOT_FOUND', latestLedger: 1, latestLedgerCloseTime: '1', oldestLedger: 1, oldestLedgerCloseTime: '1' }]) {
    assert.deepEqual(await server.getTransaction(sent.paid.txHash), await original.getTransaction(sent.paid.txHash));
  }
});
