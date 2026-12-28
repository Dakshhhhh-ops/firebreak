import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lockBill, lockBillPage, type LockCosts } from '../src/lock-bill.ts';

const root = join(import.meta.dirname, '..', '..', '..');
const COSTS = JSON.parse(readFileSync(join(root, 'eval', 'lock-costs.json'), 'utf8')) as LockCosts;

describe('what the lock costs', () => {
  it('prices the contract files that are in the repo', () => {
    for (const c of COSTS.code) expect(createHash('sha256').update(readFileSync(join(root, 'deployments', 'wasm', `${c.contract}.wasm`))).digest('hex'), c.contract).toBe(c.wasm_sha256);
    expect(COSTS.code.map((c) => c.contract)).toEqual(['firebreak_policy', 'firebreak_switch', 'firebreak_door']);
  });

  it('counts what the owners signed: eight calls in and one out, each with 4 of 7', () => {
    const b = lockBill(COSTS);
    expect([b.in, b.calls.leave.calls, b.calls.leave.signatures]).toEqual([{ calls: 8, signatures: 32 }, 1, 4]);
  });

  it('compares the same loan with and without the lock', () => {
    const { plain, locked, extra_xlm } = lockBill(COSTS).loan;
    expect(locked.instructions).toBeGreaterThan(plain.instructions);
    expect(extra_xlm).toBeGreaterThan(0);
    expect(extra_xlm).toBeLessThan(0.01);
  });

  it('adds up', () => {
    const b = lockBill(COSTS), sum = (f: 'upload' | 'storage_per_year') => COSTS.code.reduce((n, x) => n + x[f], 0) / 1.15;
    expect(b.later).toBeCloseTo(sum('storage_per_year') + COSTS.data.storage_per_year / 1.15, 6);
    // The upload pays for the first 120 days of a year.
    expect(b.first).toBeCloseTo(sum('upload') + (sum('storage_per_year') * 245) / 365 + b.data + b.calls.create.xlm + b.calls.settings.xlm + b.calls.hand_over.xlm, 6);
    expect(lockBillPage()).toContain(`about ${Math.round(b.a_year)} XLM`);
  });

  it('matches the page that shows it', () => {
    expect(readFileSync(join(root, 'eval', 'lock-bill.md'), 'utf8').replaceAll('\r\n', '\n')).toBe(lockBillPage());
  });
});
