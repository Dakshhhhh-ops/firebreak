import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Chain } from '../src/chain.ts';
import { checkWrites, fitTable, statusChanges, totals, type DemandSnapshot } from '../src/demand.ts';
import { demandMarkdown, duration } from '../src/demand-report.ts';
import { NOT_LISTED, fitOf } from '../src/fit.ts';
import { ledgerUrl, poolHistory, poolWrites, type PoolWrite } from '../src/history.ts';
import { poolRow } from '../src/pool.ts';

const read = (...path: string[]) => readFileSync(join(import.meta.dirname, ...path));
const SNAPSHOT = JSON.parse(read('..', 'demand', 'demand-2026-12-28.json').toString()) as DemandSnapshot;
const poolNamed = (name: string) => SNAPSHOT.pools.find((p) => p.name === name)!;
// Mainnet ledger 65408539 of 10 Nov 2026, as the public data set stores it. Four owners of Fixed v2.1 set its status from 3 to 0 there.
const LEDGER = read('fixtures', 'ledger-65408539.xdr.zst');
const FIXED21 = 'CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO', ORBIT = 'CAE7QVOMBLZ53CDRGK3UNRRHG5EZ5NQA7HHTFASEMYBWHG6MDFZTYHXC';

describe('reading a ledger', () => {
  it('finds the file of a ledger', () => {
    expect(ledgerUrl(65408539)).toMatch(/\/FC19F3FF--65408000-65471999\/FC19F1E4--65408539\.xdr\.zst$/);
  });

  it('reads who changed the status, from what to what, and with how many signatures', () => {
    expect(poolWrites(LEDGER, FIXED21)).toEqual([{
      ledger: 65408539, time: '2026-11-10T16:38:57.000Z', tx: '5dd362339f74f52ecbb6415d81a072a7c4c0943127c1a8c77823559ad524bb06',
      before: 3, after: 0, by: 'admin', signatures: 4, restored: false, previous: 65404711,
      admin: 'CDGQFAOSQXRZEEVAXL4CIWNJZJINYOHYRGFRUCWSNIMW2LBOVLUC3CPK', called: ['CDGQFAOSQXRZEEVAXL4CIWNJZJINYOHYRGFRUCWSNIMW2LBOVLUC3CPK.set_status'],
    }]);
    expect(poolWrites(LEDGER, ORBIT)).toEqual([]);
  });

  it('stops instead of returning a history with a hole', async () => {
    const same = async () => LEDGER;
    await expect(poolHistory(ORBIT, 65408539, same)).rejects.toThrow(/no write in ledger 65408539/);
    await expect(poolHistory(FIXED21, 65404711, same)).rejects.toThrow(/points forward/);
  });
});

let ledger = 100;
const write = (before: number | null, after: number, by: PoolWrite['by'] = 'admin'): PoolWrite => ({
  ledger: (ledger += 10), time: new Date(ledger * 5000).toISOString(), tx: `tx${ledger}`, before, after, admin: 'G', by, called: [], signatures: 1, restored: false, previous: null,
});
const history = (...statuses: number[]) => statuses.map((s, i) => write(i ? statuses[i - 1] : null, s));

describe('checkWrites', () => {
  it('refuses a history without its start, with a hole, or that ends elsewhere', () => {
    const w = history(6, 0, 4);
    expect(() => checkWrites('p', w, 4)).not.toThrow();
    expect(() => checkWrites('p', w.slice(1), 4)).toThrow(/creation/);
    expect(() => checkWrites('p', [], 4)).toThrow(/creation/);
    expect(() => checkWrites('p', [w[0], w[2]], 4)).toThrow(/missing/);
    expect(() => checkWrites('p', w, 0)).toThrow(/run it again/);
  });
});

