// Adds every number of the README up again from the saved lines of all jobs. Offline, one second:
//   node eval/big-tests/count.ts           prints the totals
//   node eval/big-tests/count.ts --check   also fails if the README says something else
//   node eval/big-tests/count.ts --table   writes methods.json, loans.json and the tables of METHODS.md again from the saved counts
//   node eval/big-tests/count.ts --pack <lines of all parts>...   one line for each job, kind, lock and kind of loan, with the parts it holds
// Fails if a job or a part is missing, broke off, or counts twice. Numbers of different tests are never added up.
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const here = (f: string) => new URL(f, import.meta.url), text = (f: string) => readFileSync(here(f), "utf8");
/** One line of the contract test: a job, kind, lock and kind of loan, with the parts it holds (made by --pack). */
type Line = { job: string; kind: string; least_earlier_prices: string; lock: string; ran_on: string; loans: string; broke_off: number; parts: string; cases: number; tried: number; wrong: number; seconds: number; answers: Record<string, number> };
/** A part as one job writes it, before --pack. */
type PartLine = Omit<Line, "job" | "broke_off" | "parts"> & { job: number | string; part: number; complete: boolean };
type Packed = Omit<Line, "parts"> & { parts: number[] | string };
/** results/run-*.json, tests 1 to 3. The tuples follow the file's own *_columns. */
type Run = {
  complete: boolean; every: number; feeds_hand_out: string; least_earlier_prices: number; lie_moments: number; loan_moments: number;
  prices: (Record<string, number> & { group: string })[];
  settings: [earlier: number, limit_bps: number, decisions: number, refused: number, lies_passed: number][];
  lies: [lock: string, rounds: string, n: number, _: number, __: number, pays: number][];
  began_less_than_95_minutes_before: [lock: string, n: number, paid: number, silent: number, moments: number, silent_moments: number, moved: number, middle: string, high: string, most: string][];
  loans: [group: string, lock: string, size: number, n: number, by_check: number, by_rule: number][];
  moments_at_which_a_lie_of_under_20_rounds_pays: Record<string, number>;
};
/** results/methods-*.json, test 6: for each kind, how many cases and how many each method stopped. */
type Methods = { complete: boolean; every: number; moments: number; columns: string[]; stopped: [string, number[]][] };
type Contract = { kinds: string[]; jobs: number[]; parts: number; cases: number; least_earlier_prices: number };
const rows = (f: string): Line[] => text(f).trim().split("\n").map((l) => JSON.parse(l));
const runOf = (way: string): Run => JSON.parse(text(`results/run-${way}.json`));
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0), say = (n: number) => n.toLocaleString("en-US");
/** Never rounded up to 100% or down to 0%. */
const share = (n: number, of: number) => {
  const p = (100 * n) / of;
  if (n === 0 || n === of) return `${p}%`;
  return `${p >= 99.9 ? (Math.floor(p * 100) / 100).toFixed(2) : p >= 10 ? p.toFixed(1) : Number(p.toPrecision(2))}%`;
};
const words = ["job", "kind", "least_earlier_prices", "lock", "loans"] as const, key = (l: Line | PartLine) => words.map((w) => l[w]).join(" ");
if (process.argv[2] === "--pack") {
  const packed = new Map<string, Packed & { parts: number[] }>();
  for (const l of process.argv.slice(3).flatMap((f): PartLine[] => readFileSync(f, "utf8").trim().split("\n").map((x) => JSON.parse(x)))) {
    const p = packed.get(key(l)) ?? { job: String(l.job), kind: l.kind, least_earlier_prices: l.least_earlier_prices, lock: l.lock, ran_on: l.ran_on, loans: l.loans, broke_off: 0, parts: [], cases: 0, tried: 0, wrong: 0, seconds: 0, answers: {} };
    packed.set(key(l), p);
    p.broke_off += Number(!l.complete);
    p.parts.push(l.part);
    for (const n of ["cases", "tried", "wrong", "seconds"] as const) p[n] += l[n];
    for (const [a, n] of Object.entries<number>(l.answers)) p.answers[a] = (p.answers[a] ?? 0) + n;
  }
  for (const k of [...packed.keys()].sort()) {
    const p: Packed = packed.get(k)!, parts = p.parts as number[];
    parts.sort((a, b) => a - b);
    // 1, 2, 3 and 4 become "1-4", so that the file stays readable. A part that is there twice stays twice.
    if (parts.every((n, i) => n === i + 1)) p.parts = `1-${parts.length}`;
    console.log(JSON.stringify(p));
  }
  process.exit();
}
const plan: { contract: Record<string, Contract>; methods: { date: string; run: string }; said: string[] } = JSON.parse(text("results/jobs.json")), wrong: string[] = [], facts: [string, string][] = [];
const fact = (name: string, value: string) => facts.push([name, value]);

