// GET /api/verdict?pool=C...: what the frozen rule says about a mainnet pool's prices right now. Reads only. No key, no secret, nothing is sent.
import { nativeToScVal, Networks, StrKey, xdr } from "@stellar/stellar-sdk";
import { addr, Chain, MAINNET_RPC_BACKUP } from "../../../census/src/chain";
import {
  BACKSTOP_V2,
  EXTRA_BACKSTOPS,
  KNOWN_V2_POOLS,
  type PoolRow,
  type Reserve,
  STATUS_NAMES,
  usablePrice,
} from "../../../census/src/pool";
import { type FeedAsset, FEEDS, type PriceSource, priceSources } from "../../../census/src/prices";
import { POOL_CODES } from "../../../census/src/lock";
import { liveTransport, type Transport } from "../../../census/src/transport";
import fixedJson from "../generated/fixed.json";
import thresholdsJson from "../generated/thresholds.json";
import type { FixedExample, Thresholds } from "../lib/data";
import { decide, type RefPrice, rescale, type Round } from "../lib/decide";
import { poolPolicies, reserveName } from "../lib/policies";
import { type Answer, inTime, Late, serve } from "./serve";

const thresholds = thresholdsJson as unknown as Thresholds & { sha256: string };
const fixed = fixedJson as unknown as FixedExample | null;
export const DEFAULT_POOL = KNOWN_V2_POOLS["FixedV2.1"];
/** Blend's own testnet v2 deployment, as Blend publishes it in
 * https://github.com/blend-capital/blend-utils/blob/main/testnet.contracts.json (ids.backstopV2, ids.poolFactoryV2, ids.TestnetV2).
 * readPool trusts a testnet pool only if this backstop names this factory and the factory's is_pool says it made the pool. */
export const TESTNET = {
  rpc: "https://soroban-testnet.stellar.org",
  horizon: "https://horizon-testnet.stellar.org",
  backstop: "CBDVWXT433PRVTUNM56C3JREF3HIZHRBA64NB2C3B2UNCKIS65ZYCLZA",
  factory: "CDV6RX4CGPCOKGTBFS52V3LMWQGZN3LCQTXF5RVPOOCG4XVMHXQ4NTF6",
  pool: "CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF",
};
export type Network = "mainnet" | "testnet";
const testnet = (c: Chain) => c.passphrase === Networks.TESTNET;
/** A public node further behind than this can't say what is happening now. */
const MAX_LAG_SECS = 90;

type Word = "ok" | "would_stop" | "cannot_judge";
interface AssetVerdict {
  asset: string;
  symbol: string;
  verdict: Word;
  reason: string;
  explanation: string;
  pool_price: number | null;
  feed: {
    contract: string;
    name: string | null;
    price: number | null;
    time: number | null;
    age_seconds: number | null;
  } | null;
  second_source: { contract: string; name: string | null; price: number | null; required: boolean } | null;
  /** The median of the rounds before the newest one, that the rule measures the newest price against. */
  median_price: number | null;
  distance_from_median_pct: number | null;
  distance_from_second_source_pct: number | null;
}

export class NotAPool extends Error {}

const assetVal = ([kind, id]: FeedAsset) =>
  xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(kind), kind === "Stellar" ? addr(id) : xdr.ScVal.scvSymbol(id)]);
const pct = (bps: number) => bps / 100;

/** Only a pool that a Blend v2 factory confirms. A fake one could name its own backstop and factory.
 * A fork's pool (BLNT V3, Precept) is known by the hash of its code alone, as in census's checkPool. */
async function readPool(c: Chain, id: string) {
  const inst = await c.instance(id);
  const test = testnet(c),
    fork = !test && ["BLNT V3", "Precept"].includes(POOL_CODES[inst?.wasm ?? ""]);
  const backstop = inst?.storage.Backstop;
  if (
    !fork &&
    (typeof backstop !== "string" ||
      !(test ? [TESTNET.backstop] : [BACKSTOP_V2, ...EXTRA_BACKSTOPS]).includes(backstop))
  )
    throw new NotAPool();
  const factory = fork ? null : (await c.instance(backstop as string))?.storage.PoolFact;
  if (!fork && typeof factory !== "string") throw new Error("the pool factory could not be read");
  if (test && factory !== TESTNET.factory) throw new NotAPool();
  const [known, cfg, list] = await Promise.all([
    factory ? c.call(factory as string, "is_pool", addr(id)) : { ok: true as const, value: true },
    c.call(id, "get_config"),
    c.call(id, "get_reserve_list"),
  ]);
  if (!known.ok || !cfg.ok || !list.ok) throw new Error("the pool could not be read");
  if (known.value !== true) throw new NotAPool();
  const { status, oracle } = cfg.value as { status: number; oracle: string };
  const reserves = await Promise.all(
    (list.value as string[]).map(async (asset) => {
      const s = await c.call(asset, "symbol");
      return { asset, symbol: s.ok ? String(s.value) : null } as Reserve;
    }),
  );
  const name =
    Object.entries(KNOWN_V2_POOLS).find(([, v]) => v === id)?.[0] ??
    (typeof inst!.storage.Name === "string" ? inst!.storage.Name : null);
  return { name, status, oracle, reserves };
}

