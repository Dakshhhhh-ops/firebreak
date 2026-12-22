import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { backstopThreshold, loadGuardians, runCensus, statusAllowed, type CensusResult } from '../src/census.ts';
import { diff, markdown, terminal } from '../src/report.ts';
import { replayTransport } from '../src/transport.ts';

// Recorded from the live mainnet run that produced snapshots/census-2026-12-22.json. No network here.
const FIXTURE = join(import.meta.dirname, 'fixtures', 'mainnet-2026-12-22.json');
const SNAPSHOT = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'snapshots', 'census-2026-12-22.json'), 'utf8')) as CensusResult;
const emptyDir = () => mkdtempSync(join(tmpdir(), 'fb-deploy-'));
const run = (deploymentsDir = emptyDir()) =>
  runCensus(replayTransport(FIXTURE), { deploymentsDir, now: new Date(SNAPSHOT.generated_at) });

const YB = 'CCCCIQSDILITHMM7PBSLVDT5MISSY7R26MNZXCX4H7J5JQ5FPIYOGYFS';
const FIXED = 'CAJJZSGMMM3PD7N33TAPHGBUGTB43OC73HVIK2L2G6BNGGGYOSSYBXBD';

describe('census replay', () => {
  it('reproduces the committed snapshot exactly', async () => {
    expect(await run()).toEqual(SNAPSHOT);
  });

  it('YieldBlox v2 admin is the governor with a 120,960-ledger emergency delay', async () => {
    const p = (await run()).pools.find((x) => x.id === YB)!;
    expect(p.admin).toBe('CANSYFVMIP7JVYEZQ463Y2I2VLEVNLDJJ4QNZTDBGLOOGKURPTW4A6FQ');
    expect(p.admin_type).toBe('governor');
    expect(p.governor).toMatchObject({ vote_delay: 34560, vote_period: 51840, timelock: 34560, emergency_delay_ledgers: 120960 });
    expect(p.firebreak).toBe('not-covered');
  });

  it('Fixed v2 admin is a locked classic account', async () => {
    const p = (await run()).pools.find((x) => x.id === FIXED)!;
    expect(p.admin).toBe('GAX2VVWVHU5YQY5J3NJBXKHI3FFKZN54BE6GRJCWSIKSBZTQWJJNJMPC');
    expect(p.admin_type).toBe('account');
    expect(p.account?.locked).toBe(true);
    expect(p.account?.signers.every((s) => s.weight === 0)).toBe(true);
    expect(p.firebreak).toBe('admin-locked');
  });

  it('covers the six pools, each with its own backstop, status and install answer', async () => {
    const V2 = 'CAQQR5SWBXKIGZKPBZDH3KM5GQ5GUTPKB7JAFCINLZBC5WXPJKRG3IM7';
    const V21 = 'CCS4AZ5ORM6VLLPJTJUFRNXWBMHOO3L5WHHRPL2ZMILE35ZDMQFHOQMJ';
    const rows = (await run()).pools.slice(0, 6);
    expect(rows.map((p) => [p.name, p.id, p.backstop, p.status_name, p.can_install, p.status_allowed_now?.join()])).toEqual([
      ['FixedV2', FIXED, V2, 'On_Ice', 'no', 'On-Ice,Frozen'],
      ['FixedV2.1', 'CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO', V21, 'Admin_Active', 'no', 'Active,On-Ice,Frozen'],
      ['YieldBloxV2', YB, V2, 'On_Ice', 'yes', 'On-Ice,Frozen'],
      ['Orbit', 'CAE7QVOMBLZ53CDRGK3UNRRHG5EZ5NQA7HHTFASEMYBWHG6MDFZTYHXC', V2, 'Admin_Frozen', 'yes', 'Frozen'],
      ['Forex', 'CBYOBT7ZCCLQCBUYYIABZLSEGDPEUWXCUXQTZYOG3YBDR7U357D5ZIRF', V2, 'Frozen', 'yes', 'Frozen'],
      ['Etherfuse', 'CDMAVJPFXPADND3YRL4BSM3AKZWCTFMX27GLLXCML3PD62HEQS5FPVAI', V2, 'Admin_Frozen', 'yes', 'On-Ice,Frozen'],
    ]);
    expect(rows.every((p) => p.factory_is_pool && p.reserves.length > 0 && !p.errors.length)).toBe(true);
  });

  it('says no for Fixed v2.1 from its admin contract code, and unclear for a contract with a generic call', async () => {
    const pools = (await run()).pools;
    const code = pools.find((p) => p.name === 'FixedV2.1')!.contract!.code!;
    expect(code).toEqual({
      functions: ['__constructor', 'accept_admin', 'accept_ownership', 'get_owner', 'renounce_ownership', 'set_status', 'transfer_ownership'],
      can_upgrade: false, names_propose_admin: false, source_repo: 'github:zenith-protocols/pool-status-admin',
    });
    const spectra = pools.find((p) => p.name.startsWith('Spectra'))!;
    expect(spectra.contract!.code!.functions).toContain('invoke');
    expect(spectra.can_install).toBe('unclear');
  });

  it('says the list may be incomplete and scans the whole RPC event window', async () => {
    const r = await run();
    expect(r.list_complete).toBe(false);
    expect(markdown(r)).toContain('this list may be incomplete');
    expect(r.factory_deploys_recent!.to_ledger - r.factory_deploys_recent!.from_ledger).toBeGreaterThan(100_000);
  });

  it('marks a pool covered when its admin is a guardian listed in deployments', async () => {
    const dir = emptyDir();
    writeFileSync(join(dir, 'mainnet.json'), JSON.stringify({ contracts: { guardian: { id: 'CANSYFVMIP7JVYEZQ463Y2I2VLEVNLDJJ4QNZTDBGLOOGKURPTW4A6FQ' } } }));
    const r = await run(dir);
    expect(r.pools.find((x) => x.id === YB)!.firebreak).toBe('covered');
    expect(diff(SNAPSHOT, r)).toContain('pool YieldBloxV2: firebreak not-covered -> covered');
  });

  it('renders tables and reports no diff against itself', async () => {
    const r = await run();
    expect(diff(SNAPSHOT, r)).toEqual([]);
    expect(markdown(r)).toContain('| YieldBloxV2 |');
    expect(terminal(r)).toContain('admin-locked');
  });
});