// ---- Tests 1 to 3: one job and one file for each way. The first is the main one, the others are for comparison
const WAYS = ["deployed-18", "deployed-9", "deployed-19", "last-20-9"];
for (const way of WAYS) {
  const c = runOf(way), [feed, least] = way.startsWith("last") ? ["the last 20 periods", 9] : ["as deployed", Number(way.split("-")[1])];
  if (!c.complete || c.every !== 1 || c.feeds_hand_out !== feed || c.least_earlier_prices !== least) wrong.push(`results/run-${way}.json is not the full run of that way`);
  const say_fact = (name: string, value: string) => fact(`${way}: ${name}`, value);
  const total = (k: string) => sum(c.prices.map((g) => g[k])), prices = total("prices"), refused = total("refused"), bad = total("refused_and_bad");
  say_fact("real prices judged", say(prices));
  say_fact("of these different from the one before", say(total("differ_from_the_one_before")));
  say_fact("passed", `${say(total("pass"))} (${share(total("pass"), prices)})`);
  say_fact("refused", `${say(refused)} (${share(refused, prices)})`);
  say_fact("refused rightly, as we had checked by hand", say(bad));
  say_fact("refused, counted as wrong", say(refused - bad));
  say_fact("refused while another feed had a price", `${say(total("refused_with_another_feed_there"))}, and it agreed with the refused price in ${say(total("and_it_agreed_with_the_price"))}`);
  say_fact("could not be judged", `${say(total("cannot_judge"))} (${share(total("cannot_judge"), prices)})`);
  if (total("pass") + refused + total("cannot_judge") !== prices) wrong.push(`${way}: the prices don't add up`);
  for (const g of c.prices) say_fact(`refused, ${g.group}`, `${say(g.refused)} of ${say(g.prices)} (${share(g.refused, g.prices)})`);
  say_fact("decisions with 98 settings", say(sum(c.settings.map((r) => r[2]))));
  const ours = c.settings.find((r) => r[0] === 19 && r[1] === 750)!, rate = (r: number[]) => [r[3] / r[2], r[4] / r[2]];
  const better = c.settings.filter((r) => r !== ours && rate(r).every((x, i) => x <= rate(ours)[i]) && rate(r).some((x, i) => x < rate(ours)[i]));
  say_fact("lies on one feed that pass our setting", `${say(ours[4])} of ${say(10 * ours[2])} (${share(ours[4], 10 * ours[2])})`);
  say_fact("settings better than ours on both sides", say(better.length) + (better.length ? `: ${better.map((r) => `${r[1] / 100}% of ${r[0]}`).join(", ")}` : ""));
  say_fact("moments with simulated lies", say(c.lie_moments));
  const LOCKS = Object.keys(c.moments_at_which_a_lie_of_under_20_rounds_pays);
  say_fact("simulated lies at each lock", say(sum(c.lies.filter((r) => r[0] === LOCKS[0]).map((r) => r[2]))));
  if (sum(c.lies.map((r) => r[2])) !== c.lie_moments * 300 * 4) wrong.push(`${way}: lies are missing`);
  for (const [lock, rounds, n, , , pays] of c.lies) say_fact(`simulated lies of ${rounds} that pay, ${lock}`, `${say(pays)} of ${say(n)} (${share(pays, n)})`);
  for (const [lock, n] of Object.entries(c.moments_at_which_a_lie_of_under_20_rounds_pays)) say_fact(`moments at which a lie of under 20 rounds pays, ${lock}`, `${say(n)} (${share(n, c.lie_moments)})`);
  // A feed that skips rounds for all assets makes 19 rounds longer than 90 minutes.
  for (const lock of LOCKS.slice(2)) {
    const all = c.lies.find((r) => r[0] === lock && r[1] === "1 to 19 rounds")![5], quick = c.began_less_than_95_minutes_before.find((r) => r[0] === lock)![2];
    say_fact(`simulated lies of at most 19 rounds that took 95 minutes or longer and pay, ${lock}`, say(all - quick));
  }
  for (const [lock, n, paid, silent, moments, silent_moments, moved, middle, high, most] of c.began_less_than_95_minutes_before.filter((r) => r[0].startsWith("worst"))) {
    say_fact(`simulated lies that began less than 95 minutes before and pay, ${lock}`, `${say(paid)} of ${say(n)} (${share(paid, n)}), ${say(silent)} of them with no true price handed out`);
    say_fact(`moments at which one pays, ${lock}`, `${say(moments)} (${share(moments, c.lie_moments)}): ${say(silent_moments)} with no true price handed out, ${say(moved)} where the real price had moved. Gain there: middle ${middle}, 1 in 100 above ${high}, largest ${most}`);
  }
  say_fact("simulated honest loans at each lock", say(c.loan_moments * 12));
  for (const lock of new Set(c.loans.map((r) => r[1]))) for (const size of [50, 80, 90, 95, 99, 100]) {
    const of = c.loans.filter((r) => r[1] === lock && r[2] === size), n = sum(of.map((r) => r[3])), no = sum(of.map((r) => r[4] + r[5]));
    if (n !== 2 * c.loan_moments) wrong.push(`${way}: loans are missing`);
    say_fact(`honest loans at ${size}% refused, ${lock}`, `${say(no)} of ${say(n)} (${share(no, n)})`);
  }
}

