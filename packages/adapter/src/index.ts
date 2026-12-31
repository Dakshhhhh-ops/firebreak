// Lets an app that is built on Blend's toolkit use pools that have the Firebreak lock (docs/DOOR.md calls it the door).
// It talks to the RPC server that the app already uses, and to nothing else. It holds no key and signs nothing.
import { ContractErrorType, PoolMetadata, Positions, TokenMetadata, type Network } from '@blend-capital/blend-sdk';
import { Address, Contract, Transaction, TransactionBuilder, rpc, scValToNative, xdr } from '@stellar/stellar-sdk';

/** sha256 of the lock with the worst-price rule, docs/WORST-PRICE.md. */
const WITH_RULE = '3e0ff529015fca53573815474d3d32b165a6ea1f4dc243ae728419adb7429926';
/** sha256 of the code of every lock that this version knows. Any contract can be a pool's admin, so nothing else counts as a lock. */
const LOCK_CODE = ['4da09276caaa09cb7599554218168c3f63124e42116e318f81f9c4a0534442c1', WITH_RULE];
/** What the lock takes, with the same arguments as the pool. */
const FUNCTIONS = ['submit', 'flash_loan'];

/** Why a lock refuses, by the number in its answer. Same order as `Why` in contracts/firebreak-door/src/lib.rs. */
const REASONS = [
  '',
  'the owner of this pool has set no price rule for it.',
  'its price has just jumped, or its two price sources disagree. Try again later.',
  'its price is missing or too old. Try again in a few minutes.',
  'its second price source did not answer in time. Try again in a few minutes.',
  'the pool still uses another price than the one that was checked. Try again in a few minutes.',
  'the contract that checks prices failed. Try again later.',
];
/** The lock's own errors, by number. The two that are missing are for its owner. Blend's `parseError` has other names for these numbers. */
const ERRORS: Record<string, string> = {
  1: 'The lock on this pool was taken off a moment ago. Try again.',
  2: 'This is more of one asset than may leave the pool within an hour. Try less, or try again later.',
  3: 'Taking over a debt and borrowing or withdrawing need two separate transactions at this pool.',
  6: 'The pool failed and gave no reason.',
  7: 'This would leave you with an asset whose price was not checked. Try again.',
};
/** Error 8 from the lock with the worst-price rule. The pool also uses 8 for an amount below zero, so `belowZero` tells the two apart. */
const NOT_COVERED = 'At the worst of the recent prices, your collateral would not cover your debt. Ask for a little less, or bring more collateral.';
const TOO_MUCH = 'Stopped before signing: the lock on this pool asks for more rights than your request needs.';

/** Locks that passed the check in `findLock`, each with its pool and its code. A lock can't change either. */
const locks = new Map<string, { pool: string; code: string }>();

/** An `rpc.Server` that knows the lock. For pools without a lock it answers like the original. */
export class LockServer extends rpc.Server {
  /**
   * Sends a pool's `submit` or `flash_loan` to the pool's lock, with the same arguments. Everything else comes back as it was.
   * The user signs what this returns, so the wallet shows the lock's address.
   */
  async route(operation: xdr.Operation): Promise<xdr.Operation> {
    const call = callIn(operation);
    // An operation that already carries signed rights is not ours to change.
    if (!call || xdr.expectUnionVariant(operation.body, 'invokeHostFunction').invokeHostFunctionOp.auth.length) return operation;
    const lock = await findLock(this, Address.fromScAddress(call.contractAddress).toString());
    if (!lock) return operation;
    const { body } = new Contract(lock.id).call(call.functionName.toString(), ...call.args);
    return new xdr.Operation({ sourceAccount: operation.sourceAccount, body });
  }

  /** For apps that let the server prepare the transaction: `route` is included, and a refusal is thrown. */
  override async prepareTransaction(...[tx, ...rest]: Parameters<rpc.Server['prepareTransaction']>): Promise<Transaction> {
    const operations = operationsIn(tx.toEnvelope());
    if (!(tx instanceof Transaction) || operations.length !== 1) return super.prepareTransaction(tx, ...rest);
    const routed = await this.route(operations[0]);
    if (routed === operations[0]) return super.prepareTransaction(tx, ...rest);
    return super.prepareTransaction(TransactionBuilder.cloneFrom(tx).clearOperations().addOperation(routed).build(), ...rest);
  }

