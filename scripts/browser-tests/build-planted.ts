// Builds the lock and the policy engine once as they are and once with each planted mistake, for the page "Run our tests".
//   node scripts/browser-tests/build-planted.ts <checkout with the new lock> <output folder> [part/of]
// The mistakes are those of scripts/mutants there: W in the worst-price rule, D in the rest of the lock, C and P in the policy engine.
// Stops if the build without a mistake isn't the deployed file, byte for byte. Otherwise a broken file could differ by more than its mistake.
// Changes the source files of that checkout one at a time and puts them back.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export interface Planted {
  id: string;
  harm: string;
  file: string;
  from: string;
  to: string;
}
const [root, out, share = "1/1"] = process.argv.slice(2).map((a, i) => (i < 2 ? resolve(a) : a));
const [part, of] = share.split("/").map(Number);
const DEPLOYED = {
  lock: "3e0ff529015fca53573815474d3d32b165a6ea1f4dc243ae728419adb7429926",
  engine: "52e56b1268d4677697d0d3d15fedf25517358d7c953ed31d5003216508642ec5",
};

// worst-price.ts runs its tests when it is imported, so its list is cut out.
const text = readFileSync(join(root, "scripts/mutants/worst-price.ts"), "utf8"),
  start = text.indexOf("const RULE = ["),
  end = text.indexOf("\n];", start) + 3;
const { RULE } = (await import(
  `data:text/javascript,${encodeURIComponent(text.slice(start, end).replace("const", "export const"))}`
)) as { RULE: Omit<Planted, "file">[] };
const { MUTANTS } = (await import(pathToFileURL(join(root, "scripts/mutants/list.ts")).href)) as {
  MUTANTS: (Planted & { suite: string })[];
};
const LOCK = "contracts/firebreak-door/src/lib.rs";
const all: Planted[] = [
  ...RULE.map((m) => ({ ...m, file: LOCK })),
  ...MUTANTS.filter((m) => ["door", "core", "policy"].includes(m.suite)),
];

const sha = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");
const built = join(out, "built");
/** What the build said, or null if it worked. */
const build = (what: "lock" | "engine") => {
  const args = [
    "contract",
    "build",
    "--locked",
    "--package",
    ...(what === "lock" ? ["firebreak-door", "--features", "worst-price"] : ["firebreak-policy"]),
    "--out-dir",
    built,
  ];
  const r = spawnSync("stellar", args, { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 });
  return r.status === 0 ? null : r.stderr || String(r.error);
};
const FILE = { lock: join(built, "firebreak_door.wasm"), engine: join(built, "firebreak_policy.wasm") };
mkdirSync(built, { recursive: true });
for (const what of ["lock", "engine"] as const) {
  const failed = build(what);
  if (failed) throw new Error(failed);
  if (sha(FILE[what]) !== DEPLOYED[what])
    throw new Error(`the ${what} built here is ${sha(FILE[what])}, not the deployed file`);
}

const list = [];
for (const [i, m] of all.entries()) {
  if (i % of !== part - 1) continue;
  const file = join(root, m.file),
    code = readFileSync(file, "utf8"),
    clean = code.replaceAll("\r\n", "\n"),
    what = m.file === LOCK ? "lock" : "engine";
  const once = clean.split(m.from).length === 2;
  let failed: string | null = "the mistake no longer fits the code";
  if (once) {
    writeFileSync(
      file,
      clean.replace(m.from, () => m.to),
    );
    failed = build(what);
    writeFileSync(file, code);
  }
  const row = {
    id: m.id,
    what,
    harm: m.harm,
    from: m.from,
    to: m.to,
    sha256: failed ? null : sha(FILE[what]),
    same: !failed && sha(FILE[what]) === DEPLOYED[what],
  };
  if (!failed) copyFileSync(FILE[what], join(out, `${m.id}.wasm`));
  else console.log(failed.slice(-1500));
  console.log(m.id, row.sha256 ?? "NOT BUILT", row.same ? "the same file as without the mistake" : "");
  list.push(row);
}
writeFileSync(join(out, `list-${part}.json`), JSON.stringify(list, null, 1));
