import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { scValToNative, xdr } from '@stellar/stellar-sdk';
import { Chain, addr, type WasmInfo } from './chain.ts';
import type { Transport } from './transport.ts';

export const BLEND_UTILS_URL = 'https://raw.githubusercontent.com/blend-capital/blend-utils/main/mainnet.contracts.json';
// Pools we name ourselves. Everything else is labelled with its on-chain name.
export const KNOWN_V2_POOLS: Record<string, string> = {
  FixedV2: 'CAJJZSGMMM3PD7N33TAPHGBUGTB43OC73HVIK2L2G6BNGGGYOSSYBXBD',
  'FixedV2.1': 'CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO',
  YieldBloxV2: 'CCCCIQSDILITHMM7PBSLVDT5MISSY7R26MNZXCX4H7J5JQ5FPIYOGYFS',
  Orbit: 'CAE7QVOMBLZ53CDRGK3UNRRHG5EZ5NQA7HHTFASEMYBWHG6MDFZTYHXC',
  Forex: 'CBYOBT7ZCCLQCBUYYIABZLSEGDPEUWXCUXQTZYOG3YBDR7U357D5ZIRF',
  Etherfuse: 'CDMAVJPFXPADND3YRL4BSM3AKZWCTFMX27GLLXCML3PD62HEQS5FPVAI',
};
// Candidate pool addresses from a third-party list of Pool Factory V2 "deploy" events (9 events up to 2026-04-30,
// read via stellar.expert, plus one later pool). Each one is checked on chain with factory.is_pool before it counts.
export const CANDIDATES_SOURCE = 'https://github.com/Stellar-Index/StellarIndex/blob/main/docs/operations/wasm-audits/blend.md';
export const CANDIDATE_POOLS = [
  'CAJJZSGMMM3PD7N33TAPHGBUGTB43OC73HVIK2L2G6BNGGGYOSSYBXBD', 'CBNR7PYFY775UG7W37B4OJG2OBBUKLFW6VIBHFDKKLR2HECPRMRZMDK3',
  'CCCCIQSDILITHMM7PBSLVDT5MISSY7R26MNZXCX4H7J5JQ5FPIYOGYFS', 'CB4OFHAY2TAEYUVPOJS36S657C6NYMSIFUNCCA5AHYT46Y5XUID3O2ED',
  'CAE7QVOMBLZ53CDRGK3UNRRHG5EZ5NQA7HHTFASEMYBWHG6MDFZTYHXC', 'CBYOBT7ZCCLQCBUYYIABZLSEGDPEUWXCUXQTZYOG3YBDR7U357D5ZIRF',
  'CALRF5I2OCJCU577R6MZBCY5IIXNMAAG6PNMN7GUKEYIXBJCJN2FJRVI', 'CADR6Q2UOCDJAGXMAB2E6SRT35STLZ2IGLZUCXJQG7TC2LNKCU5RTQVY',
  'CDMAVJPFXPADND3YRL4BSM3AKZWCTFMX27GLLXCML3PD62HEQS5FPVAI', 'CDZVHCO7LDUJZSME3PJPJXAKT7F6W5IXSOXTJ2QEK3Y2X2CDUREBUMUY',
];
// Backstops whose reward zone and factory we read. v2.1 is not in blend-utils; Fixed v2.1's instance names it.
export const EXTRA_BACKSTOPS = ['CCS4AZ5ORM6VLLPJTJUFRNXWBMHOO3L5WHHRPL2ZMILE35ZDMQFHOQMJ'];
// Functions of a status-only admin contract. None of them hands over the pool's admin role.
const NO_HANDOVER_FUNCTIONS = ['__constructor', 'get_owner', 'set_status', 'accept_admin', 'transfer_ownership', 'accept_ownership', 'renounce_ownership'];
export const BLEND_STATUS_SRC = 'https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/status.rs';
export const SECONDS_PER_LEDGER = 5; // approximate; used only for the "approx hours" column

