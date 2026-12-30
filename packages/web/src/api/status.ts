// GET /api/status: the live heartbeat. For each mainnet pool that lends today, each asset's newest price, the median of the
// rounds before it, the distance between them, and what the lock would say now. ?format=svg is a badge, ?format=rss a feed.
// Reads only, through the same reads and the same frozen rule (src/lib/decide.ts) as /api/verdict. No key, nothing is sent.
import { Chain, MAINNET_RPC_BACKUP } from "../../../census/src/chain";
import { DEMAND_POOLS, KNOWN_V2_POOLS } from "../../../census/src/pool";
import { liveTransport, type Transport } from "../../../census/src/transport";
import { type Answer, inTime, Late, serve } from "./serve";
import { judgeAll, NotAPool } from "./verdict";
import { watch } from "../lib/watch";

/** The two pools that lend today. */
export const POOLS: [string, string][] = [
  ["Fixed v2.1", KNOWN_V2_POOLS["FixedV2.1"]],
  ["BLNT Fixed", DEMAND_POOLS.find(([, n]) => n === "BLNT Fixed")![2]],
];
export type Lock = "refuse now" | "calm" | "no second source" | "cannot judge";
const NOTICE =
  "Read-only, on real mainnet prices. These pools do not use Firebreak: this is what the lock would say if they did. Warns only, stops nothing. Not advice.";
/** Errors that verdict.ts throws in its own words. Anything else can hold a node's own text, so it goes to the log only. */
const OWN = [
  "the pool factory could not be read",
  "the pool could not be read",
  "the node did not say what time it is",
  "the public node is behind the network",
];

type Judged = Awaited<ReturnType<typeof judgeAll>>;
const lockOf = (a: Judged["assets"][number]): Lock =>
  a.verdict === "would_stop"
    ? "refuse now"
    : a.verdict === "ok"
      ? "calm"
      : a.reason === "second_source_missing"
        ? "no second source"
        : "cannot judge";
/** A pool's word is the worst of its assets' words. */
export const poolLock = (locks: Lock[]): Lock =>
  (["refuse now", "cannot judge", "no second source", "calm"] as const).find((w) => locks.includes(w)) ??
  "cannot judge";

export interface Read {
  name: string;
  pool: string;
  lock: Lock;
  ledger?: number;
  time?: string;
  assets?: {
    symbol: string;
    asset: string;
    price: number | null;
    age_seconds: number | null;
    median: number | null;
    deviation_pct: number | null;
    lock: Lock;
    reason: string;
    explanation: string;
  }[];
  error?: string;
  why?: string;
}

async function onePool(c: Chain, name: string, id: string, clock: () => number): Promise<Read> {
  try {
    const j = await judgeAll(c, id, clock);
    const assets = j.assets.map((a) => ({
      symbol: a.symbol,
      asset: a.asset,
      price: a.feed?.price ?? null,
      age_seconds: a.feed?.age_seconds ?? null,
      median: a.median_price,
      deviation_pct: a.distance_from_median_pct,
      lock: lockOf(a),
      reason: a.reason,
      explanation: a.explanation,
    }));
    return { name, pool: id, lock: poolLock(assets.map((a) => a.lock)), ledger: j.ledger, time: j.time, assets };
  } catch (e) {
    const msg = (e as Error)?.message,
      own = OWN.includes(msg);
    if (e instanceof Late) throw e;
    if (!(e instanceof NotAPool) && !own) console.error("status:", name, msg);
    return {
      name,
      pool: id,
      lock: "cannot judge",
      error: e instanceof NotAPool ? "not_a_pool" : "read_failed",
      why:
        e instanceof NotAPool
          ? "No Blend pool factory says it made this contract."
          : own
            ? `Mainnet could not be read: ${msg}. This says nothing about the prices.`
            : "Mainnet could not be read, so nothing was judged. This says nothing about the prices.",
    };
  }
}

