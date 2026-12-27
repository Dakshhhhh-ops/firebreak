// The calls that `new-pool.ts --plan` lists and its test run makes: in an order that never leaves the pool open without the door, and in the form the contracts take.
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { CODE, EXAMPLE, LATER, checkSettings, ownerCalls, type Settings } from '../../../scripts/new-pool.ts';
import { contract, isContractId, policyProblems, type PolicyJson } from '../src/index.ts';

const example: Settings = JSON.parse(readFileSync(EXAMPLE, 'utf8'));
const steps = ownerCalls(example);
const at = (call: string, on: string, asset?: string) => {
  const found = steps.flatMap((s, i) => (s.call === call && s.on === on && s.asset === asset ? [i] : []));
  expect(found, `${call} ${on} ${asset}`).toHaveLength(1);
  return found[0];
};

test('the door is in charge before anybody can lend, and every asset has a policy and a ceiling by then', () => {
  const [offer, install] = [at('propose_admin', 'pool'), at('install', 'door')];
  expect(install).toBe(offer + 1);
  for (const { symbol } of example.assets) {
    expect(at('queue_set_reserve', 'pool', symbol)).toBeLessThan(at('set_reserve', 'pool', symbol));
    expect(at('set_policy', 'engine', symbol)).toBeLessThan(at('set_rule', 'door', symbol)); // the door refuses a rule without a policy
    expect(Math.max(at('set_reserve', 'pool', symbol), at('set_rule', 'door', symbol))).toBeLessThan(offer);
  }
  // A pool in Setup takes no money. Only these three calls lead out of it.
  expect(steps.slice(install + 1).map((s) => `${s.on}.${s.call}`)).toEqual(['fund.deposit', 'door.set_status', 'pool.update_status']);
  expect(steps).toHaveLength(10 + 4 * example.assets.length);
});

test('no call uses an address before the call that makes it', () => {
  const made = { [LATER.pool]: at('deploy', 'factory'), [LATER.engine]: at('create', 'engine'), [LATER.door]: at('create', 'door') };
  steps.forEach((s, i) => {
    const used = JSON.stringify(s.args, (_, v) => (typeof v === 'bigint' ? String(v) : v)) + (s.call === 'create' || s.call === 'upload' ? '' : { ...LATER, factory: '', fund: '' }[s.on]);
    for (const [name, from] of Object.entries(made)) if (used.includes(name)) expect(i, `call ${i + 1} uses ${name}`).toBeGreaterThan(from);
  });
});

test("the arguments are the contracts' own, in their order", () => {
  for (const s of steps.filter(({ call }) => call !== 'upload')) {
    const spec = contract.Spec.fromWasm(readFileSync(new URL(`../../../${CODE[s.on]}`, import.meta.url)));
    expect(Object.keys(s.args), s.call).toEqual(spec.getFunc(s.call === 'create' ? '__constructor' : s.call).inputs.map((i) => i.name.toString()));
  }
  expect(() => checkSettings(example)).not.toThrow();
});

test('a ceiling is in the smallest unit of its token, and the engine would take every policy', () => {
  expect(steps[at('set_rule', 'door', 'USDC')].args).toMatchObject({ cap: 100_000_000_000n, max_gap_bps: 100 }); // 10,000 USDC
  for (const { symbol, second_price_source: [second, name] } of example.assets) {
    const { policy } = steps[at('set_policy', 'engine', symbol)].args as { policy: Record<string, unknown> };
    expect(policyProblems({ ...policy, max_age: Number(policy.max_age), refs: [{ source: { Sep40: [second, name] }, max_age: 600 }] } as unknown as PolicyJson)).toEqual([]);
    expect(isContractId(second)).toBe(true);
  }
});

test("the example puts in enough insurance, going by the fund's exchange pool on 27 December 2026", () => {
  const { backstops } = JSON.parse(readFileSync(new URL('../../census/snapshots/census-2026-12-27.json', import.meta.url), 'utf8'));
  const { pool_factory, lp } = backstops.find((b: { id: string }) => b.id === example.insurance.fund);
  expect(pool_factory).toBe(example.pool_factory);
  // Blend's rule, in whole tokens: BLND^4 * USDC has to reach 100,000^5 (pool/src/pool/status.rs).
  const enough = (shares: number) => Math.floor((shares * lp.blnd) / lp.total_supply) ** 4 * Math.floor((shares * lp.usdc) / lp.total_supply) >= 1e25;
  expect([473, 474, example.insurance.tokens].map(enough)).toEqual([false, true, true]); // docs/DOOR.md says 474
});

test('settings that cannot work are refused, with the reason', () => {
  const [xlm, usdc] = example.assets, wrong = (more: Partial<Settings>) => () => checkSettings({ ...example, ...more });
  expect(wrong({ assets: Array(9).fill(xlm) })).toThrow('1 to 8 assets');
  expect(wrong({ assets: [] })).toThrow('1 to 8 assets');
  expect(wrong({ assets: [xlm, { ...usdc, second_price_source: [example.pool.oracle, { Other: 'USDC' }] }] })).toThrow('second price source of USDC is the first one again');
  expect(wrong({ assets: [{ ...xlm, hourly_ceiling: 0.5 }] })).toThrow('hourly_ceiling of XLM');
  expect(wrong({ insurance: { ...example.insurance, tokens: 1.5 } })).toThrow('insurance.tokens');
  expect(wrong({ assets: [{ ...xlm, token: '<the token>' }] })).toThrow('queue_set_reserve for XLM');
  const { c_factor, ...rest } = xlm.reserve;
  expect(wrong({ assets: [{ ...xlm, reserve: { ...rest, collateral_factor: c_factor } as never }] })).toThrow('queue_set_reserve for XLM');
});
