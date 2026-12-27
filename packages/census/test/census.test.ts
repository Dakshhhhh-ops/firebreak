import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadGuardians, runCensus, type CensusResult } from '../src/census.ts';
import { Chain } from '../src/chain.ts';
import { xdr } from '@stellar/stellar-sdk';
import { backstopThreshold, canInstall, checkPool, poolMoney, statusAllowed, usablePrice, type AccountInfo, type PoolRow, type Reserve } from '../src/pool.ts';
import { signersNeeded } from '../src/signers.ts';
import { ADD_ONLY_ADAPTERS, BLEND_POOL_WASM, POOL_CODES, jumps, priceLocks } from '../src/lock.ts';
import { priceSources } from '../src/prices.ts';
import { diff, markdown, terminal } from '../src/report.ts';
import { replayTransport } from '../src/transport.ts';

// Recorded from the live mainnet run that produced snapshots/census-2026-12-24.json. No network here.
const fixture = (name: string) => JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', name), 'utf8'));
const MAINNET = fixture('mainnet-2026-12-24.json');
const SNAPSHOT = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'snapshots', 'census-2026-12-24.json'), 'utf8')) as CensusResult;
const emptyDir = () => mkdtempSync(join(tmpdir(), 'fb-deploy-'));
const run = (deploymentsDir = emptyDir()) =>
  runCensus(replayTransport(MAINNET), { deploymentsDir, now: new Date(SNAPSHOT.generated_at) });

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
      ['FixedV2.1', 'CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO', V21, 'Admin_Active', 'yes', 'Active,On-Ice,Frozen'],
      ['YieldBloxV2', YB, V2, 'On_Ice', 'yes', 'On-Ice,Frozen'],
      ['Orbit', 'CAE7QVOMBLZ53CDRGK3UNRRHG5EZ5NQA7HHTFASEMYBWHG6MDFZTYHXC', V2, 'Admin_Frozen', 'yes', 'Frozen'],
      ['Forex', 'CBYOBT7ZCCLQCBUYYIABZLSEGDPEUWXCUXQTZYOG3YBDR7U357D5ZIRF', V2, 'Frozen', 'yes', 'Frozen'],
      ['Etherfuse', 'CDMAVJPFXPADND3YRL4BSM3AKZWCTFMX27GLLXCML3PD62HEQS5FPVAI', V2, 'Admin_Frozen', 'yes', 'On-Ice,Frozen'],
    ]);
    expect(rows.every((p) => p.factory_is_pool && p.reserves.length > 0 && !p.errors.length)).toBe(true);
  });

  it('finds that Fixed v2.1 could install through the owner of its status-admin contract', async () => {
    const p = (await run()).pools.find((x) => x.name === 'FixedV2.1')!;
    expect(p.contract!.code).toEqual({
      functions: ['__constructor', 'accept_admin', 'accept_ownership', 'get_owner', 'renounce_ownership', 'set_status', 'transfer_ownership'],
      can_upgrade: false, names_propose_admin: false, source_repo: 'github:zenith-protocols/pool-status-admin',
    });
    expect(p.contract).toMatchObject({ is_status_admin: true, owner: 'GBCAS7XIGDRZY4BMABJMGGW7J3YTITRRV5BTEMFQE5ZZSSVWHHX2ZSS4' });
    expect(signersNeeded(p.contract!.owner_control!.account!)).toEqual({ signers: 7, needed: 4 });
    expect(p.install_route).toBe('status-admin-ownership');
  });

  it('gives each of the six its route', async () => {
    expect((await run()).pools.slice(0, 6).map((p) => p.install_route)).toEqual(['none', 'status-admin-ownership', 'governor-vote', 'admin-key', 'admin-key', 'admin-key']);
  });

  it('says unclear for an admin contract with a generic call', async () => {
    const pools = (await run()).pools;
    const spectra = pools.find((p) => p.name.startsWith('Spectra'))!;
    expect(spectra.contract!.code!.functions).toContain('invoke');
    expect([spectra.can_install, spectra.install_route]).toEqual(['unclear', 'unclear']);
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
    // Anyone can name a pool. A name must not break out of its cell.
    r.pools[0]!.name = 'a\\|b';
    expect(markdown(r)).toContain('| a\\\\\\|b |');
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

describe('who has to sign', () => {
  const acc = (med: number, ...weights: number[]): AccountInfo => ({
    exists: true, signers: weights.map((weight, i) => ({ key: `G${i}`, weight })), thresholds: { low: 0, med, high: med },
    locked: !weights.some((w) => w > 0), can_sign: weights.some((w) => w > 0) && weights.reduce((a, b) => a + b, 0) >= med,
  });
  it('counts keys with weight and the fewest that reach the medium threshold', () => {
    expect(signersNeeded(acc(4, 1, 1, 1, 1, 1, 1, 1, 0))).toEqual({ signers: 7, needed: 4 });
    expect(signersNeeded(acc(0, 1, 0))).toEqual({ signers: 1, needed: 1 });
    expect(signersNeeded(acc(5, 1, 1, 4))).toEqual({ signers: 3, needed: 2 });
    expect(signersNeeded(acc(5, 1, 1))).toBeNull();
    expect(signersNeeded(acc(0, 0))).toBeNull();
  });

  const G = 'CANSYFVMIP7JVYEZQ463Y2I2VLEVNLDJJ4QNZTDBGLOOGKURPTW4A6FQ';
  const statusAdmin = (contract: object, firebreak = 'not-covered') => canInstall({ admin_type: 'contract', firebreak, contract: { wasm: 'x', code: null, is_status_admin: true, ...contract } } as unknown as PoolRow);
  it('answers for every kind of status-admin owner', () => {
    expect(statusAdmin({ owner: null })).toMatchObject({ can_install: 'no', install_route: 'none' });
    expect(statusAdmin({ owner: G, owner_control: { admin_type: 'account', account: acc(0, 0) } })).toMatchObject({ can_install: 'no', install_route: 'none' });
    expect(statusAdmin({ owner: G, owner_control: { admin_type: 'account', account: acc(9, 1) } })).toMatchObject({ can_install: 'unclear' });
    expect(statusAdmin({ owner: G, owner_control: { admin_type: 'contract' } })).toMatchObject({ can_install: 'unclear' });
    expect(statusAdmin({ owner: G, owner_control: { admin_type: 'governor', governor: {} } })).toMatchObject({ can_install: 'yes', install_route: 'status-admin-ownership' });
    expect(statusAdmin({ owner: G }, 'covered')).toMatchObject({ can_install: 'yes', install_route: null });
  });

  it('counts Fixed v2.1 as covered once a listed guardian owns its status admin', async () => {
    const c = new Chain(replayTransport(MAINNET));
    const r = await checkPool(c, 'CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO', ['GBCAS7XIGDRZY4BMABJMGGW7J3YTITRRV5BTEMFQE5ZZSSVWHHX2ZSS4']);
    expect(r.found && r.row).toMatchObject({ firebreak: 'covered', can_install: 'yes', install_route: null });
  });
});

describe('checkPool', () => {
  const c = () => new Chain(replayTransport(MAINNET));
  it('gives the same row as the census', async () => {
    for (const p of SNAPSHOT.pools.slice(0, 6)) expect(await checkPool(c(), p.id, [])).toEqual({ found: true, row: { ...p, wasm: BLEND_POOL_WASM } });
  });
  it('refuses what is not a Blend v2 pool', async () => {
    expect(await checkPool(c(), 'hello', [])).toEqual({ found: false, why: 'bad-address' });
    expect(await checkPool(c(), 'GBCAS7XIGDRZY4BMABJMGGW7J3YTITRRV5BTEMFQE5ZZSSVWHHX2ZSS4', [])).toEqual({ found: false, why: 'bad-address' });
    // A real contract, but no pool.
    expect(await checkPool(c(), 'CDGQFAOSQXRZEEVAXL4CIWNJZJINYOHYRGFRUCWSNIMW2LBOVLUC3CPK', [])).toEqual({ found: false, why: 'not-blend' });
  });
  it('knows a fork\'s pool by its code alone, but Blend\'s own code only behind Blend\'s factory', async () => {
    const pool = (wasm: string) => ({
      instance: async (id: string) => (id === FIXED ? { wasm, borrowed: false, storage: { Name: 'p', Backstop: YB } } : null),
      call: async () => ({ ok: false, error: 'not part of this test' }), account: async () => null,
    }) as unknown as Chain;
    const [blend, blnt] = Object.keys(POOL_CODES);
    const r = await checkPool(pool(blnt), FIXED, []);
    expect(r).toMatchObject({ found: true, row: { wasm: blnt } });
    // Its insurance fund answers in another form, and that is no error for us. The rest still is.
    expect(r.found && r.row.errors.map((e) => e.split(':')[0])).toEqual(['get_config', 'get_reserve_list', 'get_admin']);
    expect(await checkPool(pool(blend), FIXED, [])).toEqual({ found: false, why: 'not-blend' });
  });
});

describe('price sources', () => {
  it('reads the adapters of the six pools', async () => {
    const c = new Chain(replayTransport(fixture('prices-2026-12-24.json')));
    const got: Record<string, string[]> = {};
    for (const p of SNAPSHOT.pools.slice(0, 6)) got[p.name] = (await priceSources(c, p.oracle!, p.reserves)).map((s, i) =>
      `${p.reserves[i].symbol} ${s.kind === 'feed' ? `${s.feed!.slice(0, 5)} ${s.feed_asset![0]} ${s.max_dev_pct} ${s.rounds}` : s.kind}`);
    expect(got).toEqual({
      FixedV2: ['native CAFJZ Other 60 21', 'USDC CAFJZ Other 20 21', 'EURC CAFJZ Other 20 21'],
      'FixedV2.1': ['native CAFJZ Other 60 21', 'USDC CAFJZ Other 20 21', 'EURC CAFJZ Other 20 21'],
      YieldBloxV2: ['native CALI2 Stellar 0 21', 'USDC fixed', 'EURC CALI2 Stellar 10 21', 'AQUA CALI2 Stellar 0 21', 'USDGLO fixed', 'USTRY CALI2 Stellar 10 21', 'CETES CALI2 Stellar 10 21', 'PYUSD fixed'],
      Orbit: ['native CALI2 Stellar 0 21', 'USTRY CALI2 Stellar 0 21', 'CETES CALI2 Stellar 0 21', 'oUSD fixed'],
      // The Forex pool's own feed does not answer the standard call, so Firebreak could not read it.
      Forex: ['native CAFJZ Other null 21', 'USDx CB5OT Other null null', 'EURx CB5OT Other null null', 'GBPx CB5OT Other null null'],
      Etherfuse: ['native CAFJZ Other 10 21', 'USDC CAFJZ Other 5 21', 'CETES CBWUS Stellar 5 20', 'USTRY CBWUS Stellar 5 20', 'TESOURO CBWUS Stellar 5 20'],
    });
  });
});

describe('money in the pools', () => {
  it('supplied minus borrowed, plus the interest set aside for the backstop, is what the pool holds', async () => {
    let checked = 0;
    for (const p of (await run()).pools.slice(0, 6)) for (const r of p.reserves) {
      // The Forex pool holds about 2,976 USDx less than its books say.
      if (p.name === 'Forex' && r.symbol === 'USDx') continue;
      // A few tokens of room: the reads are seconds apart and anyone can send tokens to a pool.
      expect(Math.abs(r.supplied! - r.borrowed! + r.backstop_credit! - r.held!), `${p.name} ${r.symbol}`).toBeLessThan(5);
      checked++;
    }
    expect(checked).toBeGreaterThan(20);
  });

  it('names assets without a price instead of counting them as 0', async () => {
    const forex = (await run()).pools.find((p) => p.name === 'Forex')!;
    expect(forex.money!.not_priced).toEqual(['USDx', 'EURx', 'GBPx']);
    const r = (o: Partial<Reserve>): Reserve => ({ asset: 'A', symbol: 'A', index: 0, enabled: true, c_factor: 0, l_factor: 0, supplied: 10, borrowed: 4, held: 6, backstop_credit: 0, price: 2, ...o });
    expect(poolMoney([r({}), r({ symbol: 'B', price: null })], 7, 8)).toEqual({ supplied_usd: 20, borrowed_usd: 8, held_usd: 12, not_priced: ['B'], ledger: 7, time: 8 });
    expect(poolMoney([r({}), r({ held: null })], 7, 8)).toBeNull();
  });

  it('refuses a missing, zero or day-old price', () => {
    expect(usablePrice({ price: 15n, timestamp: 100n }, 1, 100 + 86_400)).toBe(1.5);
    expect(usablePrice({ price: 15n, timestamp: 100n }, 1, 101 + 86_400)).toBeNull();
    expect(usablePrice({ price: 0n, timestamp: 100n }, 1, 100)).toBeNull();
    expect(usablePrice(null, 1, 100)).toBeNull();
  });
});

describe('what a wrong price would allow', () => {
  const r = (asset: string, c_factor: number, l_factor: number, held: number, price: number | null = 1): Reserve => ({ asset, symbol: asset, index: 0, enabled: true, c_factor, l_factor, supplied: held, borrowed: 0, held, backstop_credit: 0, price });
  const s = (asset: string, max_dev_pct: number | null, kind: 'feed' | 'fixed' = 'feed') => ({ asset, kind, feed: 'F', feed_asset: null, max_dev_pct, rounds: 20, newest_ts: 1, price: 1, second: null });
  const round = (js: ReturnType<typeof jumps>) => js.map((j) => [j.asset, j.way, Math.round(j.multiple * 1e4) / 1e4, j.borrow, j.one_step]);

  it('gives the numbers of eval/fixed-v2.1-example.md for Fixed v2.1', async () => {
    const p = SNAPSHOT.pools.find((x) => x.name === 'FixedV2.1')!;
    const src = await priceSources(new Chain(replayTransport(fixture('prices-2026-12-24.json'))), p.oracle!, p.reserves);
    const [XLM, USDC, EURC] = p.reserves.map((x) => x.asset);
    expect(round(jumps(p.reserves, src))).toEqual([
      [XLM, 'high', 1.4035, USDC, true], [XLM, 'low', 0.7125, XLM, true],
      [USDC, 'high', 1.108, EURC, true], [USDC, 'low', 0.9025, USDC, true],
      [EURC, 'high', 1.108, USDC, true], [EURC, 'low', 0.9025, EURC, true],
    ]);
  });

  it('compares with the step limit, and says when there is none or it is not known', () => {
    const two = [r('A', 0.75, 0.75, 10), r('B', 0.95, 0.95, 10)];
    expect(round(jumps(two, [s('A', 40), s('B', 28)]))).toEqual([['A', 'high', 1.4035, 'B', false], ['A', 'low', 0.7125, 'A', true], ['B', 'high', 1.4035, 'A', false], ['B', 'low', 0.7125, 'B', false]]);
    expect(jumps(two, [s('A', 0), s('B', null)]).map((j) => j.one_step)).toEqual([true, true, null, null]);
  });

  it('leaves out what cannot happen: fixed prices, no collateral value, nothing to borrow', () => {
    expect(jumps([r('A', 0.9, 0.9, 5), r('B', 0.9, 0.9, 5)], [s('A', 0, 'fixed'), s('B', 0, 'fixed')])).toEqual([]);
    expect(jumps([r('A', 1e-7, 0.9, 5), r('B', 1e-7, 0.9, 5)], [s('A', 0), s('B', 0)])).toEqual([]);
    expect(round(jumps([r('A', 0, 0.9, 5), r('B', 0.9, 0.9, 0)], [s('A', 0), s('B', 0)]))).toEqual([['A', 'low', 0.81, 'A', true], ['B', 'high', 1.2346, 'A', true]]);
  });

  it('knows the pool code by its hash', async () => {
    const at = (pool: string, oracle: string) => priceLocks({ instance: async (id: string) => ({ wasm: id === 'P' ? pool : oracle, storage: {} }) } as unknown as Chain, { id: 'P', oracle: 'O' } as PoolRow);
    expect(await at(BLEND_POOL_WASM, ADD_ONLY_ADAPTERS[0])).toEqual({ oracle_fixed: true, adapter_add_only: true });
    expect(await at('00', '00')).toEqual({ oracle_fixed: false, adapter_add_only: false });
  });
});

it('tells a contract with its own code from one that borrows it', async () => {
  // A recorded instance entry, then the same one naming another contract's entry instead of a hash.
  const wasm = '3dcd913e4583eb1bf5cf5dc0de197c5a77d944057cc7b4d7faf0379c2cb1b348';
  const [, answer] = Object.entries(MAINNET as Record<string, any>).find(([k, v]) => k.includes('getLedgerEntries') && v.entries?.[0] && JSON.stringify(xdr.LedgerEntryData.fromXDR(v.entries[0].xdr, 'base64').toJson()).includes(`{"wasm":"${wasm}"}`))!;
  const own = JSON.stringify(xdr.LedgerEntryData.fromXDR(answer.entries[0].xdr, 'base64').toJson());
  const borrowed = own.replace(`{"wasm":"${wasm}"}`, `{"external_ref":{"executable_owner":"${FIXED}","tag":"CODE"}}`);
  const inst = (json: string) => new Chain({ getJson: async () => null, rpc: async () => ({ entries: [{ xdr: xdr.LedgerEntryData.fromJson(JSON.parse(json)).toXDR('base64') }] }) }).instance(FIXED);
  expect(await inst(own)).toMatchObject({ wasm, borrowed: false });
  expect(await inst(borrowed)).toMatchObject({ wasm: null, borrowed: true });
});
