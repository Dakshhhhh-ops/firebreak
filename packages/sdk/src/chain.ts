// Contract calls by name and native arguments, encoded with the spec each contract carries on-chain.
import { createHash } from 'node:crypto';
import {
  Account, Address, Keypair, Networks, Operation, StrKey, TransactionBuilder, contract, rpc, scValToNative, xdr,
  type Transaction,
} from '@stellar/stellar-sdk';

export const TESTNET_RPC = process.env.TESTNET_RPC ?? 'https://soroban-testnet.stellar.org';
export const TESTNET_HORIZON = 'https://horizon-testnet.stellar.org';
export const PASSPHRASE = Networks.TESTNET;

export const POOL_STATUS = ['Admin_Active', 'Active', 'Admin_On_Ice', 'On_Ice', 'Admin_Frozen', 'Frozen', 'Setup'] as const;
export const RequestType = { Supply: 0, Withdraw: 1, SupplyCollateral: 2, WithdrawCollateral: 3, Borrow: 4, Repay: 5 } as const;

/** SEP-40 `Asset::Stellar(address)` in the shape the spec encoder expects. */
export const stellarAsset = (id: string) => ({ tag: 'Stellar', values: [id] });
export const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

export type Args = Record<string, unknown>;
export interface RawTx {
  status: string; ledger: number; createdAt: string;
  envelopeXdr: string; resultXdr: string; resultMetaXdr: string; diagnosticEventsXdr?: string[];
}
export interface Sent { hash: string; ok: boolean; ledger: number; value: unknown; raw: RawTx }

