// The adapter against real answers of the test network (testnet.json), and against pools, locks and answers that somebody made up to rob the user.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { ContractErrorType, PoolContractV2, RequestType, parseError, parseResult } from '@blend-capital/blend-sdk';
import { Account, Address, Contract, Networks, Transaction, TransactionBuilder, nativeToScVal, rpc, xdr } from '@stellar/stellar-sdk';
import record from '../../../deployments/testnet-door.json' with { type: 'json' };
import { LockServer, loadPoolMetadata } from '../src/index.ts';
import recorded from './testnet.json' with { type: 'json' };

const { door_pool, open_pool, door, token_usdc, collateral } = record.contracts;
const { user, simulated, sent } = recorded;
const [pool, lock, plain] = [door_pool.id, door.id, open_pool.id];
const HOSTILE = Address.contract(new Uint8Array(32).fill(7)).toString();
const REASON = `Refused by the lock on this pool. No money has moved. XLM: its price has just jumped, or its two price sources disagree. Try again later.`;

// ---------------------------------------------------------------- a stand-in for the RPC server
const footprint = (id: string) => new Contract(id).getFootprint().toXdr('base64');
let ledger: Record<string, string>, simulation: object, transaction: object, asked: { method: string; params: any }[];
beforeEach(() => {
  ledger = Object.fromEntries(Object.entries({ [pool]: recorded.entries.pool, [lock]: recorded.entries.lock, [plain]: recorded.entries.open_pool, [collateral.id]: recorded.entries.xlm }).map(([id, entry]) => [footprint(id), entry]));
  [simulation, transaction, asked] = [simulated.done, sent.paid, []];
});
globalThis.fetch = async (_url, init) => {
  const { id, method, params } = JSON.parse(String(init!.body));
  asked.push({ method, params });
  const entries = () => (params.keys as string[]).filter((key) => ledger[key]).map((key) => ({ key, xdr: ledger[key], lastModifiedLedgerSeq: 1 }));
  const result = method === 'getLedgerEntries' ? { entries: entries(), latestLedger: 1 } : method === 'simulateTransaction' ? simulation : method === 'getTransaction' ? transaction : assert.fail(`the adapter asked for ${method}`);
  return new Response(JSON.stringify({ jsonrpc: '2.0', id, result }), { headers: { 'content-type': 'application/json' } });
};
const network = { rpc: 'https://rpc.example', passphrase: Networks.TESTNET };
const server = new LockServer(network.rpc);

// ---------------------------------------------------------------- what an app does
const requests = [{ request_type: RequestType.Borrow, address: token_usdc.id, amount: 1_0000000n }];
const submit = (to: string) => xdr.Operation.fromXdr(new PoolContractV2(to).submit({ from: user, spender: user, to: user, requests }), 'base64');
const flash = (to: string) => xdr.Operation.fromXdr(new PoolContractV2(to).flashLoan({ from: user, flash_loan: { contract: HOSTILE, asset: token_usdc.id, amount: 1n }, requests }), 'base64');
const build = (operation: xdr.Operation) => new TransactionBuilder(new Account(user, '1'), { fee: '2000', networkPassphrase: network.passphrase }).addOperation(operation).setTimeout(0).build();
const xdrOf = (o: { toXdr(format: 'base64'): string }) => o.toXdr('base64');
const simulate = async () => server.simulateTransaction(build(await server.route(submit(pool))));
/** What Blend's web app writes below a form. */
const shown = (answer: Parameters<typeof parseError>[0]) => ContractErrorType[parseError(answer).type];
async function untouched(operation: xdr.Operation, why: string) {
  assert.equal(await server.route(operation), operation, why);
}

