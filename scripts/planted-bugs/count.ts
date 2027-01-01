// Counts what became of the mistakes that two tools planted in our code: eval/planted-bugs/README.md
//   node scripts/planted-bugs/count.ts table                       adds up eval/planted-bugs/raw/ into results.json and the README
//   node scripts/planted-bugs/count.ts check                       fails if those two say anything else than the raw results
// For the workflows:
//   node scripts/planted-bugs/count.ts parts                       the list of jobs
//   node scripts/planted-bugs/count.ts part <target> <number> <mutants.out>   one part of a contract, a line for each mistake
//   node scripts/planted-bugs/count.ts js <package> <report>       the same from Stryker's report
//   node scripts/planted-bugs/count.ts gate <part.jsonl>           fails on a missed mistake that the build has and known-survivors.txt doesn't name
// For a run, after `gh run download <id> -D <dir>`:
//   node scripts/planted-bugs/count.ts run <dir>                   what became of the mistakes, for each part and in all
//   node scripts/planted-bugs/count.ts missed <dir>                every missed one: target, file:line, function, change, and whether the build has it
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** `only`: just these mistakes, with `cases` random questions for each property. That is how a "same" is proven. */
/** `features`: none named is the package's default build, an empty text is the build without its default features. */
export interface Run {
  target: string;
  package: string;
  features?: string;
  parts: number;
  only?: string;
  cases?: number;
}
/** `noticed`: a test failed. `hung`: the tests didn't come to an end in time. `missed`: every test passed. */
export type Fate = "noticed" | "missed" | "did not compile" | "hung";
export interface Line {
  mistake: string;
  fate: Fate;
  test?: string;
}
export interface Head {
  target: string;
  part: number;
  parts: number;
  planted: number;
  tests: number;
  source: Record<string, string>;
  commit: string;
  run?: number;
  tool: string;
}

const FATE: Record<string, Fate> = {
  CaughtMutant: "noticed",
  MissedMutant: "missed",
  Unviable: "did not compile",
  Timeout: "hung",
};
const root = join(import.meta.dirname, "../..");
export const runs: Run[] = JSON.parse(readFileSync(join(import.meta.dirname, "runs.json"), "utf8"));

const now = (path: string) => readFileSync(join(root, path), "utf8").replaceAll("\r\n", "\n");
const hashOf = (text: string) => createHash("sha256").update(text).digest("hex");
export const sha256 = (path: string) => hashOf(now(path));

const git = (...args: string[]) =>
  execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 1e8, stdio: ["ignore", "pipe", "pipe"] });
