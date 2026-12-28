// Adds every number of the README up again from the saved lines of all jobs. Offline, one second:
//   node eval/big-tests/count.ts           prints the totals
//   node eval/big-tests/count.ts --check   also fails if the README says something else
//   node eval/big-tests/count.ts --pack <lines of all parts>...   one line for each job, kind, lock and kind of loan, with the parts it holds
// Fails if a job or a part is missing, broke off, or counts twice. Numbers of different tests are never added up.
import { existsSync, readFileSync } from "node:fs";

const here = (f: string) => new URL(f, import.meta.url), text = (f: string) => readFileSync(here(f), "utf8");
const rows = (f: string): any[] => text(f).trim().split("\n").map((l) => JSON.parse(l));
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0), say = (n: number) => n.toLocaleString("en-US");
const share = (n: number, of: number) => { const p = (100 * n) / of; return `${p === 0 || p >= 10 ? p.toFixed(1) : p.toPrecision(2)}%`; };
const words = ["job", "kind", "lock", "loans"], key = (l: any) => words.map((w) => l[w]).join(" ");
if (process.argv[2] === "--pack") {
  const packed = new Map<string, any>();
  for (const l of process.argv.slice(3).flatMap((f) => readFileSync(f, "utf8").trim().split("\n").map((x) => JSON.parse(x)))) {
    const p = packed.get(key(l)) ?? { job: String(l.job), kind: l.kind, lock: l.lock, ran_on: l.ran_on, loans: l.loans, broke_off: 0, parts: [], cases: 0, tried: 0, wrong: 0, seconds: 0, answers: {} };
    packed.set(key(l), p);
    p.broke_off += Number(!l.complete);
    p.parts.push(l.part);
    for (const n of ["cases", "tried", "wrong", "seconds"]) p[n] += l[n];
    for (const [a, n] of Object.entries<number>(l.answers)) p.answers[a] = (p.answers[a] ?? 0) + n;
  }
  for (const k of [...packed.keys()].sort()) {
    const p = packed.get(k);
    p.parts.sort((a: number, b: number) => a - b);
    // 1, 2, 3 and 4 become "1-4", so that the file stays readable. A part that is there twice stays twice.
    if (p.parts.every((n: number, i: number) => n === i + 1)) p.parts = `1-${p.parts.length}`;
    console.log(JSON.stringify(p));
  }
  process.exit();
}
const plan = JSON.parse(text("results/jobs.json")), wrong: string[] = [], facts: [string, string][] = [];
const fact = (name: string, value: string) => facts.push([name, value]);

// ---- Tests 1 to 3: one job, one file
const c = JSON.parse(text("results/copy.json"));
if (!c.complete || c.every !== 1) wrong.push("results/copy.json is not the full run");
const total = (k: string) => sum(c.prices.map((g: any) => g[k])), prices = total("prices"), refused = total("refused"), bad = total("refused_and_bad");
fact("real prices judged", say(prices));
fact("of these different from the one before", say(total("differ_from_the_one_before")));
fact("passed", `${say(total("pass"))} (${share(total("pass"), prices)})`);
fact("refused", `${say(refused)} (${share(refused, prices)})`);
fact("refused rightly, as we had checked by hand", say(bad));
fact("refused, counted as wrong", say(refused - bad));
fact("refused while another feed had a price", `${say(total("refused_with_another_feed_there"))}, and it agreed with the refused price in ${say(total("and_it_agreed_with_the_price"))}`);
fact("could not be judged", `${say(total("cannot_judge"))} (${share(total("cannot_judge"), prices)})`);
for (const g of c.prices) fact(`refused, ${g.group}`, `${say(g.refused)} of ${say(g.prices)} (${share(g.refused, g.prices)})`);
fact("decisions with 98 settings", say(sum(c.settings.map((r: number[]) => r[2]))));
const ours = c.settings.find((r: number[]) => r[0] === 19 && r[1] === 750), rate = (r: number[]) => [r[3] / r[2], r[4] / r[2]];
const better = c.settings.filter((r: number[]) => r !== ours && rate(r).every((x, i) => x <= rate(ours)[i]) && rate(r).some((x, i) => x < rate(ours)[i]));
fact("lies on one feed that pass our setting", `${say(ours[4])} of ${say(10 * ours[2])} (${share(ours[4], 10 * ours[2])})`);
fact("settings better than ours on both sides", say(better.length) + (better.length ? `: ${better.map((r: number[]) => `${r[1] / 100}% of ${r[0]}`).join(", ")}` : ""));
fact("moments with simulated lies", say(c.lie_moments));
const LOCKS = Object.keys(c.moments_at_which_a_lie_of_under_20_rounds_pays);
fact("simulated lies at each lock", say(sum(c.lies.filter((r: any[]) => r[0] === LOCKS[0]).map((r: any[]) => r[2]))));
if (sum(c.lies.map((r: any[]) => r[2])) !== c.lie_moments * 300 * 4) wrong.push("lies are missing");
for (const [lock, rounds, n, , , pays] of c.lies) fact(`simulated lies of ${rounds} that pay, ${lock}`, `${say(pays)} of ${say(n)} (${share(pays, n)})`);
for (const [lock, n] of Object.entries<number>(c.moments_at_which_a_lie_of_under_20_rounds_pays)) fact(`moments at which a lie of under 20 rounds pays, ${lock}`, `${say(n)} (${share(n, c.lie_moments)})`);
fact("simulated honest loans at each lock", say(c.loan_moments * 12));
for (const lock of [...new Set(c.loans.map((r: any[]) => r[1]))]) for (const size of [50, 80, 90, 95, 99, 100]) {
  const of = c.loans.filter((r: any[]) => r[1] === lock && r[2] === size), n = sum(of.map((r: any[]) => r[3])), no = sum(of.map((r: any[]) => r[4] + r[5]));
  fact(`honest loans at ${size}% refused, ${lock}`, `${say(no)} of ${say(n)} (${share(no, n)})`);
}

