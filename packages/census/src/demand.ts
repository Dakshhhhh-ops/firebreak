// Every real use of the stop on the opened Blend-type pools: when, from what to what, by whom, and how long until it was undone.
import { Chain, MAINNET_RPC_BACKUP } from './chain.ts';
import { NOT_LISTED, factsOf, fitOf, type Fit, type FitFacts } from './fit.ts';
import { LEDGER_ARCHIVE, poolHistory, type LedgerSource, type PoolWrite } from './history.ts';
import { KNOWN_V2_POOLS, STATUS_NAMES, poolRow, type PoolRow } from './pool.ts';
import type { Transport } from './transport.ts';

export type Group = 'Blend v2' | 'BLNT V3' | 'Precept' | 'Scheduled';
export const COVER_SCRIPT = 'https://github.com/ddombrowsky/blend-utils/blob/main/pool/cover-hours.sh'; // opens and closes the scheduled pool
export const DEMAND_SOURCES = [
  'https://github.com/DefiLlama/DefiLlama-Adapters/blob/main/projects/blnt-v3/index.js', // BLNT V3
  'https://github.com/Templar-Protocol/precept/blob/main/registry/mainnet.jsonl', // Precept
  COVER_SCRIPT,
  LEDGER_ARCHIVE,
];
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

// What the tables need of a pool today, and nothing about who holds which key.
export interface PoolNow extends FitFacts, Pick<PoolRow, 'admin'> {
  supplied_usd: number | null; borrowed_usd: number | null; not_priced: string[]; ledger: number | null;
}
export interface DemandPool { group: Group; name: string; id: string; now: PoolNow; writes: PoolWrite[] }
export interface DemandSnapshot { generated_at: string; network: 'mainnet'; rpc: string; latest_ledger: number; sources: string[]; pools: DemandPool[] }

export async function runDemand(t: Transport, ledgers: LedgerSource, log: (s: string) => void = () => {}): Promise<DemandSnapshot> {
  const c = new Chain(t, MAINNET_RPC_BACKUP);
  const pools: DemandPool[] = [];
  const read = async ([group, name, id]: [Group, string, string]): Promise<DemandPool> => {
    const last = await c.lastWrite(id);
    if (last === null) throw new Error(`${name}: no pool at ${id}`);
    const p = { ...(await poolRow(c, name, id, [])), wasm: (await c.instance(id))!.wasm };
    const writes = await poolHistory(id, last, ledgers);
    checkWrites(name, writes, p.status);
    log(`${name}: ${writes.length} writes since ${writes[0].time.slice(0, 10)}`);
    const facts = factsOf(p);
    // Where we don't list who would sign, we don't list how many signed either. Each count is on the transaction that its row links to.
    const hide = fitOf(facts).signatures === NOT_LISTED;
    const now: PoolNow = {
      ...facts, supplied_usd: p.money?.supplied_usd ?? null, borrowed_usd: p.money?.borrowed_usd ?? null, not_priced: p.money?.not_priced ?? [], ledger: p.money?.ledger ?? null,
      admin: p.admin, ...(hide ? { signers: null } : {}),
    };
    return { group, name, id, now, writes: hide ? writes.map((w) => ({ ...w, signatures: null })) : writes };
  };
  // Four at a time: each walk holds a whole ledger in memory.
  for (let i = 0; i < DEMAND_POOLS.length; i += 4) pools.push(...(await Promise.all(DEMAND_POOLS.slice(i, i + 4).map(read))));
  return { generated_at: new Date().toISOString(), network: 'mainnet', rpc: c.rpcUrl, latest_ledger: c.latestLedger, sources: DEMAND_SOURCES, pools };
}

/** Each write must start where the one before it ended, from the creation to the status the pool has now. */
export function checkWrites(name: string, writes: PoolWrite[], now: number | null): void {
  if (writes[0]?.before !== null) throw new Error(`${name}: the history doesn't start at the pool's creation`);
  for (let i = 1; i < writes.length; i++) if (writes[i].before !== writes[i - 1].after) throw new Error(`${name}: a write is missing before ledger ${writes[i].ledger}`);
  if (writes.at(-1)!.after !== now) throw new Error(`${name}: the status changed while it was read, run it again`);
}

// What a pool lets people do. 0 and 1: everything. 2 and 3: no new loans. 4 and 5: no new loans or deposits.
export const level = (status: number) => status >> 1;

export interface StatusChange extends PoolWrite {
  group: Group; pool: string; before: number;
  // first: the pool left setup. stop: borrowing went off. start: borrowing came back. tighter, looser: between on-ice and frozen.
  // relabel: another status with the same effect.
  kind: 'first' | 'stop' | 'start' | 'tighter' | 'looser' | 'relabel';
  // The first later change that takes the effect back: the pool is as open again as before a closing, or closed further after an opening.
  undone: { ledgers: number; seconds: number; by: PoolWrite['by']; signatures: number | null; tx: string } | null;
}

