// One Blend v2 pool: its status, who controls it, and whether that party could install Firebreak.
// Used by the census and by the "Check a pool" page, so nothing here may import from node.
import { StrKey, xdr } from '@stellar/stellar-sdk';
import { Chain, addr, type WasmInfo } from './chain.ts';
import { POOL_CODES } from './lock.ts';

// Pools we name ourselves. Everything else is labelled with its on-chain name.
export const KNOWN_V2_POOLS: Record<string, string> = {
  FixedV2: 'CAJJZSGMMM3PD7N33TAPHGBUGTB43OC73HVIK2L2G6BNGGGYOSSYBXBD',
  'FixedV2.1': 'CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO',
  YieldBloxV2: 'CCCCIQSDILITHMM7PBSLVDT5MISSY7R26MNZXCX4H7J5JQ5FPIYOGYFS',
  Orbit: 'CAE7QVOMBLZ53CDRGK3UNRRHG5EZ5NQA7HHTFASEMYBWHG6MDFZTYHXC',
  Forex: 'CBYOBT7ZCCLQCBUYYIABZLSEGDPEUWXCUXQTZYOG3YBDR7U357D5ZIRF',
  Etherfuse: 'CDMAVJPFXPADND3YRL4BSM3AKZWCTFMX27GLLXCML3PD62HEQS5FPVAI',
};
export type Group = 'Blend v2' | 'BLNT V3' | 'Precept' | 'Scheduled';
// The pools that have left setup. One that is in setup now was never open: Blend's code has no way back.
export const DEMAND_POOLS: [Group, string, string][] = [
  ...Object.entries(KNOWN_V2_POOLS).map(([name, id]): [Group, string, string] => ['Blend v2', name, id]),
  ['Blend v2', 'Spectra PTs', 'CDZVHCO7LDUJZSME3PJPJXAKT7F6W5IXSOXTJ2QEK3Y2X2CDUREBUMUY'],
  ['BLNT V3', 'BLNT Fixed', 'CACSQWCMKG45TUHCQ3LXHOB7YEEJH4W376ZHQPXH2IZ3TE4NJHFZMCY7'],
  ['BLNT V3', 'YieldBlent', 'CAUTPSQDAJEUV5XEU3EXFVYRGDJLEJGVTFJCFZCSPTDCREAMZ573VF4D'],
  ['Precept', 'Precept deJAAA (old)', 'CBTC5WFKELBXV7DOX23IN4B3CQJHPJLJCCSNXIB4EWULKFEOIK7VQULS'],
  ['Precept', 'Precept deJAAA', 'CBH2ITLUBJ7H5A4ZZOWCUJ6LSXSDVN3LAMKVJ3JWIQ6TT5YCYVNA2LDH'],
  ['Precept', 'Precept earnUSDC', 'CB3EELUOCAXATRGECNKX4YBOMJ7G3GMDC6C2DFVJ6VLPFO35FHGBBULJ'],
  ['Precept', 'Precept USPC', 'CAQUAPB65UWMBBXGLANN7PCJ5XI6W2RKNMP6EAD3BIWD2RYEU6G755NZ'],
  ['Precept', 'Precept XLM (old)', 'CAILFZ2MT74Y6MP6ZM7W7OJ4TQJBH6M7IDRPY3UMKQRCMPBYLGUW7DPF'],
  ['Precept', 'Precept XLM', 'CDOU4OEOBWACSNAH7T72IAR4JXJDNS4ZFVHT7TWILVKVBOR3DZT3VSK2'],
  ['Scheduled', 'Blent Covered Pool', 'CCH3BNZWTTBB2AKX6NT5OGKQSWP4UNBIKRTRMRDKKJLPMFKULHQZC3XD'],
];
/** The 15 opened pools of the census, as [name, address]. The one that a script opens and closes by the clock is left out. */
export const OPENED_POOLS: [string, string][] = DEMAND_POOLS.filter(([group]) => group !== 'Scheduled').map(([, name, id]) => [name, id]);
// Blend's v2 backstops: backstopV2 in blend-utils, and v2.1, which is not in blend-utils; Fixed v2.1's instance names it.
export const BACKSTOP_V2 = 'CAQQR5SWBXKIGZKPBZDH3KM5GQ5GUTPKB7JAFCINLZBC5WXPJKRG3IM7';
export const EXTRA_BACKSTOPS = ['CCS4AZ5ORM6VLLPJTJUFRNXWBMHOO3L5WHHRPL2ZMILE35ZDMQFHOQMJ'];
// zenith-protocols/pool-status-admin. It can't hand a pool over, but its owner sets the pool's status through it and can
// pass that ownership on with transfer_ownership and accept_ownership.
export const STATUS_ADMIN_WASM = '3dcd913e4583eb1bf5cf5dc0de197c5a77d944057cc7b4d7faf0379c2cb1b348';
export const BLEND_STATUS_SRC = 'https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/status.rs';
export const SECONDS_PER_LEDGER = 5; // approximate; used only for the "approx hours" column

