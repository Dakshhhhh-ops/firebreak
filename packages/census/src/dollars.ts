// One checkable dollar figure: what the two Blend pools that lend today hold, at one mainnet ledger.
// On real mainnet data, read-only. Every answer the network gave is stored in the output file, so anyone can rebuild the sum without a network.
//   npm run dollars                 reads mainnet and writes dollars/dollars-<date>.json
//   npm run verify                  rebuilds the figure from the newest file in dollars/, offline, and fails if it differs
//   npm run verify -- <file.json>   the same for one file
//
// Deposits are b_supply * b_rate from each reserve's stored ResData entry (interest up to that reserve's last update), in whole tokens by
// its ResConfig decimals. All of these entries come from ONE getLedgerEntries answer, so they are the state at one ledger. Prices are
// Reflector's `lastprice` (free, simulated, no transaction) from the feed the pools' own price contract names for each asset.
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Contract, scValToNative, xdr } from '@stellar/stellar-sdk';
import { Chain, addr } from './chain.ts';
import { namedSources, assetVal, FEEDS, type FeedAsset } from './prices.ts';
import { liveTransport, replayTransport, type Recording, type Transport } from './transport.ts';

/** The two pools that lend today, as packages/census/demand names them. */
export const LENDING_POOLS: [string, string][] = [
  ['FixedV2.1', 'CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO'],
  ['BLNT Fixed', 'CACSQWCMKG45TUHCQ3LXHOB7YEEJH4W376ZHQPXH2IZ3TE4NJHFZMCY7'],
];
const RATE = 10n ** 12n; // b_rate has 12 decimals

export interface Dollars {
  headline: string;
  total_usd: number;
  ledger: number; // the ledger of the one getLedgerEntries answer that holds every deposit
  price_ledgers: [number, number]; // the ledgers at which Reflector answered
  pools: { name: string; id: string; deposits_usd: number }[];
  prices: { feed: string; feed_name: string; asset: FeedAsset; price: number; timestamp: number }[];
  not_priced: string[]; // assets without a Reflector price, left out of the sum. Empty in every file so far
}
export interface DollarsFile extends Dollars { generated_at: string; rpc: string; recording: Recording }

const persistentKey = (pool: string, key: xdr.ScVal) =>
  xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: new Contract(pool).address().toScAddress(), key, durability: xdr.ContractDataDurability.persistent })).toXDR('base64');
const reserveKey = (pool: string, name: 'ResData' | 'ResConfig', asset: string) => persistentKey(pool, xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(name), addr(asset)]));
const resListKey = (pool: string) => persistentKey(pool, xdr.ScVal.scvSymbol('ResList'));

type Entries = { entries?: { key: string; xdr: string; lastModifiedLedgerSeq: number }[]; latestLedger: number };
const entryValue = (e: { xdr: string }) => scValToNative((xdr.LedgerEntryData.fromXDR(e.xdr, 'base64') as any).contractData.val);

