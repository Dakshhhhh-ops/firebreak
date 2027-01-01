// Read-only calls to Stellar's main network: simulate a contract call, read a contract's storage, its code and an account.
// The site, the CLI and the MCP server use this file too, so all of them read the chain the same way.
import { Account, Contract, contract, Networks, TransactionBuilder, nativeToScVal, scValToNative, xdr } from '@stellar/stellar-sdk';
import type { Transport } from './transport.ts';

export const MAINNET_RPC = 'https://mainnet.sorobanrpc.com';
// Used by the web page when the first one limits a visitor's requests.
export const MAINNET_RPC_BACKUP = 'https://rpc.lightsail.network';
export const MAINNET_HORIZON = 'https://horizon.stellar.org';

// Fixed source + zero timebounds keep the simulated tx XDR byte-identical between runs,
// which is what lets recorded fixtures replay. Simulation does not need the source to exist.
const SIM_SOURCE = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';

export type SimResult = { ok: true; value: unknown; latestLedger: number } | { ok: false; error: string };

export interface WasmInfo { functions: string[]; can_upgrade: boolean; names_propose_admin: boolean; source_repo: string | null }

export class Chain {
  latestLedger = 0;
  t: Transport;
  rpcUrl: string;
  horizonUrl: string;
  passphrase: string;
  constructor(t: Transport, rpcUrl = MAINNET_RPC, horizonUrl = MAINNET_HORIZON, passphrase: string = Networks.PUBLIC) {
    this.t = t;
    this.rpcUrl = rpcUrl;
    this.horizonUrl = horizonUrl;
    this.passphrase = passphrase;
  }

  async call(contractId: string, fn: string, ...args: xdr.ScVal[]): Promise<SimResult> {
    const tx = new TransactionBuilder(new Account(SIM_SOURCE, '0'), { fee: '100', networkPassphrase: this.passphrase })
      .addOperation(new Contract(contractId).call(fn, ...args))
      .setTimeout(0)
      .build();
    const r = (await this.t.rpc(this.rpcUrl, 'simulateTransaction', { transaction: tx.toXDR() })) as {
      error?: string;
      results?: { xdr: string }[];
      latestLedger?: number;
    };
    if (r.latestLedger) this.latestLedger = Math.max(this.latestLedger, r.latestLedger);
    if (r.error || !r.results?.length) return { ok: false, error: firstLine(r.error ?? 'no result') };
    return { ok: true, value: scValToNative(xdr.ScVal.fromXDR(r.results[0].xdr, 'base64')), latestLedger: r.latestLedger ?? 0 };
  }

  // Instance storage of a contract (getLedgerEntries), plus the hash of its own wasm. null if the entry is missing.
  // `borrowed`: it runs code that another contract's entry names (CAP-85), and whoever controls that one can swap it. `wasm` is null then.
  async instance(id: string): Promise<{ wasm: string | null; borrowed: boolean; storage: Record<string, unknown> } | null> {
    const e = await this.entry(new Contract(id).getFootprint().toXDR('base64'));
    const inst = e?.contractData?.val?.instance;
    if (!inst) return null;
    const storage: Record<string, unknown> = {};
    for (const m of inst.storage ?? []) storage[String(scValToNative(m.key))] = scValToNative(m.val);
    const own = inst.executable?.type === 'contractExecutableWasm';
    return { wasm: own ? hex(inst.executable.wasmHash.value) : null, borrowed: inst.executable?.type === 'contractExecutableExternalRef', storage };
  }

  /** The ledger that last wrote a contract's instance, or null if there is none. */
  async lastWrite(id: string): Promise<number | null> {
    const r = (await this.t.rpc(this.rpcUrl, 'getLedgerEntries', { keys: [new Contract(id).getFootprint().toXDR('base64')] })) as { entries?: { lastModifiedLedgerSeq: number }[] };
    return r.entries?.[0]?.lastModifiedLedgerSeq ?? null;
  }

  // What an uploaded wasm can do, read from its contract-code entry.
  async wasmInfo(hash: string): Promise<WasmInfo | null> {
    const key = [0, 0, 0, 7, ...hash.match(/../g)!.map((b) => parseInt(b, 16))]; // LedgerKey::ContractCode
    const code = (await this.entry(btoa(String.fromCharCode(...key))))?.contractCode?.code as Uint8Array | undefined;
    if (!code) return null;
    const wasm = new Uint8Array(code);
    const mod = await WebAssembly.compile(wasm);
    const names = new Set(WebAssembly.Module.exports(mod).filter((x) => x.kind === 'function' && x.name !== '_').map((x) => x.name));
    // A contract may ship no spec; its exports still list every callable function.
    try { for (const f of contract.Spec.fromWasm(wasm as Buffer).funcs()) names.add(String(f.name)); } catch { /* exports only */ }
    const meta = WebAssembly.Module.customSections(mod, 'contractmetav0').map((b) => latin1(b)).join('');
    return {
      functions: [...names].sort(),
      // Host functions l.6 update_current_contract_wasm and l.j update_current_contract_executable_ref.
      can_upgrade: WebAssembly.Module.imports(mod).some((x) => x.module === 'l' && ['6', 'j'].includes(x.name)),
      names_propose_admin: latin1(wasm).includes('propose_admin'),
      source_repo: meta.match(/github:[\w.-]+\/[\w.-]+/)?.[0] ?? null,
    };
  }

  /** One persistent storage entry with the ledger that last wrote it, or null. */
  async dataAt(id: string, key: xdr.ScVal): Promise<{ value: unknown; written: number } | null> {
    const k = xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: new Contract(id).address().toScAddress(), key, durability: xdr.ContractDataDurability.persistent }));
    const r = (await this.t.rpc(this.rpcUrl, 'getLedgerEntries', { keys: [k.toXDR('base64')] })) as { entries?: { xdr: string; lastModifiedLedgerSeq: number }[] };
    const e = r.entries?.[0];
    return e ? { value: scValToNative((xdr.LedgerEntryData.fromXDR(e.xdr, 'base64') as any).contractData.val), written: e.lastModifiedLedgerSeq } : null;
  }

  async data(id: string, key: xdr.ScVal): Promise<unknown> {
    return (await this.dataAt(id, key))?.value ?? null;
  }

  private async entry(keyXdr: string): Promise<any | null> {
    const r = (await this.t.rpc(this.rpcUrl, 'getLedgerEntries', { keys: [keyXdr] })) as { entries?: { xdr: string }[]; latestLedger?: number };
    if (r.latestLedger) this.latestLedger = Math.max(this.latestLedger, r.latestLedger);
    return r.entries?.length ? xdr.LedgerEntryData.fromXDR(r.entries[0].xdr, 'base64') : null;
  }

  async ledger(): Promise<{ sequence: number }> {
    return (await this.t.rpc(this.rpcUrl, 'getLatestLedger', {})) as { sequence: number };
  }

  async account(id: string): Promise<HorizonAccount | null> {
    const r = (await this.t.getJson(`${this.horizonUrl}/accounts/${id}`)) as { status: number; body: HorizonAccount };
    return r.status === 404 ? null : r.body;
  }
}

export interface HorizonAccount {
  id: string;
  signers: { key: string; weight: number; type: string }[];
  thresholds: { low_threshold: number; med_threshold: number; high_threshold: number };
  flags: Record<string, boolean>;
}

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const latin1 = (b: BufferSource) => new TextDecoder('latin1').decode(b);
export const addr = (a: string) => nativeToScVal(a, { type: 'address' });

function firstLine(s: string) {
  // host errors are long diagnostic dumps; the first line names the failure
  return s.split('\n')[0].slice(0, 200);
}
