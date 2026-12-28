import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Transport } from '../src/transport.ts';
import { advance, wall, type Pairs } from '../src/wall.ts';

const read = (...path: string[]) => JSON.parse(readFileSync(join(import.meta.dirname, ...path), 'utf8')), record = (n: string) => read('..', '..', '..', 'deployments', `testnet-worst-${n}.json`);
const saved = read('fixtures', 'wall-2026-12-28.json'), pairs: Pairs = { visitors: record('visitors'), always: record('always') }, now = Date.parse('2026-12-28T14:00:00Z');
const keyOf = (start: string) => Object.keys(saved.operations).find((k) => k.startsWith(start))!;
/** The two keys of each attempt: the one at the pool without a lock, then the one at the pool with ours. */
const ONE = ['GBZ3L', 'GCT4J'].map(keyOf), ALL = ['GC6E3', 'GA2SX'].map(keyOf), ALWAYS = ['GCB5L', 'GCULV'].map(keyOf), EMPTY = keyOf('GC55U');

/** Serves the saved answers like Horizon, two at a time. `marks` puts the page's memo into the purchases: these runs are older than the mark. `until`: what the network had by then. */
function net({ marks = {}, until = '9', errors = true }: { marks?: Record<string, string>; until?: string; errors?: boolean } = {}) {
  const asked: string[] = [];
  const t: Transport = {
    async getJson(url) {
      const { pathname, searchParams: q } = new URL(url), key = pathname.split('/')[2], cursor = q.get('cursor')?.split('-')[0] ?? '0';
      asked.push(key ?? pathname);
      if (pathname === '/offers') return { status: 200, body: { _embedded: { records: saved.offers } } };
      const list = (key ? saved.operations[key] : saved.trades) as { paging_token: string; created_at?: string; ledger_close_time?: string; type?: string }[];
      return { status: 200, body: { _embedded: { records: list.filter((r) => BigInt(r.paging_token.split('-')[0]) > BigInt(cursor) && (r.created_at ?? r.ledger_close_time!) < until)
        .map((r) => (r.type === 'manage_buy_offer' && marks[key] ? { ...r, transaction: { memo_type: 'text', memo: marks[key] } } : r)) } } };
    },
    async rpc(_url, _method, { hash }: any) { if (!errors) throw new Error('busy'); return saved.errors[hash]; },
  };
  return { t, asked };
}
const mark = (keys: string[], memo: string) => Object.fromEntries(keys.map((k) => [k, memo]));
const VISITORS = { ...mark(ONE, 'rob 00000000a1'), ...mark(ALL, 'rob 00000000b2'), ...mark(ALWAYS, 'rob 00000000c3'), [EMPTY]: 'rob 00000000d4' };

