import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { Chain, addr, u32 } from './chain.ts';
import type { Transport } from './transport.ts';

export const BLEND_UTILS_URL = 'https://raw.githubusercontent.com/blend-capital/blend-utils/main/mainnet.contracts.json';
export const DEFINDEX_URL = 'https://raw.githubusercontent.com/paltalabs/defindex/main/public/mainnet.contracts.json';
export const KNOWN_V2_POOLS: Record<string, string> = {
  YieldBloxV2: 'CCCCIQSDILITHMM7PBSLVDT5MISSY7R26MNZXCX4H7J5JQ5FPIYOGYFS',
  FixedV2: 'CAJJZSGMMM3PD7N33TAPHGBUGTB43OC73HVIK2L2G6BNGGGYOSSYBXBD',
};
export const SECONDS_PER_LEDGER = 5; // approximate; used only for the "approx hours" column

// Blend v2 PoolStatus (pool/src/pool/status.rs)
export const STATUS_NAMES: Record<number, string> = {
  0: 'Admin_Active', 1: 'Active', 2: 'Admin_On_Ice', 3: 'On_Ice', 4: 'Admin_Frozen', 5: 'Frozen', 6: 'Setup',
};

export type Coverage = 'covered' | 'not-covered' | 'admin-locked' | 'unknown';

export interface GovernorInfo {
  vote_delay: number; vote_period: number; timelock: number; grace_period: number;
  emergency_delay_ledgers: number; approx_hours: number; council: string | null;
}
export interface AccountInfo {
  exists: boolean;
  signers: { key: string; weight: number }[];
  thresholds: { low: number; med: number; high: number } | null;
  locked: boolean; // no signer with weight > 0 → cannot authorize anything
}
export interface PoolRow {
  name: string; id: string;
  admin: string | null;
  admin_type: 'governor' | 'contract' | 'account' | 'unknown';
  governor?: GovernorInfo;
  account?: AccountInfo;
  status: number | null; status_name: string | null;
  oracle: string | null;
  backstop_q4w_pct: number | null; // percent, from backstop.pool_data q4w_pct (7 decimals)
  firebreak: Coverage;
  errors: string[];
}
export interface VaultRow {
  index: number; id: string; name: string | null;
  manager: string | null; emergency_manager: string | null;
  firebreak: Coverage; errors: string[];
}
export interface CensusResult {
  generated_at: string; network: 'mainnet'; rpc: string; horizon: string; latest_ledger: number;
  sources: string[];
  backstop_v2: string; reward_zone: string[] | null;
  guardians_known: string[];
  pools: PoolRow[];
  defindex: { factory: string; total_vaults: number | null; vaults: VaultRow[] };
  notes: string[];
}

// Every string under a key containing "guardian" in deployments/*.json counts as a Firebreak guardian.
export function loadGuardians(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out = new Set<string>();
  const walk = (v: unknown, k = '') => {
    if (typeof v === 'string' && /guardian/i.test(k) && /^[CG][A-Z2-7]{55}$/.test(v)) out.add(v);
    else if (v && typeof v === 'object') for (const [kk, vv] of Object.entries(v)) walk(vv, /guardian/i.test(k) ? k : kk);
  };
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.json'))) walk(JSON.parse(readFileSync(join(dir, f), 'utf8')));
  return [...out].sort();
}

async function mapLimit<T, R>(items: T[], n: number, f: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const j = i++; out[j] = await f(items[j]); }
  }));
  return out;
}

export async function governorInfo(c: Chain, id: string): Promise<GovernorInfo | null> {
  const s = await c.call(id, 'settings');
  if (!s.ok) return null;
  const v = s.value as Record<string, number>;
  if (typeof v?.vote_delay !== 'number' || typeof v?.timelock !== 'number') return null;
  const delay = v.vote_delay + v.vote_period + v.timelock;
  const council = await c.call(id, 'council');
  return {
    vote_delay: v.vote_delay, vote_period: v.vote_period, timelock: v.timelock, grace_period: v.grace_period,
    emergency_delay_ledgers: delay, approx_hours: Math.round((delay * SECONDS_PER_LEDGER) / 360) / 10,
    council: council.ok ? String(council.value) : null,
  };
}

export async function accountInfo(c: Chain, id: string): Promise<AccountInfo> {
  const a = await c.account(id);
  if (!a) return { exists: false, signers: [], thresholds: null, locked: true };
  const signers = a.signers.map((s) => ({ key: s.key, weight: s.weight }));
  return {
    exists: true, signers,
    thresholds: { low: a.thresholds.low_threshold, med: a.thresholds.med_threshold, high: a.thresholds.high_threshold },
    locked: !signers.some((s) => s.weight > 0),
  };
}

