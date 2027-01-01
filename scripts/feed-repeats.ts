// How often Reflector's Stellar-DEX feed published the same price as in the round before, by month.
// Reads the committed price history only: node scripts/feed-repeats.ts
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

const months: Record<string, { same: number; prices: number; cells: number }> = {};
for (const file of ["calibration", "holdout"]) {
  const csv = gunzipSync(readFileSync(new URL(`../crates/backfill/data/${file}.csv.gz`, import.meta.url))).toString();
  for (const line of csv.split("\n")) {
    if (!line) continue;
    const [, , ts, ...cells] = line.split(",");
    const day = new Date(Number(ts) * 1000).toISOString();
    // The node change that ended the repeats is dated 23 Feb 2026, 23:10 UTC.
    const key =
      day < "2026-02-01" || day >= "2026-03-01"
        ? day.slice(0, 7)
        : day < "2026-02-24"
          ? "2026-02, to the 23rd"
          : "2026-02, from the 24th";
    const m = (months[key] ??= { same: 0, prices: 0, cells: 0 });
    for (const c of cells) {
      m.cells++;
      if (c === "") continue;
      m.prices++;
      if (c === "=") m.same++;
    }
  }
}
for (const [key, m] of Object.entries(months)) {
  console.log(
    `${key.padEnd(24)} same as before ${((100 * m.same) / m.prices).toFixed(1).padStart(5)}%   no price ${((100 * (m.cells - m.prices)) / m.cells).toFixed(1).padStart(5)}%`,
  );
}