const WHY: Record<string, string> = {
  Ok: "The newest price is close to the recent ones.",
  Deviation: "The newest price is too far from the median of the prices before it.",
  RefDivergence: "The price fits its own history, but the second source disagrees with it.",
  Stale: "The feed's newest price is too old to judge.",
  ShortHistory: "The feed gave too few recent prices to judge.",
  NoPrice: "The feed has no price for this asset.",
  BadData: "The feed gave a price or a time that can't be right.",
  no_feed: "The pool always counts this asset as exactly 1. There is no price to check.",
  source_unknown: "We can't tell where the pool's price for this asset comes from.",
  feed_unreadable: "The feed didn't answer the standard question for recent prices.",
  second_source_missing: "The rule for this asset needs a second price, and there is no fresh one now.",
  pool_has_no_price: "The feed looks normal, but the pool itself gets no usable price for this asset now.",
};

export async function judgeAll(c: Chain, id: string, clock: () => number) {
  const pool = await readPool(c, id);
  const [sources, dec] = await Promise.all([
    priceSources(c, pool.oracle, pool.reserves),
    c.call(pool.oracle, "decimals"),
  ]);
  const second =
    fixed?.pool === id
      ? Object.fromEntries(fixed.reserves.flatMap((r) => (r.second_price ? [[r.asset, r.second_price]] : [])))
      : {};
  const { policies } = poolPolicies({ reserves: pool.reserves } as PoolRow, sources, thresholds.policy, second);

  // Everything the rule needs, read once more in full: whole numbers, all rounds, and what the pool gets at the same time.
  const reads = await Promise.all(
    sources.map(async (s) => {
      const p = policies.find((x) => x.asset === s.asset)?.policy;
      const ref = p?.refs[0]?.source,
        from = ref && "Sep40" in ref ? ref.Sep40 : null;
      const [quote, rounds, feedDec, resolution, refQuote, refDec] = await Promise.all([
        c.call(pool.oracle, "lastprice", assetVal(["Stellar", s.asset])),
        p ? c.call(p.feed, "prices", assetVal(s.feed_asset!), nativeToScVal(20, { type: "u32" })) : null,
        p ? c.call(p.feed, "decimals") : null,
        p ? c.call(p.feed, "resolution") : null,
        from
          ? c.call(
              from[0],
              "lastprice",
              assetVal("Stellar" in from[1] ? ["Stellar", from[1].Stellar] : ["Other", from[1].Other]),
            )
          : null,
        from ? c.call(from[0], "decimals") : null,
      ]);
      return { s, p, quote, rounds, feedDec, resolution, refQuote, refDec };
    }),
  );
  // Asked last, so no price read above is newer than this ledger by more than the seconds the rule allows.
  const l = (await c.t.rpc(c.rpcUrl, "getHealth", {})) as { latestLedger: number; latestLedgerCloseTime?: string };
  const now = Number(l.latestLedgerCloseTime);
  if (!now) throw new Error("the node did not say what time it is");
  if (clock() - now > MAX_LAG_SECS) throw new Error("the public node is behind the network");

  const assets = reads.map(({ s, p, quote, rounds, feedDec, resolution, refQuote, refDec }): AssetVerdict => {
    const pool_price = quote.ok && dec.ok ? usablePrice(quote.value, Number(dec.value), now) : null;
    const base: AssetVerdict = {
      asset: s.asset,
      symbol: reserveName(pool.reserves.find((r) => r.asset === s.asset)?.symbol ?? null),
      verdict: "cannot_judge",
      reason: "",
      explanation: "",
      pool_price,
      feed: s.feed ? feedOf(s, now) : null,
      second_source: s.second
        ? { contract: s.second.feed, name: FEEDS[s.second.feed] ?? null, price: s.second.price, required: false }
        : null,
      median_price: null,
      distance_from_median_pct: null,
      distance_from_second_source_pct: null,
    };
    const say = (verdict: Word, reason: string, more: Partial<AssetVerdict> = {}): AssetVerdict => ({
      ...base,
      ...more,
      verdict,
      reason,
      explanation: WHY[reason],
    });
    if (s.kind === "fixed") return say("cannot_judge", "no_feed");
    if (s.kind === "unknown") return say("cannot_judge", "source_unknown");
    if (!p) return say("cannot_judge", s.rounds === null ? "feed_unreadable" : "ShortHistory");
    if (!rounds?.ok || !Array.isArray(rounds.value) || !feedDec?.ok || !resolution?.ok)
      return say("cannot_judge", "feed_unreadable");

    const decimals = Number(feedDec.value);
    const list: Round[] = (rounds.value as { price: bigint; timestamp: bigint }[])
      .slice(0, 20)
      .map((r) => ({ price: r.price, ts: Number(r.timestamp) }));
    const q = refQuote?.ok ? (refQuote.value as { price: bigint; timestamp: bigint } | null) : null;
    const refs: RefPrice[] =
      q && refDec?.ok
        ? [
            {
              price: rescale(q.price, Number(refDec.value), decimals),
              ts: Number(q.timestamp),
              max_age: p.refs[0].max_age,
            },
          ]
        : [];
    const v = decide(now, list, refs, { ...p, resolution: Number(resolution.value) });
    const judged = !["Stale", "ShortHistory", "NoPrice", "BadData"].includes(v.reason);
    const more: Partial<AssetVerdict> = {
      feed: feedOf(
        { ...s, price: list.length ? Number(list[0].price) / 10 ** decimals : null, newest_ts: list[0]?.ts ?? null },
        now,
      ),
      second_source: base.second_source && { ...base.second_source, required: p.require_ref },
      median_price: judged ? Number(v.median) / 10 ** decimals : null,
      distance_from_median_pct: judged ? pct(v.dev_bps) : null,
      distance_from_second_source_pct: v.refs_used ? pct(v.ref_dev_bps) : null,
    };
    if (v.tripped) return say("would_stop", v.reason, more);
    if (!judged) return say("cannot_judge", v.reason, more);
    // The rule itself would answer "not tripped" here. That is not the same as a price that was checked.
    if (p.require_ref && !v.refs_used) return say("cannot_judge", "second_source_missing", more);
    if (pool_price === null) return say("cannot_judge", "pool_has_no_price", more);
    return say("ok", v.reason, more);
  });
  const verdict: Word = assets.some((a) => a.verdict === "would_stop")
    ? "would_stop"
    : !assets.length || assets.some((a) => a.verdict === "cannot_judge")
      ? "cannot_judge"
      : "ok";
  return {
    verdict,
    notice: NOTICE,
    pool: id,
    name: pool.name,
    pool_status: { code: pool.status, name: STATUS_NAMES[pool.status] ?? null, borrowing_on: pool.status <= 1 },
    ledger: l.latestLedger,
    time: new Date(now * 1000).toISOString(),
    assets,
    rule: RULE,
  };
}
const feedOf = (s: PriceSource, now: number): AssetVerdict["feed"] => ({
  contract: s.feed!,
  name: FEEDS[s.feed!] ?? null,
  price: s.price,
  time: s.newest_ts,
  age_seconds: s.newest_ts === null ? null : Math.max(0, now - s.newest_ts),
});

