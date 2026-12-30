// How Blend's pools get their prices, as counts only, on real mainnet data, read-only. No key, no environment, nothing sent but reads.
//   node eval/census/run.ts        after `npm ci --prefix packages/sdk`; writes RESULT.md and result.json next to this file
// Pools: every candidate that a Blend v2 backstop's own pool factory confirms (its `Contracts` entry is true). Candidates come from our
// census and demand files, each backstop's reward zone and the factory deploy events still in the RPC's window, like packages/census.
// Collateral: an enabled reserve with a collateral factor above 0. Every number below comes from one getLedgerEntries answer, so from one ledger.
// No pool, token or contract is named in what this writes.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { Address, scValToNative, xdr } from '../../packages/sdk/src/index.ts';

const RPCS = ['https://mainnet.sorobanrpc.com', 'https://rpc.lightsail.network'];
const here = (f: string) => new URL(f, import.meta.url), repo = (f: string) => JSON.parse(readFileSync(here(`../../${f}`), 'utf8'));
const newest = (dir: string) => `${dir}/${readdirSync(here(`../../${dir}`)).filter((f) => /^[\w-]+\d\.json$/.test(f)).sort().pop()}`;

async function rpc(method: string, params: object): Promise<any> {
  let last: unknown;
  for (const url of [RPCS[0], RPCS[1], RPCS[0], RPCS[1]]) {
    try {
      const body = await (await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(30_000) })).json();
      if (body.error) throw new Error(`${method}: ${JSON.stringify(body.error)}`);
      return body.result;
    } catch (e) { last = e; await new Promise((r) => setTimeout(r, 2000)); }
  }
  throw last;
}

const sym = (s: string) => xdr.ScVal.scvSymbol(s), vec = (...v: xdr.ScVal[]) => xdr.ScVal.scvVec(v), adr = (a: string) => new Address(a).toScVal();
const entry = (id: string, key: xdr.ScVal) => xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: new Address(id).toScAddress(), key, durability: xdr.ContractDataDurability.persistent })).toXDR('base64');
const K = {
  instance: (id: string) => entry(id, xdr.ScVal.scvLedgerKeyContractInstance()),
  rewardZone: (backstop: string) => entry(backstop, sym('RZ')),
  isPool: (factory: string, pool: string) => entry(factory, vec(sym('Contracts'), adr(pool))),
  reserves: (pool: string) => entry(pool, sym('ResList')),
  reserve: (pool: string, asset: string) => entry(pool, vec(sym('ResConfig'), adr(asset))),
  bridge: (oracle: string, asset: string) => entry(oracle, vec(sym('BRIDGE'), vec(sym('Stellar'), adr(asset)))),
};

/** Ledger entries by key, all from one answer. An instance becomes its storage as an object, anything else its value. */
type Snap = { ledger: number; get: (key: string) => any };
async function read(keys: string[]): Promise<Snap> {
  assert(keys.length <= 200, `${keys.length} keys do not fit in one getLedgerEntries call, so they would not come from one ledger`);
  const r = await rpc('getLedgerEntries', { keys }), out = new Map<string, any>();
  for (const e of r.entries ?? []) {
    const val = (xdr.LedgerEntryData.fromXDR(e.xdr, 'base64') as any).contractData.val;
    out.set(e.key, val.instance ? Object.fromEntries((val.instance.storage ?? []).map((m: any) => [String(scValToNative(m.key)), scValToNative(m.val)])) : scValToNative(val));
  }
  return { ledger: r.latestLedger, get: (k) => out.get(k) };
}

// The two backstops of Blend v2 and v2.1, and earlier candidates, as packages/census found them.
const census = repo(newest('packages/census/snapshots')), demand = repo(newest('packages/census/demand'));
/** The pools that scripts/mainnet-dryrun.ts asks: those of its fit file that lend or hold deposits. Only to say how its count relates to this one. */
const fit: { id: string; lends: boolean; supplied_usd: number }[] = repo('packages/census/demand/demand-2026-12-28.fit.json').pools;
const dryRun = fit.filter((p) => p.lends || p.supplied_usd > 0).map((p) => p.id), lendToday = fit.filter((p) => p.lends).length;
const BACKSTOPS: string[] = census.backstops.map((b: { id: string }) => b.id);
const known: string[] = [...census.pools, ...demand.pools].map((p: { id: string }) => p.id);

/** Factory deploy events still kept by the RPC. They only add candidates: a pool counts only once its factory confirms it at the pinned ledger. */
async function recentDeploys(factories: string[]): Promise<string[]> {
  const h = await rpc('getHealth', {}), filters = [{ type: 'contract', contractIds: factories }], pools: string[] = [];
  let params: object = { startLedger: h.oldestLedger, filters, pagination: { limit: 1000 } };
  for (;;) {
    const r = await rpc('getEvents', params);
    for (const e of r.events) {
      const v = scValToNative(xdr.ScVal.fromXDR(e.value, 'base64'));
      if (typeof v === 'string' && /^C[A-Z2-7]{55}$/.test(v)) pools.push(v);
    }
    if (Number(BigInt(r.cursor.split('-')[0]) >> 32n) >= h.latestLedger - 1 || !r.events.length && r.cursor === (params as { pagination: { cursor?: string } }).pagination.cursor) return pools;
    params = { filters, pagination: { limit: 1000, cursor: r.cursor } };
  }
}