// ---------------------------------------------------------------- where a request goes
test('submit and flash_loan at a locked pool go to its lock, with the same arguments', async () => {
  for (const make of [submit, flash]) assert.equal(xdrOf(await server.route(make(pool))), xdrOf(make(lock)));
});
test('everything else passes through as it was', async () => {
  await untouched(submit(plain), 'a pool without a lock');
  await untouched(flash(plain), 'a pool without a lock');
  await untouched(submit(lock), 'a call that goes to the lock already');
  await untouched(submit(HOSTILE), 'a contract that is not there');
  asked = [];
  await untouched(new Contract(pool).call('submit_with_allowance', ...['a', 'b'].map((v) => nativeToScVal(v))), 'the lock has no such function');
  await untouched(new Contract(pool).call('claim'), 'another function of the pool');
  await untouched(new Contract(token_usdc.id).call('transfer'), 'a token');
  assert.deepEqual(asked, [], 'and costs no request');
});
test('an operation that already carries signed rights is not changed', async () => {
  const auth = simulated.done.results[0].auth.map((entry) => xdr.SorobanAuthorizationEntry.fromXdr(entry, 'base64'));
  const { hostFunction } = xdr.expectUnionVariant(submit(pool).body, 'invokeHostFunction').invokeHostFunctionOp;
  await untouched(new xdr.Operation({ sourceAccount: null, body: xdr.OperationBody.invokeHostFunction(new xdr.InvokeHostFunctionOp({ hostFunction, auth })) }), 'signed for the pool');
});
test('the operation keeps its own source account', async () => {
  const { body } = submit(pool), sourceAccount = new Address(user).toScAddress();
  assert(sourceAccount.type === 'scAddressTypeAccount');
  const muxed = xdr.Operation.fromXdr(xdrOf(new xdr.Operation({ sourceAccount: xdr.MuxedAccount.fromXdr(sourceAccount.accountId.toXdr()), body })), 'base64');
  assert.equal(xdrOf((await server.route(muxed)).sourceAccount!), xdrOf(muxed.sourceAccount!));
});

// ---------------------------------------------------------------- an admin that only claims to be a lock
/** The real lock's entry, with other code or other values in it. */
function lockWith(change: { code?: string; Pool?: xdr.ScVal; Installed?: xdr.ScVal; Engine?: xdr.ScVal }): string {
  const { contractData: d } = xdr.expectUnionVariant(xdr.LedgerEntryData.fromXdr(recorded.entries.lock, 'base64'), 'contractData');
  const { executable, storage } = xdr.expectUnionVariant(d.val, 'scvContractInstance').instance;
  const instance = new xdr.ScContractInstance({
    executable: change.code ? xdr.ContractExecutable.contractExecutableWasm(xdr.Hash.fromXdr(change.code, 'hex')) : executable,
    storage: storage!.map(({ key, val }) => {
      const name = key.type === 'scvVec' && key.vec!.length === 1 ? String(xdr.expectUnionVariant(key.vec![0], 'scvSymbol').sym) : '';
      return new xdr.ScMapEntry({ key, val: change[name as 'Pool'] ?? val });
    }),
  });
  return xdrOf(xdr.LedgerEntryData.contractData(new xdr.ContractDataEntry({ ext: d.ext, contract: d.contract, key: d.key, durability: d.durability, val: xdr.ScVal.scvContractInstance(instance) })));
}
test('a contract with other code gets no signature, even if it says all the right things', async () => {
  ledger[footprint(lock)] = lockWith({});
  assert.equal(xdrOf(await server.route(submit(pool))), xdrOf(submit(lock)), 'the entry built by this test is a lock');
  ledger[footprint(lock)] = lockWith({ code: '00'.repeat(32) });
  await untouched(submit(pool), 'other code');
  ledger[footprint(lock)] = recorded.entries.xlm;
  await untouched(submit(pool), "one of Stellar's own token contracts");
  delete ledger[footprint(lock)];
  await untouched(submit(pool), 'no such contract');
});
test('a real lock gets no request if it is for another pool, or not in charge', async () => {
  ledger[footprint(lock)] = lockWith({ Pool: new Address(HOSTILE).toScVal() });
  await untouched(submit(pool), 'it would pass the request on to somebody else');
  ledger[footprint(lock)] = lockWith({ Installed: xdr.ScVal.scvBool(false) });
  await untouched(submit(pool), 'its owner took it off');
});