// ---- Test 4: the contract. One line for each part, kind of case, lock and kind of loan
for (const [name, run] of Object.entries(plan.contract)) {
  const file = `results/${name}.jsonl`;
  if (!existsSync(here(file))) { wrong.push(`${file} is missing`); continue; }
  const lines = rows(file);
  if (new Set(lines.map(key)).size !== lines.length) wrong.push(`${file}: a line counts twice`);
  for (const kind of run.kinds) for (const job of run.jobs) for (const lock of ["present", "worst-price"]) {
    const of = lines.filter((l) => l.kind === kind && l.job === String(job) && l.lock === lock && l.least_earlier_prices === String(run.least_earlier_prices)), name = `${file}: ${kind}, job ${job}, ${lock} lock`;
    if (!of.length || of.some((l) => l.broke_off || l.parts !== `1-${run.parts}`)) wrong.push(`${name}: a part is missing, broke off, or counts twice`);
    if (sum(of.map((l) => l.cases)) !== run.parts * run.cases) wrong.push(`${name}: not all cases`);
    for (const l of of) if (sum(Object.values(l.answers)) !== l.tried) wrong.push(`${name}: the answers don't add up`);
  }
  for (const kind of run.kinds) for (const lock of ["present", "worst-price"]) {
    const of = lines.filter((l) => l.kind === kind && l.lock === lock);
    fact(`${name}, ${kind}, ${lock} lock (${of[0]?.ran_on})`, `${say(sum(of.map((l) => l.tried)))} requests for ${say(sum(of.map((l) => l.cases)))} cases, ${say(sum(of.map((l) => l.wrong)))} answered otherwise`);
    const answers: Record<string, number> = {};
    for (const l of of) for (const [a, n] of Object.entries(l.answers)) answers[a] = (answers[a] ?? 0) + n;
    for (const [a, n] of Object.entries(answers).sort((x, y) => y[1] - x[1])) fact(`  ${a}`, say(n));
  }
  fact(`${name}, all requests`, say(sum(lines.map((l) => l.tried))));
}

