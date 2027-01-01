// Every few hours: the lock's price check on real mainnet data, read-only. Reads the newest rounds of the feed that Fixed v2.1 and BLNT Fixed
// read and judges every round since 21 February 2026 again (eval/mainnet-replay/replay.ts --fetch). No key, nothing is sent. The pools don't use the lock.
// Every run, also one that could not read, is one line on the branch mainnet-replay-log, with the reason. The job is .github/workflows/evidence-mainnet-replay-log.yml;
// each job of evidence-attack-log.yml starts it (scripts/attack-job.sh).
//   node scripts/mainnet-replay-log.ts run --out <file.jsonl>                                     one run, one line
//   node scripts/mainnet-replay-log.ts count --logs <folder> [--json <file>] [--md <file>] [--svg <file>]
// --svg writes badge.json next to that file instead, a badge for img.shields.io/endpoint: the text is longer than the picture of attack-log.ts holds.
// Ends with code 1 only for a fault that is ours: the saved data can't be judged at all. A public server that doesn't answer is written down, and the job stays green.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { readRuns } from "./attack-log.ts";

const REPLAY = "eval/mainnet-replay/replay.ts",
  RESULTS = "eval/mainnet-replay/results.json";
const REPO = "https://github.com/Dakshhhhh-ops/firebreak";
const LABEL = "mainnet prices, read-only";

export interface ReplayRun {
  at: string;
  job: string | null;
  /** read: new rounds were read and judged. network: a public server didn't answer, the saved rounds were judged. ours: nothing could be judged. */
  result: "read" | "network" | "ours";
  why: string | null;
  newest_round: string | null;
  rounds: number | null;
  false_refusals: number | null;
  refusal_days: number | null;
  yieldblox_refused: string | null;
}

const firstLine = (e: unknown) => {
  const err = e as { stderr?: Buffer | string; message?: string };
  const text = String(err.stderr ?? "").trim() || String(err.message ?? e);
  return (
    text
      .split("\n")
      .filter((l) => /\S/.test(l))
      .slice(-1)[0]
      ?.slice(0, 300) ?? "no message"
  );
};

export function run(
  replay = (args: string[]) =>
    execFileSync(process.execPath, [REPLAY, ...args], { timeout: 10 * 60_000, stdio: ["ignore", "pipe", "pipe"] }),
): ReplayRun {
  const out: ReplayRun = {
    at: new Date().toISOString().slice(0, 19) + "Z",
    job: process.env.JOB ?? null,
    result: "read",
    why: null,
    newest_round: null,
    rounds: null,
    false_refusals: null,
    refusal_days: null,
    yieldblox_refused: null,
  };
  try {
    replay(["--fetch"]);
  } catch (e) {
    out.result = "network";
    out.why = `the public servers didn't answer, so only the saved rounds were judged: ${firstLine(e)}`;
    try {
      replay([]);
    } catch (e2) {
      return { ...out, result: "ours", why: `the saved rounds could not be judged: ${firstLine(e2)}` };
    }
  }
  const r = JSON.parse(readFileSync(RESULTS, "utf8")),
    by = r.every_day.rule.by_asset as Record<string, { rounds: number; refused: number }>;
  const loans = r.february.loans as { answer: string }[];
  return {
    ...out,
    newest_round: r.every_day.until_round + " UTC",
    rounds: by.XLM.rounds,
    false_refusals: Object.values(by).reduce((n, a) => n + a.refused, 0),
    refusal_days: r.every_day.rule.days_with_a_refusal.length,
    yieldblox_refused: `${loans.filter((l) => l.answer === "refused").length} of ${loans.length}`,
  };
}

const short = (iso: string) =>
  new Date(iso)
    .toUTCString()
    .slice(5, 22)
    .replace(/ 20\d\d/, ""); // "29 Dec 10:05"