/** A file as it was when it was counted. A clone that lacks that commit fetches it. */
function then(commit: string, path: string): string {
  try {
    git("cat-file", "-e", commit);
  } catch {
    git("fetch", "-q", "--depth", "1", "https://github.com/Dakshhhhh-ops/firebreak", commit);
  }
  return git("show", `${commit}:${path}`).replaceAll("\r\n", "\n");
}
/** Whether two texts of a Rust file differ in nothing but whole lines of comment. A mistake's name has its line number, so no line may move. */
export function onlyComments(before: string, after: string): boolean {
  const code = (t: string) => t.split("\n").map((l) => (/^\s*\/\//.test(l) ? "" : l));
  return code(before).join("\n") === code(after).join("\n");
}
/** The lines of two Cargo.toml that differ, without comments. Only the default build may be another one: every count names its features itself. */
export function manifest(before: string, after: string): { changed: string[]; allowed: boolean } {
  const lines = (t: string) =>
    t
      .split("\n")
      .map((l) => l.replace(/(^|\s)#.*$/, "").trim())
      .filter(Boolean);
  const [a, b] = [lines(before), lines(after)];
  const changed = [
    ...a.filter((l) => !b.includes(l)).map((l) => `- ${l}`),
    ...b.filter((l) => !a.includes(l)).map((l) => `+ ${l}`),
  ];
  // `candidate` was a third build of the lock. It was never deployed, and its code is gone.
  const plain = (all: string[]) =>
    all
      .filter((l) => !/^(default|candidate) = |^\[features\]$/.test(l))
      .map((l) => l.replace(", default-features = false", ""))
      .join("\n");
  return { changed, allowed: plain(a) === plain(b) };
}

/** The first test that failed, from the log that nextest wrote. */
export const firstFailure = (log: string) =>
  log.match(/^\s+(?:FAIL|ABORT|SIG\w+|TIMEOUT) \[[^\]]*\](?: \([^)]*\))? \S+ (\S+)/m)?.[1];

function part(target: string, number: number, dir: string): string[] {
  const { outcomes, cargo_mutants_version } = JSON.parse(readFileSync(join(dir, "outcomes.json"), "utf8"));
  const planted: { name: string; file: string }[] = JSON.parse(readFileSync(join(dir, "mutants.json"), "utf8"));
  const log = (o: any) => readFileSync(join(dir, o.log_path), "utf8");
  const [first, ...rest] = outcomes;
  if (first.scenario !== "Baseline" || first.summary !== "Success")
    throw new Error("the tests fail on the unbroken code");
  const lines = rest.map((o: any): Line => {
    const fate = FATE[o.summary];
    if (!fate) throw new Error(`unknown outcome ${o.summary}`);
    const test = fate === "noticed" ? firstFailure(log(o)) : undefined;
    if (fate === "noticed" && !test) throw new Error(`no failed test in the log of ${o.scenario.Mutant.name}`);
    return { mistake: o.scenario.Mutant.name, fate, test };
  });
  const missing = planted.filter((m) => !lines.some((l: Line) => l.mistake === m.name));
  if (missing.length || lines.length !== planted.length)
    throw new Error(`${missing.length} of ${planted.length} have no result`);
  const head: Head = {
    target,
    part: number,
    parts: runs.find((r) => r.target === target)!.parts,
    planted: planted.length,
    tests: Number(log(first).match(/Summary \[[^\]]*\]\s+(\d+) tests? run: \1 passed/)![1]),
    source: Object.fromEntries([...new Set(planted.map((m) => m.file))].sort().map((f) => [f, sha256(f)])),
    commit: process.env.GITHUB_SHA ?? "local",
    run: Number(process.env.GITHUB_RUN_ID) || undefined,
    tool: `cargo-mutants ${cargo_mutants_version}`,
  };
  return [head, ...lines].map((l) => JSON.stringify(l));
}

/** Stryker's names. Code that no test runs is `missed`, like code whose tests all pass. */
const JS_FATE: Record<string, Fate> = {
  Killed: "noticed",
  Survived: "missed",
  NoCoverage: "missed",
  Timeout: "hung",
  CompileError: "did not compile",
  RuntimeError: "did not compile",
};
function js(name: string, report: string): string[] {
  const { files, testFiles = {}, framework } = JSON.parse(readFileSync(report, "utf8"));
  const names = new Map<string, string>(
    Object.values<any>(testFiles).flatMap((f) => f.tests.map((t: any) => [t.id, t.name])),
  );
  const lines = Object.entries<any>(files).flatMap(([file, { mutants }]) =>
    mutants.map((m: any): Line => {
      const { line, column } = m.location.start,
        fate = JS_FATE[m.status];
      if (!fate) throw new Error(`unknown outcome ${m.status}: ${m.statusReason}`);
      const instead = m.replacement.replace(/\s+/g, " ").slice(0, 120);
      const end = `${m.location.end.line}:${m.location.end.column}`;
      return {
        mistake: `packages/${name}/${file}:${line}:${column}-${end}: ${m.mutatorName}: ${instead}`,
        fate,
        test: fate === "noticed" ? names.get(m.killedBy?.[0]) : undefined,
      };
    }),
  );
  const head: Head = {
    target: `js-${name}`,
    part: 0,
    parts: 1,
    planted: lines.length,
    tests: names.size,
    source: Object.fromEntries(
      Object.keys(files)
        .sort()
        .map((f) => [`packages/${name}/${f}`, sha256(`packages/${name}/${f}`)]),
    ),
    commit: process.env.GITHUB_SHA ?? "local",
    tool: `Stryker ${framework?.version ?? "10.3.0"}`,
  };
  return [head, ...lines].map((l) => JSON.stringify(l));
}

// ---- adding up

const folder = join(root, "eval/planted-bugs");
/** Why a mistake that no test noticed changes nothing. */
interface Reason {
  target: string;
  mistake: string;
  reason: string;
}

/** The lines of a Rust file that a build with these features leaves out, from `#[cfg(feature = "x")]` and `#[cfg(not(feature = "x"))]`. */
export function leftOut(source: string, features: string[]): Set<number> {
  // Only brackets, commas and semicolons count, so texts and comments go first. Line ends stay.
  const code = source.replace(/\/\/[^\n]*|\/\*[^]*?\*\/|"(?:\\[^]|[^"\\])*"|'(?:\\.|[^'\\\n])'/g, (t) =>
    t.replace(/[^\n]/g, " "),
  );
  const out = new Set<number>(),
    line = (at: number) => source.slice(0, at).split("\n").length;
  for (const m of source.matchAll(/#\[cfg\((not\()?feature = "([\w-]+)"\)?\)\]/g)) {
    if (code[m.index] !== "#" || features.includes(m[2]) === !m[1]) continue;
    let at = m.index + m[0].length,
      depth = 0;
    // A comma ends a list element, never an item or a statement: `fn f() -> Result<(), Why>` has one outside any bracket.
    const item =
      /^\s*(?:#\[[^\]]*\]\s*)*(?:pub(?:\([^)]*\))?\s+)?(?:fn|struct|enum|impl|mod|trait|const|static|use|type|let)\b/.test(
        code.slice(at),
      );
    for (; at < code.length; at++) {
      if ("([{".includes(code[at])) depth++;
      if (")]}".includes(code[at])) depth--;
      // The end of what the attribute stands on: a line of code, a block, or the last thing in a list.
      if (
        depth < 0 ||
        (depth === 0 &&
          (code[at] === ";" ||
            (code[at] === "," && !item) ||
            (code[at] === "}" && !/^\s*(else|\.|\?|;|\))/.test(code.slice(at + 1)))))
      )
        break;
    }
    for (let l = line(m.index); l <= line(at); l++) out.add(l);
  }
  return out;
}
/** Whether a build has the code that a mistake was planted in. */
function built(target: string, mistake: string): boolean {
  const run = runs.find((r) => r.target === target),
    [, file, at] = mistake.match(/^(.*?):(\d+):/)!;
  if (!run || !file.endsWith(".rs")) return true;
  const features = run.features ? run.features.split(",") : [],
    text = (f: string) => readFileSync(join(root, f), "utf8").replaceAll("\r\n", "\n");
  if (leftOut(text(file), features).has(Number(at))) return false;
  const parent = join(dirname(file), "lib.rs"),
    mod = file.match(/(\w+)\.rs$/)![1];
  if (mod === "lib" || !existsSync(join(root, parent))) return true;
  const lib = text(parent),
    i = lib.split("\n").findIndex((l) => new RegExp(`^(pub )?mod ${mod};`).test(l));
  return !leftOut(lib, features).has(i + 1);
}
interface Row {
  planted: number;
  noticed: number;
  hung: number;
  same: number;
  not_in_this_build: number;
  did_not_compile: number;
  missed: number;
}

