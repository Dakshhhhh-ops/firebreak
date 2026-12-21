import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadGuardians, runCensus, type CensusResult } from '../src/census.ts';
import { diff, markdown, terminal } from '../src/report.ts';
import { replayTransport } from '../src/transport.ts';

// Recorded from the live mainnet run that produced snapshots/census-2026-12-16.json. No network here.
const FIXTURE = join(import.meta.dirname, 'fixtures', 'mainnet-2026-12-16.json');
const SNAPSHOT = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'snapshots', 'census-2026-12-16.json'), 'utf8')) as CensusResult;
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
