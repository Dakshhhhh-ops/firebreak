// The page "Run our tests" without a browser: the same attacks on the same contract files, one after another. Needs Node 24 and nothing else.
//   node scripts/browser-tests/attack.ts <seed> <tries>
import { readFileSync } from "node:fs";
import { attempt, type Kind, KINDS } from "../../packages/web/src/lab/attack.ts";
import { CONTRACTS, SETTINGS } from "../../packages/web/src/lab/settings.ts";
import { add, type Tally } from "../../packages/web/src/lab/tally.ts";
import { World } from "../../packages/web/src/lab/world.ts";

const [seed, tries] = process.argv.slice(2).map(Number);
if (!Number.isInteger(seed) || !Number.isInteger(tries))
  throw new Error("node scripts/browser-tests/attack.ts <seed> <tries>");
const code = (f: string) => new WebAssembly.Module(readFileSync(new URL(`../../${f}`, import.meta.url)));
const w = new World(
  { lock: code(CONTRACTS.lock.file), engine: code(CONTRACTS.engine.file), pool: code(CONTRACTS.pool.file) },
  SETTINGS,
);
const t: Tally = {};
const began = Date.now();
for (let n = 0; n < tries; n++) add(t, attempt(w, seed, n), n);
const rows = (Object.keys(KINDS) as Kind[]).flatMap((k) => {
  const x = t[k];
  return x
    ? [
        {
          what: KINDS[k].name + ("limit" in KINDS[k] ? " (known limit)" : ""),
          tries: x.tries,
          refused: x.refused,
          "got money": x.got,
          stolen: x.lost.toFixed(2),
          "stolen without the lock": x.without.toFixed(2),
        },
      ]
    : [];
});
console.table(rows);
console.log(`seed ${seed}, ${tries} tries, ${((1000 * tries) / (Date.now() - began)).toFixed(0)} a second`);