  /** The lock's answer in the pool's words: the new positions, or an error with the reason. */
  override async simulateTransaction(...args: Parameters<rpc.Server['simulateTransaction']>): Promise<rpc.Api.SimulateTransactionResponse> {
    const sim = await super.simulateTransaction(...args);
    const call = lockCall(args[0].toEnvelope());
    if (!call) return sim;
    if (rpc.Api.isSimulationError(sim)) {
      const number = /^HostError: Error\(Contract, #(\d+)\)/.exec(sim.error)?.[1] ?? '';
      const own = number === '8' && lockOf(call)!.code === WITH_RULE && !belowZero(call) ? NOT_COVERED : ERRORS[number];
      return own ? simulationError(sim, own) : sim;
    }
    if (!sim.result) return sim;
    if (!asksOnlyForThis(sim.result.auth, call)) return simulationError(sim, TOO_MUCH);
    const reason = await this.#refusal(sim.result.retval);
    if (reason) return simulationError(sim, reason);
    const entries = (sim.stateChanges ?? []).flatMap(({ after }) => after ?? []);
    return { ...sim, result: { ...sim.result, retval: await this.#positions(call, entries) } };
  }

  /**
   * The same after the transaction, also for `pollTransaction`. The network counts a refused request as a success, although nothing
   * was lent. The pool would have failed, so the app gets `FAILED`, with the reason where Blend's `parseError` looks for it.
   */
  override async getTransaction(hash: string): Promise<rpc.Api.GetTransactionResponse> {
    const done = await super.getTransaction(hash);
    if (done.status !== rpc.Api.GetTransactionStatus.SUCCESS || !done.returnValue) return done;
    const call = lockCall(done.envelopeXdr);
    if (!call) return done;
    const reason = await this.#refusal(done.returnValue);
    if (reason) {
      const { returnValue: _, ...rest } = done;
      return { ...rest, status: rpc.Api.GetTransactionStatus.FAILED, id: hash, error: errorText(reason) } as rpc.Api.GetFailedTransactionResponse;
    }
    const meta = done.resultMetaXdr;
    const operations = meta.type === 'operations' ? meta.operations : meta.value.operations;
    const entries = operations.flatMap((o) => o.changes).flatMap((change) => (change.type === 'ledgerEntryRemoved' ? [] : change.value));
    return { ...done, returnValue: await this.#positions(call, entries) };
  }

  /** Why the lock refused, or nothing if the request went through. */
  async #refusal(answer: xdr.ScVal): Promise<string | undefined> {
    const [outcome, asset, why] = scValToNative(answer) as [string, string, number];
    if (outcome === 'Done') return undefined;
    const symbol = await this.getLedgerEntries(TokenMetadata.ledgerKey(asset)).then(({ entries }) => TokenMetadata.fromLedgerEntryData(entries[0].val).symbol).catch(() => asset);
    return `Refused by the lock on this pool. No money has moved. ${symbol}: ${REASONS[why] ?? `reason ${why}.`}`;
  }

  /** What the pool's `submit` answers: the user's positions, from the entries that the call wrote. */
  async #positions(call: xdr.InvokeContractArgs, entries: xdr.LedgerEntry[]): Promise<xdr.ScVal> {
    const key = Positions.ledgerKey(poolOf(call)!, Address.fromScVal(call.args[0]).toString());
    const wanted = xdr.expectUnionVariant(key, 'contractData').contractData;
    const find = (all: xdr.LedgerEntryData[]) =>
      all.flatMap((d) => (d.type === 'contractData' && same(d.contractData.contract, wanted.contract) && same(d.contractData.key, wanted.key) ? d.contractData.val : [])).at(-1);
    // A request that changes nothing writes nothing.
    return find(entries.map((e) => e.data)) ?? find((await this.getLedgerEntries(key)).entries.map((e) => e.val)) ?? NO_POSITIONS;
  }
}

/** Blend's `PoolMetadata.load`. A locked pool shows a minimum collateral out of reach: this puts the owner's own number there. */
export async function loadPoolMetadata(network: Network, poolId: string): Promise<PoolMetadata> {
  const metadata = await PoolMetadata.load(network, poolId);
  const lock = await findLock(new rpc.Server(network.rpc, network.opts), poolId);
  if (lock) metadata.minCollateral = lock.minCollateral;
  return metadata;
}

/** The pool's lock, read from the chain: the pool's admin, if its code hash is one we know and it is installed for this pool.
 * Known code is enough to trust it: that code only passes requests on, unchanged, to the one pool it serves. */
async function findLock(server: rpc.Server, pool: string): Promise<{ id: string; minCollateral: bigint } | undefined> {
  const admin = (await readContract(server, pool))?.read(xdr.ScVal.scvSymbol('Admin'));
  if (admin?.type !== 'scvAddress' || admin.address.type !== 'scAddressTypeContract') return undefined;
  const id = Address.fromScVal(admin).toString();
  const lock = await readContract(server, id);
  if (!lock || !LOCK_CODE.includes(lock.code)) return undefined;
  const read = (name: string) => lock.read(xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(name)]));
  if (!same(read('Pool')!, new Address(pool).toScVal()) || !scValToNative(read('Installed')!)) return undefined;
  locks.set(id, { pool, code: lock.code });
  return { id, minCollateral: scValToNative(read('Normal')!) };
}