// Blend v2 PoolStatus (pool/src/pool/status.rs)
export const STATUS_NAMES: Record<number, string> = {
  0: 'Admin_Active', 1: 'Active', 2: 'Admin_On_Ice', 3: 'On_Ice', 4: 'Admin_Frozen', 5: 'Frozen', 6: 'Setup',
};

export type Coverage = 'covered' | 'not-covered' | 'admin-locked' | 'unknown';
export type CanInstall = 'yes' | 'no' | 'unclear';
export type AllowedStatus = 'Active' | 'On-Ice' | 'Frozen';

export interface GovernorInfo {
  vote_delay: number; vote_period: number; timelock: number; grace_period: number;
  emergency_delay_ledgers: number; approx_hours: number; council: string | null;
}
export interface AccountInfo {
  exists: boolean;
  signers: { key: string; weight: number }[];
  thresholds: { low: number; med: number; high: number } | null;
  locked: boolean; // no signer with weight > 0 → cannot authorize anything
  can_sign: boolean; // total signer weight reaches the medium threshold (what Soroban require_auth checks)
}
export interface ContractAdminInfo { wasm: string | null; code: WasmInfo | null; owner: string | null }
export interface BackstopInfo {
  tokens: number; shares: number; blnd: number; usdc: number; // whole units (7 decimals)
  threshold_met: boolean;
  threshold_pct: number; // fifth root of (blnd^4 * usdc) / 100k^5, as a percent of Blend's minimum
}
// The Comet BLND-USDC LP behind a backstop. Blend values every pool's backstop through it.
export interface BackstopLp { token: string; total_supply: number; blnd: number; usdc: number }
export interface Reserve { asset: string; symbol: string | null; index: number | null; enabled: boolean | null; c_factor: number | null; l_factor: number | null }
export interface PoolRow {
  name: string; id: string;
  onchain_name: string | null;
  admin: string | null;
  admin_type: 'governor' | 'contract' | 'account' | 'unknown';
  governor?: GovernorInfo;
  account?: AccountInfo;
  contract?: ContractAdminInfo;
  status: number | null; status_name: string | null;
  oracle: string | null;
  backstop: string | null; // from the pool's own instance storage
  factory: string | null; factory_is_pool: boolean | null;
  backstop_q4w_pct: number | null; // percent, from backstop.pool_data q4w_pct (7 decimals)
  backstop_data: BackstopInfo | null;
  reserves: Reserve[];
  firebreak: Coverage;
  can_install: CanInstall; can_install_reason: string;
  status_allowed_now: AllowedStatus[] | null; // what Blend would accept from an admin; null if the backstop could not be read
  errors: string[];
}
export interface CensusResult {
  generated_at: string; network: 'mainnet'; rpc: string; horizon: string; latest_ledger: number;
  sources: string[];
  backstop_v2: string; reward_zone: string[] | null;
  backstops: { id: string; pool_factory: string | null; reward_zone: string[] | null; lp: BackstopLp | null }[];
  factory_deploys_recent: { from_ledger: number; to_ledger: number; pools: string[] } | null;
  list_complete: boolean;
  can_install_note: string; status_allowed_note: string;
  guardians_known: string[];
  pools: PoolRow[];
  notes: string[];
}

// Every string under a key containing "guardian" in deployments/mainnet.json counts as a Firebreak guardian.
// testnet.json is not read: a testnet guardian covers nothing on mainnet.
export function loadGuardians(dir: string): string[] {
  const file = join(dir, 'mainnet.json');
  if (!existsSync(file)) return [];
  const out = new Set<string>();
  const walk = (v: unknown, k = '') => {
    if (typeof v === 'string' && /guardian/i.test(k) && /^[CG][A-Z2-7]{55}$/.test(v)) out.add(v);
    else if (v && typeof v === 'object') for (const [kk, vv] of Object.entries(v)) walk(vv, /guardian/i.test(k) ? k : kk);
  };
  walk(JSON.parse(readFileSync(file, 'utf8')));
  return [...out].sort();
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
  if (!a) return { exists: false, signers: [], thresholds: null, locked: true, can_sign: false };
  const signers = a.signers.map((s) => ({ key: s.key, weight: s.weight }));
  const med = a.thresholds.med_threshold;
  const total = signers.reduce((n, s) => n + s.weight, 0);
  return {
    exists: true, signers,
    thresholds: { low: a.thresholds.low_threshold, med, high: a.thresholds.high_threshold },
    locked: !signers.some((s) => s.weight > 0),
    can_sign: total > 0 && total >= med,
  };
}

