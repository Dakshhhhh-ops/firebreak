// npm run readers-check -- <scan.json>   how many of the counted contracts could ask our price check, as it is today
// The first half comes from the saved round of src/readers-scan.ts. The scan didn't keep which tokens a contract prices, so the second half reads each contract's own entry,
// and those of the price contracts between it and the feed, from a public server: a few requests. Totals only, into readers/check.json.
import { writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Contract, scValToNative, xdr } from '@stellar/stellar-sdk';
import { Chain, MAINNET_RPC_BACKUP } from './chain.ts';
import { assetVal, type FeedAsset } from './prices.ts';
import { find } from './readers.ts';
import type { Scan } from './readers-scan.ts';
import { liveTransport } from './transport.ts';

/** Reflector's three public feeds: a price every five minutes, and the past ones on request. Etherfuse's feed has both too, and its one reader reads Reflector as well. */
export const FIVE_MINUTES = ['CALI2BYU2JE6WVRUFYTS6MSBNEHGJ35P4AVCZYF3B6QOE3QKOB2PLE6M', 'CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN', 'CBKGPWGKSKZF52CFHMTRR23TBWTPMRDIYZ4O2P5VS65BMHYH4DXMCJZC'];
const REDSTONE = 'CBMGLKUQZVSAIL5CPDDAWSUY7MAKXISHMOZEVLMBUWBMFGHRJSR4WYRF';
/** Names in Reflector's feed of outside exchanges, and the token that RedStone lists for each. */
const NAMED: Record<string, string> = { XLM: 'CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA', USDC: 'CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75', EURC: 'CDTKPWPLOURQA2SGTKTUQOWRCBZEORB4BWBOMJ3D3ZTQQSGE5F6JBQLV' };

/** The tokens in a text that are on a feed's list, each under one name. */
export const tokensIn = (text: string, listed: Set<string>) => {
  const words = new Set(text.match(/[\w.]+/g));
  return [...new Set([...listed].filter((t) => words.has(t) || words.has(NAMED[t] ?? '')).map((t) => NAMED[t] ?? t))];
};
export type Kind = 'every token' | 'some tokens' | 'no token' | "can't tell the tokens";
export const couldAsk = (tokens: string[], second: Set<string>): Kind => {
  const n = tokens.filter((t) => second.has(t)).length;
  return !tokens.length ? "can't tell the tokens" : n === tokens.length ? 'every token' : n ? 'some tokens' : 'no token';
};

if (process.argv[1] === import.meta.filename) {
  const scan: Scan = JSON.parse(readFileSync(process.argv[2], 'utf8')), { readers, edges } = find(scan);
  const awake = readers.filter((r) => r.awake && r.kind !== 'adapter'), c = new Chain(liveTransport(), MAINNET_RPC_BACKUP);
  /** The contracts from a reader to its feeds, itself included. */
  const way = (id: string) => { const seen = new Set([id]); for (const x of seen) for (const to of edges.get(x) ?? []) seen.add(to); return seen; };
  const list = async (feed: string) => { const r = await c.call(feed, 'assets'); if (!r.ok) throw new Error(r.error); return (r.value as FeedAsset[]).map(([, id]) => id); };
  const listed = new Map(await Promise.all(FIVE_MINUTES.map(async (f) => [f, await list(f)] as const))), second = new Set(await list(REDSTONE));
  const could = awake.map((r) => ({ r, way: way(r.address) })).filter((x) => FIVE_MINUTES.some((f) => x.way.has(f)));

  const ids = [...new Set(could.flatMap((x) => [...x.way]))], text = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 100) {
    const byKey = new Map(ids.slice(i, i + 100).map((id) => [new Contract(id).getFootprint().toXDR('base64'), id]));
    const { entries = [] } = (await c.t.rpc(c.rpcUrl, 'getLedgerEntries', { keys: [...byKey.keys()] })) as { entries?: { key: string; xdr: string }[] };
    for (const e of entries) text.set(byKey.get(e.key)!, JSON.stringify(((xdr.LedgerEntryData.fromXDR(e.xdr, 'base64') as any).contractData.val.instance.storage ?? []).map((m: any) => [scValToNative(m.key), scValToNative(m.val)]), (_, v) => (typeof v === 'bigint' ? String(v) : v)));
  }
  const rows = could.map(({ r, way }) => {
    const own = [...way].filter((id) => !listed.has(id)).map((id) => text.get(id) ?? '').join(' ');
    const tokens = [...new Set(FIVE_MINUTES.filter((f) => way.has(f)).flatMap((f) => tokensIn(own, new Set(listed.get(f)))))];
    return { r, tokens, kind: couldAsk(tokens, second) };
  });
  // Is that second price also fresh enough for our tested numbers, at this moment?
  const now = Number(((await c.t.rpc(c.rpcUrl, 'getHealth', {})) as { latestLedgerCloseTime: string }).latestLedgerCloseTime), fresh = new Set<string>();
  for (const t of new Set(rows.filter((x) => x.kind === 'every token').flatMap((x) => x.tokens))) {
    const q = await c.call(REDSTONE, 'lastprice', assetVal(['Stellar', t]));
    if (q.ok && q.value && Number((q.value as { timestamp: bigint }).timestamp) + 600 >= now) fresh.add(t);
  }
  const count = (k: Kind) => rows.filter((x) => x.kind === k), every = count('every token');
  const saved = {
    read_at: new Date(now * 1000).toISOString(), contracts: awake.length, no_past_prices_every_five_minutes: awake.length - could.length, past_prices_every_five_minutes: could.length,
    of_those_with_a_second_company_for: Object.fromEntries((['every token', 'some tokens', 'no token', "can't tell the tokens"] as const).map((k) => [k, count(k).length])),
    'every token, and used in the 7 days': every.filter((x) => x.r.used).length, 'every token, and all second prices fresh at that moment': every.filter((x) => x.tokens.every((t) => fresh.has(t))).length,
  };
  writeFileSync(join(import.meta.dirname, '..', 'readers', 'check.json'), `${JSON.stringify(saved, null, 1)}\n`);
  console.log(saved);
}
