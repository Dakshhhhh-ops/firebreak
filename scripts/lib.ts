// Shared by deploy.ts, scenario.ts and verify.ts: the record file, evidence files, and throwaway testnet keys.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Chain, Keypair, TESTNET_HORIZON, busy, onChainError, stellarAsset, type Sent } from '../packages/sdk/src/index.ts';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// FIREBREAK_DEPLOYMENTS and FIREBREAK_KEYS point a trial run somewhere else.
export const DEPLOYMENTS = process.env.FIREBREAK_DEPLOYMENTS ? resolve(process.env.FIREBREAK_DEPLOYMENTS) : join(ROOT, 'deployments');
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
  sandbox?: Sandbox;
  scenario?: { started_at: string; finished_at?: string; steps: ScenarioStep[]; setup: TxEntry[]; bot?: BotSample[] };
}
export interface Sandbox {
  contracts: Record<string, ContractEntry>;
  /** Amounts in stroops for the dashboard's walkthrough. */
  attack: { collateral: string; borrow: string; small_borrow: string };
  policy: Record<string, unknown>;
  walkthrough?: ScenarioStep[];
}
/** One run of the real bot: it was only polling, and did not know when the price would come. */
export interface BotSample { price: TxEntry; trigger: TxEntry; response_seconds: number; bot_reported_seconds: number | null }
export interface ScenarioStep { step: string; expected: string; observed: string; pool_status: string; tx: TxEntry }

export const ROLES = ['deployer', 'dao', 'supplier', 'borrower', 'anyone', 'bot', 'visitor'] as const;
export type Role = (typeof ROLES)[number];

/** The rule tested in eval/, read from its file so the two can't drift apart. */
const tested = JSON.parse(readFileSync(join(ROOT, 'eval', 'thresholds.json'), 'utf8')).policy;
export const policyFor = (feed: string, asset: string, min_hold_ledgers: number = tested.min_hold_ledgers) => ({
  feed, feed_asset: stellarAsset(asset), records: tested.records, min_history: tested.min_history, max_dev_bps: tested.max_dev_bps,
  max_age: BigInt(tested.max_age), refs: [], ref_max_dev_bps: tested.ref_max_dev_bps, require_ref: tested.require_ref, level: 2,
  min_hold_ledgers, normal_rounds: tested.normal_rounds, band_bps: tested.band_bps,
});

export function loadRecord(): Record_ | null {
  return existsSync(RECORD) ? JSON.parse(readFileSync(RECORD, 'utf8')) : null;
}
export function saveRecord(r: Record_): void {
  mkdirSync(DEPLOYMENTS, { recursive: true });
  writeFileSync(RECORD + '.tmp', JSON.stringify(r, (_, v) => (typeof v === 'bigint' ? v.toString() : v), 2) + '\n');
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
  const r = await busy(() => chain.server.getLatestLedger());
  return Number(r.closeTime);
}