/** `proofs`: the same mistakes once more, against far more random questions. Those too must have been missed. */
export function addUp(texts: string[], reasons: Reason[], proofs: string[] = []) {
  const wrong: string[] = [],
    used = new Set<Reason>();
  const targets: Record<
    string,
    Row & {
      tests: number;
      source: Head["source"];
      commits: string[];
      runs: Record<string, string>;
      tool: string;
      explained: { mistake: string; reason: string }[];
      nobody_noticed: string[];
    }
  > = {};
  const parse = (t: string) =>
    t
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l)) as [Head, ...Line[]];
  const parts = texts.map(parse),
    proven = proofs.map(parse);
  for (const name of [...new Set(parts.map(([h]) => h.target))].sort()) {
    const own = parts.filter(([h]) => h.target === name),
      [first] = own[0];
    const numbers = own
      .map(([h]) => h.part)
      .sort((a, b) => a - b)
      .join();
    if (numbers !== Array.from({ length: first.parts }, (_, i) => i).join())
      wrong.push(`${name}: parts ${numbers} of ${first.parts}`);
    const row: Row = { planted: 0, noticed: 0, hung: 0, same: 0, not_in_this_build: 0, did_not_compile: 0, missed: 0 };
    const explained: { mistake: string; reason: string }[] = [],
      nobody: string[] = [],
      seen = new Set<string>(),
      source: Head["source"] = {};
    for (const [head, ...lines] of own) {
      if (lines.length !== head.planted)
        wrong.push(`${name} ${head.part}: ${lines.length} results for ${head.planted} mistakes`);
      if (Object.entries(head.source).some(([f, hash]) => (source[f] ??= hash) !== hash))
        wrong.push(`${name}: the parts were run on different code`);
      for (const l of lines) {
        if (seen.has(l.mistake)) wrong.push(`${name}: twice: ${l.mistake}`);
        seen.add(l.mistake);
        row.planted++;
        if (l.fate === "missed") {
          const why = reasons.find((r) => r.target === name && r.mistake === l.mistake);
          // Without its proof a "same" is a miss like any other.
          const proof = proven.find(
            ([h, ...all]) =>
              h.target === `same-${name}` && all.some((x) => x.mistake === l.mistake && x.fate === "missed"),
          );
          if (why && !proof) {
            used.add(why);
            wrong.push(`${name}: no proof that this changes nothing, so it counts as missed: ${l.mistake}`);
          }
          if (!built(name, l.mistake)) {
            row.not_in_this_build++;
            // Some other build has to have it, or nobody would ever count it.
            if (
              !parts.some(
                ([h, ...all]) =>
                  h.target !== name && all.some((x) => x.mistake === l.mistake && built(h.target, x.mistake)),
              )
            )
              wrong.push(`${name}: in no build that was counted: ${l.mistake}`);
          } else if (why && proof) {
            used.add(why);
            row.same++;
            explained.push({ mistake: l.mistake, reason: why.reason });
            // All parts of this count together, not only those that were read before this one.
            const counted = Object.assign({}, ...own.map(([h]) => h.source));
            if (Object.entries(proof[0].source).some(([f, hash]) => counted[f] !== hash))
              wrong.push(`${name}: the proof is about other code: ${l.mistake}`);
          } else {
            row.missed++;
            nobody.push(l.mistake);
          }
        } else row[l.fate.replaceAll(" ", "_") as "noticed"]++;
      }
    }
    targets[name] = {
      ...row,
      tests: first.tests,
      source,
      commits: [...new Set(own.map(([h]) => h.commit))].sort(),
      runs: Object.fromEntries(own.map(([h]) => [h.run ?? "local", h.commit])),
      tool: first.tool,
      explained,
      nobody_noticed: nobody,
    };
  }
  for (const r of reasons) if (!used.has(r)) wrong.push(`a reason for nothing: ${r.target} ${r.mistake}`);
  return { targets, wrong };
}