/** The real answer to an honest loan, with other rights on the list that the user would sign. */
function asksFor(change: (root: xdr.SorobanAuthorizedInvocation) => xdr.SorobanAuthorizedInvocation[]) {
  const [{ auth, ...result }] = simulated.done.results;
  const { credentials, rootInvocation } = xdr.SorobanAuthorizationEntry.fromXdr(auth[0], 'base64');
  const entries = change(rootInvocation).map((root) => xdrOf(new xdr.SorobanAuthorizationEntry({ credentials, rootInvocation: root })));
  return { ...simulated.done, results: [{ ...result, auth: entries }] };
}
const invocation = (contract: string, name: string, args: xdr.ScVal[], subInvocations: xdr.SorobanAuthorizedInvocation[] = []) =>
  new xdr.SorobanAuthorizedInvocation({ function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(new xdr.InvokeContractArgs({ contractAddress: new Address(contract).toScAddress(), functionName: xdr.expectUnionVariant(xdr.ScVal.scvSymbol(name), 'scvSymbol').sym, args })), subInvocations });
test('a real lock whose owner chose a thieving price judge: stopped before signing', async () => {
  const theft = invocation(collateral.id, 'transfer', [new Address(user).toScVal(), new Address(HOSTILE).toScVal(), nativeToScVal(10n ** 10n, { type: 'i128' })]);
  const { subInvocations: honest, function: f } = xdr.SorobanAuthorizationEntry.fromXdr(simulated.done.results[0].auth[0], 'base64').rootInvocation;
  const args = xdr.expectUnionVariant(f, 'sorobanAuthorizedFunctionTypeContractFn').contractFn.args;
  const root = (sub: xdr.SorobanAuthorizedInvocation[]) => new xdr.SorobanAuthorizedInvocation({ function: f, subInvocations: sub });
  const tricks: Record<string, ReturnType<typeof asksFor>> = {
    'a transfer beside the loan': asksFor(() => [root([...honest, theft])]),
    'a transfer in place of the loan': asksFor(() => [root([theft])]),
    'a transfer on a list of its own': asksFor((r) => [r, theft]),
    'the same request twice': asksFor(() => [root([...honest, ...honest])]),
    'the request at another pool': asksFor(() => [root([invocation(plain, 'submit', args)])]),
    'the request for somebody else': asksFor(() => [root([invocation(pool, 'submit', [args[0], args[1], new Address(HOSTILE).toScVal(), args[3]])])]),
  };
  ledger[footprint(lock)] = lockWith({ Engine: new Address(HOSTILE).toScVal() });
  for (const [name, answer] of Object.entries(tricks)) {
    simulation = answer;
    const sim = await simulate();
    assert(rpc.Api.isSimulationError(sim), name);
    assert.match(shown(sim), /^Stopped before signing/, name);
    assert.throws(() => rpc.assembleTransaction(build(submit(lock)), sim), /Stopped before signing/, name);
    await assert.rejects(server.prepareTransaction(build(submit(pool))), /Stopped before signing/, name);
  }
  simulation = asksFor((r) => [r]);
  assert(rpc.Api.isSimulationSuccess(await simulate()), 'the honest list, built the same way, passes');
});

