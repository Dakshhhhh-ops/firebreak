import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { newest, usd, verify, type DollarsFile } from '../src/dollars.ts';

// The committed file holds every network answer the sum was built from, so this needs no network.
const file = () => JSON.parse(readFileSync(newest(), 'utf8')) as DollarsFile;

describe('dollars', () => {
  it('rebuilds the committed figure offline', async () => {
    const f = file(), r = await verify(f);
    expect(r.headline).toBe(`The two pools that lend today hold ${usd(f.total_usd)} at ledger ${f.ledger}`);
    expect(r.pools.map((p) => p.name)).toEqual(['FixedV2.1', 'BLNT Fixed']);
    expect(r.not_priced).toEqual([]);
    expect(r.total_usd).toBeCloseTo(r.pools[0].deposits_usd + r.pools[1].deposits_usd, 6);
  });

  it('fails when the stated figure is changed', async () => {
    const f = file();
    f.total_usd += 1;
    await expect(verify(f)).rejects.toThrow(/the file says/);
  });

  it('fails when a price in the ledger data is changed', async () => {
    const f = file();
    const prices = Object.keys(f.recording).filter((k) => k.includes('simulateTransaction')).slice(-2); // the last two lastprice answers
    [f.recording[prices[0]], f.recording[prices[1]]] = [f.recording[prices[1]], f.recording[prices[0]]];
    await expect(verify(f)).rejects.toThrow(/the ledger data in it gives/);
  });

  it('fails when a ledger entry is missing', async () => {
    const f = file();
    const k = Object.keys(f.recording).filter((x) => x.includes('getLedgerEntries'))[1];
    const v = f.recording[k] as { entries: unknown[] };
    f.recording[k] = { ...v, entries: v.entries.slice(1) };
    await expect(verify(f)).rejects.toThrow(/missing/);
  });
});
