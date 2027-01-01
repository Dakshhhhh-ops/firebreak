// The score of the test in eval/forward/RULE.md, recomputed from the logged prices alone. Every word it prints is defined there.
//   node scripts/forward-score.ts                      both laptop logs in eval/ and the branch live-log
//   FORWARD_DIR=eval/forward-2 node scripts/forward-score.ts   the second test (eval/forward-2/rule.json): the branch live-log-2 only, no laptop
//   node scripts/forward-score.ts --logs <folder>      the same, with that folder instead of the branch
//   ... --json <file>                                  also writes the counts for the site
//   ... --start 2026-12-27T14:00:00Z                   a rehearsal: another start, and the output says so
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  DIR,
  WINDOW,
  endOf,
  judge,
  loadPolicy,
  loadRule,
  read,
  sha,
  type FeedRound,
  type LoggedVerdict,
  type Rule,
} from "./forward-lib.ts";
import type { DecideCfg } from "../packages/web/src/lib/decide.ts";

export interface LogFile {
  name: string;
  text: string;
}
interface Line extends FeedRound {
  by: string;
  recorded_at: number;
  verdict?: LoggedVerdict;
}
/** What a log says besides prices. `up`: the times its recorder ran, as far as it says. */
interface Parsed {
  lines: Line[];
  silent: { feed: string; after: number; before: number }[];
  up: { from: number; to: number }[];
  errors: { from: number; to: number; message: string }[];
}

/** Reads all three kinds of log: ours, the Rust recorder's of one feed, and the Rust recorder's of one pool. */
export function parseLog({ name, text }: LogFile): Parsed {
  const out: Parsed = { lines: [], silent: [], up: [], errors: [] };
  const by = name.startsWith("github-") ? "github" : "laptop";
  let feed = "",
    assets: Record<string, string> = {},
    start: number | null = null,
    last = 0,
    error: { at: number; message: string } | null = null;
  const end = (at: number) => {
    if (start !== null) out.up.push({ from: start, to: at });
    if (error) out.errors.push({ from: error.at, to: at, message: error.message });
    start = error = null;
  };
  // Without its newline the last line is half written.
  text
    .slice(0, text.lastIndexOf("\n") + 1)
    .split("\n")
    .forEach((raw, i) => {
      if (!raw) return;
      let l;
      try {
        l = JSON.parse(raw);
      } catch {
        throw new Error(`${name} line ${i + 1} is damaged`);
      }
      last = l.recorded_at ?? l.at ?? last;
      if (l.type === "feed") feed = l.contract;
      else if (l.type === "watch")
        [feed, assets] = [
          l.config.feed,
          Object.fromEntries(
            l.config.reserves.map((r: { name: string; feed_asset: string }) => [r.name, r.feed_asset]),
          ),
        ];
      else if (l.type === "start") start = l.at;
      else if (l.type === "error") error ??= { at: l.at, message: l.message };
      else if (l.type === "ok" && error) {
        out.errors.push({ from: error.at, to: l.at, message: error.message });
        error = null;
      } else if (l.type === "stop") end(l.at);
      else if (l.type === "gap" && l.cause === "feed_published_nothing")
        out.silent.push({ feed: l.feed ?? feed, after: l.after_ts, before: l.before_ts });
      else if (l.type === "round") {
        if (!(l.prices ?? l.reserves) || !Number.isInteger(l.ts + l.closed_at + l.recorded_at))
          throw new Error(`${name} line ${i + 1} is not a round as we know it`);
        const prices =
          l.prices ??
          Object.fromEntries(
            Object.entries<{ price: string | null }>(l.reserves).flatMap(([n, r]) =>
              r.price === null ? [] : [[assets[n], r.price]],
            ),
          );
        // The pool log judges with a second price, which is another rule, so its verdicts are not ours to compare with.
        out.lines.push({
          by,
          feed: l.feed ?? feed,
          ts: l.ts,
          ledger: l.ledger,
          closed_at: l.closed_at,
          tx: l.tx,
          recorded_at: l.recorded_at,
          prices,
          verdict: l.prices && l.verdict,
        });
      }
    });
  end(last);
  return out;
}

