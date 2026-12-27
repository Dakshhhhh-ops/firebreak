// What can still be changed on a pool, and what a wrong price would allow. All of it from reads.
import type { Chain } from './chain.ts';
import type { PoolRow, Reserve } from './pool.ts';
import type { PriceSource } from './prices.ts';

// Blend's v2 pool code, the same bytes as vendor/blend-v2/pool.wasm. It sets the price source once, in execute_initialize, and has no
// function that changes it: execute_update_pool leaves it alone (blend-contracts-v2, pool/src/pool/config.rs).
export const BLEND_POOL_WASM = 'a41fc53d6753b6c04eb15b021c55052366a4c8e0e21bc72700f461264ec1350e';
export type PoolCode = 'Blend v2' | 'BLNT V3' | 'Precept';
/** The pool codes the lock was tested on, by the hash of their wasm. */
export const POOL_CODES: Record<string, PoolCode> = {
  [BLEND_POOL_WASM]: 'Blend v2',
  '0e4f8f45b94e6b0d017a496ac5620ad0e3f866533cf45acd2b070bedda1e7356': 'BLNT V3',
  acf7a128074d4d9c34b4ac4e8ab46cc1148eb353eb3908ad0faf922851728086: 'Precept',
};
// Builds of oracle-aggregator that have no function to edit or remove an asset. add_asset and add_base_asset on an asset that is
// already there fail with AssetExists (103): simulated on mainnet against each of the three on 24 Dec 2026.
export const ADD_ONLY_ADAPTERS = [
  '41df04894bf2d8291492326f7a6ab9c90a90cc9828e31990ce8aeeab42680bfd', '8cf43882ff2e6757bef1900973ab26efb1b42b832a640a320a9b881fa501cf76',
  '65300c006c7b0151043be891f1f99872a25b20529d929db38fdfed96af966ff2',
];
export interface Locks { oracle_fixed: boolean; adapter_add_only: boolean } // false: not known to be so

export async function priceLocks(c: Chain, p: PoolRow): Promise<Locks> {
  const [pool, oracle] = await Promise.all([c.instance(p.id), p.oracle ? c.instance(p.oracle) : null]);
  return { oracle_fixed: pool?.wasm === BLEND_POOL_WASM, adapter_add_only: ADD_ONLY_ADAPTERS.includes(oracle?.wasm ?? '') };
}

/** The Forex pool gives tokens it won't lend against a factor of 0.0000001 instead of 0. Below this, a price would have to be 1,000 times wrong. */
const NEGLIGIBLE = 0.001;

export interface Jump {
  asset: string;
  way: 'high' | 'low';
  multiple: number; // the wrong price over the real one, from where borrowing and walking away pays
  borrow: string; // what would be borrowed. too high: another asset, against this one. too low: this asset, against another one
  one_step: boolean | null; // whether the pool's adapter lets a single step that large through. null: its limit is not known
}

/** For each asset with a feed: how wrong its price must be, too high or too low, before a loan is worth more than its collateral. */
export function jumps(reserves: Reserve[], sources: PriceSource[]): Jump[] {
  const usable = reserves.filter((r) => r.enabled !== false && r.held !== null);
  // The pair that pays soonest. Of equal ones, the one with the most to borrow.
  const best = (a: Reserve, factor: (b: Reserve) => number, cash: (b: Reserve) => number) =>
    usable.filter((b) => b.asset !== a.asset && factor(b) > NEGLIGIBLE && cash(b) > 0).sort((x, y) => factor(y) - factor(x) || cash(y) - cash(x))[0];
  const usd = (r: Reserve) => r.held! * (r.price ?? 0);
  return usable.flatMap((a) => {
    const s = sources.find((x) => x.asset === a.asset);
    if (s?.kind !== 'feed') return [];
    const step = (fits: (d: number) => boolean) => (s.max_dev_pct === null ? null : s.max_dev_pct === 0 || fits(s.max_dev_pct / 100));
    const out: Jump[] = [];
    const up = best(a, (b) => (a.c_factor ?? 0) * (b.l_factor ?? 0), usd);
    if (up) {
      const m = 1 / (a.c_factor! * up.l_factor!);
      out.push({ asset: a.asset, way: 'high', multiple: m, borrow: up.asset, one_step: step((d) => 1 + d >= m) });
    }
    const against = best(a, (b) => (b.c_factor ?? 0) * (a.l_factor ?? 0), () => a.held!);
    if (against) {
      const m = against.c_factor! * a.l_factor!;
      out.push({ asset: a.asset, way: 'low', multiple: m, borrow: a.asset, one_step: step((d) => 1 - d <= m) });
    }
    return out;
  });
}
