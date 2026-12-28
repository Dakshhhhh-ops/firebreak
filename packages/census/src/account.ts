// What one account has in the opened pools, and what each of those pools does with a price. All of it from reads.
// Used by depositors.ts, the "Check a pool" page and /api/account, so nothing here may import from node.
import { Contract, scValToNative, xdr } from '@stellar/stellar-sdk';
import { addr, Chain } from './chain.ts';
import { checkPool, OPENED_POOLS, usablePrice, type PoolRow } from './pool.ts';
import { namedSources, type PriceSource } from './prices.ts';
import type { Transport } from './transport.ts';

/** A pool keeps one entry for each user. The numbers are shares, by the reserve's index. A plain deposit is `supply`. */
export type Positions = Record<'supply' | 'collateral' | 'liabilities', Record<string, bigint>>;
export const isDeposit = (p: Positions) => [p.supply, p.collateral].some((m) => Object.values(m).some((n) => n > 0n));

/** The name of a user's entry in a pool, for getLedgerEntries. */
export const positionKey = (pool: string, who: string) => xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
  contract: new Contract(pool).address().toScAddress(), key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Positions'), addr(who)]), durability: xdr.ContractDataDurability.persistent,
})).toXDR('base64');
export const readPositions = (entry: string) => scValToNative((xdr.LedgerEntryData.fromXDR(entry, 'base64') as any).contractData.val) as Positions;

/** What one share of a reserve is worth now, of a deposit and of a debt. price is null if the pool's price feed gives none, or one Blend would refuse as too old. */
export interface ReserveNow { asset: string; index: number; symbol: string | null; rate: bigint; debt_rate: bigint; scalar: bigint; supplied: bigint; price: number | null }

export async function poolNow(c: Chain, pool: string): Promise<{ status: number; oracle: string; reserves: ReserveNow[] }> {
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
      asset, index: r.config.index, symbol: symbol.ok ? String(symbol.value).replace(/^native$/, 'XLM') : null,
      rate: r.data.b_rate, debt_rate: r.data.d_rate, scalar: r.scalar, supplied: r.data.b_supply,
      price: quote.ok && decimals.ok ? usablePrice(quote.value, Number(decimals.value), Number(r.data.last_time)) : null,
    };
  }));
  return { status, oracle, reserves };
}

/** Shares in whole tokens, interest included. */
const tokens = (shares: bigint, rate: bigint, scalar: bigint) => Number((shares * rate) / 10n ** 12n) / Number(scalar);
const lentShares = (p: Pick<Positions, 'supply' | 'collateral'>, index: number) => (p.supply[index] ?? 0n) + (p.collateral[index] ?? 0n);

/** What somebody has put in, with interest. Debt is not taken off. usd leaves out what has no price. */
export function depositOf(p: Pick<Positions, 'supply' | 'collateral'>, reserves: ReserveNow[]): { usd: number; no_price: boolean } {
  let usd = 0, no_price = false;
  for (const r of reserves) {
    const shares = lentShares(p, r.index);
    if (shares && r.price === null) no_price = true;
    usd += tokens(shares, r.rate, r.scalar) * (r.price ?? 0);
  }
  return { usd, no_price };
}

/** One token that an account lent to a pool, or borrowed there, or both. In whole tokens. */
export interface Holding { asset: string; symbol: string | null; lent: number; borrowed: number; price: number | null }
export function holdingsOf(p: Positions, reserves: ReserveNow[]): Holding[] {
  return reserves.flatMap((r) => {
    const lent = lentShares(p, r.index), debt = p.liabilities[r.index] ?? 0n;
    return lent || debt ? [{ asset: r.asset, symbol: r.symbol, lent: tokens(lent, r.rate, r.scalar), borrowed: tokens(debt, r.debt_rate, r.scalar), price: r.price }] : [];
  });
}

export type NamedSource = PriceSource & { symbol: string | null };
/** `row` and `prices` are null if they could not be read. The amounts are still right then. `prices` has all tokens of the pool. */
export interface InPool { name: string; id: string; status: number; holdings: Holding[]; row: PoolRow | null; prices: NamedSource[] | null }
export interface AccountCheck {
  ledger: number;
  found: InPool[];
  /** has: we saw that the account has something there, but not how much. Otherwise not even that could be read. */
  failed: { name: string; id: string; has: boolean }[];
}

const AT_ONCE = 6;
/** Several steps ask a pool the same thing. This sends each question once, and only a few at a time: public servers refuse more. */
function gently(t: Transport): Transport {
  const asked = new Map<string, Promise<unknown>>(), waiting: (() => void)[] = [];
  let free = AT_ONCE;
  const send = async (ask: () => Promise<unknown>) => {
    if (free) free--; else await new Promise<void>((go) => waiting.push(go));
    try { return await ask(); } finally { const next = waiting.shift(); if (next) next(); else free++; }
  };
  const keep = (key: string, ask: () => Promise<unknown>) => asked.get(key) ?? asked.set(key, send(ask)).get(key)!;
  return { getJson: (url) => keep(url, () => t.getJson(url)), rpc: (url, method, params) => keep(`${method} ${JSON.stringify(params)}`, () => t.rpc(url, method, params)) };
}

/** Looks for one account in all opened pools. Throws if none of them could be read. `onFound` hears the names early, because the rest takes several seconds. */
export async function checkAccount(t: Transport, rpcUrl: string, who: string, onFound: (names: string[]) => void = () => {}): Promise<AccountCheck> {
  const c = new Chain(gently(t), rpcUrl);
  // Each pool's own entry is asked for as well. If the server leaves that one out, the missing position beside it says nothing.
  const keys = OPENED_POOLS.map(([, id]) => [new Contract(id).getFootprint().toXDR('base64'), positionKey(id, who)]);
  const r = (await c.t.rpc(rpcUrl, 'getLedgerEntries', { keys: keys.flat() })) as { entries?: { key: string; xdr: string }[]; latestLedger: number };
  c.latestLedger = r.latestLedger;
  const entries = new Map(r.entries?.map((e) => [e.key, e.xdr]));

  const out: AccountCheck = { ledger: 0, found: [], failed: [] }, inside: { name: string; id: string; p: Positions }[] = [];
  OPENED_POOLS.forEach(([name, id], i) => {
    const [pool, position] = keys[i].map((k) => entries.get(k));
    if (!pool) return out.failed.push({ name, id, has: false });
    const p = position && readPositions(position);
    if (p && (isDeposit(p) || Object.values(p.liabilities).some((n) => n > 0n))) inside.push({ name, id, p });
  });
  if (out.failed.length === OPENED_POOLS.length) throw new Error('the server knows none of the pools');
  if (inside.length) onFound(inside.map((x) => x.name));

  const read = await Promise.all(inside.map(async ({ name, id, p }): Promise<InPool | null> => {
    const now = await poolNow(c, id).catch(() => null);
    if (!now) return null;
    const [check, prices] = await Promise.all([checkPool(c, id, []).catch(() => null), namedSources(c, now.oracle, now.reserves.map((r) => r.asset)).catch(() => null)]);
    return { name, id, status: now.status, holdings: holdingsOf(p, now.reserves), row: check?.found ? check.row : null, prices: prices && prices.map((x, i) => ({ ...x, symbol: now.reserves[i].symbol })) };
  }));
  read.forEach((x, i) => (x ? out.found.push(x) : out.failed.push({ name: inside[i].name, id: inside[i].id, has: true })));
  // Pools that lend come first.
  out.found.sort((a, b) => Number(b.status < 2) - Number(a.status < 2));
  out.ledger = c.latestLedger;
  return out;
}