export type GapReason = "feed_published_nothing" | "no_recorder_running" | "recorder_error";
export interface Alarm {
  asset: string;
  feed: string;
  from_utc: string;
  to_utc: string;
  trips: number;
  price: string;
  median: string;
  distance_pct: number;
  live: boolean;
  tx: string;
}
export interface Gap {
  feed: string;
  from_utc: string;
  to_utc: string;
  rounds: number;
  late: number;
  missing: number;
  reasons: Partial<Record<GapReason, number>>;
  error?: string;
}
interface Tally {
  judged: number;
  trips: number;
  unjudgeable: Record<string, number>;
}
const utc = (s: number) => new Date(s * 1000).toISOString().slice(0, 16) + "Z";
const pct = (part: number, all: number) => (all ? Math.floor((1000 * part) / all) / 10 : 0);

export function score(rule: Rule, cfg: DecideCfg, logs: LogFile[], now: number) {
  const step = rule.round_seconds,
    start = rule.start_utc === null ? null : Date.parse(rule.start_utc) / 1000,
    end = endOf(rule);
  const parsed = logs.map(parseLog),
    lines = parsed.flatMap((p) => p.lines);
  const live = (l: Line) =>
    l.recorded_at - l.closed_at <= rule.live_within_seconds &&
    l.recorded_at - l.closed_at >= -rule.clock_error_allowed_seconds;
  // The logs are pushed every ten minutes. Counting ends 20 minutes ago for every round, so a round is never called missing just because its log isn't here yet.
  const first = start === null ? Infinity : Math.ceil(start / step) * step,
    until = Math.min(end, now - 1200);

  const rounds = { possible: 0, live: 0, late: 0, missing: 0 },
    live_by: Record<string, number> = { github: 0, laptop: 0 };
  const [onTime, tooLate]: Tally[] = [
    { judged: 0, trips: 0, unjudgeable: {} },
    { judged: 0, trips: 0, unjudgeable: {} },
  ];
  const alarms: Alarm[] = [],
    gaps: Gap[] = [],
    verdicts = { compared: 0, different: 0 };

  for (const feed of rule.feeds) {
    const at = new Map<number, Line[]>();
    for (const l of lines) if (l.feed === feed.contract) at.set(l.ts, [...(at.get(l.ts) ?? []), l]);
    const known = [...at.keys()].sort((a, b) => a - b),
      alarm = new Map<string, { open: Alarm; calm: number }>();
    let gap: Gap | null = null;

    for (let ts = first; ts < until; ts += step) {
      rounds.possible++;
      const here = at.get(ts) ?? [],
        isLive = here.some(live);
      for (const who of Object.keys(live_by)) if (here.some((l) => l.by === who && live(l))) live_by[who]++;
      if (isLive) (rounds.live++, (gap = null));
      else {
        rounds[here.length ? "late" : "missing"]++;
        if (!gap)
          gaps.push(
            (gap = { feed: feed.name, from_utc: utc(ts), to_utc: "", rounds: 0, late: 0, missing: 0, reasons: {} }),
          );
        const { reason, error } = why(
          parsed,
          feed.contract,
          ts,
          here[0]?.closed_at ?? ts,
          rule.live_within_seconds,
          !here.length,
        );
        ((gap.to_utc = utc(ts)),
          gap.rounds++,
          gap[here.length ? "late" : "missing"]++,
          (gap.reasons[reason] = (gap.reasons[reason] ?? 0) + 1),
          (gap.error ??= error));
      }
      if (!here.length) continue;

      const newestFirst: FeedRound[] = known
        .slice(Math.max(0, known.indexOf(ts) + 1 - WINDOW), known.indexOf(ts) + 1)
        .reverse()
        .map((t) => at.get(t)![0]);
      const tally = isLive ? onTime : tooLate;
      for (const { name, feed_asset } of feed.assets) {
        const v = judge(newestFirst, feed_asset, cfg),
          prices = new Set(here.map((l) => l.prices[feed_asset]));
        for (const l of here)
          if (l.verdict) {
            const said = l.verdict.not_ok[feed_asset];
            verdicts.compared++;
            if ((said?.reason ?? "Ok") !== v.reason || (said?.tripped ?? false) !== v.tripped) verdicts.different++;
          }
        const blind =
          prices.size > 1
            ? "recorders_disagree"
            : prices.has(undefined!)
              ? "no_price_in_this_round"
              : ["Stale", "ShortHistory", "NoPrice", "BadData"].includes(v.reason)
                ? v.reason
                : null;
        if (blind) {
          tally.unjudgeable[blind] = (tally.unjudgeable[blind] ?? 0) + 1;
          continue;
        }
        tally.judged++;
        const a = alarm.get(feed_asset);
        if (!v.tripped) {
          if (a && ++a.calm >= rule.alarm_ends_after_normal_rounds) alarm.delete(feed_asset);
          continue;
        }
        tally.trips++;
        if (a) {
          ((a.calm = 0), a.open.trips++, (a.open.to_utc = utc(ts)));
          continue;
        }
        const open: Alarm = {
          asset: name,
          feed: feed.name,
          from_utc: utc(ts),
          to_utc: utc(ts),
          trips: 1,
          price: String(v.current),
          median: String(v.median),
          distance_pct: v.dev_bps / 100,
          live: isLive,
          tx: here[0].tx,
        };
        (alarms.push(open), alarm.set(feed_asset, { open, calm: 0 }));
      }
    }
  }
  const newest = lines
    .filter((l) => rule.feeds.some((f) => f.contract === l.feed))
    .reduce((a, l) => Math.max(a, l.ts), 0);
  return {
    status: start === null || now < start ? "not started" : until < end ? "running" : "ended",
    start_utc: rule.start_utc,
    end_utc: rule.end_utc,
    counted_until_utc: until > first ? utc(until) : null,
    hours: until > first ? Math.round((until - first) / 360) / 10 : 0,
    rounds: {
      ...rounds,
      live_pct: pct(rounds.live, rounds.possible),
      live_by,
      bar_pct: rule.bar_live_pct,
      bar_met: rounds.possible > 0 && rounds.live * 100 >= rounds.possible * rule.bar_live_pct,
    },
    prices: { live: onTime, late: tooLate },
    alarms,
    gaps,
    recorded_verdicts: verdicts,
    newest_round_utc: newest ? utc(newest) : null,
  };
}