export function summary(runs: ReplayRun[]) {
  const sorted = [...runs].sort((a, b) => b.at.localeCompare(a.at)),
    last = sorted.find((r) => r.result === "read") ?? null;
  return {
    what: "The lock's price check on real mainnet data, read-only: every round of the feed that Fixed v2.1 and BLNT Fixed read, since 21 February 2026. Nothing is sent.",
    read_at: last?.at ?? null,
    newest_round: last?.newest_round ?? null,
    rounds: last?.rounds ?? null,
    false_refusals: last?.false_refusals ?? null,
    refusal_days: last?.refusal_days ?? null,
    yieldblox_refused: last?.yieldblox_refused ?? null,
    last_try: sorted[0] ? { at: sorted[0].at, result: sorted[0].result, why: sorted[0].why, job: sorted[0].job } : null,
    runs: sorted.length,
    reads: sorted.filter((r) => r.result === "read").length,
  };
}

export function endpoint(s: ReturnType<typeof summary>) {
  const message = s.read_at ? `last read ${short(s.read_at)} UTC, false refusals ${s.false_refusals}` : "no read yet";
  return { schemaVersion: 1, label: LABEL, message, color: s.read_at ? "blue" : "lightgrey" };
}

function page(runs: ReplayRun[]) {
  const s = summary(runs),
    cell = (t: string | null) => (t ?? "").replace(/\|/g, "/");
  return [
    "# The lock's price check on real mainnet data, read-only",
    "",
    `Every few hours a job reads the newest rounds of Reflector's feed that Fixed v2.1 and BLNT Fixed read, from Stellar's public servers, and judges every round since 21 February 2026 again with the lock's rule ([eval/mainnet-replay/replay.ts](${REPO}/blob/main/${REPLAY}) \`--fetch\`). No key, nothing is sent, and the pools don't use the lock. A false refusal is an honest round that the rule refused.`,
    "",
    s.read_at
      ? `Last read ${s.read_at}: ${s.rounds} rounds up to ${s.newest_round}, false refusals ${s.false_refusals} (on ${s.refusal_days} days), YieldBlox's February loans refused: ${s.yieldblox_refused}.`
      : "No read yet.",
    "",
    "| Run (UTC) | Result | Newest round | Rounds | False refusals | Why |",
    "|---|---|---|---|---|---|",
    ...[...runs]
      .sort((a, b) => b.at.localeCompare(a.at))
      .map(
        (r) =>
          `| ${r.job ? `[${r.at.slice(0, 16).replace("T", " ")}](${r.job})` : r.at.slice(0, 16).replace("T", " ")} | ${r.result} | ${r.newest_round ?? "-"} | ${r.rounds ?? "-"} | ${r.false_refusals ?? "-"} | ${cell(r.why)} |`,
      ),
    "",
    "Every run is a line in `logs/`. `summary.json` is this count for the site, `badge.json` the badge.",
    "",
  ].join("\n");
}

if (import.meta.filename === resolve(process.argv[1] ?? "")) {
  const {
    values: o,
    positionals: [phase],
  } = parseArgs({
    allowPositionals: true,
    options: {
      out: { type: "string" },
      logs: { type: "string" },
      json: { type: "string" },
      md: { type: "string" },
      svg: { type: "string" },
    },
  });
  if (phase === "run" && o.out) {
    const r = run();
    writeFileSync(o.out, JSON.stringify(r) + "\n");
    console.log(r.result, r.why ?? `${r.rounds} rounds up to ${r.newest_round}, false refusals ${r.false_refusals}`);
    process.exit(r.result === "ours" ? 1 : 0);
  } else if (phase === "count" && o.logs) {
    const dir = join(o.logs, "logs");
    const runs = readRuns<ReplayRun>(dir);
    const s = summary(runs);
    if (o.json) writeFileSync(o.json, JSON.stringify(s, null, 1) + "\n");
    if (o.md) writeFileSync(o.md, page(runs));
    if (o.svg) writeFileSync(join(dirname(o.svg), "badge.json"), JSON.stringify(endpoint(s)) + "\n");
    console.log(JSON.stringify(s, null, 1));
  } else
    throw new Error(
      "usage: mainnet-replay-log.ts run --out <file.jsonl> | count --logs <folder> [--json <file>] [--md <file>] [--svg <file>]",
    );
}