const n7 = (v: unknown) => Number(v as bigint) / 1e7;

// Blend's calc_pool_backstop_threshold (BLEND_STATUS_SRC): met when blnd^4 * usdc >= 100k^5, in whole tokens.
export function backstopThreshold(d: { blnd: bigint; usdc: bigint }) {
  const product = (d.blnd / 10_000_000n) ** 4n * (d.usdc / 10_000_000n);
  return { threshold_met: product >= 10n ** 25n, threshold_pct: Math.round((Number(product) / 1e25) ** 0.2 * 1000) / 10 };
}

// The statuses Blend's execute_set_pool_status would accept from an admin at these backstop values.
export function statusAllowed(thresholdMet: boolean, q4wPct: number): AllowedStatus[] {
  return [
    ...(thresholdMet && q4wPct < 50 ? ['Active' as const] : []),
    ...(q4wPct < 75 ? ['On-Ice' as const] : []),
    'Frozen',
  ];
}

export function canInstall(p: PoolRow): { can_install: CanInstall; can_install_reason: string } {
  if (p.firebreak === 'covered') return { can_install: 'yes', can_install_reason: 'a Firebreak guardian is already the admin' };
  if (p.admin_type === 'account' && p.account) {
    if (p.account.locked) return { can_install: 'no', can_install_reason: 'admin key locked: no signer has weight > 0, so nobody can sign and the pool admin can never change' };
    if (p.account.can_sign) return { can_install: 'yes', can_install_reason: `admin is an account that can sign: ${p.account.signers.map((s) => `${s.key.slice(0, 8)} weight ${s.weight}`).join(', ')}; medium threshold ${p.account.thresholds?.med}` };
    return { can_install: 'unclear', can_install_reason: 'admin account has signers but their weight is below the medium threshold' };
  }
  if (p.admin_type === 'governor' && p.governor)
    return { can_install: 'yes', can_install_reason: `through a governor vote of about ${p.governor.approx_hours} h (${p.governor.emergency_delay_ledgers} ledgers)` };
  if (p.admin_type === 'contract') {
    const w = p.contract?.code;
    if (!w) return { can_install: 'unclear', can_install_reason: 'admin is a contract whose code could not be read' };
    const what = `admin is a contract (wasm ${p.contract!.wasm!.slice(0, 8)}${w.source_repo ? `, declares source ${w.source_repo}` : ''}) with functions ${w.functions.join(', ')}`;
    // A pool's propose_admin needs the admin contract to make the call itself.
    if (!w.names_propose_admin && !w.can_upgrade && w.functions.every((f) => NO_HANDOVER_FUNCTIONS.includes(f)))
      return { can_install: 'no', can_install_reason: `${what}. None calls the pool's propose_admin and the contract cannot upgrade itself, so the pool admin can never change` };
    return { can_install: 'unclear', can_install_reason: `${what}. Whether these can call the pool's propose_admin was not checked` };
  }
  return { can_install: 'unclear', can_install_reason: 'admin could not be read' };
}

