import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Contract, Keypair, xdr } from '@stellar/stellar-sdk';
import { expect, it } from 'vitest';
import type { Positions, ReserveNow } from '../src/account.ts';
import { addr } from '../src/chain.ts';
import { addUp, countPool, poolEntries, tables, type Entry } from '../src/depositors.ts';
import { OPENED_POOLS } from '../src/pool.ts';

const [A, B, C] = [1, 2, 3].map((n) => Keypair.fromRawEd25519Seed(Buffer.alloc(32, n)).publicKey()), VAULT = OPENED_POOLS[5][1];

it('finds the users of our pools in a state file, whatever pieces it arrives in, and what has left the list', async () => {
  const u32 = (...n: number[]) => Buffer.concat(n.map((x) => { const b = Buffer.alloc(4); b.writeUInt32BE(x); return b; }));
  const key = (pool: string, who: string) => Buffer.from(xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
    contract: new Contract(pool).address().toScAddress(), key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Positions'), addr(who)]), durability: xdr.ContractDataDurability.persistent,
  })).toXDR());
  // A whole entry: kind 0, last written in ledger 7, contract data (6), then the same bytes as in the key, and the value.
  const whole = (pool: string, who: string) => Buffer.concat([u32(0, 7, 6, 0), key(pool, who).subarray(4), xdr.ScVal.scvU32(5).toXDR(), u32(0)]);
  const [ours, other] = OPENED_POOLS.map(([, id]) => id);
  const records = [whole(ours, A), whole(other, B), Buffer.concat([u32(1), key(ours, C)]), u32(1, 9)]; // 9: the kind after which nothing of ours can come
  const file = Buffer.concat(records.flatMap((r) => [u32((r.length | 0x80000000) >>> 0), r]));
  async function* pieces(size: number) { for (let i = 0; i < file.length; i += size) yield file.subarray(i, i + size); }
  for (const size of [1, 50, file.length]) {
    const found: Entry[] = [];
    for await (const e of poolEntries(pieces(size), [ours], xdr.BucketEntry)) found.push(e);
    expect(found.map((e) => [e.pool, e.name, e.of, e.gone, e.value])).toEqual([[ours, 'Positions', A, false, 5], [ours, 'Positions', C, true, null]]);
  }
});

it('counts by size, keeps contracts apart, and says what is missing from the total', () => {
  const reserve = (index: number, price: number | null, supplied: bigint): ReserveNow => ({ asset: `T${index}`, index, symbol: `T${index}`, rate: 2n * 10n ** 12n, debt_rate: 10n ** 12n, scalar: 10n, supplied, price });
  const none: Positions = { supply: {}, collateral: {}, liabilities: {} };
  const c = countPool('test', true, new Map<string, Positions>([
    [A, { ...none, supply: { 0: 5000n }, collateral: { 0: 2500n }, liabilities: { 0: 1n } }], // 1,500 tokens of $1
    [B, { ...none, supply: { 1: 100n } }], // no price
    [C, { ...none, liabilities: { 0: 9n } }], // only a debt
    [VAULT, { ...none, supply: { 0: 500n } }], // $100
  ]), [reserve(0, 1, 10_000n), reserve(1, null, 100n)]);
  expect(c).toMatchObject({
    accounts: 3, ordinary: { over_1: 1, over_100: 1, over_1000: 1 }, contracts: { over_1: 1, over_100: 0, over_1000: 0 }, plain_over_1: 2, collateral_over_1: 1,
    owe_nothing_over_1: 1, only_without_price: 1, usd: 1600, contracts_usd: 100, plain_usd: 1100, median_usd: 800, largest_pct: 93.75, ten_largest_pct: 100,
  });
  expect(c.reserves.map((r) => r.missing_pct)).toEqual([20, 0]);
});

it('notices one missing share', () => {
  const e = (name: string, of: string | null, value: unknown): Entry => ({ pool: 'p', key: '', name, of, gone: false, value });
  const state = (missing: bigint) => [e('ResList', null, ['x', 'y']), e('ResData', 'x', { b_supply: 0n, d_supply: 0n }), e('ResData', 'y', { b_supply: 30n + missing, d_supply: 7n }),
    e('Positions', A, { supply: { 1: 10n }, collateral: { 1: 20n }, liabilities: {} }), e('Positions', B, { supply: {}, collateral: {}, liabilities: { 1: 7n } })];
  expect(addUp(state(0n), ['p'])).toEqual({ reserves: 2, deposits_exact: 2, debts_exact: 2 });
  expect(addUp(state(1n), ['p'])).toEqual({ reserves: 2, deposits_exact: 1, debts_exact: 2 });
});

it('the saved count holds no address and misses nothing', () => {
  const [text, page] = ['results.json', 'README.md'].map((f) => readFileSync(join(import.meta.dirname, '..', 'depositors', f), 'utf8')), r = JSON.parse(text);
  expect(text).not.toMatch(/[GC][A-Z2-7]{55}/);
  expect([r.listed.deposits_exact, r.listed.debts_exact]).toEqual([r.listed.reserves, r.listed.reserves]);
  expect(r.pools.map((p: any) => p.pool)).toEqual(OPENED_POOLS.map(([name]) => name));
  for (const p of r.pools) for (const x of p.reserves) expect(Math.abs(x.missing_pct)).toBeLessThan(0.1);
  expect(page).toContain(tables(r));
});