/** Why nobody wrote a round down in time. */
function why(
  logs: Parsed[],
  feed: string,
  ts: number,
  closed: number,
  limit: number,
  missing: boolean,
): { reason: GapReason; error?: string } {
  if (missing && logs.some((p) => p.silent.some((g) => g.feed === feed && g.after < ts && ts < g.before)))
    return { reason: "feed_published_nothing" };
  const deadline = closed + limit;
  const error = logs.flatMap((p) => p.errors).find((e) => e.from <= deadline && e.to >= closed);
  if (error) return { reason: "recorder_error", error: error.message };
  const up = logs.some((p) => p.up.some((u) => u.from <= closed && u.to >= deadline));
  return up
    ? { reason: "recorder_error", error: "a recorder was running and did not get the round in time" }
    : { reason: "no_recorder_running" };
}

/** The recorder's logs on the branch, without touching the working copy. */
function fromBranch(branch: string): LogFile[] {
  const git = (...a: string[]) =>
    execFileSync("git", a, {
      cwd: fileURLToPath(new URL("..", import.meta.url)),
      encoding: "utf8",
      maxBuffer: 1 << 28,
      stdio: ["ignore", "pipe", "ignore"],
    });
  let ref = `origin/${branch}`;
  try {
    git("fetch", "-q", "--depth", "1", "origin", branch);
    ref = "FETCH_HEAD";
  } catch {
    console.error(`The branch ${branch} could not be fetched. Using the last copy, if there is one.`);
  }
  try {
    return git("ls-tree", "-r", "--name-only", ref, "logs/")
      .split("\n")
      .filter(Boolean)
      .map((f) => ({ name: basename(f), text: git("show", `${ref}:${f}`) }));
  } catch {
    console.error(`No copy of the branch ${branch}. Only the laptop logs are counted.`);
    return [];
  }
}

/** The files that must not change during the test, and whether they did. */
export function changedFiles(rule: Rule): string[] {
  const anchored = (dir: string) => ({
    [`${dir}/rule.json`]: JSON.parse(read(`${dir}/anchor.json`)).rule_json_sha256 ?? null,
  });
  const want: Record<string, string | null> = {
    ...rule.code,
    [rule.thresholds.file]: rule.thresholds.sha256,
    ...anchored(DIR),
    ...(rule.base && anchored(dirname(rule.base))),
  };
  return Object.entries(want)
    .filter(([f, h]) => h && sha(read(f)) !== h)
    .map(([f]) => f);
}