/**
 * Whether the code that a count is about is still as it was at the run's commit. The files the mistakes were planted in must hash
 * as counted, and no other file under the crate's src/ may differ but in comments. Tests (src/test, src/test.rs) may change:
 * the check asks only that each test that noticed a mistake is still there.
 */
export function unchanged(
  name: string,
  source: Head["source"],
  commit: string,
  pack?: string,
  read: (path: string) => string = now,
) {
  const wrong: string[] = [],
    said: string[] = [];
  const others = pack
    ? git(
        "diff",
        "--name-only",
        commit,
        "--",
        `contracts/${pack}/src`,
        `:(exclude)contracts/${pack}/src/test`,
        `:(exclude)contracts/${pack}/src/test.rs`,
      )
        .split("\n")
        .filter(Boolean)
    : [];
  for (const file of [...new Set([...Object.keys(source), ...others])].sort()) {
    const hash = source[file],
      after = existsSync(join(root, file)) ? read(file) : undefined;
    if (hash && after !== undefined && hashOf(after) === hash) continue;
    const before = then(commit, file);
    if (hash && hashOf(before) !== hash) wrong.push(`${name}: ${file} at ${commit} is not what was counted`);
    else if (after !== undefined && file.endsWith(".rs") && onlyComments(before, after))
      said.push(`${file}: only comments`);
    else wrong.push(`${name}: ${file} has changed since ${commit}`);
  }
  if (pack) {
    const toml = `contracts/${pack}/Cargo.toml`,
      { changed, allowed } = manifest(then(commit, toml), read(toml));
    if (!allowed) wrong.push(`${name}: ${toml} has changed since ${commit}: ${changed.join(" ")}`);
    else if (changed.length) said.push(`${toml}: only which build is the default: ${changed.join(" ")}`);
  }
  return { wrong, said };
}

