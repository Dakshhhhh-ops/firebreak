// Packs what evidence-browser-planted.yml built, for the page "Run our tests": all locks with a mistake in one file, planted.json.br, and the list. packages/web/scripts/build-data.mjs unpacks them for the site.
//   node scripts/browser-tests/pack-planted.ts <folder with planted-1 and planted-2> <log of evidence-long-searches.yml for the current lock>
// The log says which test in the terminal noticed the mistakes in the lock (its "FOUND" lines). For the others scripts/mutants/results.jsonl does.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { brotliCompressSync, constants } from "node:zlib";

const [from, log] = process.argv.slice(2),
  root = new URL("../../", import.meta.url),
  out = new URL("packages/web/public/planted/", root);
interface Built {
  id: string;
  what: string;
  harm: string;
  from: string;
  to: string;
  sha256: string;
  same: boolean;
}
const built = [1, 2].flatMap((n) =>
  (JSON.parse(readFileSync(`${from}/planted-${n}/list-${n}.json`, "utf8")) as Built[]).map((b) => ({
    ...b,
    file: `${from}/planted-${n}/${b.id}.wasm`,
  })),
);
const by = new Map<string, string>();
for (const line of readFileSync(new URL("scripts/mutants/results.jsonl", root), "utf8").trim().split("\n")) {
  const r = JSON.parse(line);
  if (r.outcome === "caught") by.set(r.id, r.by);
  else by.delete(r.id);
}
for (const [, id, test] of readFileSync(log, "utf8").matchAll(/ FOUND (\w\d\d): .*? <- (\S+)/g))
  by.set(id, `door: ${test}`);
mkdirSync(out, { recursive: true });
const files: Record<string, string> = {};
const list = built
  .sort((a, b) => (a.id < b.id ? -1 : 1))
  .map(({ id, what, harm, from, to, sha256, same, file }) => {
    const wasm = readFileSync(file);
    if (same || createHash("sha256").update(wasm).digest("hex") !== sha256)
      throw new Error(`${id}: not the file that was built`);
    files[id] = wasm.toString("hex");
    return { id, what, harm, from, to, sha256, terminal: by.get(id) ?? null };
  });
writeFileSync(new URL("list.json", out), `[\n${list.map((l) => JSON.stringify(l)).join(",\n")}\n]\n`);
// The files differ in a few bytes each, so a window over all of them packs 4 MB into 50 KB.
writeFileSync(
  new URL("planted.json.br", import.meta.url),
  brotliCompressSync(JSON.stringify(files), { params: { [constants.BROTLI_PARAM_LGWIN]: 24 } }),
);
console.log(
  list.length,
  "locks with a mistake,",
  list.filter((l) => !l.terminal).length,
  "without a result from the terminal",
);
