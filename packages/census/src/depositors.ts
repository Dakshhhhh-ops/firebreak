// npm run depositors [-- --list]
// How many accounts have money in the opened Blend-type pools. Two steps:
// 1. Who has an entry there: from the network's own state files, which hold every entry of the ledger. It streams about 5 GB and stores only the
//    addresses, in out/, which git ignores. Done on the first run and with --list.
// 2. What each one has there now, from a public server, and whether it adds up to what the pool itself says it holds. About two minutes.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { createGunzip } from 'node:zlib';
import { Contract, StrKey, scValToNative, xdr } from '@stellar/stellar-sdk';
import { addr, Chain, MAINNET_RPC_BACKUP } from './chain.ts';
import { DEMAND_POOLS } from './demand.ts';
import { usablePrice } from './pool.ts';
import { liveTransport } from './transport.ts';

export const ARCHIVE = 'https://history.stellar.org/prd/core-live/core_live_001';

/** The 15 opened pools of the census, as [name, address]. The one that a script opens and closes by the clock is left out. */
export const OPENED_POOLS: [string, string][] = DEMAND_POOLS.filter(([group]) => group !== 'Scheduled').map(([, name, id]) => [name, id]);

/** A pool keeps one entry for each user. The numbers are shares, by the reserve's index. A plain deposit is `supply`. */
export type Positions = Record<'supply' | 'collateral' | 'liabilities', Record<string, bigint>>;
export const isDeposit = (p: Positions) => [p.supply, p.collateral].some((m) => Object.values(m).some((n) => n > 0n));

/** What one share of a reserve is worth now. price is null if the pool's price feed gives none, or one Blend would refuse as too old. */
export interface ReserveNow { index: number; symbol: string | null; rate: bigint; scalar: bigint; supplied: bigint; price: number | null }

async function poolNow(c: Chain, pool: string): Promise<{ lends: boolean; reserves: ReserveNow[] }> {
  const ask = async (id: string, fn: string, ...args: xdr.ScVal[]) => {
    const r = await c.call(id, fn, ...args);
    if (!r.ok) throw new Error(`${id} ${fn}: ${r.error}`);
    return r.value as any;
  };
  const [{ oracle, status }, list] = await Promise.all([ask(pool, 'get_config'), ask(pool, 'get_reserve_list')]);
  const decimals = await c.call(oracle, 'decimals');
  const reserves = await Promise.all((list as string[]).map(async (asset) => {
    const [r, symbol, quote] = await Promise.all([
      ask(pool, 'get_reserve', addr(asset)), c.call(asset, 'symbol'),
      c.call(oracle, 'lastprice', xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Stellar'), addr(asset)])),
    ]);
    return {
      index: r.config.index, symbol: symbol.ok ? String(symbol.value).replace(/^native$/, 'XLM') : null, rate: r.data.b_rate, scalar: r.scalar, supplied: r.data.b_supply,
      price: quote.ok && decimals.ok ? usablePrice(quote.value, Number(decimals.value), Number(r.data.last_time)) : null,
    };
  }));
  return { lends: status < 2, reserves };
}

/** What somebody has put in, with interest. Debt is not taken off. usd leaves out what has no price. */
export function depositOf(p: Pick<Positions, 'supply' | 'collateral'>, reserves: ReserveNow[]): { usd: number; no_price: boolean } {
  let usd = 0, no_price = false;
  for (const r of reserves) {
    const shares = (p.supply[r.index] ?? 0n) + (p.collateral[r.index] ?? 0n);
    if (shares && r.price === null) no_price = true;
    usd += (Number((shares * r.rate) / 10n ** 12n) / Number(r.scalar)) * (r.price ?? 0);
  }
  return { usd, no_price };
}

/** A download that goes on where it broke off. */
export async function* bytes(url: string): AsyncGenerator<Uint8Array> {
  for (let at = 0, failed = 0; ;) {
    try {
      const res = await fetch(url, at ? { headers: { range: `bytes=${at}-` } } : {});
      if (res.status !== (at ? 206 : 200)) throw new Error(`${url}: HTTP ${res.status}`);
      for await (const part of res.body as any) { at += part.length; failed = 0; yield part; }
      return;
    } catch (e) {
      if (++failed > 6) throw e;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** failed));
    }
  }
}