const NAMES: Record<string, string> = {
  "door-worst-price": "The current lock",
  door: "The earlier lock (version 2, without the worst-price rule)",
  switch: "The switch",
  core: "The rule and its math",
  policy: "The policy engine",
  guardian: "The guardian",
  "js-sdk": "`packages/sdk`",
  "js-adapter": "`packages/adapter`",
  "js-web": "`packages/web/src/lib`, the files that decide",
};
/** Where the mistakes are that a build leaves out. */
const LEFT_OUT: Record<string, string> = { door: "v3-only code" };
function tables(targets: ReturnType<typeof addUp>["targets"]): string {
  const table = (names: string[]) => {
    const rows = names.filter((n) => targets[n]).map((n) => [NAMES[n], targets[n]] as const);
    if (!rows.length) return "";
    const cells = (r: Row & { runs?: Record<string, string> }, name?: string) => {
      const counts = [r.planted, r.did_not_compile, r.noticed, r.hung, r.missed, r.same, r.not_in_this_build].map((n) =>
        n.toLocaleString("en-US"),
      );
      // Everything that was compiled counts, also what no test can notice. Rounded down.
      const compiled = r.planted - r.did_not_compile - r.not_in_this_build;
      const away =
        name && r.not_in_this_build
          ? `; ${r.noticed} of the ${r.planted - r.did_not_compile} planted that compile, the ${r.not_in_this_build} others sit in ${(name && LEFT_OUT[name]) ?? "code"} this build doesn't compile`
          : "";
      const run = r.runs
        ? Object.entries(r.runs)
            .map(
              ([id, commit]) =>
                `${id === "local" ? id : `[${id}](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/${id})`} at \`${commit.slice(0, 8)}\``,
            )
            .join(", ")
        : "the runs above";
      return [
        ...counts,
        `**${r.noticed} of ${compiled}** (${(Math.floor((r.noticed / compiled) * 1000) / 10).toFixed(1)}%)${away}`,
        run,
      ].join(" | ");
    };
    const total = rows.reduce(
      (sum, [, r]) =>
        Object.fromEntries(Object.keys(sum).map((k) => [k, sum[k as keyof Row] + r[k as keyof Row]])) as unknown as Row,
      { planted: 0, noticed: 0, hung: 0, same: 0, not_in_this_build: 0, did_not_compile: 0, missed: 0 },
    );
    return `| | Generated | Did not compile | Noticed | Hung | Missed | Same | Not in this build | Score | Run, at commit |\n|---|---|---|---|---|---|---|---|---|---|\n${rows
      .map(([title, r], i) => `| ${title} | ${cells(r, names.filter((n) => targets[n])[i])} |\n`)
      .join(
        "",
      )}| ${names.includes("door") && names.includes("door-worst-price") ? "All rows added up, so the code that the current and the earlier lock share twice" : "All of these"} | ${cells(total)} |\n`;
  };
  const same = Object.entries(targets).flatMap(([name, t]) =>
    t.explained.map((x) => {
      const proof = `same-${name}`,
        cases = runs.find((r) => r.target === proof)?.cases;
      return `- \`${x.mistake}\`: ${x.reason} Proof: [${proof}](raw/${proof}-0.jsonl), where all tests passed with the change in${cases ? `, with ${cases.toLocaleString("en-US")} random cases in every random test that sets no number of its own` : ""}.\n`;
    }),
  );
  const note =
    "Each row is one run, on the code of the commit next to it, and rows from different runs are added up. `node scripts/planted-bugs/count.ts check` fails, and `table` writes nothing, if that code has changed since in more than comments: the files the mistakes were planted in and every other file in the crate's `src/`, but not its tests.\n";
  return `${table(["door-worst-price", "door", "switch", "core", "policy", "guardian"])}\n${note}\n${table(["js-sdk", "js-adapter", "js-web"])}${same.length ? `\nThe changes counted as "same", with the reason and the proof:\n\n${same.join("")}` : ""}`;
}

// ---- one run, and the gate