// Blend v2 PoolStatus (pool/src/pool/status.rs)
export const STATUS_NAMES: Record<number, string> = {
  0: 'Admin_Active', 1: 'Active', 2: 'Admin_On_Ice', 3: 'On_Ice', 4: 'Admin_Frozen', 5: 'Frozen', 6: 'Setup',
};

export type Coverage = 'covered' | 'not-covered' | 'admin-locked' | 'unknown';
export type CanInstall = 'yes' | 'no' | 'unclear';
// How a Firebreak guardian would get to set the pool's status. null: a guardian already can.
export type InstallRoute = 'admin-key' | 'governor-vote' | 'status-admin-ownership' | 'none' | 'unclear';
export type AllowedStatus = 'Active' | 'On-Ice' | 'Frozen';

export interface GovernorInfo {
  vote_delay: number; vote_period: number; timelock: number; grace_period: number;
  emergency_delay_ledgers: number; approx_hours: number; council: string | null;
  quorum_bps: number; vote_threshold_bps: number;
}
export interface AccountInfo {
  exists: boolean;
  signers: { key: string; weight: number }[];
  thresholds: { low: number; med: number; high: number } | null;
  locked: boolean; // no signer with weight > 0 → cannot authorize anything
  can_sign: boolean; // total signer weight reaches the medium threshold (what Soroban require_auth checks)
}
// Who stands behind an address: a governor's voters, an account's signers, or a contract we can't see through.
export interface Controller { admin_type: 'governor' | 'contract' | 'account'; governor?: GovernorInfo; account?: AccountInfo }
export interface ContractAdminInfo {
  wasm: string | null; code: WasmInfo | null; owner: string | null;
  is_status_admin: boolean; // runs STATUS_ADMIN_WASM
  owner_control?: Controller; // read only for a status admin
}
export interface BackstopInfo {
  tokens: number; shares: number; blnd: number; usdc: number; // whole units (7 decimals)
  threshold_met: boolean;
  threshold_pct: number; // fifth root of (blnd^4 * usdc) / 100k^5, as a percent of Blend's minimum
}
// The Comet BLND-USDC LP behind a backstop. Blend values every pool's backstop through it.
export interface BackstopLp { token: string; total_supply: number; blnd: number; usdc: number }
export interface Reserve {
  asset: string; symbol: string | null; index: number | null; enabled: boolean | null; c_factor: number | null; l_factor: number | null;
  supplied: number | null; borrowed: number | null; // in whole tokens, interest included
  held: number | null; // the pool's own token balance: supplied - borrowed + backstop_credit, unless something is off
  backstop_credit: number | null; // interest that belongs to the backstop and has not been auctioned yet
  price: number | null; // from the pool's oracle. null: it gives none, or one Blend would refuse as too old
}
// In US dollars at the pool's own oracle prices. Assets without a price are named in not_priced and left out of the sums.
export interface Money { supplied_usd: number; borrowed_usd: number; held_usd: number; not_priced: string[]; ledger: number; time: number }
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
  money: Money | null; // null if a reserve or a balance could not be read
  firebreak: Coverage;
  can_install: CanInstall; install_route: InstallRoute | null; can_install_reason: string;
  status_allowed_now: AllowedStatus[] | null; // what Blend would accept from an admin; null if the backstop could not be read
  errors: string[];
  wasm?: string | null; // the hash of the pool's own code. Set by checkPool and by the demand snapshot, for lockFit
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
    council: council.ok ? String(council.value) : null, quorum_bps: v.quorum, vote_threshold_bps: v.vote_threshold,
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

async function controller(c: Chain, id: string): Promise<Controller> {
  if (!id.startsWith('C')) return { admin_type: 'account', account: await accountInfo(c, id) };
  const governor = await governorInfo(c, id);
  return governor ? { admin_type: 'governor', governor } : { admin_type: 'contract' };
}

interface ReserveValue {
  config: { index: number; enabled: boolean; c_factor: number; l_factor: number }; scalar: bigint;
  data: { b_supply: bigint; b_rate: bigint; d_supply: bigint; d_rate: bigint; backstop_credit: bigint; last_time: bigint };
}
const RATE = 10n ** 12n; // b_rate and d_rate have 12 decimals

