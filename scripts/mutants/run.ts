// Mutation test: breaks the contracts on purpose, one change at a time, and records whether a test notices.
//   node scripts/mutants/run.ts                      every mutant without a valid result, then scripts/mutants/README.md
//   node scripts/mutants/run.ts core P04             only these suites or ids, also if they have a result
//   node scripts/mutants/run.ts --share 2/4          the second quarter of them, for work on several machines
//   node scripts/mutants/run.ts --baseline           only the unbroken code and the controls
//   node scripts/mutants/run.ts --check              only checks that every mutant still applies
//   node scripts/mutants/run.ts --table              only rewrites scripts/mutants/README.md
//   node scripts/mutants/run.ts --clean              deletes the build cache
//   node scripts/mutants/run.ts --patch <file> C06   with a test patch on top; writes no results
//
// Each mutant meets the native tests of its own crate, then those of the crates built on it, then the same tests on
// the built WASMs, until one fails. Every result is added to results.jsonl at once, so a stopped run goes on where it
// was. The repo's contracts are only read: the work happens in MUTANTS_DIR (default: target/mutants), with a build
// cache of its own that no other checkout writes to. MUTANT_JOBS (default 2) mutants are tested at a time, but only
// one build runs. Stops when the disk has less than MIN_FREE_MB (default 700) left. The WASMs need stellar-cli.
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statfsSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { availableParallelism } from "node:os";
import { basename, join, resolve } from "node:path";
import { MUTANTS, type Mutant } from "./list.ts";

type Suite = Mutant["suite"];
type Verdict = {
  /** `invalid`: it doesn't compile, which proves nothing about the tests. */
  outcome: "caught" | "survived" | "invalid" | "timed out";
  /** The first test that failed, as `suite: test`. */
  by?: string;
  /** The built WASMs are byte for byte those of the unbroken code, so the change can't have an effect. */
  identical?: boolean;
};
type Result = Verdict & {
  id: string;
  /** When it finished, in UTC, and the commit the repo was on. A plus means: with changes not committed yet. */
  at: string;
  commit: string;
  seconds: number;
  /** What it was put to, in order. */
  against: string[];
  /** Hash of the code its suite builds on and of this mutant's change. A result counts only while it is the same. */
  code: string;
  /** Hash of that code's tests. A survivor is tested again when they change. */
  tests: string;
};

const ROOT = resolve(import.meta.dirname, "../..");
const DIR = resolve(process.env.MUTANTS_DIR ?? join(ROOT, "target", "mutants"));
const [MARKER, COPY, BIN, TARGET] = [".firebreak-mutants", "src", "bin", "target"].map((f) => join(DIR, f));
const MIN_FREE_MB = Number(process.env.MIN_FREE_MB ?? 700);
const JOBS = Number(process.env.MUTANT_JOBS ?? 2);
const RESULTS = join(import.meta.dirname, "results.jsonl");
const TABLE = join(ROOT, "scripts/mutants/README.md");
const TEST_LIMIT_MS = 20 * 60_000;
const HANGS = "(no answer within the time limit)";
/** A change can also be caught by the suites of the contracts built on top. */
const SUITES: Record<Suite, Suite[]> = {
  core: ["core", "guardian", "policy"],
  guardian: ["guardian", "policy"],
  policy: ["policy"],
  door: ["door"],
  switch: ["switch"],
};
/** The mistakes go into the earlier lock. worst-price.ts puts the same ones into the current one. */
const FIRST_LOCK: Partial<Record<Suite, string[]>> = { door: ["--no-default-features"] };
/** The crates whose code a suite's results depend on. A contract added next to them changes nothing. */
const BRAKE = ["core", "guardian", "policy"];
const CRATES: Record<Suite, string[]> = {
  core: BRAKE,
  guardian: BRAKE,
  policy: BRAKE,
  door: ["core", "door", "policy"],
  switch: [...BRAKE, "door", "switch"],
};
/** The contracts to build for the tests on WASM, and the suites to run on them. */
const ON_WASM = { wasm: ["guardian", "policy"], "door wasm": ["door"], "switch wasm": ["switch"] } satisfies Record<
  string,
  Suite[]