/** Mistakes that every test is known to let pass, one a line: `<target> <mistake> # <reason>`. */
export const known = (text: string) =>
  new Set(
    text
      .split("\n")
      .filter((l) => l.trim() && !l.startsWith("#"))
      .map((l) => l.replace(/ # .*$/, "").trim()),
  );
/** A missed mistake fails the gate if this build has its code and the list doesn't name it. A `same-` run is meant to miss: that is its proof. */
export const survivors = (text: string, list: Set<string>) => {
  const [head, ...lines] = text
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l)) as [Head, ...Line[]];
  if (head.target.startsWith("same-")) return [];
  return lines
    .filter((l) => l.fate === "missed" && built(head.target, l.mistake) && !list.has(`${head.target} ${l.mistake}`))
    .map((l) => `${head.target} ${l.mistake}`);
};
/** Every part.jsonl of a downloaded run, by part name. */
function downloaded(dir: string): [string, Head, Line[]][] {
  return (readdirSync(dir, { recursive: true }) as string[])
    .filter((f) => /(^|[\\/])part\.jsonl$/.test(f))
    .map((f) => {
      const [head, ...lines] = readFileSync(join(dir, f), "utf8")
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l)) as [Head, ...Line[]];
      return [`${head.target}-${head.part}`, head, lines] as [string, Head, Line[]];
    })
    .sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true }));
}
/** `file:line`, the function and the change, from a cargo-mutants name. */
export function split(mistake: string): [string, string, string] {
  const [, file, line, change] = mistake.match(/^(.*?):(\d+):\d+: (.*)$/) ?? [, mistake, "?", ""];
  const fn = change.match(/ in (\w+)$/)?.[1] ?? change.match(/^replace (\w+) -> /)?.[1] ?? "-";
  return [`${file}:${line}`, fn, change.replace(/ in \w+$/, "")];
}

