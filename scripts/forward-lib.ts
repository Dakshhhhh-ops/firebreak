// What forward-record.ts and forward-score.ts share: the published rule, one round of a price feed, and what the frozen rule says about it.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { scValToNative, xdr } from "../packages/sdk/src/index.ts";
import { decide, type DecideCfg, type Reason, type Verdict } from "../packages/web/src/lib/decide.ts";

export interface Feed {
  contract: string;
  name: string;
  assets: { name: string; feed_asset: string }[];
}
export interface Rule {
  start_utc: string | null;
  end_utc: string | null;
  /** Set when the folder's rule.json only names its own times and takes everything else from this published rule file. */
  base?: string;
  thresholds: { file: string; sha256: string };
  code: Record<string, string>;
  round_seconds: number;
  live_within_seconds: number;
  clock_error_allowed_seconds: number;
  alarm_ends_after_normal_rounds: number;
  bar_live_pct: number;
  feeds: Feed[];
}
/** One update of a feed. Prices are strings, because JSON numbers lose digits. */
export interface FeedRound {
  feed: string;
  ts: number;
  ledger: number;
  closed_at: number;
  tx: string;
  prices: Record<string, string>;
}
export interface RpcEvent {
  contractId: string;
  ledger: number;
  ledgerClosedAt: string;
  txHash: string;
  topic: string[];
  value: string;
}

export const read = (path: string) =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");
/** Of the text with LF line ends, as the Rust recorder does it, so Windows and Linux agree. */
export const sha = (text: string) => createHash("sha256").update(text).digest("hex");
/** Which test: eval/forward (ended 29 Dec 2026) or eval/forward-2 (the same rule, no end). */
export const DIR = process.env.FORWARD_DIR ?? "eval/forward";
export function loadRule(): Rule {
  const own = JSON.parse(read(`${DIR}/rule.json`));
  return own.rule
    ? { ...JSON.parse(read(own.rule)), start_utc: own.start_utc, end_utc: own.end_utc, base: own.rule }
    : own;
}
/** Seconds since 1970 of the end, Infinity for a test without one. */
export const endOf = (rule: Rule) => (rule.end_utc === null ? Infinity : Date.parse(rule.end_utc) / 1000);
export const loadPolicy = (rule: Rule): DecideCfg => ({
  ...JSON.parse(read(rule.thresholds.file)).policy,
  resolution: rule.round_seconds,
});

/** The newest price and as many older ones as the longest window can use. */
export const WINDOW = 20;

/** Null if the event is not a price update. Same reading as `parse_update` in crates/watcher/src/feed.rs. */
export function parseUpdate(e: RpcEvent): FeedRound | null {
  const [from, kind, time] = e.topic.map((t) => scValToNative(xdr.ScVal.fromXDR(t, "base64")));
  if (from !== "REFLECTOR" || kind !== "update") return null;
  const { update_data } = scValToNative(xdr.ScVal.fromXDR(e.value, "base64")) as { update_data: [string, bigint][] };
  const [ts, closed_at] = [Number(time) / 1000, Date.parse(e.ledgerClosedAt) / 1000];
  if (!Number.isInteger(ts) || !Number.isInteger(closed_at) || !Array.isArray(update_data))
    throw new Error(`${e.txHash}: not a price update as we know it`);
  return {
    feed: e.contractId,
    ts,
    ledger: e.ledger,
    closed_at,
    tx: e.txHash,
    prices: Object.fromEntries(update_data.map(([asset, price]) => [asset, String(price)])),
  };
}

/** The frozen rule at the moment the newest round's ledger closed. An asset without a price in that round is judged on its last one, as the contract would. */
export function judge(newestFirst: FeedRound[], asset: string, cfg: DecideCfg): Verdict {
  const rounds = newestFirst
    .slice(0, WINDOW)
    .filter((r) => r.prices[asset] !== undefined)
    .map((r) => ({ price: BigInt(r.prices[asset]), ts: r.ts }));
  return decide(newestFirst[0].closed_at, rounds, [], cfg);
}

export interface LoggedVerdict {
  thresholds_sha256: string;
  judged: number;
  tripped: number;
  not_ok: Record<string, { tripped: boolean; reason: Reason; [k: string]: unknown }>;
}
/** The `verdict` of a round line, field by field what crates/watcher/src/shadow.rs writes. Without second prices the baseline is the median. */
export function verdictOf(newestFirst: FeedRound[], cfg: DecideCfg, thresholds_sha256: string): LoggedVerdict {
  const assets = [...new Set(newestFirst.slice(0, WINDOW).flatMap((r) => Object.keys(r.prices)))].sort();
  const judged = assets.map((a) => [a, judge(newestFirst, a, cfg)] as const);
  return {
    thresholds_sha256,
    judged: judged.length,
    tripped: judged.filter(([, v]) => v.tripped).length,
    not_ok: Object.fromEntries(
      judged
        .filter(([, v]) => v.reason !== "Ok")
        .map(([a, v]) => [
          a,
          {
            tripped: v.tripped,
            reason: v.reason,
            current: String(v.current),
            median: String(v.median),
            baseline: String(v.median),
            dev_bps: v.dev_bps,
            history: v.history,
          },
        ]),
    ),
  };
}
