import { Account, Contract, Networks, TransactionBuilder, nativeToScVal, scValToNative, xdr } from '@stellar/stellar-sdk';
import type { Transport } from './transport.ts';

export const MAINNET_RPC = 'https://mainnet.sorobanrpc.com';
export const MAINNET_HORIZON = 'https://horizon.stellar.org';

// Fixed source + zero timebounds keep the simulated tx XDR byte-identical between runs,
// which is what lets recorded fixtures replay. Simulation does not need the source to exist.
const SIM_SOURCE = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';

export type SimResult = { ok: true; value: unknown; latestLedger: number } | { ok: false; error: string };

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

export const addr = (a: string) => nativeToScVal(a, { type: 'address' });
export const u32 = (n: number) => nativeToScVal(n, { type: 'u32' });

function firstLine(s: string) {
  // host errors are long diagnostic dumps; the first line names the failure
  return s.split('\n')[0].slice(0, 200);
}