if (import.meta.main) {
  const [command, ...args] = process.argv.slice(2);
  if (command === "parts") {
    // A part whose result is saved already, for the code as it is now, isn't done twice.
    const done = (name: string) => {
      const path = join(folder, "raw", `${name}.jsonl`);
      if (!existsSync(path)) return false;
      const { source, parts, commit }: Head = JSON.parse(readFileSync(path, "utf8").split("\n")[0]);
      // The same rule as the check: other comments are no reason to count again.
      const same = ([f, hash]: [string, string]) =>
        sha256(f) === hash ||
        (f.endsWith(".rs") && hashOf(then(commit, f)) === hash && onlyComments(then(commit, f), now(f)));
      return (
        parts ===
          runs.find((r) => name.startsWith(`${r.target}-`) && /^\d+$/.test(name.slice(r.target.length + 1)))!.parts &&
        Object.entries(source).every(same)
      );
    };
    const parts = runs
      .flatMap((r) =>
        Array.from({ length: r.parts }, (_, i) => ({
          ...r,
          part: i,
          args: [
            `-p ${r.package}`,
            r.features === "" ? "--no-default-features" : r.features && `--features ${r.features}`,
            r.only && `--re '${r.only}'`,
          ]
            .filter(Boolean)
            .join(" "),
        })),
      )
      .filter((p) => !done(`${p.target}-${p.part}`));
    console.log(JSON.stringify(parts));
  } else if (command === "part") {
    console.log(part(args[0], Number(args[1]), args[2]).join("\n"));
  } else if (command === "js") {
    console.log(js(args[0], args[1]).join("\n"));
  } else if (command === "table" || command === "check") {
    const raw = join(folder, "raw"),
      read = (name: string) => readFileSync(join(folder, name), "utf8").replaceAll("\r\n", "\n");
    const all = readdirSync(raw).sort(),
      texts = (same: boolean) => all.filter((f) => f.startsWith("same-") === same).map((f) => read(`raw/${f}`));
    const { targets, wrong } = addUp(texts(false), JSON.parse(read("same.json")), texts(true));
    // The results are about the code as it is now, or they count for nothing.
    for (const [name, { source, commits }] of Object.entries(targets)) {
      const pack = runs.find((r) => r.target === name)?.package;
      for (const commit of commits) {
        const { wrong: w, said } = unchanged(name, source, commit, pack);
        wrong.push(...w);
        console.log(
          `${name}: counted at ${commit}, checked at ${git("rev-parse", "HEAD").trim()}. Changed since: ${said.join("; ") || "nothing in this code"}`,
        );
      }
    }
    // Every test that noticed a mistake still has to be there.
    const testsNow = new Map<string, string>();
    for (const l of texts(false).flatMap((t) => {
      const [h, ...rest] = t
        .trim()
        .split("\n")
        .map((x) => JSON.parse(x));
      return rest.map((x) => ({ target: h.target, ...x }));
    })) {
      const pack = runs.find((r) => r.target === l.target)?.package;
      if (!pack || !l.test) continue;
      if (!testsNow.has(pack))
        testsNow.set(
          pack,
          readdirSync(join(root, "contracts", pack), { recursive: true })
            .map(String)
            .filter((f) => f.endsWith(".rs"))
            .map((f) => now(`contracts/${pack}/${f}`))
            .join("\n"),
        );
      if (!testsNow.get(pack)!.includes(`fn ${l.test.split("::").at(-1)}(`))
        wrong.push(`${l.target}: the test is gone that noticed ${l.mistake}: ${l.test}`);
    }
    const results = `${JSON.stringify(targets, null, 1)}\n`;
    const readme = read("README.md").replace(
      /(<!-- table:start -->\n)[^]*?(<!-- table:end -->)/,
      (_, a, b) => a + tables(targets) + b,
    );
    if (command === "table" && wrong.length)
      console.error("Nothing written: the table would be about other code than what was counted.");
    else if (command === "table") {
      writeFileSync(join(folder, "results.json"), results);
      writeFileSync(join(folder, "README.md"), readme);
    } else {
      if (read("results.json") !== results) wrong.push("results.json says something else than the raw results");
      if (read("README.md") !== readme) wrong.push("the tables in the README say something else than the raw results");
    }
    console.log(tables(targets));
    for (const w of wrong) console.error(`WRONG: ${w}`);
    if (wrong.length) process.exit(1);
  } else if (command === "gate") {
    const list = known(readFileSync(join(folder, "known-survivors.txt"), "utf8").replaceAll("\r\n", "\n"));
    const bad = survivors(readFileSync(args[0], "utf8"), list);
    for (const b of bad) console.error(`NEW SURVIVOR: ${b}`);
    if (bad.length) {
      console.error("Kill it with a test, or name it with its reason in eval/planted-bugs/known-survivors.txt.");
      process.exit(1);
    }
    console.log("no new survivors");
  } else if (command === "run") {
    const keys = ["noticed", "missed", "did not compile", "hung"] as const,
      total = Object.fromEntries(keys.map((k) => [k, 0]));
    console.log(`part | planted | ${keys.join(" | ")} | missed, not in this build`);
    let out = 0;
    const per = new Map<string, number[]>(); // per build: planted, the four fates, missed not in this build
    for (const [name, head, lines] of downloaded(args[0])) {
      const n = Object.fromEntries(keys.map((k) => [k, lines.filter((l) => l.fate === k).length]));
      const away = lines.filter((l) => l.fate === "missed" && !built(head.target, l.mistake)).length;
      keys.forEach((k) => (total[k] += n[k]));
      out += away;
      const row = [head.planted, ...keys.map((k) => n[k]), away],
        sum = per.get(head.target) ?? row.map(() => 0);
      per.set(
        head.target,
        sum.map((v, i) => v + row[i]),
      );
      console.log(`${name} | ${head.planted} | ${keys.map((k) => n[k]).join(" | ")} | ${away}`);
    }
    for (const [target, sum] of per) console.log(`build ${target} | ${sum.join(" | ")}`);
    console.log(`all | ${keys.reduce((a, k) => a + total[k], 0)} | ${keys.map((k) => total[k]).join(" | ")} | ${out}`);
  } else if (command === "missed") {
    for (const [, head, lines] of downloaded(args[0]))
      for (const l of lines.filter((x) => x.fate === "missed")) {
        const why = head.target.startsWith("same-")
          ? "proof run, meant to miss"
          : built(head.target, l.mistake)
            ? "in this build"
            : "not in this build";
        console.log([head.target, ...split(l.mistake), why].join("\t"));
      }
  } else {
    throw new Error("table, check, parts, part, js, gate, run or missed");
  }
}
