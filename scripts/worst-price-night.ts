// Adds up the night of random calls against the worst-price rule: .github/workflows/evidence-worst-price-night.yml
//   node scripts/worst-price-night.ts job <number> <what> <folder with the parts>   one job's parts, as JSON
//   node scripts/worst-price-night.ts all <how many jobs> <folder with the jobs' files>   all jobs together, as JSON
// `all` fails if a job is missing, ran other code, found something or has no calls, or if a seed was used twice.
//
// A call is one request to the pool or to the lock, after which the test looked at everybody's position again;
// new prices and time that passes are not counted.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

interface Job {
  job: number;
  what: string;
  commit: string;
  /** sha256 of the built lock that was called. */
  lock: string;
  /** How many earlier prices the policy asked for. */
  min_history: number;
  seeds: string[];
  cases: number;
  calls: number;
  /** Only the comparison with the second program: requests that the lock carried out, and the second program too. */
  accepted: number;
  /** Calls that lent something or let collateral go, so the worst-price rule had to agree. Each time the test, or the second program, found the debt covered as well. */
  paid_and_covered: number;
  /** Error 8. */
  refused_by_the_rule: number;
  /** Liquidations and bad debt taken over through the lock. The search counts those while both sources lied. */
  auctions: number;
  bad_debts: number;
  /** Not random, so not among the calls: every kind of request alone and in pairs, at a price far too high or too low. */
  systematic: number;
  /** Seeds of parts that failed or didn't come to an end. */
  failed: string[];
}
const SUMS = [
  "cases",
  "calls",
  "accepted",
  "paid_and_covered",
  "refused_by_the_rule",
  "auctions",
  "bad_debts",
  "systematic",
] as const;

/** One part: the output of one test run with one seed, in part-<seed>.txt. */
export function countPart(text: string) {
  const n = (what: RegExp) => [...text.matchAll(what)].reduce((sum, m) => sum + Number(m[1]), 0);
  const systematic = n(/^(\d+) calls, and nobody in debt got anything\./gm);
  const search = n(/^seed \d+: \d+ cases, (\d+) calls\. /gm),
    compared = n(/^seed \d+: \d+ cases, (\d+) calls, no difference$/gm);
  return {
    systematic,
    cases: n(/^seed \d+: (\d+) cases, \d+ calls/gm),
    calls: search + compared,
    accepted: n(/^seed \d+, users at the door: (\d+) accepted/gm),
    paid_and_covered:
      n(/^seed \d+: after (\d+) calls that took something/gm) + n(/^seed \d+, covered at the worst prices: (\d+)$/gm),
    refused_by_the_rule:
      n(/, (\d+) were refused for that\./g) + n(/^seed \d+, not covered at the worst prices: (\d+)$/gm),
    auctions:
      n(/Fills at a false price among them: (\d+) and/g) + n(/^ +(\d+) {2}door, submit: done, with request type 6$/gm),
    bad_debts: n(/^ +(\d+) {2}door, submit: done, with request type 7$/gm),
    ok: /^test result: ok\. [1-9]\d* passed/m.test(text) && search + compared + systematic > 0,
  };
}

const sumUp = (jobs: Job[]) => {
  const total: Record<string, number> = {
    jobs: jobs.length,
    seeds: jobs.reduce((sum, j) => sum + j.seeds.length + j.failed.length, 0),
  };
  for (const key of SUMS) total[key] = jobs.reduce((sum, j) => sum + j[key], 0);
  total.checked_by_the_rule = total.paid_and_covered + total.refused_by_the_rule;
  return total;
};

/** `total` has a sum for each number of earlier prices that the policies asked for, and one for all. */
export function addUp(
  jobs: Job[],
  expected: number,
): { total: Record<string, Record<string, number>>; wrong: string[] } {
  const wrong: string[] = [];
  for (let n = 1; n <= expected; n++) {
    const found = jobs.filter((j) => j.job === n).length;
    if (found !== 1) wrong.push(`job ${n} is there ${found} times`);
  }
  if (jobs.length !== expected) wrong.push(`${jobs.length} jobs instead of ${expected}`);
  if (new Set(jobs.map((j) => j.lock)).size !== 1) wrong.push("the jobs called different locks");
  for (const j of jobs) {
    if (j.failed.length) wrong.push(`job ${j.job} (${j.what}) failed with seed ${j.failed.join(", ")}`);
    if (!j.calls && !j.systematic) wrong.push(`job ${j.job} (${j.what}) made no calls`);
  }
  const seen = new Set<string>();
  for (const seed of jobs.flatMap((j) => [...j.seeds, ...j.failed])) {
    if (seen.has(seed)) wrong.push(`seed ${seed} was used twice`);
    seen.add(seed);
  }
  const asked = [...new Set(jobs.map((j) => j.min_history))].sort((a, b) => a - b);
  const total = Object.fromEntries(
    asked.map((n) => [`min_history ${n}`, sumUp(jobs.filter((j) => j.min_history === n))]),
  );
  return { total: { ...total, all: sumUp(jobs) }, wrong };
}

if (import.meta.filename === resolve(process.argv[1] ?? "")) {
  const [command, number, ...rest] = process.argv.slice(2);
  if (command === "job") {
    const [what, folder] = rest;
    const lock = createHash("sha256")
      .update(readFileSync(join(process.env.FIREBREAK_WASM_DIR!, "firebreak_door.wasm")))
      .digest("hex");
    const job: Job = {
      job: Number(number),
      what,
      commit: process.env.GITHUB_SHA ?? "",
      lock,
      min_history: Number(process.env.MIN_HISTORY ?? 9),
      seeds: [],
      cases: 0,
      calls: 0,
      accepted: 0,
      paid_and_covered: 0,
      refused_by_the_rule: 0,
      auctions: 0,
      bad_debts: 0,
      systematic: 0,
      failed: [],
    };
    for (const file of readdirSync(folder).sort()) {
      const seed = /^part-(\d+)\.txt$/.exec(file)?.[1];
      if (!seed) continue;
      const part = countPart(readFileSync(join(folder, file), "utf8"));
      (part.ok ? job.seeds : job.failed).push(seed);
      if (part.ok) for (const key of SUMS) job[key] += part[key];
    }
    console.log(JSON.stringify(job));
  } else if (command === "all") {
    const jobs = readdirSync(rest[0])
      .filter((f) => f.endsWith(".json"))
      .map((f) => JSON.parse(readFileSync(join(rest[0], f), "utf8")) as Job)
      .sort((a, b) => a.job - b.job);
    const { total, wrong } = addUp(jobs, Number(number));
    console.log(JSON.stringify({ total, jobs }, null, 1));
    for (const why of wrong) console.error(why);
    if (wrong.length) process.exitCode = 1;
  } else throw new Error("job or all?");
}