describe('statusChanges', () => {
  const kinds = (...statuses: number[]) => statusChanges({ group: 'Blend v2', name: 'p', writes: history(...statuses) }).map((c) => [c.before, c.after, c.kind, c.undone?.ledgers ?? null]);

  it('says what each change did to the people in the pool, and when that ended', () => {
    // An accepted call that changes nothing is no change.
    expect(kinds(6, 3, 1, 1, 5, 3, 0)).toEqual([
      [6, 3, 'first', null], [3, 1, 'start', 20], [1, 5, 'stop', 20], [5, 3, 'looser', null], [3, 0, 'start', null],
    ]);
    expect(kinds(6, 0, 3, 5, 4, 0)).toEqual([[6, 0, 'first', null], [0, 3, 'stop', 30], [3, 5, 'tighter', 20], [5, 4, 'relabel', null], [4, 0, 'start', null]]);
  });

  it('counts an opening as undone when borrowing stops again, also at a milder level', () => {
    expect(kinds(6, 4, 0, 3)).toEqual([[6, 4, 'first', null], [4, 0, 'start', 10], [0, 3, 'stop', null]]);
  });
});

describe('the snapshot of 28 Dec 2026', () => {
  it('gives the committed tables again', () => {
    expect(demandMarkdown(SNAPSHOT)).toBe(read('..', 'demand', 'demand-2026-12-28.md').toString().replaceAll('\r\n', '\n'));
    expect(fitTable(SNAPSHOT)).toEqual(JSON.parse(read('..', 'demand', 'demand-2026-12-28.fit.json').toString()));
  });

  it('has the whole history of each pool, and knows who made each change', () => {
    for (const p of SNAPSHOT.pools) {
      checkWrites(p.name, p.writes, p.now.status);
      expect(statusChanges(p).filter((c) => !c.by)).toEqual([]);
    }
  });

  it('adds up, without the pool that opens by the clock', () => {
    expect(totals(SNAPSHOT)).toEqual({
      pools: 15, changes: 49, opened: 15, stops: 17, stops_admin: 12, stops_rule: 5, starts: 11, tighter: 4, looser: 1, relabel: 1,
      stops_undone: 5, pools_stopped: 13, no_change: 5, first: '2025-04-14T17:47:31.000Z', last: '2026-12-24T20:29:11.000Z', shortest_stop: 14_935, longest_stop: 7_303_003, // seconds
    });
  });

  it('shows both times Blend\'s rule stopped Fixed v2.1, and that four owners reopened it', () => {
    const stops = statusChanges(poolNamed('FixedV2.1')).filter((c) => c.kind === 'stop');
    expect(stops.map((c) => [c.time.slice(0, 10), c.after, c.by, c.undone?.ledgers, c.undone?.by, c.undone?.signatures])).toEqual([
      ['2026-11-03', 5, 'rule', 2987, 'admin', 4], ['2026-11-10', 3, 'rule', 3828, 'admin', 4],
    ]);
  });

  it('leaves out how many signed where it doesn\'t list who would', () => {
    const hidden = SNAPSHOT.pools.filter((p) => fitOf(p.now).signatures === NOT_LISTED);
    expect(hidden.length).toBeGreaterThanOrEqual(10);
    for (const p of hidden) expect(p.writes.every((w) => w.signatures === null)).toBe(true);
  });
});

it('writes a duration the way a person would', () => {
  expect([59, 3600, 13_200, 200_000].map(duration)).toEqual(['1 min', '1 h 0 min', '3 h 40 min', '2 d 7 h']);
});

