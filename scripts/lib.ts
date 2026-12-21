// Shared by deploy.ts, scenario.ts and verify.ts: the record file, evidence files, and throwaway testnet keys.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Chain, Keypair, TESTNET_HORIZON, onChainError, type Sent } from '../packages/sdk/src/index.ts';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const DEPLOYMENTS = join(ROOT, 'deployments');
export const RECORD = join(DEPLOYMENTS, 'testnet.json');
export const EVIDENCE = join(DEPLOYMENTS, 'evidence');
const KEYS = process.env.FIREBREAK_KEYS ?? join(homedir(), '.config', 'firebreak', 'testnet-keys.json');

export interface ContractEntry { id: string; wasm_sha256: string | null; tx: string | null; note?: string }
export interface TxEntry { hash: string; ledger: number; closed_at: string; ok: boolean; error?: string; note?: string }
export interface Record_ {
  network: 'testnet';
  passphrase: string;
  salt: string;
  accounts: Record<string, string>;
  contracts: Record<string, ContractEntry>;
  transactions: Record<string, TxEntry>;
  scenario?: { started_at: string; finished_at?: string; steps: ScenarioStep[]; setup: TxEntry[] };
}
export interface ScenarioStep { step: string; expected: string; observed: string; pool_status: string; tx: TxEntry }

export const ROLES = ['deployer', 'dao', 'supplier', 'borrower', 'anyone'] as const;
export type Role = (typeof ROLES)[number];

export function loadRecord(): Record_ | null {
  return existsSync(RECORD) ? JSON.parse(readFileSync(RECORD, 'utf8')) : null;
}
export function saveRecord(r: Record_): void {
  mkdirSync(DEPLOYMENTS, { recursive: true });
  writeFileSync(RECORD + '.tmp', JSON.stringify(r, null, 2) + '\n');
  renameSync(RECORD + '.tmp', RECORD);
}

/** Saves what the RPC returned for a transaction, so the evidence outlives a testnet reset. */
export function keep(sent: Sent, note?: string): TxEntry {
  mkdirSync(EVIDENCE, { recursive: true });
  const { status, ledger, createdAt, envelopeXdr, resultXdr, resultMetaXdr, diagnosticEventsXdr = [] } = sent.raw;
  const error = sent.ok ? null : onChainError(diagnosticEventsXdr);
  writeFileSync(join(EVIDENCE, `${sent.hash}.json`), JSON.stringify({ hash: sent.hash, status, ledger, createdAt, envelopeXdr, resultXdr, resultMetaXdr, diagnosticEventsXdr }, null, 2) + '\n');
  return { hash: sent.hash, ledger, closed_at: new Date(Number(createdAt) * 1000).toISOString(), ok: sent.ok, ...(error && { error }), ...(note && { note }) };
}

export function loadKeys(): Record<Role, Keypair> {
  const saved: Partial<Record<Role, string>> = existsSync(KEYS) ? JSON.parse(readFileSync(KEYS, 'utf8')) : {};
  const missing = ROLES.filter((r) => !saved[r]);
  for (const r of missing) saved[r] = Keypair.random().secret();
  if (missing.length) {
    mkdirSync(dirname(KEYS), { recursive: true });
    writeFileSync(KEYS, JSON.stringify(saved, null, 2) + '\n', { mode: 0o600 });
  }
  return Object.fromEntries(ROLES.map((r) => [r, Keypair.fromSecret(saved[r]!)])) as Record<Role, Keypair>;
}

export async function fund(chain: Chain, address: string): Promise<void> {
  const r = await fetch(`${TESTNET_HORIZON}/accounts/${address}`);
  if (r.ok) return;
  if (r.status !== 404) throw new Error(`horizon ${r.status} for ${address}`);
  await chain.server.fundAddress(address);
}

/** Newest ledger's close time, in seconds: what contracts see as "now". */
export async function chainTime(chain: Chain): Promise<number> {
  const r = await chain.server.getLatestLedger();
  return Number(r.closeTime);
}
