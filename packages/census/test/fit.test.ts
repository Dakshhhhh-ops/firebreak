import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { CensusResult } from '../src/census.ts';
import { BLNT_STATUS_ADMIN, fitOf, lockFit, type Fit, type FitFacts } from '../src/fit.ts';
import { BLEND_POOL_WASM, POOL_CODES } from '../src/lock.ts';
import { STATUS_ADMIN_WASM } from '../src/pool.ts';

const hashOf = (code: string) => Object.keys(POOL_CODES).find((k) => POOL_CODES[k] === code)!;
const facts = (f: Partial<FitFacts>): FitFacts => ({
  status: 0, wasm: BLEND_POOL_WASM, admin_type: 'account', install_route: 'admin-key', admin_code: null, signers: { signers: 7, needed: 4 }, vote_hours: null, ...f,
});
const lock = (f: Partial<FitFacts>) => fitOf(facts(f)).lock;
const statusAdmin = { admin_type: 'contract', install_route: 'status-admin-ownership', admin_code: STATUS_ADMIN_WASM } as const;
const blnt = { wasm: hashOf('BLNT V3'), admin_type: 'contract', install_route: 'unclear', admin_code: BLNT_STATUS_ADMIN, signers: null } as const;
const precept = { wasm: hashOf('Precept'), status: 2 } as const;

describe('which lock fits', () => {
  it('fits alone only where the admin has every right', () => {
    expect([lock({}), lock({ install_route: 'governor-vote' }), lock({ wasm: hashOf('BLNT V3') })]).toEqual(['door', 'door', 'door']);
    expect([lock(statusAdmin), lock(blnt), lock(precept)]).toEqual(['door+switch', 'door+switch', 'door+switch']);
  });

  it('says next to each lock what it leaves open', () => {
    expect(fitOf(facts({})).checks).toBe('New loans, and collateral that people in debt take out.');
    for (const f of [statusAdmin, blnt, precept]) expect(fitOf(facts(f)).checks).toMatch(/^New loans\. People already in debt can still take collateral out at a false price/);
  });

  it('says none where nobody can sign, or where loans are off for good', () => {
    expect([lock({ install_route: 'none' }), lock({ ...precept, status: 4 }), lock({ status: 4 })]).toEqual(['none', 'none', 'door']);
  });

  it('says unknown instead of guessing', () => {
    expect([lock({ wasm: null }), lock({ wasm: 'ab' }), lock({ status: null }), lock({ install_route: 'unclear', admin_code: 'ab' }), lock({ ...precept, status: 6 })]).toEqual(Array(5).fill('unknown'));
    // A status admin whose owner can't be read or can't sign.
    expect(lock({ ...statusAdmin, install_route: 'unclear' })).toBe('unknown');
    expect(fitOf(facts({ status: null })).lends).toBeNull();
  });

  it('counts signatures only on Blend\'s own code', () => {
    const signatures = (f: Partial<FitFacts>) => fitOf(facts(f)).signatures;
    expect([signatures({}), signatures({ signers: { signers: 1, needed: 1 } }), signatures({ install_route: 'governor-vote', signers: null, vote_hours: 168 }), signatures({ signers: null }), signatures({ install_route: 'none' })])
      .toEqual(['4 of 7 signatures.', '1 signature.', 'A vote of its governor, about 168 hours.', "We couldn't tell.", 'Nobody can sign.']);
    for (const f of [blnt, precept, { wasm: hashOf('BLNT V3') }]) expect(signatures(f)).toBe("We don't list them for this pool.");
  });

  it('gives the page the same answers from a pool as it was read on 24 Dec 2026', () => {
    const census = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'snapshots', 'census-2026-12-24.json'), 'utf8')) as CensusResult;
    const answers = Object.fromEntries(census.pools.slice(0, 6).map((p) => { const f: Fit = lockFit({ ...p, wasm: BLEND_POOL_WASM }); return [p.name, [f.lends, f.lock, f.signatures]]; }));
    expect(answers).toEqual({
      FixedV2: [false, 'none', 'Nobody can sign.'],
      'FixedV2.1': [true, 'door+switch', '4 of 7 signatures.'],
      YieldBloxV2: [false, 'door', 'A vote of its governor, about 168 hours.'],
      Orbit: [false, 'door', '2 of 3 signatures.'],
      Forex: [false, 'door', '1 signature.'],
      Etherfuse: [false, 'door', '1 signature.'],
    });
  });
});