const SETUPS = ['one oracle, no price-jump limit', 'one oracle, a price-jump limit', 'one oracle, limit not known', 'two oracles', 'a fixed price, no oracle', "couldn't tell"] as const;
type Setup = (typeof SETUPS)[number];
const FEEDS = new Set((repo('packages/census/readers/feeds.json') as { address: string }[]).map((f) => f.address));

/** The price setup of one asset, from the pool's oracle contract alone. The adapter shapes are those of packages/census/src/prices.ts. */
function setupOf(s: Snap, oracle: string, asset: string): { setup: Setup; feeds: string[] } {
  if (FEEDS.has(oracle)) return { setup: 'one oracle, no price-jump limit', feeds: [oracle] }; // the pool reads a feed itself
  const st = s.get(K.instance(oracle)) ?? {}, key = `Stellar,${asset}`;
  if (Array.isArray(st.Oracles) && st.Assets) { // blend-capital/oracle-aggregator and its copies
    if ([st.Base, ...(st.BaseAssets ?? [])].some((b) => String(b) === key)) return { setup: 'a fixed price, no oracle', feeds: [] };
    const cfg = st.Assets[key], feed = cfg && st.Oracles[cfg.oracle_index]?.address;
    if (!feed) return { setup: "couldn't tell", feeds: [] };
    // It refuses a price that moved more than max_dev percent from the one before, and only checks when max_dev is 1 to 99.
    return { setup: cfg.max_dev > 0 && cfg.max_dev < 100 ? 'one oracle, a price-jump limit' : 'one oracle, no price-jump limit', feeds: [feed] };
  }
  if (typeof st.StellarOracle === 'string' && typeof st.OtherOracle === 'string') { // zenith-protocols bridge-oracle: no limit, USD is 1
    const to = s.get(K.bridge(oracle, asset));
    if (String(to) === 'Other,USD') return { setup: 'a fixed price, no oracle', feeds: [] };
    return { setup: 'one oracle, no price-jump limit', feeds: [to?.[0] === 'Other' ? st.OtherOracle : st.StellarOracle] };
  }
  if (st[key]?.oracle) return { setup: 'one oracle, limit not known', feeds: [st[key].oracle] }; // a proxy whose code isn't public
  return { setup: "couldn't tell", feeds: [] };
}

/** Every key the count needs, given what a read already holds. Reading again until nothing is missing leaves one answer with everything. */
function needed(s: Snap | null, candidates: string[]): string[] {
  const keys = BACKSTOPS.flatMap((b) => [K.instance(b), K.rewardZone(b)]);
  const factories = BACKSTOPS.map((b) => s?.get(K.instance(b))?.PoolFact).filter(Boolean);
  const all = new Set([...candidates, ...BACKSTOPS.flatMap((b) => s?.get(K.rewardZone(b)) ?? [])]);
  for (const pool of all) {
    keys.push(K.instance(pool), K.reserves(pool), ...factories.map((f) => K.isPool(f, pool)));
    const oracle = s?.get(K.instance(pool))?.Config?.oracle;
    if (oracle) keys.push(K.instance(oracle));
    const st = oracle && s?.get(K.instance(oracle));
    for (const asset of s?.get(K.reserves(pool)) ?? []) {
      keys.push(K.reserve(pool, asset));
      if (typeof st?.StellarOracle === 'string') keys.push(K.bridge(oracle, asset));
    }
  }
  return [...new Set(keys)];
}