/** A contract's code and what it keeps in its instance, straight from the ledger. No contract gets to answer for itself. */
async function readContract(server: rpc.Server, id: string) {
  const data = (await server.getLedgerEntries(new Contract(id).getFootprint())).entries[0]?.val;
  if (data?.type !== 'contractData' || data.contractData.val.type !== 'scvContractInstance') return undefined;
  const { executable, storage } = data.contractData.val.instance;
  return {
    code: executable.type === 'contractExecutableWasm' ? executable.wasmHash.toString() : '',
    read: (key: xdr.ScVal) => storage?.find((entry) => same(entry.key, key))?.val,
  };
}

/**
 * Whether the user would sign for this request alone: one call to the lock, and in it at most one call to the pool, both with the
 * user's own arguments. The lock's owner picks the contract that judges prices. A hostile one could ask for the user's tokens
 * on the way, and the simulation would put that on the list of what the user signs.
 */
function asksOnlyForThis(auth: xdr.SorobanAuthorizationEntry[], call: xdr.InvokeContractArgs): boolean {
  const atPool = new xdr.InvokeContractArgs({ contractAddress: new Address(poolOf(call)!).toScAddress(), functionName: call.functionName, args: call.args });
  const is = ({ function: f }: xdr.SorobanAuthorizedInvocation, wanted: xdr.InvokeContractArgs) => f.type === 'sorobanAuthorizedFunctionTypeContractFn' && same(f.contractFn, wanted);
  return auth.every(({ rootInvocation: root }) => is(root, call) && root.subInvocations.length <= 1 && root.subInvocations.every((sub) => is(sub, atPool)));
}

function operationsIn(envelope: xdr.TransactionEnvelope): xdr.Operation[] {
  return envelope.type === 'envelopeTypeTxFeeBump' ? envelope.feeBump.tx.innerTx.value.tx.operations : envelope.value.tx.operations;
}
/** The operation's contract call, if it is one that the lock takes too. */
function callIn({ body }: xdr.Operation): xdr.InvokeContractArgs | undefined {
  if (body.type !== 'invokeHostFunction' || body.invokeHostFunctionOp.hostFunction.type !== 'hostFunctionTypeInvokeContract') return undefined;
  const call = body.invokeHostFunctionOp.hostFunction.invokeContract;
  return FUNCTIONS.includes(call.functionName.toString()) ? call : undefined;
}
/** The call in a transaction, if it goes to a lock that `route` has checked. */
function lockCall(envelope: xdr.TransactionEnvelope): xdr.InvokeContractArgs | undefined {
  const [operation] = operationsIn(envelope);
  const call = operation && callIn(operation);
  return call && poolOf(call) ? call : undefined;
}
const lockOf = (call: xdr.InvokeContractArgs) => locks.get(Address.fromScAddress(call.contractAddress).toString());
const poolOf = (call: xdr.InvokeContractArgs) => lockOf(call)?.pool;
/** Whether a request or the flash loan has an amount below zero. */
const belowZero = (call: xdr.InvokeContractArgs) => call.args.flatMap((arg) => scValToNative(arg)).some((part) => part?.amount < 0n);
const same = (a: { toXdr(format: 'base64'): string }, b: typeof a) => a.toXdr('base64') === b.toXdr('base64');
const NO_POSITIONS = xdr.ScVal.scvMap(
  ['collateral', 'liabilities', 'supply'].map((name) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(name), val: xdr.ScVal.scvMap([]) })),
);

/**
 * Apps show an error as `ContractErrorType[parseError(answer).type]`, a table in Blend's toolkit that turns numbers into names.
 * So each of our sentences gets a number there that no contract of Blend's uses, and stands in the app where its other errors stand.
 */
const sentences: string[] = [];
function errorText(sentence: string): string {
  if (!sentences.includes(sentence)) sentences.push(sentence);
  const code = 90_000 + sentences.indexOf(sentence);
  (ContractErrorType as unknown as Record<number, string>)[code] = sentence;
  return `${sentence} Error(Contract, #${code})`;
}
function simulationError({ _parsed, id, latestLedger, events }: rpc.Api.SimulateTransactionResponse, sentence: string): rpc.Api.SimulateTransactionErrorResponse {
  // `rpc.assembleTransaction` throws the whole answer as JSON. This leaves the sentence of it.
  return Object.assign({ _parsed, id, latestLedger, events, error: errorText(sentence) }, { toJSON: () => sentence });
}
