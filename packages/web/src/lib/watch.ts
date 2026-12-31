// The shadow watch: what lock v3's frozen price rule (decide.ts, eval/thresholds.json) said for every round of real mainnet
// prices, read-only, since a fixed start. Counts per asset or overall only, from the two committed records (scripts/build-data.mjs).
import { useEffect, useState } from "react";
import data from "../generated/watch.json";

interface Tally {
  rounds: number;
  refused: number;
  unjudged: number;
}
interface Raw {
  every: {
    from: string;
    until_round: string;
    by_asset: Record<string, Tally>;
    refusals: { at: string; asset: string; off_pct: number }[];
  } | null;
  both: {
    start_utc: string;
    end_utc: string;
    status: string;
    rounds: number;
    live: number;
    prices: { judged: number; trips: number; unjudgeable: Record<string, number> };
    alarms: number;
  } | null;
  /** eval/forward-2/rule.json: the second forward test, its start only. Its counts are on the branch live-log-2. */
  second?: { start_utc: string } | null;
}

const IST = { timeZone: "Asia/Kolkata", hour12: false } as const;
const istDay = new Intl.DateTimeFormat("en-GB", { ...IST, day: "numeric", month: "short" }),
  istTime = new Intl.DateTimeFormat("en-GB", { ...IST, hour: "2-digit", minute: "2-digit" });
/** "30 Dec 11:30 IST" */
export const ist = (utc: string) => `${istDay.format(Date.parse(utc))} ${istTime.format(Date.parse(utc))} IST`;
export const istDate = (utc: string) => istDay.format(Date.parse(utc));

export const RULE = "more than 7.5% from the median of the feed's 9 to 19 prices of the 100 minutes before";

export function watch(raw: Raw = data as Raw) {
  const e = raw.every,
    b = raw.both,
    s = raw.second;
  return {
    what: "What lock v3's frozen price rule would have said each round, on real mainnet data, read-only. Counts only. Nothing is signed or sent.",
    rule: RULE,
    every_round: e && {
      source: "eval/mainnet-replay/results.json, refreshed by .github/workflows/evidence-mainnet-replay-log.yml",
      feed: "Reflector, prices from outside exchanges",
      from: e.from,
      until_round: e.until_round + " UTC",
      by_asset: Object.fromEntries(
        Object.entries(e.by_asset).map(([a, t]) => [
          a,
          { rounds: t.rounds, passed: t.rounds - t.refused - t.unjudged, refused: t.refused, unjudged: t.unjudged },
        ]),
      ),
      refused_by_reason: { [RULE]: e.refusals.length },
      // Every refused round, none argued away: the price was real, so each counts as a false refusal.
      refusals: e.refusals,
    },
    both_feeds: b && {
      source: "eval/forward/result.json, recorded by .github/workflows/evidence-forward-test.yml",
      feeds: "both Reflector feeds, every priced asset of every opened Blend pool",
      from: b.start_utc,
      until: b.end_utc,
      status: b.status,
      rounds: b.rounds,
      live: b.live,
      prices_judged: b.prices.judged,
      passed: b.prices.judged - b.prices.trips - Object.values(b.prices.unjudgeable).reduce((n, x) => n + x, 0),
      refused: b.prices.trips,
      unjudged_by_reason: b.prices.unjudgeable,
      alarms: b.alarms,
    },
    // Its counts grow every ten minutes, so they are read live from LIVE_2, not built in.
    second_both_feeds: s
      ? {
          source:
            "eval/forward-2/rule.json: the same frozen rule as eval/forward/rule.json, no end, recorded by .github/workflows/evidence-forward-2.yml",
          live_count: LIVE_2,
          from: s.start_utc,
          from_ist: ist(s.start_utc),
          // Nobody recorded between the two tests; that stays a gap.
          not_recorded: b && { from: b.end_utc, to: s.start_utc },
        }
      : null,
  };
}

/** scripts/forward-score.ts writes it every ten minutes from the logs of the second forward test. */
export const LIVE_2 = "https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/live-log-2/summary.json";
export interface Second {
  start_utc: string;
  status: string;
  rounds: { possible: number; live: number; late: number; missing: number };
  prices: { live: { judged: number; trips: number } };
  alarms: unknown[];
  newest_round_utc: string | null;
}
const isInt = (n: unknown) => Number.isInteger(n);
export const isSecond = (x: unknown): x is Second => {
  const s = x as Second;
  return (
    typeof s?.start_utc === "string" &&
    ["possible", "live", "late", "missing"].every((k) => isInt(s.rounds?.[k as "live"])) &&
    isInt(s.prices?.live?.judged) &&
    isInt(s.prices?.live?.trips) &&
    Array.isArray(s.alarms) &&
    (s.newest_round_utc === null || typeof s.newest_round_utc === "string")
  );
};
/** The second test's running count: undefined while it loads, null if it can't be read or is not of the start in the repo. */
export function useSecond(start = (data as Raw).second?.start_utc) {
  const [second, setSecond] = useState<Second | null | undefined>(undefined);
  useEffect(() => {
    fetch(LIVE_2, { signal: AbortSignal.timeout(8000) })
      .then((r) => r.json())
      .then(
        (x) => setSecond(isSecond(x) && x.start_utc === start ? x : null),
        () => setSecond(null),
      );
  }, [start]);
  return second;
}
export type Watch = ReturnType<typeof watch>;

/** scripts/mainnet-replay-log.ts writes it after every run of evidence-mainnet-replay-log.yml, every few hours. */
const NEWEST = "https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/mainnet-replay-log/summary.json";
export interface Newest {
  newest_round: string;
  rounds: number;
  false_refusals: number;
}
export const isNewest = (x: unknown): x is Newest => {
  const n = x as Newest;
  return typeof n?.newest_round === "string" && Number.isInteger(n.rounds) && Number.isInteger(n.false_refusals);
};
/** The recorder's newest count: undefined while it loads, null if it can't be read. */
export function useNewest() {
  const [newest, setNewest] = useState<Newest | null | undefined>(undefined);
  useEffect(() => {
    fetch(NEWEST, { signal: AbortSignal.timeout(8000) })
      .then((r) => r.json())
      .then(
        (x) => setNewest(isNewest(x) ? x : null),
        () => setNewest(null),
      );
  }, []);
  return newest;
}
/** The same count from the copy in the repo, for when the recorder's newest can't be read. */
export function committed(w: Watch = watch()): Newest | null {
  const e = w.every_round;
  if (!e) return null;
  const t = Object.values(e.by_asset);
  return {
    newest_round: e.until_round,
    rounds: Math.min(...t.map((x) => x.rounds)),
    false_refusals: e.refusals.length,
  };
}