function count(s: Snap, candidates: string[]) {
  const all = [...new Set([...candidates, ...BACKSTOPS.flatMap((b) => s.get(K.rewardZone(b)) ?? [])])];
  const pools = all.filter((pool) => {
    const backstop = s.get(K.instance(pool))?.Backstop, factory = BACKSTOPS.includes(backstop) && s.get(K.instance(backstop))?.PoolFact;
    return factory && s.get(K.isPool(factory, pool)) === true; // only a factory we know may confirm: a fake pool could name its own
  });
  const assets = Object.fromEntries(SETUPS.map((k) => [k, 0])) as Record<Setup, number>, poolsWith = { ...assets };
  let collateral = 0, noCollateral = 0;
  for (const pool of pools) {
    const oracle = s.get(K.instance(pool)).Config.oracle, seen = new Set<Setup>();
    for (const asset of s.get(K.reserves(pool)) ?? []) {
      const cfg = s.get(K.reserve(pool, asset));
      if (!cfg?.enabled || !(cfg.c_factor > 0)) continue;
      const { setup, feeds } = setupOf(s, oracle, asset), shown: Setup = new Set(feeds).size === 2 ? 'two oracles' : setup;
      collateral++; assets[shown]++; seen.add(shown);
    }
    for (const k of seen) poolsWith[k]++;
    if (!seen.size) noCollateral++;
  }
  const dry_run = { pools: dryRun.length, lend_today: lendToday, from_blend_factories: dryRun.filter((p) => pools.includes(p)).length, on_forks: dryRun.filter((p) => !pools.includes(p)).length,
    here_only_in_setup: pools.filter((p) => !dryRun.includes(p) && s.get(K.instance(p)).Config.status === 6).length, here_only_other: pools.filter((p) => !dryRun.includes(p) && s.get(K.instance(p)).Config.status !== 6).length };
  return { candidates: all.length, pools: pools.length, dry_run, pools_without_collateral: noCollateral, collateral_assets: collateral, assets_by_setup: assets, pools_with_at_least_one: poolsWith };
}

async function main() {
  const first = await read(BACKSTOPS.map(K.instance));
  const factories = BACKSTOPS.map((b) => first.get(K.instance(b))?.PoolFact).filter(Boolean);
  assert.equal(factories.length, BACKSTOPS.length, 'a backstop names no pool factory');
  const candidates = [...new Set([...known, ...(await recentDeploys(factories))])];
  let s: Snap | null = null, keys: string[] = [];
  for (let round = 0; ; round++) {
    assert(round < 8, 'the state kept changing while it was read, run it again');
    const want = needed(s, candidates);
    if (s && want.every((k) => keys.includes(k))) break;
    keys = [...new Set([...keys, ...want])];
    s = await read(keys);
  }
  const c = count(s!, candidates);
  assert.equal(Object.values(c.assets_by_setup).reduce((a, b) => a + b, 0), c.collateral_assets);
  const result = {
    ledger: s!.ledger, read_at: new Date().toISOString(), network: 'Stellar mainnet, read-only', entries: keys.length,
    method: 'One getLedgerEntries call holds every entry counted here. A pool counts if the pool factory of its own backstop, one of Blend v2 and v2.1, confirms it. A collateral asset is an enabled reserve with a collateral factor above 0. A price-jump limit is an adapter setting that refuses a price that moved too far from the one before.',
    ...c,
  };
  writeFileSync(here('result.json'), JSON.stringify(result, null, 1) + '\n');
  const rows = SETUPS.map((k) => `| ${k} | ${c.assets_by_setup[k]} | ${c.pools_with_at_least_one[k]} |`).join('\n');
  writeFileSync(here('RESULT.md'), `# How Blend's pools get their prices: counts only

Written by \`node eval/census/run.ts\` on real mainnet data, read-only, at **ledger ${result.ledger}** (${result.read_at.slice(0, 16).replace('T', ' ')} UTC). Every number is from one getLedgerEntries answer of ${keys.length} entries. We name no pool, token or contract here.

**${c.pools} pools** from Blend's pool factories (of ${c.candidates} candidates), with **${c.collateral_assets} collateral assets**. ${c.pools_without_collateral} of the pools have none.

**Why [the mainnet dry run](../../docs/MAINNET-DRYRUN.md) names other numbers:** it asks the ${c.dry_run.pools} opened pools that lend or hold deposits (the ${c.dry_run.lend_today} that lend today and ${c.dry_run.pools - c.dry_run.lend_today} others). ${c.dry_run.from_blend_factories} of them come from Blend's own pool factories and are counted here. The other ${c.dry_run.on_forks} run forks of Blend's code, whose pools come from factories of their own, so they are not counted here. Of the ${c.pools} here, ${c.dry_run.here_only_in_setup} are still in Setup: never opened, so no deposits and not in the dry run${c.dry_run.here_only_other ? `, and ${c.dry_run.here_only_other} more are not in it for another reason` : ''}.

| Price setup of a collateral asset | Collateral assets | Pools with at least one |
|---|---|---|
${rows}

- **One oracle:** the pool's price contract reads one feed for the asset. A pool reads one price contract, and every adapter we know takes each asset from one feed. **Two oracles:** its setting names two different feeds for the asset.
- **Price-jump limit:** the adapter refuses a price that moved more than a set share from the one before. "Not known": the adapter's code isn't public. **Couldn't tell:** the price contract names no feed that we could read.
- **What it doesn't say:** whether a pool lends today, how much it holds, or whether a setup is safe. The list of candidates may be incomplete, as the notes of [the census](../../packages/census/src/census.ts) explain: Blend's factories have no list function.

[All counts](result.json)
`);
  console.log(`ledger ${result.ledger}: ${c.pools} pools, ${c.collateral_assets} collateral assets`, c.assets_by_setup);
}

await main();
