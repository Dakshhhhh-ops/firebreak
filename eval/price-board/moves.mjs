// Counts, from our saved market-feed rounds, the tokens whose price moved over 15% within 100 minutes at least once. Writes moves.json for the #/price page.
//   node eval/price-board/moves.mjs [--check]   --check: fail if moves.json differs from what the data says
import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
const root = new URL("../../", import.meta.url), data = new URL("crates/backfill/data/", root);
const WINDOW = 6000, LIMIT = 1.15;
export function moved(rows) {
  // rows: [ts, value|null][] per token; true if max/min over any 100-minute stretch is above 1.15
  const lo = [], hi = [];
  for (const [ts, v] of rows) {
    if (v === null) continue;
    for (const q of [lo, hi]) while (q.length && ts - q[0][0] > WINDOW) q.shift();
    while (lo.length && lo.at(-1)[1] >= v) lo.pop(); lo.push([ts, v]);
    while (hi.length && hi.at(-1)[1] <= v) hi.pop(); hi.push([ts, v]);
    if (lo[0][1] > 0 && hi[0][1] > lo[0][1] * LIMIT) return true;
  }
  return false;
}
function part(file) {
  const lines = gunzipSync(readFileSync(new URL(file, data))).toString().trim().split("\n");
  const series = [], last = [];
  for (const line of lines) {
    const [, , ts, ...cells] = line.split(",");
    cells.forEach((c, i) => {
      if (c === "=") c = last[i]; else last[i] = c;
      (series[i] ??= []).push([Number(ts), c ? Number(c) : null]);
    });
  }
  const xlm = JSON.parse(readFileSync(new URL("assets.json", data), "utf8")).find((a) => a.name === "native").index;
  const withData = series.filter((s) => s.some(([, v]) => v !== null));
  return { file: `crates/backfill/data/${file}`, rounds: lines.length, from: Number(lines[0].split(",")[2]), to: Number(lines.at(-1).split(",")[2]), tokens: withData.length, moved: withData.filter(moved).length, xlm_moved: moved(series[xlm]) };
}
// Self-check of the window rule.
console.assert(moved([[0, 100], [5000, 116]]) && !moved([[0, 100], [7000, 116]]) && !moved([[0, 100], [3000, 114]]), "window rule broken");
const out = { rule: "highest over lowest price within 100 minutes above 1.15", calibration: part("calibration.csv.gz"), after: part("holdout.csv.gz") };
const file = new URL("eval/price-board/moves.json", root), text = JSON.stringify(out, null, 1) + "\n";
if (process.argv.includes("--check")) { if (readFileSync(file, "utf8") !== text) { console.error("moves.json is not what the data says"); process.exit(1); } }
else writeFileSync(file, text);
console.log(text);
