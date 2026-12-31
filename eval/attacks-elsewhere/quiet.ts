// False alarms: how often our rule would have refused honest people in the 30 days before the 20 largest attacks. The rules are at the end of RULES.md. Offline, nothing to install:
//   node eval/attacks-elsewhere/quiet.ts
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { decide, type DecideCfg, type Round } from "../../packages/web/src/lib/decide.ts";
import { cases, loansOf } from "./count.ts";

const file = (f: string) => new URL(f, import.meta.url), zipped = (f: string) => gunzipSync(readFileSync(file(f))).toString();
const frozen: DecideCfg = JSON.parse(readFileSync(file("../thresholds.json"), "utf8")).policy, STEP = 300, EARLIER = 19, DAY = 86400 / STEP;

/** The rule at every mark but the first 19. Newest price last. eval/settings asks another `rule` than ours, with more `earlier` prices. */
export function verdicts(prices: (string | null)[], cfg = frozen, rule = decide, earlier = EARLIER) {
  return prices.slice(EARLIER).map((_, i) => {
    const row: Round[] = prices.slice(Math.max(0, i + EARLIER - earlier), i + EARLIER + 1).reverse().map((p, k) => ({ price: BigInt(p ?? 0), ts: -STEP * k }));
    return rule(0, row, [], cfg);
  });
}
/** Whether it refuses. Null where it can't judge. */
export const refusals = (prices: (string | null)[]) => verdicts(prices).map(({ reason }) => (reason === "Ok" ? false : reason === "Deviation" ? true : null));
/** Refused marks in a row are one time that the rule closed. A mark that can't be judged ends it. */
export function summary(marks: (boolean | null)[]) {
  const judged = marks.filter((m) => m !== null).length, refused = marks.filter(Boolean).length, times: number[] = [];
  marks.forEach((m, i) => { if (m && marks[i - 1]) times[times.length - 1]++; else if (m) times.push(1); });
  return { marks: marks.length, judged, refused, share: judged ? refused / judged : 0, times: times.length, longest_minutes: (Math.max(0, ...times) * STEP) / 60 };
}

/** USTRY before February's attack: the rounds that Stellar's feed stored, from the project's own record. */
function ustry(): (string | null)[] {
  const column = 3 + JSON.parse(readFileSync(file("../../crates/backfill/data/assets.json"), "utf8")).find((a: { name: string }) => a.name.startsWith("USTRY:")).index, at = new Map<number, string>();
  for (const name of ["calibration", "holdout"]) {
    let last = "";
    for (const line of zipped(`../../crates/backfill/data/${name}.csv.gz`).trim().split("\n")) {
      const cells = line.split(","), p = cells[column];
      if (p) at.set(Number(cells[2]), (last = p === "=" ? last : p));
    }
  }
  const end = Math.floor((loansOf("yieldblox-2026-02")[0].at - 3600) / STEP) * STEP, all = 30 * DAY + EARLIER;
  return Array.from({ length: all }, (_, i) => at.get(end - (all - 1 - i) * STEP) ?? null);
}
/** What fetch-quiet.ts saved, by case. */
export const quiet: Record<string, { asset: string; asked?: unknown; feed?: string; from: number; first_block: number; last_block: number; prices: (string | null)[] }> = JSON.parse(zipped("quiet.json.gz"));
export const pricesOf = (id: string): (string | null)[] | null => (id === "yieldblox-2026-02" ? ustry() : quiet[id]?.prices ?? null);

/** The real loans of somebody with that asset, each judged at the last mark before it. */
export function loansThen(id: string) {
  const list = JSON.parse(readFileSync(file("quiet-loans.json"), "utf8"))[id], { from } = quiet[id], marks = refusals(pricesOf(id)!);
  const said = (list.loans as { tx: string; ts: number }[]).map((l) => ({ ...l, refused: marks[Math.floor((l.ts - from) / STEP) - EARLIER] })).filter((l) => l.refused !== undefined && l.refused !== null);
  return { all_loans: list.all_loans as number, judged: said.length, refused: said.filter((l) => l.refused).map((l) => l.tx) };
}
export const LENT = ["inverse-2022-04", "moonwell-2026-08", "tectonic-2026-08"];

export function compute() {
  const rows = cases.checked.map((c) => { const p = pricesOf(c.id), s = p && summary(refusals(p)); return { id: c.id, ...(s && s.judged >= DAY ? s : { no_data: true as const, judged: s?.judged ?? 0 }) }; });
  const known = rows.flatMap((r) => ("no_data" in r ? [] : [r])), shares = known.map((r) => r.share).sort((a, b) => a - b), n = shares.length, of = (f: (r: (typeof known)[number]) => number) => known.reduce((s, r) => s + f(r), 0);
  return { rows, known, all: { cases: n, without_any: known.filter((r) => !r.refused).length, judged: of((r) => r.judged), refused: of((r) => r.refused), median_share: n % 2 ? shares[(n - 1) / 2] : (shares[n / 2 - 1] + shares[n / 2]) / 2 } };
}

if (import.meta.main) {
  const { rows, all } = compute();
  console.table(rows.map((r) => ("no_data" in r ? { case: r.id, judged: r.judged, "refused, %": "no data" } : { case: r.id, judged: r.judged, refused: r.refused, "refused, %": +(r.share * 100).toFixed(2), times: r.times, "longest, minutes": r.longest_minutes })));
  console.log(JSON.stringify(all));
  console.log("Real loans of people with that asset:", Object.fromEntries(LENT.map((id) => [id, loansThen(id)])));
}