export async function poolRow(c: Chain, name: string, id: string, backstop: string, guardians: string[]): Promise<PoolRow> {
  const row: PoolRow = {
    name, id, admin: null, admin_type: 'unknown', status: null, status_name: null, oracle: null,
    backstop_q4w_pct: null, firebreak: 'unknown', errors: [],
  };
  const [admin, cfg, bd] = await Promise.all([c.call(id, 'get_admin'), c.call(id, 'get_config'), c.call(backstop, 'pool_data', addr(id))]);
  if (cfg.ok) {
    const v = cfg.value as { status: number; oracle: string };
    row.status = v.status; row.status_name = STATUS_NAMES[v.status] ?? null; row.oracle = v.oracle;
  } else row.errors.push(`get_config: ${cfg.error}`);
  if (bd.ok) row.backstop_q4w_pct = Number((bd.value as { q4w_pct: bigint }).q4w_pct) / 1e5;
  else row.errors.push(`backstop.pool_data: ${bd.error}`);
  if (!admin.ok) { row.errors.push(`get_admin: ${admin.error}`); return row; }
  row.admin = String(admin.value);
  if (row.admin.startsWith('C')) {
    const g = await governorInfo(c, row.admin);
    if (g) { row.admin_type = 'governor'; row.governor = g; } else row.admin_type = 'contract';
  } else {
    row.admin_type = 'account';
    row.account = await accountInfo(c, row.admin);
  }
  row.firebreak = guardians.includes(row.admin) ? 'covered' : row.account?.locked ? 'admin-locked' : 'not-covered';
  return row;
}

export async function vaultRow(c: Chain, factory: string, index: number, guardians: string[]): Promise<VaultRow> {
  const row: VaultRow = { index, id: '', name: null, manager: null, emergency_manager: null, firebreak: 'unknown', errors: [] };
  const v = await c.call(factory, 'get_vault_by_index', u32(index));
  if (!v.ok) { row.errors.push(`get_vault_by_index: ${v.error}`); return row; }
  row.id = String(v.value);
  const [name, m, em] = await Promise.all([c.call(row.id, 'name'), c.call(row.id, 'get_manager'), c.call(row.id, 'get_emergency_manager')]);
  if (name.ok) row.name = String(name.value);
  if (m.ok) row.manager = String(m.value); else row.errors.push(`get_manager: ${m.error}`);
  if (em.ok) row.emergency_manager = String(em.value); else row.errors.push(`get_emergency_manager: ${em.error}`);
  if (row.emergency_manager) row.firebreak = guardians.includes(row.emergency_manager) ? 'covered' : 'not-covered';
  return row;
}

export async function runCensus(t: Transport, opts: { deploymentsDir: string; now?: Date; maxVaults?: number }): Promise<CensusResult> {
  const c = new Chain(t);
  const guardians = loadGuardians(opts.deploymentsDir);
  const blend = (await t.getJson(BLEND_UTILS_URL)) as { status: number; body: { ids: Record<string, string> } };
  const defx = (await t.getJson(DEFINDEX_URL)) as { status: number; body: { ids: Record<string, string> } };
  const ids = blend.body.ids;
  const backstop = ids.backstopV2;
  const notes: string[] = [];

  // v2 pools: blend-utils "*V2" entries that are not infra, the known pools, and the backstop reward zone
  const pools = new Map<string, string>();
  for (const [k, v] of Object.entries(ids)) if (k.endsWith('V2') && !['backstopV2', 'poolFactoryV2'].includes(k)) pools.set(v, k);
  for (const [k, v] of Object.entries(KNOWN_V2_POOLS)) if (!pools.has(v)) pools.set(v, k);
  const rz = await c.call(backstop, 'reward_zone');
  const rewardZone = rz.ok ? (rz.value as string[]) : null;
  for (const p of rewardZone ?? []) if (!pools.has(p)) pools.set(p, 'reward-zone');
  notes.push('Pools: blend-utils mainnet.contracts.json *V2 entries + known pools + backstop v2 reward_zone. Other factory pools are not enumerated.');

  const poolRows: PoolRow[] = [];
  for (const [id, name] of pools) poolRows.push(await poolRow(c, name, id, backstop, guardians));

  const factory = defx.body.ids.defindex_factory;
  const total = await c.call(factory, 'total_vaults');
  const totalVaults = total.ok ? Number(total.value) : null;
  const n = Math.min(totalVaults ?? 0, opts.maxVaults ?? Infinity);
  if (totalVaults !== null && n < totalVaults) notes.push(`DeFindex: only the first ${n} of ${totalVaults} vaults were read (--max-vaults).`);
  notes.push('DeFindex vaults: enumerated from the factory in paltalabs/defindex public/mainnet.contracts.json (total_vaults + get_vault_by_index).');
  const vaults = await mapLimit([...Array(n).keys()], 3, (i) => vaultRow(c, factory, i, guardians));
  notes.push(`Approx hours assume ~${SECONDS_PER_LEDGER}s per ledger.`);
  if (!guardians.length) notes.push('No Firebreak guardian listed in deployments/*.json, so nothing on mainnet can be "covered".');

  return {
    generated_at: (opts.now ?? new Date()).toISOString(), network: 'mainnet', rpc: c.rpcUrl, horizon: c.horizonUrl,
    latest_ledger: c.latestLedger, sources: [BLEND_UTILS_URL, DEFINDEX_URL],
    backstop_v2: backstop, reward_zone: rewardZone, guardians_known: guardians,
    pools: poolRows, defindex: { factory, total_vaults: totalVaults, vaults }, notes,
  };
}