>;
type OnWasm = keyof typeof ON_WASM;
/** Must be caught before any result counts, as proof that a broken build is what runs. */
const CONTROL: Record<Suite, string> = { core: "C19", guardian: "G01", policy: "P01", door: "D01", switch: "S01" };
const ENV: NodeJS.ProcessEnv = {
  ...process.env,
  CARGO_TARGET_DIR: TARGET,
  CARGO_INCREMENTAL: "0",
  CARGO_BUILD_JOBS: process.env.CARGO_BUILD_JOBS ?? String(Math.ceil(availableParallelism() / 2)),
  RUST_TEST_THREADS: String(Math.ceil(availableParallelism() / JOBS)),
  // The same random cases every time, and no saved failures that would help the next mutant's run.
  PROPTEST_RNG_SEED: "1",
  PROPTEST_DISABLE_FAILURE_PERSISTENCE: "true",
};
delete ENV.FIREBREAK_WASM_DIR;
/** Optimises the dependencies only, so the tests run faster. Our own code keeps the checks of a debug build. */
const FAST_DEPS = ["--config", 'profile.dev.package."*".opt-level=2'];

const text = (file: string) => readFileSync(file, "utf8").replaceAll("\r\n", "\n");
const hash = (s: string | Buffer) => createHash("sha256").update(s).digest("hex").slice(0, 12);
const since = (start: number) => Math.round((Date.now() - start) / 1000);

function mutate(source: string, m: Mutant): string {
  const found = source.split(m.from).length - 1;
  if (found !== 1) throw new Error(`${m.id}: the original text occurs ${found} times in ${m.file}, not once`);
  if (m.from === m.to) throw new Error(`${m.id} changes nothing`);
  return source.replace(m.from, () => m.to);
}

// ---- results

const rust = (readdirSync(join(ROOT, "contracts"), { recursive: true }) as string[])
  .map((f) => f.replaceAll("\\", "/"))
  .filter((f) => f.endsWith(".rs"))
  .sort();
const isTest = (f: string) =>
  f.startsWith("fixtures/") || f.endsWith("/test.rs") || f.includes("/test/") || f.includes("/tests/");
const partOf = (suite: Suite, f: string) =>
  f.startsWith("fixtures/") || CRATES[suite].some((c) => f.startsWith(`firebreak-${c}/`));
const hashOf = (files: string[]) => hash(files.map((f) => `${f}\n${text(join(ROOT, "contracts", f))}`).join("\n"));
const hashes = (test: boolean) =>
  Object.fromEntries(
    (Object.keys(SUITES) as Suite[]).map((s) => [s, hashOf(rust.filter((f) => isTest(f) === test && partOf(s, f)))]),
  ) as Record<Suite, string>;
const [CODE, TESTS] = [hashes(false), hashes(true)];
const git = (...args: string[]) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();
const COMMIT = git("rev-parse", "--short", "HEAD") + (git("status", "--porcelain", "contracts") && "+");
const codeOf = (m: Mutant) => hash(CODE[m.suite] + m.file + m.from + m.to);

/** The newest result of each mutant that still holds for the current code. */
function loadResults(): Map<string, Result> {
  const lines = existsSync(RESULTS) ? readFileSync(RESULTS, "utf8").split("\n") : [];
  const valid = new Map<string, Result>();
  for (const line of lines) {
    let r: Result;
    try {
      r = JSON.parse(line);
    } catch {
      continue;
    } // empty, or cut off by a stop
    const m = MUTANTS.find((m) => m.id === r.id);
    if (m && r.code === codeOf(m) && (r.outcome !== "survived" || r.tests === TESTS[m.suite])) valid.set(r.id, r);
  }
  return valid;
}

// ---- the working folder