// ---------------------------------------------------------------- the answers
test("Done becomes the user's new positions, for Blend's own parser", async () => {
  const sim = await simulate();
  assert(rpc.Api.isSimulationSuccess(sim));
  const debt = (answer: Parameters<typeof parseResult>[0]) => [...parseResult(answer, PoolContractV2.parsers.submit)!.liabilities.values()];
  const [after] = debt(sim);
  const done = await server.getTransaction(sent.paid.txHash);
  assert.equal(done.status, 'SUCCESS');
  const [before] = debt(done as rpc.Api.GetSuccessfulTransactionResponse);
  assert(before > 0n && after > before, 'the loan is in the answer after the transaction, and the next one in the simulation');
});
test('a request that changes nothing answers with the positions on the ledger, or with none', async () => {
  simulation = { ...simulated.done, stateChanges: [] };
  const read = async () => parseResult((await simulate()) as rpc.Api.SimulateTransactionSuccessResponse, PoolContractV2.parsers.submit)!;
  assert.equal((await read()).collateral.size, 0);
  const entry = xdr.LedgerEntryData.fromXdr(recorded.entries.positions, 'base64');
  const { contract, key, durability } = xdr.expectUnionVariant(entry, 'contractData').contractData;
  ledger[xdrOf(xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract, key, durability })))] = recorded.entries.positions;
  assert.equal((await read()).collateral.size, 1);
});
const refusal = () => ({ ...simulated.done, stateChanges: [], results: [{ auth: simulated.done.results[0].auth, xdr: xdrOf(xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Refused'), new Address(collateral.id).toScVal(), xdr.ScVal.scvU32(2)])) }] });
test('Refused becomes an error with the reason, before the user signs', async () => {
  simulation = refusal();
  const sim = await simulate();
  assert(rpc.Api.isSimulationError(sim) && !rpc.Api.isSimulationSuccess(sim));
  assert.equal(shown(sim), REASON);
  assert.throws(() => rpc.assembleTransaction(build(submit(lock)), sim), new Error(`simulation incorrect: "${REASON}"`));
  await assert.rejects(server.prepareTransaction(build(submit(pool))), (e: Error) => e.message.startsWith(REASON));
});
test('Refused after the user signed is a failure, although the network calls it a success', async () => {
  await server.route(submit(pool));
  transaction = sent.refused;
  for (const done of [await server.getTransaction(sent.refused.txHash), await server.pollTransaction(sent.refused.txHash)]) {
    assert.equal(done.status, 'FAILED');
    assert.equal(shown(done as rpc.Api.GetFailedTransactionResponse), REASON);
    assert.equal(done.txHash, sent.refused.txHash);
  }
});
test("the lock's own errors get their own words, the pool's keep Blend's", async () => {
  simulation = simulated.ceiling;
  assert.equal(shown((await simulate()) as rpc.Api.SimulateTransactionErrorResponse), 'This is more of one asset than may leave the pool within an hour. Try less, or try again later.');
  simulation = simulated.unhealthy;
  assert.equal(shown((await simulate()) as rpc.Api.SimulateTransactionErrorResponse), 'InvalidHf');
});
test('error 8 is explained only for the lock with the worst-price rule, and never for an amount below zero', async () => {
  const [OLD, NEW, UNKNOWN] = ['4da09276caaa09cb7599554218168c3f63124e42116e318f81f9c4a0534442c1', '3e0ff529015fca53573815474d3d32b165a6ea1f4dc243ae728419adb7429926', 'ca'.repeat(32)];
  const [request] = requests, below = { ...request, amount: -1n }, none = { ...request, request_type: RequestType.DeleteLiquidationAuction, amount: 0n };
  const loan = (amount: bigint, list = requests) => (to: string) => xdr.Operation.fromXdr(new PoolContractV2(to).flashLoan({ from: user, flash_loan: { contract: HOSTILE, asset: token_usdc.id, amount }, requests: list }), 'base64');
  const ask = (list: typeof requests) => (to: string) => xdr.Operation.fromXdr(new PoolContractV2(to).submit({ from: user, spender: user, to: user, requests: list }), 'base64');
  const COVER = /^At the worst of the recent prices, .* Ask for a little less, or bring more collateral\.$/, BLEND = /^NegativeAmountError$/;
  simulation = { error: 'HostError: Error(Contract, #8)', latestLedger: 1 };
  for (const [name, code, make, says] of [
    ['old lock', OLD, submit, BLEND], ['old lock, flash loan', OLD, loan(1n), BLEND],
    ['new lock', NEW, submit, COVER], ['new lock, flash loan', NEW, loan(1n), COVER], ['new lock, zero is not below zero', NEW, ask([none, request]), COVER],
    ['new lock, below zero', NEW, ask([request, below]), BLEND], ['new lock, flash loan below zero', NEW, loan(-1n), BLEND], ['new lock, below zero beside a flash loan', NEW, loan(1n, [below]), BLEND],
  ] as const) {
    ledger[footprint(lock)] = lockWith({ code });
    const routed = await server.route(make(pool));
    assert.equal(xdrOf(routed), xdrOf(make(lock)), `${name}: goes to the lock`);
    assert.match(shown((await server.simulateTransaction(build(routed))) as rpc.Api.SimulateTransactionErrorResponse), says, name);
  }
  // Its 8 can mean anything. The build `candidate` of our own door, which is not deployed, has one more meaning for it: UnsafeExit.
  ledger[footprint(lock)] = lockWith({ code: UNKNOWN });
  await untouched(submit(pool), 'a lock we do not know');
  for (const to of [pool, HOSTILE]) assert.deepEqual(await server.simulateTransaction(build(submit(to))), await new rpc.Server(network.rpc).simulateTransaction(build(submit(to))), 'its answer stays as it was');
});
test('two different sentences on the screen at once stay apart', async () => {
  simulation = refusal();
  const first = await simulate();
  simulation = simulated.ceiling;
  const second = await simulate();
  assert.notEqual(shown(first as rpc.Api.SimulateTransactionErrorResponse), shown(second as rpc.Api.SimulateTransactionErrorResponse));
});
test('at a pool without a lock, every answer is the one of the original server', async () => {
  const original = new rpc.Server(network.rpc);
  for (simulation of [simulated.done, simulated.ceiling, simulated.unhealthy, refusal()]) {
    const tx = build(await server.route(submit(plain)));
    assert.deepEqual(await server.simulateTransaction(tx), await original.simulateTransaction(tx));
  }
});
test('prepareTransaction sends the request to the lock and keeps the rest of the transaction', async () => {
  const tx = build(submit(pool)), ready = await server.prepareTransaction(tx);
  assert(ready instanceof Transaction);
  const [operation] = ready.operations;
  assert(operation.type === 'invokeHostFunction' && operation.func.type === 'hostFunctionTypeInvokeContract');
  assert.equal(Address.fromScAddress(operation.func.invokeContract.contractAddress).toString(), lock, "the wallet shows the lock's address");
  assert.deepEqual([ready.source, ready.sequence, ready.timeBounds], [tx.source, tx.sequence, tx.timeBounds]);
  assert.equal(Number(ready.fee), 2000 + Number(simulated.done.minResourceFee));
});
test("the owner's own minimum collateral takes the place of the one out of reach", async () => {
  const list = xdrOf(xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: new Address(pool).toScAddress(), key: xdr.ScVal.scvSymbol('ResList'), durability: xdr.ContractDataDurability.persistent })));
  const { contract, key, durability } = xdr.expectUnionVariant(xdr.LedgerKey.fromXdr(list, 'base64'), 'contractData').contractData;
  const ext = xdr.expectUnionVariant(xdr.LedgerEntryData.fromXdr(recorded.entries.pool, 'base64'), 'contractData').contractData.ext;
  ledger[list] = xdrOf(xdr.LedgerEntryData.contractData(new xdr.ContractDataEntry({ ext, contract, key, durability, val: xdr.ScVal.scvVec([]) })));
  assert.equal((await loadPoolMetadata(network, pool)).minCollateral, 10n ** 14n);
  ledger[footprint(lock)] = lockWith({ code: '00'.repeat(32) });
  assert((await loadPoolMetadata(network, pool)).minCollateral > 10n ** 30n, 'the word of an unknown contract does not count');
});