export interface Entry { pool: string; key: string; name: string; of: string | null; gone: boolean; value: unknown } // as [Positions, an address] or [ResData, a token]
const CONTRACT_DATA = 6; // the ledger's kinds of entries, sorted by this number in every state file

/** The contract data of `pools` in one unpacked state file. It may arrive in pieces of any size. */
export async function* poolEntries(file: AsyncIterable<Uint8Array>, pools: string[], type: { fromXDR(b: Uint8Array): any }): AsyncGenerator<Entry> {
  const ids = new Map(pools.map((id) => [Buffer.from(StrKey.decodeContract(id)).toString('latin1'), id]));
  let rest: Buffer = Buffer.alloc(0);
  for await (const part of file) {
    rest = Buffer.concat([rest, part]);
    let at = 0;
    for (let n; at + 4 <= rest.length && at + 4 + (n = rest.readUInt32BE(at) & 0x7fffffff) <= rest.length; at += 4 + n) {
      // A record is a whole entry (0 or 2), or only the key of one that left this list (1). A negative number is the file's head.
      const kind = rest.readInt32BE(at + 4), whole = kind !== 1;
      if (kind < 0) continue;
      const sort = rest.readUInt32BE(at + (whole ? 12 : 8)), from = at + (whole ? 24 : 16);
      if (sort > CONTRACT_DATA) return;
      const pool = sort === CONTRACT_DATA && ids.get(rest.toString('latin1', from, from + 32));
      if (!pool) continue;
      const e = type.fromXDR(rest.subarray(at + 4, at + 4 + n)), d = (e.liveEntry ?? e.initEntry ?? e.archivedEntry)?.data.contractData, k = d ?? (e.deadEntry ?? e.key).contractData;
      const name = k.key.type === 'scvLedgerKeyContractInstance' ? null : scValToNative(k.key);
      yield {
        pool, key: `${pool} ${k.durability.name ?? k.durability} ${k.key.toXDR('base64')}`, gone: !d, value: d && name ? scValToNative(d.val) : null,
        ...(Array.isArray(name) ? { name: String(name[0]), of: String(name[1]) } : { name: String(name), of: null }),
      };
    }
    rest = rest.subarray(at);
  }
}

interface Sums { reserves: number; deposits_exact: number; debts_exact: number }
type Listing = { ledger: number; users: Record<string, string[]>; put_aside: number; sums: Sums };

/** Do everybody's shares add up to the pool's own totals, to the last unit? All of it comes from one ledger, so nothing may be missing. */
export function addUp(entries: Entry[], pools: string[]): Sums {
  const out: Sums = { reserves: 0, deposits_exact: 0, debts_exact: 0 };
  for (const id of pools) {
    const mine = entries.filter((e) => e.pool === id), users = mine.filter((e) => e.name === 'Positions').map((e) => e.value as Positions);
    const tokens = mine.find((e) => e.name === 'ResList')!.value as string[];
    for (const r of mine.filter((e) => e.name === 'ResData')) {
      const i = tokens.indexOf(r.of!), says = r.value as { b_supply: bigint; d_supply: bigint }, sum = (k: keyof Positions) => users.reduce((n, p) => n + (p[k][i] ?? 0n), 0n);
      out.reserves++;
      if (sum('supply') + sum('collateral') === says.b_supply) out.deposits_exact++;
      if (sum('liabilities') === says.d_supply) out.debts_exact++;
    }
  }
  return out;
}