/** The oracle's answer as a number, or null for no price, 0 or less, or one older than 24 h, which Blend refuses. */
export function usablePrice(quote: unknown, decimals: number, now: number): number | null {
  const q = quote as { price: bigint; timestamp: bigint } | null | undefined;
  return q && q.price > 0n && Number(q.timestamp) + 86_400 >= now ? Number(q.price) / 10 ** decimals : null;
}

export function poolMoney(reserves: Reserve[], ledger: number, time: number): Money | null {
  if (!reserves.length || reserves.some((r) => r.supplied === null || r.borrowed === null || r.held === null)) return null;
  const priced = reserves.filter((r) => r.price !== null);
  const sum = (k: 'supplied' | 'borrowed' | 'held') => priced.reduce((n, r) => n + r[k]! * r.price!, 0);
  return {
    supplied_usd: sum('supplied'), borrowed_usd: sum('borrowed'), held_usd: sum('held'),
    not_priced: reserves.filter((r) => r.price === null).map((r) => r.symbol ?? r.asset), ledger, time,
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

type Install = Pick<PoolRow, 'can_install' | 'install_route' | 'can_install_reason'>;
export function canInstall(p: PoolRow): Install {
  const say = (can_install: CanInstall, install_route: InstallRoute | null, can_install_reason: string): Install => ({ can_install, install_route, can_install_reason });
  if (p.firebreak === 'covered') return say('yes', null, "a Firebreak guardian can already set the pool's status");
  if (p.admin_type === 'account' && p.account) {
    if (p.account.locked) return say('no', 'none', 'admin key locked: no signer has weight > 0, so nobody can sign and the pool admin can never change');
    if (p.account.can_sign) return say('yes', 'admin-key', `admin is an account that can sign: ${signerText(p.account)}`);
    return say('unclear', 'unclear', 'admin account has signers but their weight is below the medium threshold');
  }
  if (p.admin_type === 'governor' && p.governor) return say('yes', 'governor-vote', voteText(p.governor));
  if (p.admin_type === 'contract') {
    const w = p.contract?.code;
    if (p.contract?.is_status_admin) {
      const { owner, owner_control: o } = p.contract;
      const what = `admin is a pool-status-admin contract (wasm ${STATUS_ADMIN_WASM.slice(0, 8)}). It can't hand the pool over, but its owner sets the pool's status`;
      if (!owner) return say('no', 'none', `${what}, and it has no owner any more, so nobody can`);
      if (o?.account?.locked) return say('no', 'none', `${what}. The owner ${owner} is locked: no signer has weight > 0`);
      const by = o?.account?.can_sign ? `an account that can sign: ${signerText(o.account)}` : o?.governor && voteText(o.governor);
      if (!by) return say('unclear', 'unclear', `${what}. Whether the owner ${owner} can sign could not be read`);
      return say('yes', 'status-admin-ownership', `${what} and can pass that ownership to a Firebreak guardian with transfer_ownership. The owner ${owner} is ${by}`);
    }
    if (!w) return say('unclear', 'unclear', 'admin is a contract whose code could not be read');
    return say('unclear', 'unclear', `admin is a contract (wasm ${p.contract!.wasm!.slice(0, 8)}${w.source_repo ? `, declares source ${w.source_repo}` : ''}) with functions ${w.functions.join(', ')}. Whether these can call the pool's propose_admin was not checked`);
  }
  return say('unclear', 'unclear', 'admin could not be read');
}
const signerText = (a: AccountInfo) => `${a.signers.map((s) => `${s.key.slice(0, 8)} weight ${s.weight}`).join(', ')}; medium threshold ${a.thresholds?.med}`;
const voteText = (g: GovernorInfo) => `a governor vote of about ${g.approx_hours} h (${g.emergency_delay_ledgers} ledgers)`;

export async function poolRow(c: Chain, name: string, id: string, guardians: string[]): Promise<PoolRow> {
  const row: PoolRow = {
    name, id, onchain_name: null, admin: null, admin_type: 'unknown', status: null, status_name: null, oracle: null,
    backstop: null, factory: null, factory_is_pool: null, backstop_q4w_pct: null, backstop_data: null, reserves: [], money: null,
    firebreak: 'unknown', can_install: 'unclear', install_route: 'unclear', can_install_reason: '', status_allowed_now: null, errors: [],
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
    if (bd.ok && typeof (bd.value as { blnd?: unknown }).blnd !== 'bigint') row.errors.push('backstop.pool_data: not the form of Blend v2');
    else if (bd.ok) {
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
    const dec = row.oracle ? await c.call(row.oracle, 'decimals') : null;
    let ledger = 0, time = 0;
    for (const asset of list.value as string[]) {
      const [r, sym] = await Promise.all([c.call(id, 'get_reserve', addr(asset)), c.call(asset, 'symbol')]);
      const [bal, quote] = await Promise.all([
        c.call(asset, 'balance', addr(id)),
        dec?.ok ? c.call(row.oracle!, 'lastprice', xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Stellar'), addr(asset)])) : null,
      ]);
      const v = r.ok ? (r.value as ReserveValue) : null, cf = v?.config;
      if (!r.ok) row.errors.push(`get_reserve ${asset}: ${r.error}`);
      if (!bal.ok) row.errors.push(`balance ${asset}: ${bal.error}`);
      if (r.ok) { ledger = Math.max(ledger, r.latestLedger); time = Math.max(time, Number(v!.data.last_time)); }
      row.reserves.push({
        asset, symbol: sym.ok ? String(sym.value) : null, index: cf?.index ?? null, enabled: cf?.enabled ?? null,
        c_factor: cf ? cf.c_factor / 1e7 : null, l_factor: cf ? cf.l_factor / 1e7 : null,
        supplied: v && Number(v.data.b_supply * v.data.b_rate / RATE) / Number(v.scalar),
        borrowed: v && Number(v.data.d_supply * v.data.d_rate / RATE) / Number(v.scalar),
        held: v && bal.ok ? Number(bal.value) / Number(v.scalar) : null,
        backstop_credit: v && Number(v.data.backstop_credit) / Number(v.scalar),
        price: v && quote?.ok && dec?.ok ? usablePrice(quote.value, Number(dec.value), Number(v.data.last_time)) : null,
      });
    }
    row.money = poolMoney(row.reserves, ledger, time);
  } else row.errors.push(`get_reserve_list: ${list.error}`);

  if (!admin.ok) row.errors.push(`get_admin: ${admin.error}`);
  else {
    row.admin = String(admin.value);
    Object.assign(row, await controller(c, row.admin));
    if (row.admin_type === 'contract') {
      const ai = await c.instance(row.admin);
      const owner = typeof ai?.storage.Owner === 'string' ? ai.storage.Owner : null;
      const is_status_admin = ai?.wasm === STATUS_ADMIN_WASM;
      row.contract = {
        wasm: ai?.wasm ?? null, code: ai?.wasm ? await c.wasmInfo(ai.wasm) : null, owner, is_status_admin,
        ...(is_status_admin && owner ? { owner_control: await controller(c, owner) } : {}),
      };
    }
    const setsStatus = row.contract?.is_status_admin && row.contract.owner ? row.contract.owner : row.admin;
    row.firebreak = guardians.includes(setsStatus) ? 'covered' : row.account?.locked ? 'admin-locked' : 'not-covered';
  }
  Object.assign(row, canInstall(row));
  return row;
}


export type PoolCheck = { found: true; row: PoolRow } | { found: false; why: 'bad-address' | 'no-contract' | 'not-blend' };

/** Reads one pool by address. A pool on Blend's own code counts only if a Blend v2 factory confirms it: a fake one could name its own backstop
 *  and factory. A fork's pool is known by the hash of its code alone, so its name is only what it calls itself. */
export async function checkPool(c: Chain, id: string, guardians: string[]): Promise<PoolCheck> {
  if (!StrKey.isValidContract(id)) return { found: false, why: 'bad-address' };
  const inst = await c.instance(id);
  if (!inst) return { found: false, why: 'no-contract' };
  const fork = ['BLNT V3', 'Precept'].includes(POOL_CODES[inst.wasm!]);
  const backstop = inst.storage.Backstop;
  if (!fork && (typeof backstop !== 'string' || ![BACKSTOP_V2, ...EXTRA_BACKSTOPS].includes(backstop))) return { found: false, why: 'not-blend' };
  const label = Object.entries(KNOWN_V2_POOLS).find(([, v]) => v === id)?.[0];
  const row = await poolRow(c, label ?? '', id, guardians);
  row.wasm = inst.wasm;
  if (fork) {
    // A fork's insurance fund answers in another form, and nothing we say about its pools needs it.
    row.errors = row.errors.filter((e) => !/^(backstop\.|factory\.|PoolFact|Backstop )/.test(e));
    if (row.can_install === 'yes') Object.assign(row, { can_install: 'unclear', can_install_reason: "the emergency stop was not tested on this pool's code" });
  } else {
    // A failed read is not a "no".
    if (row.factory_is_pool === null) throw new Error(row.errors[0] ?? 'the pool factory did not answer');
    if (!row.factory_is_pool) return { found: false, why: 'not-blend' };
  }
  if (!label) row.name = row.onchain_name ?? 'Unnamed pool';
  return { found: true, row };
}