export async function poolRow(c: Chain, name: string, id: string, guardians: string[]): Promise<PoolRow> {
  const row: PoolRow = {
    name, id, onchain_name: null, admin: null, admin_type: 'unknown', status: null, status_name: null, oracle: null,
    backstop: null, factory: null, factory_is_pool: null, backstop_q4w_pct: null, backstop_data: null, reserves: [],
    firebreak: 'unknown', can_install: 'unclear', can_install_reason: '', status_allowed_now: null, errors: [],
  };
  const inst = await c.instance(id);
  if (!inst) row.errors.push('pool instance not found');
  const st = inst?.storage ?? {};
  if (typeof st.Name === 'string') row.onchain_name = st.Name;
  if (typeof st.Backstop === 'string') row.backstop = st.Backstop;
  else row.errors.push('Backstop not found in pool instance');

  const [admin, cfg, list] = await Promise.all([c.call(id, 'get_admin'), c.call(id, 'get_config'), c.call(id, 'get_reserve_list')]);
  if (cfg.ok) {
    const v = cfg.value as { status: number; oracle: string };
    row.status = v.status; row.status_name = STATUS_NAMES[v.status] ?? null; row.oracle = v.oracle;
  } else row.errors.push(`get_config: ${cfg.error}`);

  if (row.backstop) {
    const bd = await c.call(row.backstop, 'pool_data', addr(id));
    if (bd.ok) {
      const d = bd.value as { q4w_pct: bigint; tokens: bigint; shares: bigint; blnd: bigint; usdc: bigint };
      row.backstop_q4w_pct = Number(d.q4w_pct) / 1e5;
      row.backstop_data = { tokens: n7(d.tokens), shares: n7(d.shares), blnd: n7(d.blnd), usdc: n7(d.usdc), ...backstopThreshold(d) };
      row.status_allowed_now = statusAllowed(row.backstop_data.threshold_met, row.backstop_q4w_pct);
    } else row.errors.push(`backstop.pool_data: ${bd.error}`);
    const bi = await c.instance(row.backstop);
    if (typeof bi?.storage.PoolFact === 'string') {
      row.factory = bi.storage.PoolFact;
      const ip = await c.call(row.factory, 'is_pool', addr(id));
      if (ip.ok) row.factory_is_pool = ip.value === true; else row.errors.push(`factory.is_pool: ${ip.error}`);
    } else row.errors.push('PoolFact not found in backstop instance');
  }

  if (list.ok) {
    for (const asset of list.value as string[]) {
      const [r, sym] = await Promise.all([c.call(id, 'get_reserve', addr(asset)), c.call(asset, 'symbol')]);
      const cf = r.ok ? (r.value as { config: { index: number; enabled: boolean; c_factor: number; l_factor: number } }).config : null;
      if (!r.ok) row.errors.push(`get_reserve ${asset}: ${r.error}`);
      row.reserves.push({
        asset, symbol: sym.ok ? String(sym.value) : null, index: cf?.index ?? null, enabled: cf?.enabled ?? null,
        c_factor: cf ? cf.c_factor / 1e7 : null, l_factor: cf ? cf.l_factor / 1e7 : null,
      });
    }
  } else row.errors.push(`get_reserve_list: ${list.error}`);

  if (!admin.ok) row.errors.push(`get_admin: ${admin.error}`);
  else {
    row.admin = String(admin.value);
    if (row.admin.startsWith('C')) {
      const g = await governorInfo(c, row.admin);
      if (g) { row.admin_type = 'governor'; row.governor = g; }
      else {
        row.admin_type = 'contract';
        const ai = await c.instance(row.admin);
        row.contract = {
          wasm: ai?.wasm ?? null, code: ai?.wasm ? await c.wasmInfo(ai.wasm) : null,
          owner: typeof ai?.storage.Owner === 'string' ? ai.storage.Owner : null,
        };
      }
    } else {
      row.admin_type = 'account';
      row.account = await accountInfo(c, row.admin);
    }
    row.firebreak = guardians.includes(row.admin) ? 'covered' : row.account?.locked ? 'admin-locked' : 'not-covered';
  }
  Object.assign(row, canInstall(row));
  return row;
}

