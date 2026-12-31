// The census itself: gathers candidate Blend v2 pools from several lists, keeps the ones the chain confirms, and reads who controls each.
// `npm run census` runs it (cli.ts); report.ts prints it.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { scValToNative, xdr } from '@stellar/stellar-sdk';
import { Chain, addr } from './chain.ts';
import { BLEND_STATUS_SRC, EXTRA_BACKSTOPS, KNOWN_V2_POOLS, SECONDS_PER_LEDGER, poolRow, type BackstopLp, type PoolRow } from './pool.ts';
import type { Transport } from './transport.ts';

export const BLEND_UTILS_URL = 'https://raw.githubusercontent.com/blend-capital/blend-utils/main/mainnet.contracts.json';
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
const n7 = (v: unknown) => Number(v as bigint) / 1e7;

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
    'Money: supplied is b_supply * b_rate and borrowed is d_supply * d_rate from get_reserve, so both include interest. Held is the pool\'s own token balance. It is supplied minus borrowed, plus interest set aside for the backstop. Dollar values use ' +
    'the pool\'s own oracle, whose unit is USD, or USDC where it reads the Stellar exchange (YieldBlox, Orbit). An asset without a usable oracle price is listed as not priced and left out of the sums. ' +
    'These are sizes. They do not say how much could be lost, or would have been protected.',
    `Approx hours assume ~${SECONDS_PER_LEDGER}s per ledger.`,
  );
  if (!guardians.length) notes.push('No Firebreak guardian listed in deployments/mainnet.json, so nothing on mainnet can be "covered".');

  return {
    generated_at: (opts.now ?? new Date()).toISOString(), network: 'mainnet', rpc: c.rpcUrl, horizon: c.horizonUrl,
    latest_ledger: c.latestLedger, sources: [BLEND_UTILS_URL, CANDIDATES_SOURCE, BLEND_STATUS_SRC],
    backstop_v2: backstop, reward_zone: backstops[0].reward_zone, backstops,
    factory_deploys_recent: recent, list_complete: false,
    can_install_note: 'can_install says whether those in control could let a Firebreak guardian set the pool\'s status, and install_route says how. It does not say whether the pool can be reopened, or that its owners know of Firebreak.',
    status_allowed_note: 'status_allowed_now lists what Blend would accept from the pool admin at the backstop values read here. Whether that admin can sign is a separate question.',
    guardians_known: guardians,
    pools: poolRows, notes,
  };
}