const NOTICE =
  "Warns only, stops nothing. This pool does not use Firebreak. The rule misses some attacks and gives false alarms. Not advice.";
const { records, max_dev_bps, max_age } = thresholds.policy;
const RULE = {
  version: `frozen-${thresholds.sha256.slice(0, 12)}`,
  median_of: records,
  max_distance_pct: pct(max_dev_bps),
  max_price_age_seconds: max_age,
  source: "https://github.com/Dakshhhhh-ops/firebreak/blob/main/eval/thresholds.json",
};
const failed = (status: number, error: string, message: string): Answer => ({
  status,
  body: { verdict: "cannot_judge", error, message, notice: NOTICE },
});

/** The whole endpoint without the web server, so tests can run it on recorded or broken answers. */
export async function answer(
  method: string,
  url: string,
  o: { transport?: Transport; clock?: () => number; deadlineMs?: number } = {},
): Promise<Answer> {
  if (method === "OPTIONS") return { status: 204, body: {} };
  if (method !== "GET" && method !== "HEAD")
    return { ...failed(405, "method_not_allowed", "Use GET."), headers: { Allow: "GET, HEAD, OPTIONS" } };
  const q = new URL(url, "http://localhost").searchParams;
  if ([...q.keys()].some((k) => k !== "pool" && k !== "network") || q.getAll("pool").length > 1)
    return failed(400, "bad_request", "The parameters are pool and network (mainnet or testnet), each given once.");
  const network = q.getAll("network");
  if (network.length > 1 || !["mainnet", "testnet"].includes(network[0] ?? "mainnet"))
    return failed(400, "bad_request", "network is mainnet or testnet, given once.");
  const pool = q.get("pool") ?? DEFAULT_POOL;
  if (pool.length !== 56 || !StrKey.isValidContract(pool))
    return failed(400, "bad_address", "pool must be a contract address: C and 55 more letters and digits.");
  try {
    const c =
      network[0] === "testnet"
        ? new Chain(o.transport ?? liveTransport({}, 4), TESTNET.rpc, TESTNET.horizon, Networks.TESTNET)
        : new Chain(o.transport ?? liveTransport({}, 4, MAINNET_RPC_BACKUP));
    return {
      status: 200,
      cache: true,
      body: await inTime(judgeAll(c, pool, o.clock ?? (() => Date.now() / 1000)), o.deadlineMs),
    };
  } catch (e) {
    if (e instanceof NotAPool) return failed(404, "not_a_pool", "No Blend v2 pool factory says it made this contract.");
    if (e instanceof Late) return failed(504, "timeout", "Mainnet took too long to answer. Try again.");
    // The cause goes to the log, not to the caller: it can hold a node's own error text.
    // In a browser the page shows the failure itself, so only the server logs it.
    if (typeof window === "undefined") console.error("verdict:", (e as Error)?.message);
    return failed(503, "read_failed", "Mainnet could not be read, so nothing was judged. Try again.");
  }
}

export default serve(answer);
