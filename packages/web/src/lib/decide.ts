// The contract's decision, in TypeScript, for the public verdict. A port of `decide` in contracts/firebreak-core/src/decide.rs.
// src/lib/decide.test.ts checks it against that Rust code: compiled to WebAssembly on 13 months of prices, and through the pool log on second prices.
export interface Round { price: bigint; ts: number }
export interface RefPrice extends Round { max_age: number }
export interface DecideCfg { records: number; min_history: number; max_dev_bps: number; max_age: number; resolution: number; ref_max_dev_bps: number; require_ref: boolean }
export type Reason = "Ok" | "Deviation" | "RefDivergence" | "Stale" | "ShortHistory" | "NoPrice" | "BadData";
export interface Verdict { tripped: boolean; reason: Reason; current: bigint; median: bigint; dev_bps: number; history: number; refs_used: number; ref_dev_bps: number }

const MAX_RECORDS = 19, MAX_REFS = 4, MAX_SKEW_SECS = 60, U32_MAX = 4_294_967_295n;

function median(xs: bigint[]): bigint | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)), n = s.length;
  return n % 2 ? s[(n - 1) / 2] : s[n / 2 - 1] + (s[n / 2] - s[n / 2 - 1]) / 2n;
}
/** Distance from `reference` in basis points, rounded down. Null if either price is not positive. */
function deviationBps(current: bigint, reference: bigint): number | null {
  if (current <= 0n || reference <= 0n) return null;
  const bps = ((current > reference ? current - reference : reference - current) * 10_000n) / reference;
  return Number(bps > U32_MAX ? U32_MAX : bps);
}
/** Rounds toward zero, like the contract. */
export const rescale = (price: bigint, from: number, to: number) => (to >= from ? price * 10n ** BigInt(to - from) : price / 10n ** BigInt(from - to));

const fresh = (now: number, ts: number, maxAge: number) => ts <= now + MAX_SKEW_SECS && ts + maxAge >= now;

export function decide(now: number, newestFirst: Round[], refs: RefPrice[], cfg: DecideCfg): Verdict {
  const v: Verdict = { tripped: false, reason: "NoPrice", current: 0n, median: 0n, dev_bps: 0, history: 0, refs_used: 0, ref_dev_bps: 0 };
  const [cur, ...older] = newestFirst;
  if (!cur) return v;
  v.current = cur.price;
  if (cur.price <= 0n || cur.ts > now + MAX_SKEW_SECS) return { ...v, reason: "BadData" };
  if (!fresh(now, cur.ts, cfg.max_age)) return { ...v, reason: "Stale" };

  const records = Math.min(cfg.records, MAX_RECORDS), oldest = cur.ts - cfg.resolution * (records + 1), window: bigint[] = [];
  let last = cur.ts;
  for (const r of older) {
    if (window.length === records) break;
    if (r.price > 0n && r.ts < last && r.ts >= oldest) {
      window.push(r.price);
      last = r.ts;
    }
  }
  v.history = window.length;
  const m = median(window);
  if (m === null || v.history < cfg.min_history) return { ...v, reason: "ShortHistory" };
  v.median = m;
  v.dev_bps = deviationBps(cur.price, m) ?? 0;

  for (const r of refs.slice(0, MAX_REFS)) {
    if (r.price <= 0n || !fresh(now, r.ts, r.max_age)) continue;
    const d = deviationBps(cur.price, r.price) ?? Number(U32_MAX);
    if (v.refs_used === 0 || d < v.ref_dev_bps) v.ref_dev_bps = d;
    v.refs_used++;
  }
  const deviates = v.dev_bps > cfg.max_dev_bps, diverges = v.refs_used > 0 && v.ref_dev_bps > cfg.ref_max_dev_bps;
  v.tripped = diverges || (deviates && !cfg.require_ref);
  v.reason = !v.tripped ? "Ok" : deviates ? "Deviation" : "RefDivergence";
  return v;
}