// Pool Factory "deploy" events still inside the RPC's retention window (about 7 days on public RPC).
async function recentDeploys(c: Chain, factories: string[]): Promise<CensusResult['factory_deploys_recent']> {
  const h = (await c.t.rpc(c.rpcUrl, 'getHealth', {})) as { oldestLedger?: number; latestLedger?: number };
  if (!h.oldestLedger || !h.latestLedger || !factories.length) return null;
  const filters = [{ type: 'contract', contractIds: factories }];
  const pools: string[] = [];
  // One getEvents call scans at most 10,000 ledgers, so follow the cursor to the ledger that was latest at the start.
  let params: Record<string, unknown> = { startLedger: h.oldestLedger, filters, pagination: { limit: 1000 } };
  for (;;) {
    const r = (await c.t.rpc(c.rpcUrl, 'getEvents', params)) as { events: { value: string }[]; cursor: string };
    for (const e of r.events) {
      const v = scValToNative(xdr.ScVal.fromXDR(e.value, 'base64'));
      if (typeof v === 'string' && /^C[A-Z2-7]{55}$/.test(v)) pools.push(v);
    }
    const at = Number(BigInt(r.cursor.split('-')[0]) >> 32n);
    if (at >= h.latestLedger - 1) return { from_ledger: h.oldestLedger, to_ledger: at, pools };
    params = { filters, pagination: { limit: 1000, cursor: r.cursor } };
  }
}