/** Every address with an entry in one of the pools, as of the newest state files. */
async function list(pools: string[]): Promise<Listing> {
  const state: any = await (await fetch(`${ARCHIVE}/.well-known/stellar-history.json`)).json();
  // What nobody used for months is in the second list. In both, the newest file that mentions an entry is right.
  const jobs = [['currentBuckets', xdr.BucketEntry], ['hotArchiveBuckets', xdr.HotArchiveBucketEntry]].flatMap(([name, type]: any[], i) =>
    state[name].flatMap((l: any) => [l.curr, l.snap]).filter((h: string) => !/^0+$/.test(h)).map((h: string) => ({ i, h, type, found: [] as Entry[] })));
  const todo = [...jobs].reverse();
  let done = 0;
  await Promise.all([1, 2, 3, 4].map(async () => {
    for (let j; (j = todo.shift());) {
      const src = Readable.from(bytes(`${ARCHIVE}/bucket/${j.h.slice(0, 2)}/${j.h.slice(2, 4)}/${j.h.slice(4, 6)}/bucket-${j.h}.xdr.gz`)), unpacked = createGunzip();
      src.on('error', (e) => unpacked.destroy(e));
      for await (const e of poolEntries(src.pipe(unpacked), pools, j.type)) j.found.push(e);
      src.destroy();
      console.error(`${++done} of ${jobs.length} state files`);
    }
  }));
  const seen = new Set<string>(), left: Entry[][] = [0, 1].map((i) => jobs.filter((j) => j.i === i).flatMap((j) => j.found).filter((e) => {
    const key = `${i} ${e.key}`, first = !seen.has(key);
    seen.add(key);
    return first && !e.gone;
  }));
  const users = (from: Entry[], id: string) => from.filter((e) => e.pool === id && e.name === 'Positions' && isDeposit(e.value as Positions)).map((e) => e.of!), all = left.flat();
  return {
    ledger: state.currentLedger, users: Object.fromEntries(pools.map((id) => [id, users(all, id)])),
    put_aside: pools.reduce((n, id) => n + users(left[1], id).length, 0), sums: addUp(all, pools),
  };
}

interface Sizes { over_1: number; over_100: number; over_1000: number }
export interface PoolCount {
  pool: string; lends: boolean; accounts: number; ordinary: Sizes; contracts: Sizes; plain_over_1: number; collateral_over_1: number; owe_nothing_over_1: number;
  only_without_price: number; usd: number; contracts_usd: number; plain_usd: number; median_usd: number; largest_pct: number; ten_largest_pct: number;
  reserves: { symbol: string | null; counted: string; pool_says: string; missing_pct: number; priced: boolean }[]; // shares. This is the test of the count
}
const over = (usd: number[]): Sizes => ({ over_1: usd.filter((v) => v > 1).length, over_100: usd.filter((v) => v > 100).length, over_1000: usd.filter((v) => v > 1000).length });

export function countPool(pool: string, lends: boolean, users: Map<string, Positions>, reserves: ReserveNow[]): PoolCount {
  const none = {}, all = [...users].filter(([, p]) => isDeposit(p)).map(([who, p]) => ({
    contract: who.startsWith('C'), owes: Object.values(p.liabilities).some((n) => n > 0n), ...depositOf(p, reserves),
    plain: depositOf({ ...p, collateral: none }, reserves).usd, collateral: depositOf({ ...p, supply: none }, reserves).usd,
  })).sort((a, b) => b.usd - a.usd);
  const sum = (v: number[]) => v.reduce((n, x) => n + x, 0), big = all.filter((a) => a.usd > 1), usd = sum(all.map((a) => a.usd));
  const top = (n: number) => usd && (100 * sum(all.slice(0, n).map((a) => a.usd))) / usd;
  return {
    pool, lends, accounts: all.length, ordinary: over(all.filter((a) => !a.contract).map((a) => a.usd)), contracts: over(all.filter((a) => a.contract).map((a) => a.usd)),
    plain_over_1: over(all.map((a) => a.plain)).over_1, collateral_over_1: over(all.map((a) => a.collateral)).over_1, owe_nothing_over_1: big.filter((a) => !a.owes).length,
    only_without_price: all.filter((a) => a.usd <= 1 && a.no_price).length,
    usd, contracts_usd: sum(all.filter((a) => a.contract).map((a) => a.usd)), plain_usd: sum(all.map((a) => a.plain)),
    median_usd: big.length ? (big[(big.length - 1) >> 1].usd + big[big.length >> 1].usd) / 2 : 0, largest_pct: top(1), ten_largest_pct: top(10),
    reserves: reserves.map((r) => {
      const counted = [...users.values()].reduce((n, p) => n + (p.supply[r.index] ?? 0n) + (p.collateral[r.index] ?? 0n), 0n);
      return { symbol: r.symbol, counted: `${counted}`, pool_says: `${r.supplied}`, missing_pct: r.supplied ? Number(((r.supplied - counted) * 1_000_000n) / r.supplied) / 10_000 : 0, priced: r.price !== null };
    }),
  };
}

type Both = { ordinary: Sizes; contracts: Sizes };
export interface Result { read_at: string; ledger: number; listed: Sums & { ledger: number; put_aside: number }; all_15: Both; that_lend: Both; pools: PoolCount[] }

