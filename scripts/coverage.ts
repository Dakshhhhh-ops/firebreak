// Lines and regions of each contract that the contract tests reach, from `cargo llvm-cov report --json --summary-only`.
//   node scripts/coverage.ts <report.json> <floor for lock v3's lines, in %>
// Writes coverage.json and a Markdown table on stdout. Fails when lock v3 (contracts/firebreak-door) is under the floor.
import { readFileSync, writeFileSync } from "node:fs";

const [report, floorArg] = process.argv.slice(2);
const floor = Number(floorArg);
if (!report || !Number.isFinite(floor)) throw new Error("usage: node scripts/coverage.ts <report.json> <floor %>");
const sum: Record<string, { lines: number[]; regions: number[] }> = {};
for (const f of JSON.parse(readFileSync(report, "utf8")).data[0].files) {
  const path = f.filename.replaceAll("\\", "/");
  const m = path.match(/contracts\/(firebreak-[a-z-]+)\/src\/(.+)$/);
  if (!m || /^test(\.rs|\/)/.test(m[2])) continue; // the tests themselves are not counted
  const s = (sum[m[1]] ??= { lines: [0, 0], regions: [0, 0] });
  s.lines[0] += f.summary.lines.covered;
  s.lines[1] += f.summary.lines.count;
  s.regions[0] += f.summary.regions.covered;
  s.regions[1] += f.summary.regions.count;
}
const pct = ([hit, all]: number[]) => Math.round((1000 * hit) / all) / 10;
const rows = Object.entries(sum)
  .sort()
  .map(([contract, s]) => ({
    contract,
    lines: { reached: s.lines[0], all: s.lines[1], pct: pct(s.lines) },
    regions: { reached: s.regions[0], all: s.regions[1], pct: pct(s.regions) },
  }));
const door = rows.find((r) => r.contract === "firebreak-door");
if (!door) throw new Error("nothing about contracts/firebreak-door in the report");
writeFileSync("coverage.json", JSON.stringify({ floor_door_lines_pct: floor, contracts: rows }, null, 1) + "\n");
console.log("| contract | lines | regions |\n|---|---|---|");
for (const r of rows)
  console.log(
    `| ${r.contract} | ${r.lines.pct}% (${r.lines.reached}/${r.lines.all}) | ${r.regions.pct}% (${r.regions.reached}/${r.regions.all}) |`,
  );
console.log(`\nFloor: lock v3 (firebreak-door) lines must stay at or above ${floor}%. Now ${door.lines.pct}%.`);
if (door.lines.pct < floor) {
  console.error(`lock v3 line coverage ${door.lines.pct}% is under the floor ${floor}%`);
  process.exit(1);
}