// ---- Test 6: the methods. One job and one file for each way
const RUNS = plan.methods, tables: string[] = [];
const top = (x: string) => x[0].toUpperCase() + x.slice(1);
const rows_of = (way: string) => {
  const m: Methods = JSON.parse(text(`results/methods-${way}.json`));
  if (!m.complete || m.every !== 1 || m.stopped.length !== 20 || m.columns.length !== 8) wrong.push(`results/methods-${way}.json is not the full run`);
  if (m.stopped.some((r) => r[0].startsWith("honest") ? r[1][0] !== 2 * m.moments : r[1][0] > 10 * m.moments)) wrong.push(`results/methods-${way}.json: the counts don't fit the moments`);
  return m;
};
// Test 3 for the page: how much of the limit somebody asks for, and what the new lock refuses. The old lock as on testnet, asking for 9.
const loans_of = (way: string, lock: string, size: number) => {
  const of = runOf(way).loans.filter((r) => r[1] === `${lock}, second source decides` && r[2] === size);
  return ([3, 4, 5] as const).map((i) => sum(of.map((r) => r[i])));
};
const loans = [50, 80, 90, 95, 99, 100].map((size) => {
  const [cases, by_check, by_rule] = loans_of(WAYS[0], "worst-price", size), [, old] = loans_of(WAYS[1], "present", size);
  return { percent_of_the_limit: size, cases, refused_by_price_check: by_check, refused_by_worst_price_rule: by_rule, refused: by_check + by_rule, percent: share(by_check + by_rule, cases), refused_by_old_lock: old, old_lock_percent: share(old, cases) };
});
const loans_json = `${JSON.stringify({
  what: "Simulated honest loans at true prices, and how many of them the new lock refuses. Every refusal is a loss.", ran_on: "a copy of the arithmetic, not the contract",
  date: RUNS.date, run: RUNS.run, command: "cargo run --release -p firebreak-backfill --bin big_tests -- run 1 deployed 18", least_earlier_prices: { "new lock": 18, "old lock": 9 }, second_source: "says the same as the first", rows: loans,
}, null, 1)}\n`;
const main = rows_of(WAYS[0]), others = WAYS.slice(1).map(rows_of), methods: string[] = main.columns.slice(1);
main.stopped.forEach(([name, x], i) => {
  // All ways count the same cases. Our old lock asks for 9 earlier prices, as on testnet, so its column is from that run.
  if (others.some((o) => o.stopped[i][0] !== name || o.stopped[i][1][0] !== x[0])) wrong.push(`methods: ${name} has other cases in another way`);
  x[4] = others[0].stopped[i][1][4];
});
const cells = (heads: string[], first: string, of: [string, number, number[]][]) => [`| ${[first, ...heads.map(top), "Counted"].join(" | ")} |`, `|---|${"---:|".repeat(heads.length + 1)}`,
  ...of.map(([name, n, x]) => `| ${[top(name), ...x.map((y) => share(y, n)), say(n)].join(" | ")} |`)].join("\n");
const pick = (m: Methods, columns: number[], honest: boolean): [string, number, number[]][] =>
  m.stopped.filter((r) => r[0].startsWith("honest") === honest).map(([name, x]) => [name, x[0], columns.map((i) => x[1 + i])]);
tables.push(cells(methods.slice(0, 5), "Simulated honest loans **refused**", pick(main, [0, 1, 2, 3, 4], true)));
tables.push(["| Part of the limit asked for | Refused by the price check | By the worst-price rule | **Together** | Our old lock | Counted |", "|---:|---:|---:|---:|---:|---:|",
  ...loans.map((l) => `| ${l.percent_of_the_limit}% | ${share(l.refused_by_price_check, l.cases)} | ${share(l.refused_by_worst_price_rule, l.cases)} | **${l.percent}** | ${l.old_lock_percent} | ${say(l.cases)} |`)].join("\n"));
tables.push(cells(methods.slice(0, 5), "Simulated lies **stopped**", pick(main, [0, 1, 2, 3, 4], false)));
// Our new lock in the other ways and with the other policy, row by row. All ways count the same cases.
const names = ["18, refuses every jump", "asks for 9", "asks for 19", "asks for 9, a feed that loses gaps"];
tables.push(cells(["the same: asks for 18", ...names], "Our new lock", main.stopped.map(([name, x], i): [string, number, number[]] => [name, x[0], [x[5], x[7], ...others.map((o) => o.stopped[i][1][5])]])));
// The three counts of moments that a reader meets, each with its definition.
const count_of = (way: string) => {
  const c = runOf(way), lock = "worst-price, second source decides", all = c.lies.find((r) => r[0] === lock && r[1] === "1 to 19 rounds")!, quick = c.began_less_than_95_minutes_before.find((r) => r[0] === lock)!;
  const row = (of: number, lies: number, moments: number) => `${say(lies)} of ${say(of)} | ${say(moments)} (${share(moments, c.lie_moments)}) |`;
  return { quick: row(quick[1], quick[2], quick[4]), all: row(all[2], all[5], c.moments_at_which_a_lie_of_under_20_rounds_pays[lock]) };
};
tables.push(["| What we count | Simulated lies that pay | Moments with at least one |", "|---|---:|---:|",
  `| **Our main number.** The first false price came less than 95 minutes before the loan. The feed hands out prices as Reflector's code does, the lock asks for 18 | ${count_of(WAYS[0]).quick}`,
  `| The same, but every lie of at most 19 false rounds. Sometimes the feed skipped rounds for all assets, and then 19 rounds took 95 or 100 minutes | ${count_of(WAYS[0]).all}`,
  `| As the rules counted first: at most 19 false rounds, a feed that gives nothing older than 20 rounds, and a lock that asks for 9. Our guess was about this one | ${count_of(WAYS[3]).all}`].join("\n"));