describe('Blend status rules', () => {
  it('uses the q4w limits as strict bounds', () => {
    expect(statusAllowed(true, 49.99999)).toEqual(['Active', 'On-Ice', 'Frozen']);
    expect(statusAllowed(true, 50)).toEqual(['On-Ice', 'Frozen']);
    expect(statusAllowed(false, 0)).toEqual(['On-Ice', 'Frozen']);
    expect(statusAllowed(true, 75)).toEqual(['Frozen']);
  });

  it('meets the threshold at 100k and floors to whole tokens', () => {
    const t = 10_000_000n;
    expect(backstopThreshold({ blnd: 100_000n * t, usdc: 100_000n * t })).toEqual({ threshold_met: true, threshold_pct: 100 });
    expect(backstopThreshold({ blnd: 100_000n * t - 1n, usdc: 100_000n * t }).threshold_met).toBe(false);
    expect(backstopThreshold({ blnd: 0n, usdc: 0n })).toEqual({ threshold_met: false, threshold_pct: 0 });
  });
});

describe('loadGuardians', () => {
  it('collects only mainnet addresses under guardian keys', () => {
    const dir = emptyDir();
    writeFileSync(join(dir, 'testnet.json'), JSON.stringify({ contracts: { guardian: YB } }));
    writeFileSync(join(dir, 'mainnet.json'), JSON.stringify({
      contracts: { guardian: 'CANSYFVMIP7JVYEZQ463Y2I2VLEVNLDJJ4QNZTDBGLOOGKURPTW4A6FQ', registry: YB },
      txs: { guardian_deploy: 'not-an-address' },
    }));
    expect(loadGuardians(dir)).toEqual(['CANSYFVMIP7JVYEZQ463Y2I2VLEVNLDJJ4QNZTDBGLOOGKURPTW4A6FQ']);
    expect(loadGuardians(join(dir, 'missing'))).toEqual([]);
  });
});