export function statusChanges({ group, name, writes }: Pick<DemandPool, 'group' | 'name' | 'writes'>): StatusChange[] {
  return writes.flatMap((w, i) => {
    if (w.before === null || w.before === w.after) return [];
    const from = level(w.before), to = level(w.after);
    const kind = w.before === 6 ? 'first' : from === to ? 'relabel' : from === 0 ? 'stop' : to === 0 ? 'start' : to > from ? 'tighter' : 'looser';
    const back = kind === 'first' || kind === 'relabel' ? undefined : writes.slice(i + 1).find((x) => (to > from ? level(x.after) <= from : level(x.after) > to));
    const undone = back ? { ledgers: back.ledger - w.ledger, seconds: (Date.parse(back.time) - Date.parse(w.time)) / 1000, by: back.by, signatures: back.signatures, tx: back.tx } : null;
    return [{ ...w, before: w.before, group, pool: name, kind, undone }];
  });
}

export interface DemandTotals {
  pools: number; changes: number; opened: number; stops: number; stops_admin: number; stops_rule: number; starts: number;
  tighter: number; looser: number; relabel: number; stops_undone: number; pools_stopped: number; no_change: number; first: string; last: string;
  shortest_stop: number; longest_stop: number; // seconds, of the stops that were undone
}
/** The pool that a script opens and closes by the clock is left out, so that its timetable doesn't pass for incidents. */
export function totals(s: DemandSnapshot): DemandTotals {
  const pools = s.pools.filter((p) => p.group !== 'Scheduled');
  const c = pools.flatMap(statusChanges), n = (f: (x: StatusChange) => boolean) => c.filter(f).length;
  const times = c.map((x) => x.time).sort(), lengths = c.flatMap((x) => (x.kind === 'stop' && x.undone ? [x.undone.seconds] : []));
  return {
    pools: pools.length, changes: c.length, opened: n((x) => x.kind === 'first'), stops: n((x) => x.kind === 'stop'),
    stops_admin: n((x) => x.kind === 'stop' && x.by === 'admin'), stops_rule: n((x) => x.kind === 'stop' && x.by === 'rule'),
    starts: n((x) => x.kind === 'start'), tighter: n((x) => x.kind === 'tighter'), looser: n((x) => x.kind === 'looser'), relabel: n((x) => x.kind === 'relabel'),
    stops_undone: n((x) => x.kind === 'stop' && !!x.undone), pools_stopped: new Set(c.filter((x) => x.kind === 'stop').map((x) => x.pool)).size,
    no_change: pools.flatMap((p) => p.writes).filter((w) => w.by && w.before === w.after).length,
    first: times[0], last: times.at(-1)!, shortest_stop: Math.min(...lengths), longest_stop: Math.max(...lengths),
  };
}

export interface PoolFit extends Fit { name: string; id: string; supplied_usd: number; borrowed_usd: number }
export interface FitTable {
  read_at: string; ledger: number; supplied_usd: number; borrowed_usd: number;
  // The pools that lend today and have a lock that fits.
  now: { pools: number; supplied_usd: number; borrowed_usd: number; supplied_pct: number; borrowed_pct: number };
  pools: PoolFit[];
}
/** Which lock fits each opened pool, most money first, and how much of all the money is in pools that lend today and have one. */
export function fitTable(s: DemandSnapshot): FitTable {
  const pools = s.pools.filter((p) => p.group !== 'Scheduled').map((p): PoolFit => ({
    name: p.name, id: p.id, supplied_usd: p.now.supplied_usd ?? 0, borrowed_usd: p.now.borrowed_usd ?? 0, ...fitOf(p.now),
  })).sort((a, b) => b.supplied_usd - a.supplied_usd);
  const sum = (list: PoolFit[], k: 'supplied_usd' | 'borrowed_usd') => list.reduce((n, p) => n + p[k], 0);
  const open = pools.filter((p) => p.lends && p.lock.startsWith('door'));
  const pct = (k: 'supplied_usd' | 'borrowed_usd') => Math.round((sum(open, k) / sum(pools, k)) * 1000) / 10;
  return {
    read_at: s.generated_at, ledger: s.latest_ledger, supplied_usd: sum(pools, 'supplied_usd'), borrowed_usd: sum(pools, 'borrowed_usd'),
    now: { pools: open.length, supplied_usd: sum(open, 'supplied_usd'), borrowed_usd: sum(open, 'borrowed_usd'), supplied_pct: pct('supplied_usd'), borrowed_pct: pct('borrowed_usd') },
    pools,
  };
}

export const statusText = (n: number | null) => (n === null ? '-' : `${n} ${STATUS_NAMES[n] ?? ''}`.trim());