export async function dollars(t: Transport): Promise<Dollars> {
  const c = new Chain(t);
  // Which assets each pool lends, then every entry the sum needs in one answer, so all of them are from the same ledger.
  const lists = (await t.rpc(c.rpcUrl, 'getLedgerEntries', { keys: LENDING_POOLS.map(([, id]) => resListKey(id)) })) as Entries;
  const assets = new Map(LENDING_POOLS.map(([, id]) => {
    const e = lists.entries?.find((x) => x.key === resListKey(id));
    if (!e) throw new Error(`no reserve list for ${id}`);
    return [id, entryValue(e) as string[]];
  }));
  const keys = LENDING_POOLS.flatMap(([, id]) => [resListKey(id), ...assets.get(id)!.flatMap((a) => [reserveKey(id, 'ResData', a), reserveKey(id, 'ResConfig', a)])]);
  const snap = (await t.rpc(c.rpcUrl, 'getLedgerEntries', { keys })) as Entries;
  const at = (k: string) => {
    const e = snap.entries?.find((x) => x.key === k);
    if (!e) throw new Error(`entry missing at ledger ${snap.latestLedger}: ${k}`);
    if (e.lastModifiedLedgerSeq > snap.latestLedger) throw new Error(`entry written after the ledger it was read at: ${k}`);
    return entryValue(e);
  };
  for (const [, id] of LENDING_POOLS) if (JSON.stringify(at(resListKey(id))) !== JSON.stringify(assets.get(id))) throw new Error(`reserve list of ${id} changed between two reads`);

  // The feed each asset's price comes from, as the pools' own price contract names it.
  const oracles = new Map<string, string>();
  for (const [, id] of LENDING_POOLS) {
    const cfg = await c.call(id, 'get_config');
    if (!cfg.ok) throw new Error(`get_config ${id}: ${cfg.error}`);
    oracles.set(id, (cfg.value as { oracle: string }).oracle);
  }
  const prices: Dollars['prices'] = [], priceOf = new Map<string, number | null>(), seen: number[] = [];
  const decimals = new Map<string, number>();
  for (const [, id] of LENDING_POOLS) for (const s of await namedSources(c, oracles.get(id)!, assets.get(id)!)) {
    const k = `${id} ${s.asset}`;
    if (s.kind !== 'feed' || !s.feed || !FEEDS[s.feed]?.startsWith('Reflector')) { priceOf.set(k, null); continue; }
    const known = prices.find((p) => p.feed === s.feed && String(p.asset) === String(s.feed_asset));
    if (known) { priceOf.set(k, known.price); continue; }
    if (!decimals.has(s.feed)) {
      const d = await c.call(s.feed, 'decimals');
      if (!d.ok) throw new Error(`decimals ${s.feed}: ${d.error}`);
      decimals.set(s.feed, Number(d.value));
    }
    const q = await c.call(s.feed, 'lastprice', assetVal(s.feed_asset!));
    const v = q.ok ? (q.value as { price: bigint; timestamp: bigint } | undefined) : undefined;
    if (!q.ok || !v || v.price <= 0n) { priceOf.set(k, null); continue; }
    seen.push(q.latestLedger);
    const price = Number(v.price) / 10 ** decimals.get(s.feed)!;
    prices.push({ feed: s.feed, feed_name: FEEDS[s.feed], asset: s.feed_asset!, price, timestamp: Number(v.timestamp) });
    priceOf.set(k, price);
  }

  const not_priced: string[] = [];
  const pools = LENDING_POOLS.map(([name, id]) => {
    let usd = 0;
    for (const a of assets.get(id)!) {
      const d = at(reserveKey(id, 'ResData', a)) as { b_supply: bigint; b_rate: bigint };
      const cfg = at(reserveKey(id, 'ResConfig', a)) as { decimals: number };
      const price = priceOf.get(`${id} ${a}`);
      if (price == null) { not_priced.push(`${name} ${a}`); continue; }
      usd += (Number((d.b_supply * d.b_rate) / RATE) / 10 ** cfg.decimals) * price;
    }
    return { name, id, deposits_usd: usd };
  });
  const total_usd = pools.reduce((n, p) => n + p.deposits_usd, 0);
  return {
    headline: `The two pools that lend today hold ${usd(total_usd)} at ledger ${snap.latestLedger}`,
    total_usd, ledger: snap.latestLedger, price_ledgers: [Math.min(...seen), Math.max(...seen)], pools, prices, not_priced,
  };
}

export const usd = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;

/** Rebuilds the figure from the file's own recording, with no network. Throws if anything differs from what the file says. */
export async function verify(file: DollarsFile): Promise<Dollars> {
  const again = await dollars(replayTransport(file.recording));
  const { generated_at: _generated_at, rpc: _rpc, recording: _recording, ...said } = file;
  if (JSON.stringify(again) !== JSON.stringify(said)) throw new Error(`the file says\n  ${file.headline}\nthe ledger data in it gives\n  ${again.headline}`);
  return again;
}

export const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'dollars');
export const newest = () => join(DIR, readdirSync(DIR).filter((f) => /^dollars-.*\.json$/.test(f)).sort().at(-1)!);

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === 'verify') {
    const path = process.argv[3] ?? newest();
    const r = await verify(JSON.parse(readFileSync(path, 'utf8')) as DollarsFile);
    console.log(`${path}\nrebuilt offline from the ledger data in the file:\n  ${r.headline}`);
    for (const p of r.pools) console.log(`  ${p.name}: ${usd(p.deposits_usd)}`);
    console.log(`  prices: Reflector lastprice at ledgers ${r.price_ledgers.join(' to ')}\nsame as the file says: ok`);
  } else {
    const rec: Recording = {};
    const t = liveTransport(rec);
    const r = await dollars(t);
    const out: DollarsFile = { generated_at: new Date().toISOString(), rpc: new Chain(t).rpcUrl, ...r, recording: rec };
    mkdirSync(DIR, { recursive: true });
    const path = join(DIR, `dollars-${out.generated_at.slice(0, 10)}.json`);
    writeFileSync(path, JSON.stringify(out, null, 1) + '\n');
    await verify(out);
    console.log(`${r.headline}\nwrote ${path}`);
  }
}