/** The two tables of depositors/README.md. */
export function tables({ pools }: Result): string {
  const n = (x: number, digits = 0) => x.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const sizes = (s: Sizes) => [s.over_1, s.over_100, s.over_1000].map((x) => n(x)), row = (...cells: string[]) => `| ${cells.join(' | ')} |`;
  const sorted = [...pools].sort((a, b) => Number(b.lends) - Number(a.lends) || b.usd - a.usd);
  return [
    row('Pool', 'New loans', 'Accounts over $1', 'over $100', 'over $1,000', 'Contracts over $1', 'over $100', 'over $1,000', 'All deposits', 'Median', 'Largest', 'Ten largest'), row(...Array(12).fill('---')),
    ...sorted.map((p) => row(p.pool, p.lends ? '**on**' : 'off', ...sizes(p.ordinary), ...sizes(p.contracts), `$${n(p.usd)}`, `$${n(p.median_usd, 2)}`, `${n(p.largest_pct, 1)}%`, `${n(p.ten_largest_pct, 1)}%`)),
    '', row('Pool', 'Any deposit', 'Plain deposit over $1', 'Collateral over $1', 'Over $1 and no debt', 'Plain deposits', 'Held by contracts'), row(...Array(7).fill('---')),
    ...sorted.map((p) => row(p.pool, n(p.accounts), n(p.plain_over_1), n(p.collateral_over_1), n(p.owe_nothing_over_1), `$${n(p.plain_usd)}`, `$${n(p.contracts_usd)}`)),
  ].join('\n');
}

/** The entries of these addresses in one pool as they are now, 200 to a request. */
async function positions(c: Chain, pool: string, who: string[]): Promise<Map<string, Positions>> {
  const out = new Map<string, Positions>(), contract = new Contract(pool).address().toScAddress();
  const starts = Array.from({ length: Math.ceil(who.length / 200) }, (_, i) => i * 200);
  // Four requests at a time.
  await Promise.all([1, 2, 3, 4].map(async () => { for (let i; (i = starts.shift()) !== undefined;) {
    const keys = who.slice(i, i + 200).map((a) => xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
      contract, key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Positions'), addr(a)]), durability: xdr.ContractDataDurability.persistent,
    })).toXDR('base64'));
    for (const e of ((await c.t.rpc(c.rpcUrl, 'getLedgerEntries', { keys })) as { entries?: { key: string; xdr: string }[] }).entries ?? [])
      out.set(who[i + keys.indexOf(e.key)], scValToNative((xdr.LedgerEntryData.fromXDR(e.xdr, 'base64') as any).contractData.val) as Positions);
  } }));
  return out;
}

if (import.meta.main) {
  const dir = join(import.meta.dirname, '..'), saved = join(dir, 'out', 'depositors-list.json');
  if (process.argv.includes('--list') || !existsSync(saved)) {
    const found = await list(OPENED_POOLS.map(([, id]) => id));
    mkdirSync(join(dir, 'out'), { recursive: true });
    writeFileSync(saved, JSON.stringify(found));
  }
  const { ledger, users, put_aside, sums } = JSON.parse(readFileSync(saved, 'utf8')) as Listing;
  const c = new Chain(liveTransport(), MAINNET_RPC_BACKUP), pools: PoolCount[] = [], read_at = new Date().toISOString();
  const worth = new Map<string, { all: number; lend: number }>(); // by address, over several pools
  for (const [name, id] of OPENED_POOLS) {
    const now = await positions(c, id, users[id]), { lends, reserves } = await poolNow(c, id);
    pools.push(countPool(name, lends, now, reserves));
    for (const [who, p] of now) {
      const { usd } = depositOf(p, reserves), w = worth.get(who) ?? { all: 0, lend: 0 };
      worth.set(who, { all: w.all + usd, lend: w.lend + (lends ? usd : 0) });
    }
  }
  const together = (k: 'all' | 'lend') => {
    const [contracts, ordinary] = [true, false].map((is) => over([...worth].filter(([who]) => who.startsWith('C') === is).map(([, w]) => w[k])));
    return { ordinary, contracts };
  };
  const result: Result = { read_at, ledger: c.latestLedger, listed: { ledger, put_aside, ...sums }, all_15: together('all'), that_lend: together('lend'), pools };
  writeFileSync(join(dir, 'depositors', 'results.json'), JSON.stringify(result, null, 1) + '\n');
  console.log(tables(result)); // for depositors/README.md
}