// ---- Test 4: the contract. One line for each part, kind of case, lock and kind of loan
for (const [name, run] of Object.entries<any>(plan.contract)) {
  const file = `results/${name}.jsonl`;
  if (!existsSync(here(file))) { wrong.push(`${file} is missing`); continue; }
  const lines = rows(file);
  if (new Set(lines.map(key)).size !== lines.length) wrong.push(`${file}: a line counts twice`);
  for (const kind of run.kinds) for (const job of run.jobs) for (const lock of ["present", "worst-price"]) {
    const of = lines.filter((l) => l.kind === kind && l.job === String(job) && l.lock === lock), name = `${file}: ${kind}, job ${job}, ${lock} lock`;
    if (!of.length || of.some((l) => l.broke_off || l.parts !== `1-${run.parts}`)) wrong.push(`${name}: a part is missing, broke off, or counts twice`);
    if (sum(of.map((l) => l.cases)) !== run.parts * run.cases) wrong.push(`${name}: not all cases`);
    for (const l of of) if (sum(Object.values<number>(l.answers)) !== l.tried) wrong.push(`${name}: the answers don't add up`);
  }
  for (const kind of run.kinds) for (const lock of ["present", "worst-price"]) {
    const of = lines.filter((l) => l.kind === kind && l.lock === lock);
    fact(`${name}, ${kind}, ${lock} lock (${of[0]?.ran_on})`, `${say(sum(of.map((l) => l.tried)))} requests for ${say(sum(of.map((l) => l.cases)))} cases, ${say(sum(of.map((l) => l.wrong)))} answered otherwise`);
    const answers: Record<string, number> = {};
    for (const l of of) for (const [a, n] of Object.entries<number>(l.answers)) answers[a] = (answers[a] ?? 0) + n;
    for (const [a, n] of Object.entries(answers).sort((x, y) => y[1] - x[1])) fact(`  ${a}`, say(n));
  }
  fact(`${name}, all requests`, say(sum(lines.map((l) => l.tried))));
}

// ---- Test 5: the mistakes of a tool
if (plan.mistakes) {
  const lines = rows("results/mistakes.jsonl"), ends = lines.filter((l) => l.end), each = lines.filter((l) => !l.end);
  const why: Record<string, string> = JSON.parse(text("results/missed.json")), count = (of: any[], r: string) => of.filter((l) => l.result === r).length;
  const all: any[] = [];
  for (const [what, shares] of Object.entries<number>(plan.mistakes)) {
    const of = each.filter((l) => l.what === what);
    for (let i = 1; i <= shares; i++) {
      const end = ends.filter((l) => l.what === what && l.share === `${i}/${shares}`);
      if (end.length !== 1 || end[0].mistakes !== of.filter((l) => l.share === `${i}/${shares}`).length) wrong.push(`mistakes: ${what} ${i}/${shares} is missing, broke off, or counts twice`);
    }
    if (new Set(of.map((l) => l.mistake)).size !== of.length) wrong.push(`mistakes: one of ${what} counts twice`);
    const counts = of.length - count(of, "Unviable");
    fact(`mistakes in ${what}`, `${say(count(of, "CaughtMutant"))} of ${say(counts)} noticed, ${count(of, "Timeout")} never ended, ${count(of, "MissedMutant")} missed. ${count(of, "Unviable")} more didn't compile`);
    all.push(...of);
  }
  const missed = all.filter((l) => l.result === "MissedMutant").map((l) => l.mistake), n = all.length - count(all, "Unviable");
  for (const m of missed) if (!why[m]) wrong.push(`missed without a reason: ${m}`);
  fact("mistakes, all", `${say(count(all, "CaughtMutant"))} of ${say(n)} noticed (${share(count(all, "CaughtMutant"), n)}), ${count(all, "Timeout")} never ended, ${missed.length} missed`);
  const gaps = missed.filter((m) => why[m]?.startsWith("A gap")).length;
  fact("missed mistakes that are a gap in our tests", say(gaps));
}

for (const [name, value] of facts) console.log(`${name}: ${value}`);
if (process.argv.includes("--check")) {
  // Every number in the README's table and text has to be one of the numbers above.
  const known = new Set(facts.flatMap(([name, value]) => `${name} ${value}`.match(/\d[\d,]*(?:\.\d+)?%?/g) ?? []));
  const checked = text("README.md").split("<!-- counted:start -->")[1].split("<!-- counted:end -->")[0].replace(/\]\([^)]*\)|`[^`]*`/g, "]");
  for (const n of checked.match(/\d[\d,]*(?:\.\d+)?%?/g) ?? []) if (!known.has(n) && !plan.said.includes(n)) wrong.push(`the README says ${n}, and no total does`);
}
if (wrong.length) { console.error(`\nWRONG:\n  ${wrong.join("\n  ")}`); process.exit(1); }
