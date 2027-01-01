// Shows that the mistakes that same.json calls "same" change nothing in our JavaScript: it puts each one into the code, asks the
// changed code and the right one the same questions, and compares every answer. The questions are random ones and all the edges.
//   node scripts/planted-bugs/same-js.ts <package> <number of random questions>
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { sha256 } from "./count.ts";
import { PROBES } from "./same-js-questions.ts";

const root = join(import.meta.dirname, "../..");
const ts = createRequire(join(root, "packages/sdk/package.json"))("typescript");

/** A file of ours as a module, with one place of one file changed. */
export function load(file: string, change?: { file: string; text: string }) {
  const done = new Map<string, any>();
  const get = (path: string): any => {
    if (done.has(path)) return done.get(path);
    const own = relative(root, path).replaceAll("\\", "/");
    const text = change?.file === own ? change.text : readFileSync(path, "utf8");
    if (path.endsWith(".json")) return JSON.parse(text);
    const module = { exports: {} as any };
    done.set(path, module.exports);
    const { outputText } = ts.transpileModule(text, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2023, esModuleInterop: true },
    });
    const outside = createRequire(path);
    const inside = (name: string) =>
      name.startsWith(".") ? get(join(dirname(path), /\.\w+$/.test(name) ? name : `${name}.ts`)) : outside(name);
    new Function("exports", "require", "module", outputText)(module.exports, inside, module);
    return module.exports;
  };
  return get(join(root, file));
}

/** The code with the mistake that this name describes: `file:line:column-line:column: Kind: what stands there instead`. */
export function plant(mistake: string): { file: string; text: string } {
  const [, file, l1, c1, l2, c2, instead] = mistake.match(/^(.*?):(\d+):(\d+)-(\d+):(\d+): \w+: ([^]*)$/)!;
  if (instead.length >= 120) throw new Error("the name is cut off");
  const source = readFileSync(join(root, file), "utf8").replaceAll("\r\n", "\n"),
    lines = source.split("\n");
  const at = (l: string, c: string) =>
    lines.slice(0, Number(l) - 1).reduce((n, x) => n + x.length + 1, 0) + Number(c) - 1;
  const text = source.slice(0, at(l1, c1)) + instead + source.slice(at(l2, c2));
  if (text === source) throw new Error(`nothing changed: ${mistake}`);
  return { file, text };
}

/** The same random numbers every time. */
export function dice(seed: number) {
  const next = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const upTo = (n: number) => Math.floor(next() * n);
  return { next, upTo, pick: <T>(all: readonly T[]) => all[upTo(all.length)] };
}

if (import.meta.main) {
  const [name, count = "200000"] = process.argv.slice(2),
    target = `js-${name}`;
  const reasons: { target: string; mistake: string }[] = JSON.parse(
    readFileSync(join(root, "eval/planted-bugs/same.json"), "utf8"),
  ).filter((r: any) => r.target === target);
  const lines = [],
    source: Record<string, string> = {};
  let failed = false;
  for (const { mistake } of reasons) {
    const file = mistake.split(":")[0],
      probe = PROBES[file];
    if (!probe) throw new Error(`no questions for ${file}`);
    const right = load(file),
      changed = load(file, plant(mistake));
    let asked = 0,
      differs: unknown;
    for (const question of probe.questions(dice(1), Number(count))) {
      asked++;
      const [a, b] = await Promise.all(
        [right, changed].map(async (m) => {
          try {
            return await probe.ask(m, question);
          } catch (e) {
            return `error: ${(e as Error).message}`;
          }
        }),
      );
      if (!isDeepStrictEqual(a, b)) {
        differs = [question, a, b];
        break;
      }
    }
    // The questions are worth something only if they tell a mistake that isn't harmless from the right code.
    const control = load(file, plantText(file, probe.control));
    let told = false;
    for (const question of probe.questions(dice(1), Number(count))) {
      const [a, b] = await Promise.all(
        [right, control].map(async (m) => {
          try {
            return await probe.ask(m, question);
          } catch (e) {
            return `error: ${(e as Error).message}`;
          }
        }),
      );
      if ((told = !isDeepStrictEqual(a, b))) break;
    }
    if (!told) throw new Error(`${file}: the questions don't notice ${probe.control[1]}`);
    source[file] = sha256(file);
    if (differs !== undefined) {
      failed = true;
      console.error(`DIFFERS: ${mistake}`, differs);
    }
    lines.push({ mistake, fate: differs === undefined ? "missed" : "noticed", questions: asked });
  }
  console.log(
    [
      {
        target: `same-${target}`,
        part: 0,
        parts: 1,
        planted: lines.length,
        tests: 0,
        source,
        commit: process.env.GITHUB_SHA ?? "local",
        tool: "same-js.ts",
      },
      ...lines,
    ]
      .map((l) => JSON.stringify(l))
      .join("\n"),
  );
  if (failed) process.exit(1);
}

function plantText(file: string, [what, instead]: readonly [string, string]) {
  const text = readFileSync(join(root, file), "utf8");
  if (text.split(what).length !== 2) throw new Error(`${file}: ${what} is not there once`);
  return { file, text: text.replace(what, () => instead) };
}
