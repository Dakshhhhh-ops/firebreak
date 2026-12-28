// Which price source a pool uses for each asset. Blend only sees one oracle contract, usually an adapter in front of one or
// more feeds. The adapters of the six opened pools are read here; any other shape is reported as unknown.
import { nativeToScVal, xdr } from '@stellar/stellar-sdk';
import { addr, type Chain } from './chain.ts';
import { usablePrice, type Reserve } from './pool.ts';

/** What the feeds are, by address. Etherfuse's is described in eval/etherfuse-example.md. */
export const FEEDS: Record<string, string> = {
  CALI2BYU2JE6WVRUFYTS6MSBNEHGJ35P4AVCZYF3B6QOE3QKOB2PLE6M: 'Reflector, trades on the Stellar exchange',
  CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN: 'Reflector, prices from outside exchanges',
  CBKGPWGKSKZF52CFHMTRR23TBWTPMRDIYZ4O2P5VS65BMHYH4DXMCJZC: 'Reflector, currency exchange rates',
  CBWUSO5XZICR4FPKAQ4YDIYNZ2T26QMKUHWOSMPMWTXHFP3SJTAXGNCK: "A feed run by the token's issuer",
};

/** A feed's own name for an asset, as SEP-40 writes it. */
export type FeedAsset = ['Stellar' | 'Other', string];
export interface PriceSource {
  asset: string;
  kind: 'feed' | 'fixed' | 'unknown'; // fixed: the adapter always answers 1, no feed behind it
  feed: string | null;
  feed_asset: FeedAsset | null;
  max_dev_pct: number | null; // how far the adapter lets a price be from the one before. 0: check is off. null: not known
  rounds: number | null; // what the feed answers to prices(asset, 20), as Firebreak's contract asks it. null: it refused
  newest_ts: number | null;
  price: number | null; // the feed's newest price
  second: { feed: string; price: number | null } | null; // Reflector's other feed, if it could know the asset. price null: it has none, or an old one
}

const DEX = 'CALI2BYU2JE6WVRUFYTS6MSBNEHGJ35P4AVCZYF3B6QOE3QKOB2PLE6M', EXCHANGES = 'CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN';
/** Tokens that Reflector's exchange feed lists by name. By address, because anyone can give a token these names. */
const ON_EXCHANGES: Record<string, string> = {
  CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA: 'XLM', CDTKPWPLOURQA2SGTKTUQOWRCBZEORB4BWBOMJ3D3ZTQQSGE5F6JBQLV: 'EURC',
};
function secondFeed(asset: string, first: string): [string, FeedAsset] | null {
  if (first !== DEX) return [DEX, ['Stellar', asset]];
  return ON_EXCHANGES[asset] ? [EXCHANGES, ['Other', ON_EXCHANGES[asset]]] : null;
}

const unknown = (asset: string): PriceSource => ({ asset, kind: 'unknown', feed: null, feed_asset: null, max_dev_pct: null, rounds: null, newest_ts: null, price: null, second: null });
const fixed = (asset: string): PriceSource => ({ ...unknown(asset), kind: 'fixed' });
const from = (asset: string, feed: string, feed_asset: FeedAsset, max_dev_pct: number | null): PriceSource => ({ ...unknown(asset), kind: 'feed', feed, feed_asset, max_dev_pct });
export const assetVal = ([kind, id]: FeedAsset) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(kind), kind === 'Stellar' ? addr(id) : xdr.ScVal.scvSymbol(id)]);

/** Fewest rounds a policy with our thresholds needs: 9 earlier ones and the newest. */
export const ROUNDS_NEEDED = 10;

/** Where each price comes from, by the oracle's own storage alone. The feeds are not asked, so rounds and prices stay null. */
export async function namedSources(c: Chain, oracle: string, assets: string[]): Promise<PriceSource[]> {
  const st = (await c.instance(oracle))?.storage ?? {};
  const resolve = async (asset: string): Promise<PriceSource> => {
    const key = `Stellar,${asset}`;
    // blend-capital/oracle-aggregator, also yieldblox/oracle-aggregator
    if (Array.isArray(st.Oracles) && st.Assets) {
      if ([st.Base, ...((st.BaseAssets as unknown[]) ?? [])].some((b) => String(b) === key)) return fixed(asset);
      const cfg = (st.Assets as Record<string, { asset: FeedAsset; max_dev: number; oracle_index: number }>)[key];
      const feed = cfg && (st.Oracles as { address: string }[])[cfg.oracle_index]?.address;
      // The adapter checks only when max_dev is between 1 and 99.
      return feed ? from(asset, feed, cfg.asset, cfg.max_dev < 100 ? cfg.max_dev : 0) : unknown(asset);
    }
    // zenith-protocols/orbit-contracts bridge-oracle: an asset may stand in for another one, and USD is always 1
    if (typeof st.StellarOracle === 'string' && typeof st.OtherOracle === 'string') {
      const to = ((await c.data(oracle, xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('BRIDGE'), assetVal(['Stellar', asset])]))) as FeedAsset | null) ?? ['Stellar', asset];
      if (String(to) === 'Other,USD') return fixed(asset);
      return from(asset, to[0] === 'Stellar' ? st.StellarOracle : st.OtherOracle, to, 0);
    }
    // The Forex pool's proxy. Its source isn't public, so whether it checks prices is not known.
    const proxied = st[key] as { oracle?: string; asset_out?: FeedAsset } | undefined;
    if (proxied?.oracle && proxied.asset_out) return from(asset, proxied.oracle, proxied.asset_out, null);
    return unknown(asset);
  };
  return Promise.all(assets.map(resolve));
}

export async function priceSources(c: Chain, oracle: string, reserves: Reserve[]): Promise<PriceSource[]> {
  const known = new Map<string, Promise<number | null>>();
  const decimals = (feed: string) => {
    if (!known.has(feed)) known.set(feed, c.call(feed, 'decimals').then((r) => (r.ok ? Number(r.value) : null)));
    return known.get(feed)!;
  };
  const out: PriceSource[] = [];
  for (let s of await namedSources(c, oracle, reserves.map((r) => r.asset))) {
    const { asset } = s;
    // No adapter we know: the oracle may be a feed itself.
    const probe = s.kind === 'unknown' ? from(asset, oracle, ['Stellar', asset], 0) : s;
    if (probe.kind === 'feed') {
      const r = await c.call(probe.feed!, 'prices', assetVal(probe.feed_asset!), nativeToScVal(20, { type: 'u32' }));
      const rounds = r.ok && Array.isArray(r.value) ? (r.value as { price: bigint; timestamp: bigint }[]) : null;
      if (rounds || s.kind === 'feed') {
        const newest = rounds?.length ? rounds.reduce((a, b) => (b.timestamp > a.timestamp ? b : a)) : null, now = Number(newest?.timestamp ?? 0);
        const dec = newest && (await decimals(probe.feed!)), other = newest && secondFeed(asset, probe.feed!);
        const q = other && (await c.call(other[0], 'lastprice', assetVal(other[1]))), otherDec = q?.ok ? await decimals(other![0]) : null;
        s = {
          ...probe, rounds: rounds?.length ?? null, newest_ts: newest && now, price: newest && dec !== null ? Number(newest.price) / 10 ** dec : null,
          second: other && { feed: other[0], price: q?.ok && otherDec !== null ? usablePrice(q.value, otherDec, now) : null },
        };
      }
    }
    out.push(s);
  }
  return out;
}