export async function runCensus(t: Transport, opts: { deploymentsDir: string; now?: Date }): Promise<CensusResult> {
  const c = new Chain(t);
  const guardians = loadGuardians(opts.deploymentsDir);
  const blend = (await t.getJson(BLEND_UTILS_URL)) as { status: number; body: { ids: Record<string, string> } };
  const ids = blend.body.ids;
  const backstop = ids.backstopV2;
  const notes: string[] = [];

  // Candidate pools: known pools, blend-utils "*V2" entries, the third-party factory list, every backstop's reward zone
  // and recent factory deploys. Only pools that answer as Blend v2 pools are kept.
  const pools = new Map<string, string>();
  for (const [k, v] of Object.entries(KNOWN_V2_POOLS)) pools.set(v, k);
  for (const [k, v] of Object.entries(ids)) if (k.endsWith('V2') && !['backstopV2', 'poolFactoryV2'].includes(k) && !pools.has(v)) pools.set(v, k);
  for (const v of CANDIDATE_POOLS) if (!pools.has(v)) pools.set(v, '');

  const backstops: CensusResult['backstops'] = [];
  for (const b of [backstop, ...EXTRA_BACKSTOPS]) {
    const [rz, bi] = await Promise.all([c.call(b, 'reward_zone'), c.instance(b)]);
    const zone = rz.ok ? (rz.value as string[]) : null;
    const st = bi?.storage ?? {};
    let lp: BackstopLp | null = null;
    if (typeof st.BToken === 'string' && typeof st.BLNDTkn === 'string' && typeof st.USDCTkn === 'string') {
      const [ts, bl, us] = await Promise.all([c.call(st.BToken, 'get_total_supply'), c.call(st.BToken, 'get_balance', addr(st.BLNDTkn)), c.call(st.BToken, 'get_balance', addr(st.USDCTkn))]);
      if (ts.ok && bl.ok && us.ok) lp = { token: st.BToken, total_supply: n7(ts.value), blnd: n7(bl.value), usdc: n7(us.value) };
    }
    backstops.push({ id: b, pool_factory: typeof st.PoolFact === 'string' ? st.PoolFact : null, reward_zone: zone, lp });
    for (const p of zone ?? []) if (!pools.has(p)) pools.set(p, '');
  }
  const recent = await recentDeploys(c, backstops.map((b) => b.pool_factory).filter((x): x is string => !!x));
  for (const p of recent?.pools ?? []) if (!pools.has(p)) pools.set(p, '');

  const poolRows: PoolRow[] = [];
  for (const [id, label] of pools) {
    const row = await poolRow(c, label, id, guardians);
    if (!label) row.name = `${row.onchain_name ?? 'unnamed'} (${id.slice(0, 5)})`; // on-chain names repeat across pools
    // is_pool only counts from a factory we know: a fake pool could name its own backstop and factory.
    if (label || (row.factory_is_pool && backstops.some((b) => b.pool_factory === row.factory))) poolRows.push(row);
    else notes.push(`Candidate ${id} dropped: not confirmed by a Blend pool factory (${row.errors[0] ?? 'is_pool false'}).`);
  }

  for (const b of backstops) {
    const unmet = poolRows.filter((p) => p.backstop === b.id && p.status !== 6 && p.backstop_data && !p.backstop_data.threshold_met);
    if (b.lp && unmet.length) notes.push(
      `The LP token ${b.lp.token} behind backstop ${b.id} is nearly empty: a supply of ${b.lp.total_supply.toExponential(3)} tokens holds ${b.lp.blnd} BLND and ${b.lp.usdc} USDC. ` +
      `So the backstop threshold is not met, and Blend refuses Active, for the ${unmet.length} pools on it that have left Setup: ${unmet.map((p) => p.name).join(', ')}.`,
    );
  }
  notes.push(
    'This list may be incomplete. Blend pool factories have no list function, and the public RPC keeps events for only ~7 days, so pool ' +
    `deploys are taken from a third-party list of v2 factory deploy events up to 2026-04-30 plus one later pool (${CANDIDATES_SOURCE}), our known pools, ` +
    'blend-utils, each backstop\'s reward_zone and the factory deploy events still in the RPC window. A pool deployed between ' +
    '2026-04-30 and the RPC window, or by the v2.1 factory at any time before the window, and not in a reward zone would be missed.',
    'Each pool\'s backstop is read from its own instance storage (key "Backstop"); its factory is that backstop\'s "PoolFact", confirmed with factory.is_pool.',
    `Blend v2 status rules (${BLEND_STATUS_SRC}): admin set_status(0 Admin_Active) needs the backstop threshold met and q4w < 50%; ` +
    'set_status(2 Admin_On_Ice) or (3 On_Ice) needs q4w < 75%; set_status(4 Admin_Frozen) is always allowed. Permissionless update_status ' +
    'panics on 4 Admin_Frozen and 6 Setup; from 2 it moves to 5 Frozen at q4w >= 75%; from 0 it moves to 3 at q4w >= 50% or threshold unmet; ' +
    'otherwise q4w >= 60% gives 5 Frozen, q4w >= 30% or threshold unmet gives 3 On_Ice, else 1 Active. Threshold: (BLND^4 * USDC) >= 100k^5 in whole tokens.',
    'Account admins: can_sign means the signer weights add up to the medium threshold, which Soroban require_auth checks for classic accounts. It does not show that anyone still holds those keys.',
    `Approx hours assume ~${SECONDS_PER_LEDGER}s per ledger.`,
  );
  if (!guardians.length) notes.push('No Firebreak guardian listed in deployments/mainnet.json, so nothing on mainnet can be "covered".');

  return {
    generated_at: (opts.now ?? new Date()).toISOString(), network: 'mainnet', rpc: c.rpcUrl, horizon: c.horizonUrl,
    latest_ledger: c.latestLedger, sources: [BLEND_UTILS_URL, CANDIDATES_SOURCE, BLEND_STATUS_SRC],
    backstop_v2: backstop, reward_zone: backstops[0].reward_zone, backstops,
    factory_deploys_recent: recent, list_complete: false,
    can_install_note: 'can_install says whether the admin could hand the pool to a Firebreak guardian, not whether the pool can be reopened.',
    status_allowed_note: 'status_allowed_now lists what Blend would accept from the pool admin at the backstop values read here. Whether that admin can sign is a separate question.',
    guardians_known: guardians,
    pools: poolRows, notes,
  };
}