describe('the wall of thieves', () => {
  it('counts every run without the mark of our page as ours, and visitors stay at 0', async () => {
    const w = wall(await advance(net().t, pairs, null, { now }));
    expect(w.visitors).toEqual({ attempts: 0, refused: 0, paid: 0, failed: 0, incomplete: 0, taken_open: 0, taken_locked: 0 });
    // The incomplete one took 612.49 XLM from the pool with our lock, and that is in the sum.
    expect(w.us).toEqual({ attempts: 3, refused: 2, paid: 1, failed: 0, incomplete: 1, taken_open: 1837.48, taken_locked: 1224.99 });
  });
  it('finds the two loans of an attempt by their mark, also when two visitors lie in the same moment, and says what lied', async () => {
    const { newest, visitors, us } = wall(await advance(net({ marks: VISITORS }).t, pairs, null, { now }));
    expect(visitors).toMatchObject({ attempts: 3, refused: 2, paid: 1, incomplete: 1 });
    expect(us.attempts).toBe(0);
    expect(newest.map((a) => [a.lie, a.complete, a.open?.tx.slice(0, 8), a.open?.result, a.locked?.tx.slice(0, 8), a.locked?.result, a.locked?.error, a.locked?.tries])).toEqual([
      ['always', false, undefined, undefined, '055df1f6', 'paid', null, 1],
      ['always', true, 'd2424774', 'paid', 'e3777d8e', 'paid', null, 1],
      // Asked three times, because the other visitor kept changing the price.
      ['all', true, '37ea3855', 'paid', 'e37ec71d', 'refused', 8, 3],
      ['one', true, 'e021109d', 'paid', 'b1f15480', 'refused', null, 1],
    ]);
    expect(newest[3].open!.who).toBe(`${ONE[0].slice(0, 4)}…${ONE[0].slice(-4)}`);
  });
  it('takes "rob us" as ours, and any other memo as no mark', async () => {
    const w = wall(await advance(net({ marks: { ...VISITORS, ...mark(ONE, 'rob us 00000000a1'), ...mark(ALL, 'rob 1234') } }).t, pairs, null, { now }));
    expect([w.us.attempts, w.visitors.attempts]).toEqual([2, 1]);
  });
  it('claims no refusal without the reason, and asks for it again the next time', async () => {
    const first = await advance(net({ marks: VISITORS, errors: false }).t, pairs, null, { now });
    expect(wall(first).visitors).toMatchObject({ attempts: 3, refused: 1, failed: 1, paid: 1 });
    expect(wall(await advance(net({ marks: VISITORS }).t, pairs, first, { now })).visitors).toMatchObject({ refused: 2, failed: 0 });
    // Error 1205 is Blend's: the price was normal again. It is no refusal by our lock.
    const last = structuredClone(first);
    for (const l of last.loans) if (!l.ok) l.error = 1205;
    expect(wall(last).visitors).toMatchObject({ refused: 1, failed: 1 });
  });
  it('counts no refusal for a request that the page does not make: anybody can send one that has to fail', async () => {
    const i128 = (n: bigint) => BigInt.asUintN(128, n).toString(16).padStart(32, '0'), { collateral, loans, contracts } = pairs.visitors;
    // Blend answers a negative amount with its own error 8, and the lock passes that on. Here the same answer, 8, comes back for a changed request.
    const changed: Record<string, [string, string][]> = {
      'a negative amount of collateral': [[i128(BigInt(collateral)), i128(-1n)]], 'a negative loan': [[i128(BigInt(loans[0].amount)), i128(-1n)]], 'another amount': [[i128(BigInt(loans[0].amount)), i128(1n)]],
      'a repayment instead of the collateral': [['0000000300000002', '0000000300000005']],
    };
    const { t } = net({ marks: VISITORS }), send = (from: string, to: string, keys = [ONE[1], ALL[1]]): Transport => ({ ...t, async getJson(url) {
      const a = structuredClone(await t.getJson(url)) as { body: { _embedded: { records: { parameters?: { value: string }[] }[] } } };
      for (const r of a.body._embedded.records) if (r.parameters?.length === 6 && keys.some((k) => url.includes(k))) r.parameters[5].value = Buffer.from(Buffer.from(r.parameters[5].value, 'base64').toString('hex').replace(from, to), 'hex').toString('base64');
      return a;
    } });
    expect(wall(await advance(t, pairs, null, { now })).visitors).toMatchObject({ attempts: 3, refused: 2, failed: 0 });
    for (const [what, [[from, to]]] of Object.entries(changed)) expect(wall(await advance(send(from, to), pairs, null, { now })).visitors, what).toMatchObject({ refused: 0, failed: 2, paid: 1 });
    // Another amount from the pool without a lock: what it gave is in the sum, but it is no attempt, and the loan at our lock beside it proves nothing.
    expect(wall(await advance(send(i128(BigInt(loans[0].amount)), i128(1n), [ONE[0]]), pairs, null, { now })).visitors).toMatchObject({ attempts: 2, refused: 1, incomplete: 3, taken_open: 1837.48 });
    // The same request at a lock with other code shows nothing about ours.
    expect(wall(await advance(t, { ...pairs, visitors: { ...pairs.visitors, contracts: { ...contracts, new_lock: { ...contracts.new_lock, wasm_sha256: '4da0' } } } }, null, { now })).visitors).toMatchObject({ refused: 0, failed: 2 });
  });
  it('comes to the same in two steps as in one, and counts nothing twice', async () => {
    const whole = await advance(net({ marks: VISITORS }).t, pairs, null, { now });
    for (const until of ['2026-12-28T12:50:45Z', '2026-12-28T12:51:00Z', '2026-12-28T12:52:20Z']) expect(await advance(net({ marks: VISITORS }).t, pairs, await advance(net({ marks: VISITORS, until }).t, pairs, null, { now }), { now }), until).toEqual(whole);
    expect(await advance(net({ marks: VISITORS }).t, pairs, whole, { now })).toEqual(whole);
  });
  it('goes on without the list of our offers, and stops if the trades are missing', async () => {
    const before = await advance(net({ marks: VISITORS, until: '2026-12-28T12:51' }).t, pairs, null, { now }), without = (path: string) => {
      const { t } = net({ marks: VISITORS });
      return { ...t, getJson: async (url: string) => (new URL(url).pathname === path ? { status: 500, body: { title: 'Internal Server Error' } } : t.getJson(url)) } as Transport;
    };
    const after = await advance(without('/offers'), pairs, before, { now });
    expect(after.offered).toBe(before.offered);
    expect(wall(after).visitors.attempts).toBe(3);
    await expect(advance(without('/trades'), pairs, before, { now })).rejects.toThrow('no list');
  });
  it('asks only for keys of the last hours, never for the wallets of the public logs, and stops if Horizon gives no list', async () => {
    const { t, asked } = net();
    await advance(t, pairs, null, { now });
    expect(asked.filter((a) => a.startsWith('G')).sort()).toEqual(Object.keys(saved.operations).sort());
    expect(saved.trades.some((x: { counter_account: string }) => !asked.includes(x.counter_account))).toBe(true);
    const later = net(), s = await advance(net().t, pairs, null, { now });
    expect((await advance(later.t, pairs, s, { now: now + 48 * 3_600_000 })).loans).toHaveLength(s.loans.length);
    expect(later.asked.some((a) => a.startsWith('G'))).toBe(false);
    await expect(advance({ ...t, getJson: async () => ({ status: 404, body: { status: 404 } }) }, pairs, null, { now })).rejects.toThrow('no list');
  });
});