const esc = (s: string) => s.replace(/[<>&"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
const line = (pools: Read[]) => pools.map((p) => `${p.name} ${p.lock}`).join(", ");
const COLOR: Record<Lock, string> = {
  calm: "#2e7d32",
  "refuse now": "#c62828",
  "no second source": "#8a6d00",
  "cannot judge": "#666",
};

export function badge(pools: Read[], why?: string) {
  const left = "firebreak lock",
    right = why ?? line(pools),
    color = why ? COLOR["cannot judge"] : COLOR[poolLock(pools.map((p) => p.lock))],
    label = esc(`${left}: ${right}`);
  // shortcut: width from the letter count at 11 px Verdana (about 6.5 px a letter); fine for short ASCII text like this.
  const lw = Math.round(left.length * 6.5) + 12,
    rw = Math.round(right.length * 6.5) + 12;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${lw + rw}" height="20" role="img" aria-label="${label}"><title>${label}</title><rect width="${lw}" height="20" fill="#555"/><rect x="${lw}" width="${rw}" height="20" fill="${color}"/><g fill="#fff" font-family="Verdana,DejaVu Sans,sans-serif" font-size="11" text-anchor="middle"><text x="${lw / 2}" y="14">${esc(left)}</text><text x="${lw + rw / 2}" y="14">${esc(right)}</text></g></svg>`;
}

const SITE = "https://firebreak-stellar.vercel.app";
export function rss(time: string, pools: Read[], why?: string) {
  const item = (title: string, text: string, guid: string) =>
    `<item><title>${esc(title)}</title><description>${esc(text)}</description><link>${SITE}/#/price</link><guid isPermaLink="false">${esc(guid)}</guid><pubDate>${new Date(time).toUTCString()}</pubDate></item>`;
  const items = why
    ? item("Mainnet could not be read", why, `none-${time}`)
    : pools
        .map((p) =>
          item(
            `${p.name}: ${p.lock}`,
            p.assets
              ? p.assets
                  .map(
                    (a) =>
                      `${a.symbol}: ${a.lock}${a.deviation_pct === null ? "" : `, ${a.deviation_pct}% from the middle of the 19 before`}`,
                  )
                  .join("; ")
              : p.why!,
            // A new item only when the word changes, so a reader is not told the same thing every minute.
            `${p.pool}-${p.lock}${p.assets ? `-${p.assets.map((a) => a.lock).join("-")}` : ""}`,
          ),
        )
        .join("");
  return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Firebreak lock, live</title><link>${SITE}</link><description>${esc(NOTICE)}</description><ttl>1</ttl>${items}</channel></rss>`;
}

/** What the numbers mean, in five words or fewer each. */
export const WORDS = {
  price: "the feed's newest price",
  median: "middle of the 19 before",
  deviation_pct: "newest price's gap from that",
  lock: "what the lock says now",
};

const failed = (status: number, error: string, message: string): Answer => ({
  status,
  body: { error, message, notice: NOTICE },
});
const TYPES = {
  json: "application/json; charset=utf-8",
  svg: "image/svg+xml; charset=utf-8",
  rss: "application/rss+xml; charset=utf-8",
};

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
  const format = q.get("format") ?? "json";
  if ([...q.keys()].some((k) => k !== "format") || q.getAll("format").length > 1 || !(format in TYPES))
    return failed(400, "bad_request", "The only parameter is format: json, svg or rss, given once.");
  const clock = o.clock ?? (() => Date.now() / 1000),
    c = new Chain(o.transport ?? liveTransport({}, 4, MAINNET_RPC_BACKUP)),
    kind = format as keyof typeof TYPES,
    as = (text: string, cache: boolean): Answer => ({
      status: 200,
      cache,
      body: {},
      text,
      headers: { "Content-Type": TYPES[kind] },
    });
  let pools: Read[];
  try {
    pools = await inTime(Promise.all(POOLS.map(([name, id]) => onePool(c, name, id, clock))), o.deadlineMs);
  } catch {
    // Only Late gets here: onePool answers every other failure itself.
    const message = "Mainnet took too long to answer. This says nothing about the prices. Try again.";
    if (kind === "json") return failed(504, "timeout", message);
    // A badge or a feed reader shows what it gets, so it gets the reason in its own format.
    return as(
      kind === "svg"
        ? badge([], "mainnet too slow, try again")
        : rss(new Date(clock() * 1000).toISOString(), [], message),
      false,
    );
  }
  const time = new Date(clock() * 1000).toISOString(),
    // Only an answer in which every pool was read is kept for a minute.
    cache = pools.every((p) => p.assets);
  if (kind === "json")
    return {
      status: 200,
      cache,
      body: { line: line(pools), notice: NOTICE, time, words: WORDS, pools, watch: watch() },
    };
  return as(kind === "svg" ? badge(pools) : rss(time, pools), cache);
}

export default serve(answer);