function prepare() {
  if (existsSync(DIR) && readdirSync(DIR).length && !existsSync(MARKER)) {
    throw new Error(`${DIR} was not made by this script, so it is left alone`);
  }
  mkdirSync(DIR, { recursive: true });
  writeFileSync(MARKER, "");
  remove(COPY);
  remove(BIN);
  // The sources Cargo needs to load the workspace, and nothing else.
  for (const f of [
    "Cargo.toml",
    "Cargo.lock",
    "rust-toolchain.toml",
    "contracts",
    "experiments",
    "vendor",
    "deployments/wasm",
  ]) {
    cpSync(join(ROOT, f), join(COPY, f), { recursive: true, filter: (p) => basename(p) !== "test_snapshots" });
  }
  for (const c of readdirSync(join(ROOT, "crates"))) {
    for (const f of ["Cargo.toml", "src"])
      cpSync(join(ROOT, "crates", c, f), join(COPY, "crates", c, f), { recursive: true });
  }
  // Windows copies keep the old time stamps, and cargo would then reuse the last run's broken build.
  const now = new Date();
  for (const f of readdirSync(COPY, { recursive: true }) as string[]) utimesSync(join(COPY, f), now, now);
}

function remove(path: string) {
  rmSync(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}

function checkDisk() {
  const s = statfsSync(DIR);
  const free = Math.floor((s.bavail * s.bsize) / 1e6);
  if (free < MIN_FREE_MB) throw new Error(`only ${free} MB of disk left, stopped`);
}

// ---- building

const children = new Set<ChildProcess>();
let stopped = false;

function start(program: string, args: string[], cwd: string, env = ENV): ChildProcess {
  if (stopped) throw new Error("stopped");
  const p = spawn(program, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
  children.add(p);
  p.on("close", () => children.delete(p));
  p.stdout!.setEncoding("utf8");
  p.stderr!.setEncoding("utf8");
  return p;
}

function finish(p: ChildProcess): Promise<{ ok: boolean; out: string; err: string }> {
  return new Promise((done, fail) => {
    let [out, err] = ["", ""];
    p.stdout!.on("data", (s) => {
      out += s;
    });
    p.stderr!.on("data", (s) => {
      err += s;
    });
    p.on("error", fail).on("close", (code) => done({ ok: code === 0, out, err }));
  });
}

let lastBuild: Promise<unknown> = Promise.resolve();
/** One build at a time. The copy holds a broken file only inside `work`. */
function building<T>(m: Mutant | null, work: (edit: (file: string, more: string) => void) => Promise<T>): Promise<T> {
  const turn = lastBuild.then(async () => {
    checkDisk();
    const good = new Map<string, string>();
    const change = (file: string, to: (s: string) => string) => {
      const path = join(COPY, file);
      const now = text(path);
      if (!good.has(path)) good.set(path, now);
      writeFileSync(path, to(now));
    };
    try {
      if (m) change(m.file, (s) => mutate(s, m));
      return await work((file, more) => change(file, (s) => s + more));
    } finally {
      for (const [path, s] of good) writeFileSync(path, s);
    }
  });
  lastBuild = turn.catch(() => {});
  return turn;
}

/** An error in the code itself. Anything else (no cargo, no disk, a linker failure) says nothing about the mutant. */
function assertCodeError(ok: boolean, what: string, log: string) {
  if (!ok) throw new Error(`${what} failed:\n${log.slice(-4_000)}`);
}

/**
 * Builds the suite's test programs and returns copies of them, or null if the code doesn't compile.
 * Every build carries a new stamp: a constant in the broken crate, and a test in the suite's crate that names it.
 * So a program that lists the stamp's test was built just now, against the broken crate.
 */
function buildTests(suite: Suite, m: Mutant | null, dir: string): Promise<string[] | null> {
  return building(m, async (append) => {
    const broken = m?.suite ?? suite;
    const stamp = `build_${randomBytes(6).toString("hex")}`;
    const path = suite === broken ? "crate" : `firebreak_${broken}`;
    append(
      `contracts/firebreak-${broken}/src/lib.rs`,
      `\n#[allow(non_upper_case_globals)]\npub const ${stamp}: () = ();\n`,
    );
    append(
      `contracts/firebreak-${suite}/src/lib.rs`,
      `\n#[cfg(test)]\nmod stamp {\n    #[test]\n    fn ${stamp}() {\n        ${path}::${stamp}\n    }\n}\n`,
    );
    const args = [
      "test",
      ...FAST_DEPS,
      "--locked",
      "--no-run",
      "--message-format=json",
      "-p",
      `firebreak-${suite}`,
      ...(FIRST_LOCK[suite] ?? []),
    ];
    const r = await finish(start("cargo", args, COPY));
    const messages = r.out
      .split("\n")
      .filter((l) => l.startsWith("{"))
      .map((l) => JSON.parse(l));
    if (!r.ok) {
      const errors: string[] = messages.filter((x) => x.message?.level === "error").map((x) => x.message.rendered);
      assertCodeError(
        errors.some((e) => /-->.*\.rs:/.test(e)),
        `cargo test for ${suite}`,
        errors.join("") + r.err,
      );
      console.log(errors[0]);
      return null;
    }
    mkdirSync(dir, { recursive: true });
    const built: string[] = messages.filter((x) => x.profile?.test && x.executable).map((x) => x.executable);
    const programs = built.map((f) => join(dir, basename(f)));
    built.forEach((f, i) => cpSync(f, programs[i]));
    const stamped = programs.filter((f) => execFileSync(f, ["--list"], { encoding: "utf8" }).includes(stamp));
    if (stamped.length !== 1)
      throw new Error(`${suite}: expected one test program from this build, found ${stamped.length}`);
    return programs;
  });
}

/** Builds these contracts' WASMs into `dir`. False if the code doesn't compile. */
function buildWasms(m: Mutant | null, dir: string, contracts: Suite[]): Promise<boolean> {
  return building(m, async () => {
    // Without the old output cargo has to build ours again, so a WASM equal to the unbroken one is no left-over.
    const old = join(TARGET, "wasm32v1-none");
    const files = existsSync(old) ? (readdirSync(old, { recursive: true }) as string[]) : [];
    files.filter((f) => /^(lib)?firebreak/.test(basename(f))).forEach((f) => remove(join(old, f)));
    mkdirSync(dir, { recursive: true });
    // For what is not under test here, the deployed WASM will do.
    for (const f of ["thin_market_oracle", "firebreak_policy", "firebreak_door"])
      cpSync(join(ROOT, `deployments/wasm/${f}.wasm`), join(dir, `${f}.wasm`));
    for (const c of contracts) {
      const r = await finish(
        start(
          "stellar",
          ["contract", "build", "--locked", "--package", `firebreak-${c}`, ...(FIRST_LOCK[c] ?? []), "--out-dir", dir],
          COPY,
        ),
      );
      if (r.ok) continue;
      assertCodeError(/-->.*\.rs:/.test(r.err), `stellar contract build for ${c}`, r.err);
      return false;
    }
    return true;
  });
}

// ---- testing

/** Runs a suite's programs and stops at the first failure. Returns that test's name, or null if all pass. */
async function firstFailure(programs: string[], suite: Suite, wasms?: string): Promise<string | null> {
  for (const program of programs) {
    const p = start(
      program,
      [],
      join(COPY, `contracts/firebreak-${suite}`),
      wasms ? { ...ENV, FIREBREAK_WASM_DIR: wasms } : ENV,
    );
    let out = "";
    let failed: string | undefined;
    const timer = setTimeout(() => {
      failed ??= HANGS;
      p.kill();
    }, TEST_LIMIT_MS);
    p.stdout!.on("data", (chunk) => {
      out += chunk;
      const hit = /^test (?:test::)?(\S+).* \.\.\. FAILED$/m.exec(out);
      if (hit && !failed) {
        failed = hit[1];
        p.kill();
      }
    });
    const { ok } = await finish(p);
    clearTimeout(timer);
    if (stopped) throw new Error("stopped");
    if (failed || !ok) return failed ?? "(the test program crashes)";
  }
  return null;
}

let runs = 0;
const unbrokenWasms = new Map<OnWasm, string>();
const wasmHashes = (dir: string, contracts: Suite[]) =>
  contracts.map((c) => hash(readFileSync(join(dir, `firebreak_${c}.wasm`)))).join();

/** Puts a mutant, or the unbroken code, to these suites: natively, on the WASMs, or natively first and then on the WASMs. */
async function put(
  m: Mutant | null,
  suites: Suite[],
  how: "native" | "wasm" | "both",
  trusted: boolean,
): Promise<Verdict & { against: string[] }> {
  const dir = join(BIN, `${m?.id ?? "unbroken"}-${++runs}`);
  const against: string[] = [];
  try {
    const programs = new Map<Suite, string[]>();
    for (const suite of suites) {
      const built = await buildTests(suite, m, dir);
      if (!built) return { outcome: "invalid", against };
      programs.set(suite, built);
      if (how === "wasm") continue;
      if (trusted) await proven(suite);
      against.push(suite);
      const by = await firstFailure(built, suite);
      if (by) return { outcome: by === HANGS ? "timed out" : "caught", by: `${suite}: ${by}`, against };
    }
    if (how === "native") return { outcome: "survived", against };
    const on = (Object.keys(ON_WASM) as OnWasm[]).find((w) => (ON_WASM[w] as Suite[]).includes(suites.at(-1)!))!;
    if (trusted) await proven(on);
    const wasms = join(dir, "wasm");
    if (!(await buildWasms(m, wasms, ON_WASM[on]))) return { outcome: "invalid", against };
    const built = wasmHashes(wasms, ON_WASM[on]);
    if (!m) unbrokenWasms.set(on, built);
    else if (built === unbrokenWasms.get(on)) return { outcome: "survived", identical: true, against };
    for (const suite of suites.filter((s) => s !== "core")) {
      against.push(`${suite} on WASM`);
      const by = await firstFailure(programs.get(suite)!, suite, wasms);
      if (by) return { outcome: by === HANGS ? "timed out" : "caught", by: `${suite} on WASM: ${by}`, against };
    }
    return { outcome: "survived", against };
  } finally {
    remove(dir);
  }
}

const proofs = new Map<Suite | OnWasm, Promise<void>>();
/** Unbroken code must pass and a plain mistake must be caught, or the results would mean nothing. Checked once per run. */
function proven(what: Suite | OnWasm): Promise<void> {
  const known = proofs.get(what);
  if (known) return known;
  const proof = (async () => {
    const began = Date.now();
    const on = what in ON_WASM ? (what as OnWasm) : undefined;
    const suites: Suite[] = on ? ON_WASM[on] : [what as Suite];
    const how = on ? "wasm" : "native";
    const clean = await put(null, suites, how, false);
    if (clean.outcome !== "survived")
      throw new Error(`the ${what} tests fail on unbroken code: ${clean.by ?? clean.outcome}`);
    let note = "";
    if (on) {
      const deployed = wasmHashes(join(ROOT, "deployments/wasm"), suites);
      note =
        deployed === unbrokenWasms.get(on)
          ? ", and the WASMs are the ones in deployments/wasm"
          : ", but the WASMs differ from deployments/wasm";
    }
    console.log(`${what}: unbroken code passes${note}, ${since(began)} s`);
    for (const suite of suites) {
      const id = CONTROL[suite];
      const control = await put(
        MUTANTS.find((m) => m.id === id)!,
        [suite],
        how,
        false,
      );
      if (control.outcome !== "caught") throw new Error(`${what}: the control ${id} was not caught`);
      console.log(`${what}: control ${id} caught by ${control.by}`);
    }
  })();
  proofs.set(what, proof);
  return proof;
}

// ---- the report

function writeTable() {
  const results = loadResults();
  const names: Record<Suite, string> = {
    core: "The rule (firebreak-core)",
    guardian: "The guardian",
    policy: "The policy engine",
    door: "The lock",
    switch: "The switch",
  };
  const all = Object.keys(names) as Suite[];
  const of = (s: Suite) => MUTANTS.filter((m) => m.suite === s);
  const count = (s: Suite, o?: Verdict["outcome"]) => of(s).filter((m) => results.get(m.id)?.outcome === o).length;
  const runs = [...results.values()].sort((a, b) => a.at.localeCompare(b.at));
  const commits = [...new Set(runs.map((r) => r.commit))];
  const plus = commits.some((c) => c.endsWith("+"))
    ? " A plus means: with contracts that were committed after the run. Each result carries a hash of the code it was run on, and counts only while that stays the same."
    : "";
  const row = (m: Mutant) => {
    const r = results.get(m.id);
    const verdict = !r
      ? "not run on this code yet"
      : r.outcome === "timed out"
        ? `timed out in \`${r.by}\``
        : r.by
          ? `caught by \`${r.by}\``
          : r.outcome === "invalid"
            ? "didn't compile"
            : `**survived** (${r.against.join(", ")})`;
    return `| ${m.id} | ${m.harm} | ${verdict} |`;
  };
  const missed = MUTANTS.filter((m) => m.gap),
    waiting = (["door", "switch"] as Suite[]).filter((s) => count(s) === of(s).length);
  const open = MUTANTS.filter((m) => !waiting.includes(m.suite) && results.get(m.id)?.outcome !== "caught");
  writeFileSync(
    TABLE,
    [
      "# Breaking the contracts on purpose",
      "",
      'Passing tests only mean something if they fail when the code is wrong. So we put real mistakes into the contracts, one at a time, and check whether a test notices. A mistake that no test notices has "survived". It is either harmless or a missing test, and every one is named on this page.',
      "",
      "| Contract | Mistakes | Caught | Survived | Didn't compile | Timed out | To repeat |",
      "|---|---|---|---|---|---|---|",
      ...all.map(
        (s) =>
          `| ${names[s]} | ${of(s).length} | ${count(s, "caught")} | ${count(s, "survived")} | ${count(s, "invalid")} | ${count(s, "timed out")} | ${count(s)} |`,
      ),
      "",
      ...(runs.length
        ? [
            `Run from ${runs[0].at} to ${runs.at(-1)!.at} (UTC), on commit ${commits.map((c) => `\`${c}\``).join(" and ")}, plus the tests we added for the mistakes nobody noticed at first.${plus} The raw results on the final contract code are in \`scripts/mutants/results.jsonl\`; the first core run was on an earlier round and is not in there.`,
            "",
          ]
        : []),
      ...(count("door") + count("switch")
        ? [
            "The table counts a result only on the code as it is now. [The run of 27 December](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52168311204) caught all 61 mistakes in the lock and all 39 in the switch. The lock's code has changed since, and the switch is tested with it, so these are being repeated.",
            "",
          ]
        : []),
      `We picked the ${MUTANTS.length} mistakes by hand. The counts say how the tests do on these. They are not a coverage figure. A mistake that doesn\'t compile or times out doesn\'t count as caught. The named test is the first one that failed; others may fail too.`,
      "",
      "Before any result counts, the unbroken code has to pass and a known mistake has to be caught. A mistake that gets past the native tests also has to get past the same tests on the built WASMs. Run it with `node scripts/mutants/run.ts`: it works on a copy and never changes the repo's contracts. The parts of the lock and of the switch run on GitHub's machines, with [this workflow](../../.github/workflows/evidence-mutants.yml). The lock's go into the earlier lock, the build without `worst-price` (`--no-default-features`). The current lock gets them too, with its own rule's mistakes, from [worst-price.ts](worst-price.ts). `scripts/mutants/list.ts` has every mistake: the line, what we put there, the harm, and why a test missed it at first. `results.jsonl` has the test that noticed it. The script writes this page. [Everything as one table](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/scripts/mutants/README.md#the-rule-firebreak-core), as of 28 December 2026.",
      "",
      "## Nobody noticed at first",
      "",
      `${missed.length} of the ${MUTANTS.length} got past the tests we had when they were first tried. Each showed a missing test, a line that nothing needs, or both.`,
      "",
      ...missed.map((m) => `- **${m.id}.** ${m.harm}`),
      "",
      "## Not caught",
      "",
      ...(open.length
        ? ["| Id | What goes wrong | Result |", "|---|---|---|", ...open.map(row)]
        : [waiting.length ? "None in the last run of each." : "None."]),
      "",
    ].join("\n"),
  );
}

