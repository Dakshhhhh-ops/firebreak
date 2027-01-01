// How long a feed that hands out only its last 20 periods would have been without enough earlier prices, for docs/WORST-PRICE.md
//   node scripts/missing-rounds.ts
// Counts periods in which the recorded feed has no round for any asset. Gaps of a single asset are not in the numbers.
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

const PERIOD = 300;
const rounds = new Set<number>();
for (const part of ["calibration", "holdout"]) {
  const lines = gunzipSync(readFileSync(new URL(`../crates/backfill/data/${part}.csv.gz`, import.meta.url)))
    .toString()
    .trim()
    .split("\n");
  for (const line of lines) rounds.add(Number(line.split(",")[2]));
}
const times = [...rounds].sort((a, b) => a - b);
console.log(`${rounds.size} rounds in ${((times.at(-1)! - times[0]) / 86400).toFixed(1)} days`);
for (const asked of [9, 18]) {
  const short = times.filter(
    (t) => Array.from({ length: 19 }, (_, i) => t - (i + 1) * PERIOD).filter((x) => rounds.has(x)).length < asked,
  );
  console.log(
    `${asked} of 19 earlier prices: missing at ${short.length} rounds, ${((short.length * PERIOD) / 86400).toFixed(1)} days`,
  );
}