function main(): void {
  const { values: o } = parseArgs({
    options: { logs: { type: "string" }, json: { type: "string" }, start: { type: "string" } },
  });
  const rule = loadRule(),
    changed = changedFiles(rule);
  if (o.start) rule.start_utc = o.start;
  const dir = o.logs && resolve(o.logs);
  const github = dir
    ? (existsSync(dir) ? readdirSync(dir) : [])
        .filter((f) => f.endsWith(".jsonl"))
        .map((f) => ({ name: f, text: readFileSync(join(dir, f), "utf8") }))
    : fromBranch(process.env.FORWARD_BRANCH ?? "live-log");
  // The laptop recorded the first test only.
  const laptop =
    DIR !== "eval/forward"
      ? []
      : ["live-shadow.jsonl", "live-shadow-fixed-v2.1.jsonl"].map((f) => ({ name: f, text: read(`eval/${f}`) }));
  const s = score(rule, loadPolicy(rule), [...laptop, ...github], Math.floor(Date.now() / 1000));
  const out = {
    made_at_utc: new Date().toISOString().slice(0, 19) + "Z",
    rehearsal: Boolean(o.start),
    void_because_changed: changed,
    ...s,
  };
  if (o.json) writeFileSync(o.json, JSON.stringify(out, null, 1) + "\n");

  const { rounds: r, prices: p } = s,
    sum = (t: Tally) => Object.values(t.unjudgeable).reduce((a, b) => a + b, 0),
    list = (t: Record<string, number | undefined>) =>
      Object.entries(t)
        .map(([k, n]) => `${n} ${k}`)
        .join(", ");
  const say = (k: string, v: string | number) => console.log(`${k.padEnd(20)} ${v}`);
  if (o.start) console.log("REHEARSAL with another start time. This is not the result.");
  if (changed.length) console.log(`VOID: changed since the rule was published: ${changed.join(", ")}`);
  say(
    "Status",
    `${s.status}, from ${s.start_utc ?? "no start time yet"} to ${s.end_utc ?? "no end"}, counted until ${s.counted_until_utc ?? "-"}`,
  );
  say("Hours run", s.hours);
  say("Rounds possible", r.possible);
  say(
    "  live",
    `${r.live} (${r.live_pct}%), ${r.bar_met ? "at or above" : "BELOW"} our bar of ${r.bar_pct}%. GitHub alone: ${r.live_by.github}. Laptop alone: ${r.live_by.laptop}`,
  );
  say("  late", r.late);
  say("  missing", r.missing);
  say("Prices judged", `${p.live.judged} live, ${p.late.judged} late`);
  say(
    "  unjudgeable",
    `${sum(p.live)} live${sum(p.live) ? ` (${list(p.live.unjudgeable)})` : ""}, ${sum(p.late)} late${sum(p.late) ? ` (${list(p.late.unjudgeable)})` : ""}`,
  );
  say("Trips", `${p.live.trips} live, ${p.late.trips} late`);
  say("Alarms", `${s.alarms.length}, all counted as false`);
  for (const a of s.alarms)
    console.log(
      `  ${a.asset} (${a.feed}) ${a.from_utc} to ${a.to_utc}: ${a.trips} trips, first price ${a.price} against a median of ${a.median}, ${a.distance_pct}% away, ${a.live ? "live" : "late"}, tx ${a.tx}`,
    );
  say("Gaps", s.gaps.length);
  for (const g of s.gaps)
    console.log(
      `  ${g.feed}: ${g.from_utc} to ${g.to_utc}, ${g.rounds} rounds (${g.late} late, ${g.missing} missing): ${list(g.reasons)}${g.error ? `, ${g.error}` : ""}`,
    );
  say("Last round", s.newest_round_utc ?? "-");
  say(
    "Recorded verdicts",
    `${s.recorded_verdicts.compared} compared with this recount, ${s.recorded_verdicts.different} different`,
  );
}
if (import.meta.filename === resolve(process.argv[1] ?? "")) main();