// ---- main

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 && !!args.splice(i, 1);
};
const at = args.indexOf("--patch");
const patch = at >= 0 ? resolve(args.splice(at, 2)[1]) : undefined;
const cut = args.indexOf("--share");
const [part, parts] = cut >= 0 ? args.splice(cut, 2)[1].split("/").map(Number) : [1, 1];
const [check, table, clean, baseline] = ["--check", "--table", "--clean", "--baseline"].map(flag);
const unknown = args.filter((a) => !(a in SUITES) && !MUTANTS.some((m) => m.id === a));
if (unknown.length) throw new Error(`unknown argument: ${unknown.join(" ")}`);
if (new Set(MUTANTS.map((m) => m.id)).size !== MUTANTS.length) throw new Error("two mutants share an id");

for (const m of MUTANTS) mutate(text(join(ROOT, m.file)), m);
console.log(`${MUTANTS.length} mutants apply`);

if (clean) {
  if (existsSync(MARKER)) remove(DIR);
} else if (table) {
  writeTable();
} else if (!check) {
  const done = loadResults();
  const queue = MUTANTS.filter((m) =>
    args.length ? args.includes(m.id) || args.includes(m.suite) : !done.has(m.id),
  ).filter((_, i) => i % parts === part - 1);
  if (!args.length && !patch) console.log(`${queue.length} left to run`);
  const began = Date.now();
  let failure: unknown;
  try {
    prepare();
    if (patch) {
      // Without the ceiling, git would skip the patch if the copy sits inside another repository.
      execFileSync("git", ["apply", patch], {
        cwd: COPY,
        stdio: "inherit",
        env: { ...ENV, GIT_CEILING_DIRECTORIES: DIR },
      });
    }
    for (const suite of new Set(queue.map((m) => m.suite))) await proven(suite);
    if (baseline) for (const on of Object.keys(ON_WASM) as OnWasm[]) await proven(on);
    const worker = async () => {
      for (let m; !baseline && !stopped && (m = queue.shift());) {
        const start = Date.now();
        const verdict = await put(m, SUITES[m.suite], "both", true);
        const r: Result = {
          id: m.id,
          ...verdict,
          at: new Date().toISOString().slice(0, 16) + "Z",
          commit: COMMIT,
          seconds: since(start),
          code: codeOf(m),
          tests: TESTS[m.suite],
        };
        if (!patch) appendFileSync(RESULTS, JSON.stringify(r) + "\n");
        console.log(
          `${m.id} ${r.outcome}${r.by ? ` by ${r.by}` : ""}${r.identical ? ", same WASMs" : ""}, ${r.seconds} s`,
        );
      }
    };
    const stop = (e: unknown) => {
      failure ??= e;
      stopped = true;
      children.forEach((p) => p.kill());
    };
    await Promise.all(Array.from({ length: JOBS }, () => worker().catch(stop)));
    if (failure) throw failure;
  } finally {
    remove(COPY);
    remove(BIN);
  }
  if (!patch && !baseline) writeTable();
  console.log(`done in ${Math.round(since(began) / 60)} min`);
}
