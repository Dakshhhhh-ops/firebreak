// Adds up what browser-compare found and writes eval/browser-tests/results.json. The page takes its sentence from there.
//   node scripts/browser-tests/compare-sum.ts <run id on GitHub> <commit> <folder with the run's artifacts>
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CONTRACTS } from "../../packages/web/src/lab/settings.ts";
import { standIn } from "./stand-in.ts";

interface Part {
  kind: string;
  seed: string;
  from: number;
  to: number;
  cases: number;
  transactions: number;
  different: number;
  answers: Record<string, number>;
  differences: unknown[];
  files: Record<string, string>;
}
const [run, commit, dir] = process.argv.slice(2);
const read = (name: string) =>
  readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(name))
    .sort()
    .flatMap((f) =>
      readFileSync(join(dir, f), "utf8")
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l)),
    );
const parts: Part[] = read("compare.jsonl"),
  broken = read("broken.jsonl");
const seen = new Set(parts.map((p) => `${p.kind} ${p.seed}`));
if (!parts.length || seen.size !== parts.length) throw new Error("no parts, or one of them twice");
for (const p of parts)
  for (const [name, c] of Object.entries(CONTRACTS))
    if (p.files[name] !== c.sha256) throw new Error(`${p.kind} ${p.seed} ran another ${name}`);
if (!broken.length || broken.some((b) => !b.right))
  throw new Error("the comparison did not notice what is broken on purpose");
const sum = (f: (p: Part) => number) => parts.reduce((n, p) => n + f(p), 0),
  answers: Record<string, number> = {},
  kinds: Record<string, number> = {};
for (const p of parts) {
  kinds[p.kind] = (kinds[p.kind] ?? 0) + p.cases;
  for (const [k, n] of Object.entries(p.answers)) answers[k] = (answers[k] ?? 0) + n;
}
const out = {
  run: `https://github.com/Dakshhhhh-ops/firebreak/actions/runs/${run}`,
  commit,
  standIn: standIn(),
  cases: sum((p) => p.cases),
  transactions: sum((p) => p.transactions),
  different: sum((p) => p.different),
  kinds,
  answers: Object.fromEntries(Object.entries(answers).sort(([a], [b]) => (a < b ? -1 : 1))),
  differences: parts.flatMap((p) => p.differences),
  broken: broken.map(({ what, want, was }) => ({ what, want, was })),
  parts: parts.map(({ kind, seed, from, to, transactions, different }) => ({
    kind,
    seed,
    from,
    to,
    transactions,
    different,
  })),
};
writeFileSync(new URL("../../eval/browser-tests/results.json", import.meta.url), `${JSON.stringify(out, null, 1)}\n`);
console.log(`${out.cases} cases, ${out.transactions} transactions, ${out.different} different`, answers);