export class SimulationError extends Error {
  /** Contract error code, when the failure is a contract error. */
  readonly code: number | null;
  constructor(label: string, detail: string) {
    super(`${label}: ${detail.slice(0, 1500)}`);
    const m = detail.match(/Error\(Contract, #(\d+)\)/);
    this.code = m ? Number(m[1]) : null;
  }
}

export class Chain {
  readonly server: rpc.Server;
  readonly passphrase: string;
  private specs = new Map<string, Promise<contract.Spec>>();

  constructor(rpcUrl = TESTNET_RPC, passphrase: string = PASSPHRASE) {
    this.server = new rpc.Server(rpcUrl);
    this.passphrase = passphrase;
  }

  /** Every write goes through here first, so nothing can be sent to mainnet by a wrong RPC URL. */
  async assertTestnet(): Promise<void> {
    const { passphrase } = await this.server.getNetwork();
    if (passphrase !== Networks.TESTNET || this.passphrase !== Networks.TESTNET) throw new Error(`refusing to run: network is "${passphrase}", not testnet`);
  }

  spec(id: string): Promise<contract.Spec> {
    let s = this.specs.get(id);
    if (!s) {
      s = contract.Client.from({ contractId: id, rpcUrl: this.server.serverURL.toString(), networkPassphrase: this.passphrase }).then((c) => c.spec);
      this.specs.set(id, s);
    }
    return s;
  }

  async callOp(id: string, fn: string, args: Args = {}): Promise<xdr.Operation> {
    const spec = await this.spec(id);
    return Operation.invokeContractFunction({ contract: id, function: fn, args: spec.funcArgsToScVals(fn, args) });
  }

  async build(source: string, op: xdr.Operation, sequence?: string): Promise<Transaction> {
    const account = sequence === undefined ? await busy(() => this.server.getAccount(source)) : new Account(source, sequence);
    return new TransactionBuilder(account, { fee: '10000', networkPassphrase: this.passphrase }).addOperation(op).setTimeout(300).build();
  }

  async simulate(tx: Transaction, label: string): Promise<rpc.Api.SimulateTransactionSuccessResponse> {
    const sim = await busy(() => this.server.simulateTransaction(tx));
    if (rpc.Api.isSimulationError(sim)) throw new SimulationError(label, sim.error);
    return sim;
  }

  /** Read-only call. `source` matters only to functions that check auth. */
  async view<T = unknown>(id: string, fn: string, args: Args = {}, source = Keypair.random().publicKey()): Promise<T> {
    const tx = await this.build(source, await this.callOp(id, fn, args), '0');
    const sim = await this.simulate(tx, `${fn}`);
    return (await this.spec(id)).funcResToNative(fn, sim.result!.retval) as T;
  }

  /** Simulates and assembles without sending, so it can be submitted later against a changed ledger. */
  async prepare(signer: Keypair, op: xdr.Operation, label: string): Promise<Transaction> {
    const tx = await this.build(signer.publicKey(), op);
    const sim = await this.simulate(tx, label);
    if (rpc.Api.isSimulationRestore(sim)) throw new Error(`${label}: archived entries need a restore first`);
    const ready = rpc.assembleTransaction(tx, sim).build();
    ready.sign(signer);
    return ready;
  }

  /** Sends and waits for inclusion. A failed transaction is returned with ok=false, not thrown: it has a hash too. */
  async submit(tx: Transaction): Promise<Sent> {
    const hash = Buffer.from(tx.hash()).toString('hex');
    for (let i = 0; ; i++) {
      const r = await this.server.sendTransaction(tx);
      if (r.status === 'PENDING' || r.status === 'DUPLICATE') break;
      if (r.status === 'TRY_AGAIN_LATER' && i < 10) { await sleep(2000); continue; }
      throw new Error(`send ${hash}: ${r.status} ${JSON.stringify(r.errorResult ?? '')}`);
    }
    return this.lookup(hash);
  }

  /** Waits for a transaction to be included and returns it, whoever sent it. */
  async lookup(hash: string): Promise<Sent> {
    for (let i = 0; i < 90; i++) {
      const raw = await busy(() => this.server._getTransaction(hash));
      if (raw.status !== 'NOT_FOUND') {
        const parsed = await this.server.getTransaction(hash);
        const value = parsed.status === 'SUCCESS' && parsed.returnValue ? scValToNative(parsed.returnValue) : undefined;
        return { hash, ok: raw.status === 'SUCCESS', ledger: raw.ledger!, value, raw: raw as unknown as RawTx };
      }
      await sleep(1000);
    }
    throw new Error(`${hash}: not seen on the ledger after 90 s`);
  }

  async send(signer: Keypair, op: xdr.Operation, label: string): Promise<Sent> {
    const r = await this.submit(await this.prepare(signer, op, label));
    if (!r.ok) throw new Error(`${label}: transaction ${r.hash} failed on-chain`);
    return r;
  }

  async invoke(signer: Keypair, id: string, fn: string, args: Args = {}): Promise<Sent> {
    return this.send(signer, await this.callOp(id, fn, args), fn);
  }

  /** SHA-256 of the WASM a contract runs, computed from the code on the network. Null if the contract is missing. */
  async wasmHash(id: string): Promise<string | null> {
    try {
      return sha256(await this.server.getContractWasmByContractId(id));
    } catch (e) {
      if (/not.*found|Could not obtain/i.test(JSON.stringify(e) + String(e))) return null;
      throw e;
    }
  }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Retries what a busy public RPC node refuses for now, e.g. "preflight queue full; retry later" (-32004). */
export async function busy<T>(call: () => Promise<T>, tries = 8): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await call();
    } catch (e) {
      const transient = (e as { code?: number }).code === -32004 || /retry later|fetch failed|ECONNRESET|ETIMEDOUT|socket hang up|50[234]/i.test(String((e as Error)?.message ?? e));
      if (!transient || i >= tries) throw e;
      await sleep(1000 * 2 ** Math.min(i, 5));
    }
  }
}

/** True when the saved envelope really hashes to `hash` on testnet. Needs no network. */
export function envelopeMatches(envelopeXdr: string, hash: string): boolean {
  return Buffer.from(TransactionBuilder.fromXDR(envelopeXdr, PASSPHRASE).hash()).toString('hex') === hash;
}

/** The first error a failed transaction reported on-chain, e.g. "contract #1206" or "auth invalid_action". */
export function onChainError(diagnosticEventsXdr: string[]): string | null {
  for (const e of diagnosticEventsXdr) {
    const event = xdr.DiagnosticEvent.fromXDR(e, 'base64').toJson() as { event: { body: { v0?: { topics: { symbol?: string; error?: Record<string, unknown> }[] } } } };
    const topics = event.event.body.v0?.topics ?? [];
    const error = topics[0]?.symbol === 'error' && topics[1]?.error;
    if (error) {
      const [kind, code] = Object.entries(error)[0];
      return kind === 'contract' ? `contract #${code}` : `${kind} ${code}`;
    }
  }
  return null;
}

export const deployOp = (deployer: string, wasmHash: string, salt: Uint8Array, constructorArgs: xdr.ScVal[]) =>
  Operation.createCustomContract({ address: new Address(deployer), wasmHash: Buffer.from(wasmHash, 'hex'), salt, constructorArgs });

export const isContractId = (s: unknown): s is string => typeof s === 'string' && StrKey.isValidContract(s);
