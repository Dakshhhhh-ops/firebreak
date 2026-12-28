// Reads results/gaps.txt, what feed.sh printed on GitHub, and writes gaps.json and the tables of GAPS.md from it. Offline:
//   node eval/big-tests/gaps.ts           fails if a row is missing, or if one of the two files says something else
//   node eval/big-tests/gaps.ts --write   writes both again
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const here = (f: string) => new URL(f, import.meta.url), text = (f: string) => readFileSync(here(f), "utf8");
const [from, ...log] = text("results/gaps.txt").trim().split("\n"), wrong: string[] = [];
const LINE = /^GAP asks for (\d+), (.+): feed gives (.*)\. Honest loan at once: (.+), passes after (\d+) rounds\. Lie: (\d+) more false rounds, (\d+) minutes since its first price, then .*\. Memory in bytes and instructions, at once \((\d+), (\d+)\), the most \((\d+), (\d+)\)$/;
// The heads that feed.sh prints: what ran, which lock, where the pool reads its price.
const STAND_IN = "a stand-in that never falls silent", OWN = "Reflector's code, the same feed that the lock judges", ADAPTER = "the same, through a price adapter of mainnet, and with that pool's code";
const NEW = "with the worst-price rule", OLD = "without it, deployed on testnet";
const HEADS: Record<string, [string, string, string]> = {
  "NATIVE the lock with the worst-price rule": ["source", NEW, STAND_IN], "NATIVE all Reflector": ["source", NEW, OWN], "NATIVE all Reflector, through an adapter": ["source", NEW, ADAPTER],
  "BUILT the lock with the worst-price rule": ["built file", NEW, STAND_IN], "BUILT all Reflector": ["built file", NEW, OWN], "BUILT all Reflector, through an adapter": ["built file", NEW, ADAPTER],
  "BUILT the lock without it": ["built file", OLD, STAND_IN],
};
type Row = { ran_on: string; lock: string; pool_price: string; asks_for: number; before: string; feed_hands_out: string; honest_at_once: string; honest_passes_after_rounds: number; false_rounds_needed: number; minutes_from_first_to_last_false_price: number; memory_bytes_first_request: number; memory_bytes_most: number };
const rows: Row[] = [];
let head = HEADS["NATIVE the lock with the worst-price rule"];
for (const l of log) {
  if (HEADS[l]) { head = HEADS[l]; continue; }
  const m = LINE.exec(l);
  if (!m) { if (l.startsWith("GAP")) wrong.push(`can't read: ${l}`); continue; }
  rows.push({ ran_on: head[0], lock: head[1], pool_price: head[2], asks_for: +m[1], before: m[2], feed_hands_out: m[3], honest_at_once: m[4], honest_passes_after_rounds: +m[5], false_rounds_needed: +m[6], minutes_from_first_to_last_false_price: +m[7], memory_bytes_first_request: +m[8], memory_bytes_most: +m[10] });
}
/** One answer for all these gaps, or none. */
const one = (of: Row[], k: keyof Row) => { const all = [...new Set(of.map((r) => r[k]))]; return all.length === 1 ? all[0] : undefined; };
const newest = (n: number) => `${n} missing at the newest end`, to = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => newest(a + i));
const SHOWN: [string, string[]][] = [
  ["None", ["nothing missing", "nothing missing, 300 rounds longer"]], ["1, five rounds ago", ["1 missing, 5 rounds ago"]], ["10, up to five rounds ago", ["10 missing in the middle"]],
  ["The newest one", [newest(1)]], ["The newest 2", [newest(2)]], ["The newest 10, 19, 20, 100 or 200", [10, 19, 20, 100, 200].map(newest)], ["The newest 226 to 235, each tried", to(226, 235)], ["The newest 236", [newest(236)]],
  ["**The newest 237 to 256, each tried, and 300**", [...to(237, 256), newest(300)]],
];
const main = rows.filter((r) => r.lock === NEW && r.asks_for === 18), sides = main.filter((r) => /false, \d+ missing/.test(r.before));
const kinds = Object.entries(HEADS).filter(([, h]) => h[1] === NEW), table = ["| Prices missing | False rounds needed | Minutes | An honest loan passes after |", "|---|---:|---:|---|"];
for (const [name, h] of kinds) if (main.filter((r) => r.ran_on === h[0] && r.pool_price === h[2]).length !== 53) wrong.push(`not 53 rows: ${name}`);
const shown: object[] = [];
for (const [name, before] of SHOWN) {
  const of = main.filter((r) => before.includes(r.before)), answer = (["false_rounds_needed", "minutes_from_first_to_last_false_price"] as const).map((k) => one(of, k));
  if (of.length !== before.length * kinds.length || answer.includes(undefined)) wrong.push(`${name}: rows are missing or disagree`);
  // Where the pool itself has no price in the first moment, an honest loan waits a round longer.
  const rounds = [...new Set(of.map((r) => r.honest_passes_after_rounds))].sort((a, b) => a - b), waits = rounds.map((n) => (n ? `${n} round${n > 1 ? "s" : ""}` : "at once"));
  shown.push({ missing: name.replaceAll("*", ""), false_rounds_needed: answer[0], minutes_from_first_to_last_false_price: answer[1], honest_loan_passes_after_rounds: rounds, rows: of.length });
  table.push(`| ${[name, ...answer, waits.join(", or ")].join(" | ")} |`);
}
const fewest = Math.min(...sides.map((r) => r.minutes_from_first_to_last_false_price)), most = (of: Row[], k: "memory_bytes_first_request" | "memory_bytes_most") => (Math.max(...of.map((r) => r[k])) / 1e6).toFixed(1);
const built = main.filter((r) => r.ran_on === "built file"), first = (at: string) => most(built.filter((r) => r.pool_price === at && r.before === "nothing missing"), "memory_bytes_first_request");
const said = [`${fewest} minutes or longer`, `${first(STAND_IN)} MB`, `${first(OWN)} MB`, `${first(ADAPTER)} MB`, `${most(built, "memory_bytes_most")} MB`];
const json = `${JSON.stringify({
  what: "How many rounds a simulated lie of every price source needs after a gap in the feed, until the lock lends more than the collateral is worth. All prices are made up. Every lie shows twice the true price.",
  minutes: "from the first false price to the last one: 10 rounds are 45 minutes, 19 are 90, 20 are 95, 21 are 100",
  set_ups: kinds.map(([, [ran_on, , pool_price]]) => ({ ran_on, pool_price })), least_earlier_prices: 18,
  from, command: "bash eval/big-tests/feed.sh <empty folder> <folder with the built lock>", all_rows: "results/gaps.txt",
  table: shown, lie_before_and_after_the_gap_minutes_at_least: fewest,
  memory: { limit_bytes: 41943040, most_of_all_rows_on_built_files_bytes: Math.max(...built.map((r) => r.memory_bytes_most)), ordinary_loan_on_built_files_bytes: built.filter((r) => r.before === "nothing missing").map((r) => ({ pool_price: r.pool_price, bytes: r.memory_bytes_first_request })) },
}, null, 1).replace(/\[\s+([\d,\s]+?)\s+\]/g, (_, a) => `[${a.replace(/\s+/g, " ")}]`)}\n`;
const page = text("GAPS.md"), filled = page.replace(/<!-- table -->\n[^]*?<!-- end -->/, () => `<!-- table -->\n${table.join("\n")}\n<!-- end -->`);
for (const s of said) if (!page.includes(s)) wrong.push(`GAPS.md doesn't say "${s}"`);
if (process.argv.includes("--write")) { writeFileSync(here("gaps.json"), json); writeFileSync(here("GAPS.md"), filled); }
else if (filled !== page || !existsSync(here("gaps.json")) || text("gaps.json") !== json) wrong.push("GAPS.md or gaps.json doesn't say what the test printed");
console.log(`${rows.length} rows, ${main.length} of them for the new lock asking for 18\n${table.join("\n")}\n${said.join("\n")}`);
if (wrong.length) { console.error(`\nWRONG:\n  ${wrong.join("\n  ")}`); process.exit(1); }
