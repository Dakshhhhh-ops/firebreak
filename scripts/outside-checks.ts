// Holds what a tool found against the answers in docs/OUTSIDE-CHECKS.md. The two must agree:
// a finding without an answer fails, and so does an answer to a finding that is gone.
//   node scripts/outside-checks.ts <part of that page: Scout, npm audit or CodeQL> <result file>...
//   node scripts/outside-checks.ts read     fails when a contract is not the one that the tools have read
// shortcut: counts findings per rule and file, so one that replaces another in the same file goes unnoticed. Compare the source lines if that ever matters.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname } from "node:path";

type Finding = { rule: string; at: string; line?: number; text: string };
type Counts = Map<string, number>;

/** The page writes `policy` for contracts/firebreak-policy/src/lib.rs, and `policy/evidence.rs` for the file next to it. */
const short = (path: string) =>
  path.replace(/^(?:contracts|experiments)\/(?:fixtures\/)?(?:firebreak-)?([^/]+)\/src(?:\/lib\.rs)?/, "$1");

function read(file: string): Finding[] {
  const result = JSON.parse(readFileSync(file, "utf8"));
  if (result.runs)
    // CodeQL
    return result.runs
      .flatMap((r: any) => r.results)
      .map((x: any) => {
        const { artifactLocation, region } = x.locations[0].physicalLocation;
        return { rule: x.ruleId, at: artifactLocation.uri, line: region.startLine, text: x.message.text };
      });
  if (result.vulnerabilities)
    // npm audit, saved in the package's own folder
    return Object.values<any>(result.vulnerabilities)
      .flatMap((v) => v.via)
      .filter((v) => v.url)
      .map((v) => ({ rule: v.url.split("/").pop(), at: dirname(file), text: v.title }));
  return result.map(({ message: m }: any) => ({
    rule: m.code.code,
    at: short(m.spans[0].file_name),
    line: m.spans[0].line_start,
    text: m.message,
  })); // Scout
}

function count(entries: [string, number][]): Counts {
  const counts: Counts = new Map();
  for (const [key, n] of entries) counts.set(key, (counts.get(key) ?? 0) + n);
  return counts;
}
const differ = (a: Counts, b: Counts) =>
  [...new Set([...a.keys(), ...b.keys()])].filter((key) => a.get(key) !== b.get(key));
assert.deepEqual(
  differ(
    new Map([
      ["same", 1],
      ["more", 2],
      ["new", 1],
    ]),
    new Map([
      ["same", 1],
      ["more", 1],
      ["gone", 1],
    ]),
  ),
  ["more", "new", "gone"],
);

/** Scout reads the door twice, with and without its worst-price rule. What both scans find at one place counts once. */
function once(scans: Finding[][]): Finding[] {
  const most = new Map<string, number>();
  return scans.flatMap((scan) => {
    const seen = new Map<string, number>();
    return scan.filter(({ rule, at, line }) => {
      const key = `${rule} ${at}:${line}`,
        n = (seen.get(key) ?? 0) + 1;
      seen.set(key, n);
      return n > (most.get(key) ?? 0) && !!most.set(key, n);
    });
  });
}
{
  const f = (line: number) => ({ rule: "r", at: "door", line, text: "" });
  assert.deepEqual(
    once([
      [f(1), f(1), f(2)],
      [f(1), f(1), f(1), f(3)],
    ]).map((x) => x.line),
    [1, 1, 2, 1, 3],
  );
}

const [part, ...files] = process.argv.slice(2);
const page = readFileSync("docs/OUTSIDE-CHECKS.md", "utf8");

if (part === "read") {
  const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim().split("\n");
  const sources = git("ls-files", "contracts", "experiments").filter((f) => /\/src\/(?!test\b).*\.rs$/.test(f));
  const now = git("hash-object", ...sources).map((hash, i) => `| \`${sources[i]}\` | \`${hash}\` |`);
  const read: string[] = page.match(/^\| `[^`]+\.rs` \| `[0-9a-f]{40}` \|$/gm) ?? [];
  const wrong = [
    ...now.filter((row) => !read.includes(row)),
    ...read.filter((row) => !now.includes(row)).map((row) => `${row} is only on the page`),
  ];
  if (wrong.length)
    console.log(
      `::error::The outside tools have not read this code. Run outside-checks.yml, answer what it finds in docs/OUTSIDE-CHECKS.md, and put these lines there:\n${wrong.join("\n")}`,
    );
  else console.log(`The outside tools have read all ${now.length} source files of the contracts as they are now.`);
  process.exit(wrong.length ? 1 : 0);
}

const found = once(files.map(read));
for (const f of found) console.log(`${f.rule} ${f.at}${f.line ? `:${f.line}` : ""} ${f.text.split("\n")[0]}`);

// A row of the page: | `rule`, how bad | `file` count, `file` count | our answer |
const text = page.split(/^## /m).find((s) => s.startsWith(part!))!;
const answered = count(
  [...text.matchAll(/^\| `([^`]+)`[^|]*\|([^|]+)\|/gm)].flatMap(([, rule, where]) =>
    [...where!.matchAll(/`([^`]+)` (\d+)/g)].map(([, at, n]): [string, number] => [`${rule} in ${at}`, Number(n)]),
  ),
);
const counts = count(found.map((f) => [`${f.rule} in ${f.at}`, 1]));

const wrong = differ(counts, answered);
for (const key of wrong)
  console.log(
    `::error::${key}: ${part} finds ${counts.get(key) ?? 0}, docs/OUTSIDE-CHECKS.md answers ${answered.get(key) ?? 0}`,
  );
console.log(
  `${part}: ${found.length} findings, ${wrong.length ? "and the page does not match" : "each with an answer in docs/OUTSIDE-CHECKS.md"}`,
);
process.exitCode = wrong.length ? 1 : 0;