describe('which lock fits', () => {
  const t = fitTable(SNAPSHOT), named = (name: string) => t.pools.find((p) => p.name === name)!;
  it('fits both pools that lend today, with the small contract in between and for new loans alone', () => {
    const open = t.pools.filter((p) => p.lends);
    expect(open.map((p) => [p.name, p.lock])).toEqual([['FixedV2.1', 'door+switch'], ['BLNT Fixed', 'door+switch']]);
    for (const p of open) expect(p.checks).toMatch(/^New loans\. People already in debt can still take collateral out at a false price/);
  });

  it('adds up the money', () => {
    const add = (list: typeof t.pools) => list.reduce((n, p) => n + p.supplied_usd, 0);
    expect(t.pools).toHaveLength(15);
    expect(t.supplied_usd).toBeCloseTo(add(t.pools), 4);
    expect(t.now.supplied_usd).toBeCloseTo(add(t.pools.filter((p) => p.lends)), 4);
    expect(t.now.supplied_pct).toBeCloseTo((100 * t.now.supplied_usd) / t.supplied_usd, 1);
  });

  it('says which pools can take none, and doesn\'t guess at an unknown contract', () => {
    expect(t.pools.filter((p) => p.lock === 'none').map((p) => p.name).sort()).toEqual(['FixedV2', 'Precept XLM (old)', 'Precept deJAAA (old)', 'Precept earnUSDC']);
    expect(['full', 'status', 'nobody', 'unknown'].map((role) => t.pools.filter((p) => p.role === role).length)).toEqual([12, 2, 1, 0]);
    expect(fitOf(poolNamed('Blent Covered Pool').now).lock).toBe('unknown');
  });

  it('gives no number of signatures where we don\'t list them', () => {
    for (const name of ['BLNT Fixed', 'YieldBlent', 'Spectra PTs', 'Precept USPC', 'Precept XLM']) {
      expect([poolNamed(name).now.signers, named(name).signatures]).toEqual([null, NOT_LISTED]);
    }
    expect(named('FixedV2.1').signatures).toBe('4 of 7 signatures.');
  });
});

describe('the admin contract of BLNT Fixed', () => {
  // Without the notes that the build tools leave (compiler, SDK, repository), as `stellar contract fetch --wasm-hash 74d5899a...` gives it.
  const parts = (wasm: Uint8Array) => {
    const out: [number, string][] = [];
    for (let at = 8; at < wasm.length;) {
      const id = wasm[at++];
      const number = () => { let n = 0; for (let shift = 0; ; shift += 7) { const b = wasm[at++]; n |= (b & 127) << shift; if (b < 128) return n; } };
      const end = number() + at, body = wasm.subarray(at, end);
      if (id !== 0 || !Buffer.from(body.subarray(1, 15)).equals(Buffer.from('contractmetav0'))) out.push([id, createHash('sha256').update(body).digest('hex')]);
      at = end;
    }
    return out;
  };

  it('is the code our guardian accepts, built another time', () => {
    const [blnt, accepted] = [read('fixtures', 'blnt-status-admin.wasm'), read('..', '..', '..', 'vendor', 'pool-status-admin', 'pool_status_admin.wasm')];
    expect(poolNamed('BLNT Fixed').now.admin_code).toBe(createHash('sha256').update(blnt).digest('hex'));
    expect(poolNamed('FixedV2.1').now.admin_code).toBe(createHash('sha256').update(accepted).digest('hex'));
    expect(parts(blnt).length).toBeGreaterThan(5);
    expect(parts(blnt)).toEqual(parts(accepted));
  });
});

it('keeps reading a pool whose backstop answers in another form, as BLNT V3\'s does', async () => {
  const known: Record<string, unknown> = { get_config: { bstop_rate: 0, max_positions: 4, min_collateral: 0n, oracle: ORBIT, status: 0 }, pool_data: { tokens: 1n, q4w_pct: 0n } };
  const c = {
    call: async (_: string, fn: string) => (fn in known ? { ok: true, value: known[fn] } : { ok: false, error: 'not part of this test' }),
    instance: async () => ({ wasm: null, borrowed: false, storage: { Backstop: FIXED21, Admin: FIXED21, Config: known.get_config } }),
  } as unknown as Chain;
  const row = await poolRow(c, 'p', ORBIT, []);
  expect(row.errors).toContain('backstop.pool_data: not the form of Blend v2');
  expect(row.backstop_data).toBeNull();
});