// How long the stricter policy stays shut, from try.ts. It has to have refused as many prices as the Rust program did.
const pauses = JSON.parse(text("results/pauses.json"));
if (pauses.prices_refused !== sum(runOf(WAYS[0]).prices.map((g) => g.refused)) || pauses.unfinished) wrong.push("results/pauses.json doesn't fit the full run");
for (const n of [pauses.all.pauses, `${pauses.all.median_minutes} minutes`, `${pauses.all.longest_minutes} minutes`]) if (existsSync(here("METHODS.md")) && !text("METHODS.md").includes(`${n}`)) wrong.push(`METHODS.md doesn't say ${n}, the pauses do`);
fact("moments at which every method was asked", say(main.moments));
fact("simulated lies at each method", say(sum(pick(main, [], false).map((r) => r[1]))));
for (const [name, [n, ...x]] of main.stopped) fact(`${name}, stopped of ${say(n)}`, methods.map((m, i) => `${m} ${share(x[i], n)}`).join("; "));
const json = `${JSON.stringify({
  what: "Simulated lies of price sources, and how many of them each method stops. Honest loans come first: there every stopped one is a loss.",
  ran_on: "a copy of the arithmetic. Test 4 compares our locks' part of it with the contract",
  date: RUNS.date, command: "cargo run --release -p firebreak-backfill --bin big_tests -- methods 1 deployed 18", least_earlier_prices: { "old lock, second source decides": 9, "every other column": 18 },
  old_lock_command: "the same command with 9 at its end", run: RUNS.run,
  moments: main.moments, methods,
  models: "The first three are our own models of an idea, not anybody's product.",
  rows: main.stopped.map(([kind, [cases, ...x]]) => ({ kind: kind.startsWith("honest") ? `simulated ${kind}` : `simulated: ${kind}`, honest: kind.startsWith("honest"), cases, stopped: x, percent: x.map((y) => share(y, cases)) })),
}, null, 1).replace(/\[\n\s+(?:[^[\]{}]*)\]/g, (a) => a.replace(/\n\s+/g, " "))}\n`;
const page = existsSync(here("METHODS.md")) ? text("METHODS.md") : "", parts = page.split(/<!-- table -->\n[^]*?<!-- end -->/);
const filled = parts.length === tables.length + 1 ? parts.map((x, i) => x + (tables[i] ? `<!-- table -->\n${tables[i]}\n<!-- end -->` : "")).join("") : "";
if (process.argv.includes("--table") && filled) {
  writeFileSync(here("METHODS.md"), filled);
  writeFileSync(here("methods.json"), json);
  writeFileSync(here("loans.json"), loans_json);
} else if (!page || filled !== page || text("methods.json") !== json || text("loans.json") !== loans_json) wrong.push("METHODS.md, methods.json or loans.json doesn't say what was counted");

for (const [name, value] of facts) console.log(`${name}: ${value}`);
if (process.argv.includes("--check")) {
  // Every number in the README's table and text has to be one of the numbers above.
  const known = new Set(facts.flatMap(([name, value]) => `${name} ${value}`.match(/\d[\d,]*(?:\.\d+)?%?/g) ?? []));
  const checked = text("README.md").split("<!-- counted:start -->")[1].split("<!-- counted:end -->")[0].replace(/\]\([^)]*\)|`[^`]*`/g, "]");
  for (const n of checked.match(/\d[\d,]*(?:\.\d+)?%?/g) ?? []) if (!known.has(n) && !plan.said.includes(n)) wrong.push(`the README says ${n}, and no total does`);
}
if (wrong.length) { console.error(`\nWRONG:\n  ${wrong.join("\n  ")}`); process.exit(1); }
