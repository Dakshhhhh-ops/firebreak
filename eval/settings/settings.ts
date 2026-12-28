// The same rule with 98 settings, over data that this repo already has. The plan is in RULES.md. Offline, nothing to install, about 20 seconds:
//   node eval/settings/settings.ts   writes results.json and the two pictures
import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { decide, type RefPrice, type Verdict } from "../../packages/web/src/lib/decide.ts";
import { cases, loansOf } from "../attacks-elsewhere/count.ts";
import { pricesOf, summary, verdicts } from "../attacks-elsewhere/quiet.ts";
import { judge, loadFeed, type Request, together } from "../real-loans/recompute.ts";

const here = (f: string) => new URL(f, import.meta.url), zipped = (f: string) => gunzipSync(readFileSync(here(f))).toString();
export const LIMITS = [2, 3, 4, 5, 6, 7.5, 9, 10, 12.5, 15, 20, 25, 30, 40], LENGTHS = [5, 8, 10, 15, 19, 25, 38], OURS = { limit_pct: 7.5, earlier: 19 };
const STEP = 300, DAY = 86400 / STEP, FEBRUARY = "yieldblox-2026-02";

type Rule = typeof decide;
/** decide() with a row of any length. The contract reads 19 earlier prices at most, so the middle one is found here and handed over as the only earlier price. decide() does everything else. */
export const longer: Rule = (now, newestFirst, refs, cfg) => {
  const [cur, ...rest] = newestFirst, window: bigint[] = [];
  let last = cur?.ts;
  for (const r of rest) if (window.length < cfg.records && r.price > 0n && r.ts < last && r.ts >= cur.ts - cfg.resolution * (cfg.records + 1)) {
    window.push(r.price);
    last = r.ts;
  }
  const s = window.toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0)), n = s.length, half = n >> 1;
  const middle = n >= cfg.min_history && n ? [{ price: n % 2 ? s[half] : s[half - 1] + (s[half] - s[half - 1]) / 2n, ts: cur.ts - 1 }] : [], v = decide(now, cur ? [cur, ...middle] : [], refs, { ...cfg, records: 1, min_history: 1 });
  return ["NoPrice", "BadData", "Stale"].includes(v.reason) ? v : { ...v, history: n };
};
/** Our rule with another limit and another number of earlier prices. It wants half of them, like crates/backfill. */
export const ruleWith = (limit_pct: number, earlier: number): Rule => (now, row, refs, cfg) =>
  (earlier > 19 ? longer : decide)(now, row, refs, { ...cfg, max_dev_bps: limit_pct * 100, records: earlier, min_history: Math.floor(earlier / 2) });

/** The prices of a case at the 20th to the last mark before a moment, from everything saved for it. Throws if one is missing. */
export function olderOf(id: string, earlier: number) {
  const p = JSON.parse(readFileSync(here(`../attacks-elsewhere/prices/${id}.json`), "utf8")), quiet = JSON.parse(zipped(`../attacks-elsewhere/quiet/${id}.json.gz`));
  const marks = [...quiet.prices.map((price: string | null, i: number) => ({ ts: quiet.from + STEP * i, price })), ...(p.rounds ? [] : p.loans.flatMap((l: any) => l.marks))].filter((m) => m.price).sort((a, b) => a.ts - b.ts);
  return (at: number): string[] => Array.from({ length: Math.max(0, earlier - 19) }, (_, k) => {
    const t = at - STEP * (20 + k), change = p.rounds?.findLast((r: any) => r.ts <= t), mark = change ?? marks.findLast((m) => m.ts <= t && m.ts > t - STEP);
    if (!mark) throw new Error(`${id}: no price saved for ${t}`);
    return mark.price;
  });
}
const refusedCase = (id: string, rule: Rule, earlier: number) => {
  const loans = loansOf(id, rule, id === FEBRUARY ? undefined : olderOf(id, earlier)), odd = loans.find((l) => l.reason !== "Ok" && l.reason !== "Deviation"), all = loans.reduce((n, l) => n + l.size, 0);
  if (odd) throw new Error(`${id}: ${odd.tx} came to ${odd.reason}`);
  return loans.reduce((n, l) => n + (l.refused ? l.size : 0), 0) / all > 0.5;
};

/** For February only: the price that the token's issuer had written before that moment. We chose this source after the attack. */
const issuer = zipped("../../crates/backfill/data/etherfuse-issuer-feed.csv.gz").trim().split("\n").map((l) => l.split(",")).map(([, lag, ts, price]) => ({ ts: Number(ts), closed: Number(ts) + Number(lag), price: BigInt(price), max_age: 600 }));
const asked = (rule: Rule): Rule => (now, row, _, cfg) => rule(now, row, [issuer.findLast((w) => w.closed < now) as RefPrice], { ...cfg, ref_max_dev_bps: 690 });

const feeds = { dex: loadFeed("dex"), exchanges: loadFeed("exchanges") };
const requests: Request[] = readFileSync(here("../real-loans/requests.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
function realLoans(rule: Rule, plain: boolean) {
  const said = requests.flatMap((r) => r.loans.map((l) => together([...new Set([l.asset, ...r.held])].map((a) => judge(feeds, r.pool, a, r.ledger, r.at, plain, rule, 39)))));
  return { passed: said.filter((x) => x === "allowed").length, refused: said.filter((x) => x === "refused").length, cannot_judge: said.filter((x) => x === "can't be judged").length };
}

const stored = cases.checked.filter((c) => c.prices === "real").map((c) => c.id), quietPrices = cases.checked.flatMap((c) => { const p = pricesOf(c.id); return p ? [p] : []; });
/** What a mark says at one limit. The distance from the middle price is the same at every limit, so the slow part runs once for each length. */
export const closedAt = (limit_pct: number) => (v: Verdict) => (v.reason === "Ok" || v.reason === "Deviation" ? v.dev_bps > limit_pct * 100 : null);

export interface Row { limit_pct: number; earlier: number; february_refused: number; february_refused_with_second_source: number; cases_refused: number; quiet_marks_judged: number; quiet_marks_closed: number; quiet_closed_pct: number; quiet_cases_without_any: number; quiet_cases: number; loans: ReturnType<typeof realLoans>; loans_with_second_source: ReturnType<typeof realLoans> }
export function table(limits = LIMITS, lengths = LENGTHS): Row[] {
  return lengths.flatMap((earlier) => {
    const quiet = quietPrices.map((p) => verdicts(p, undefined, ruleWith(OURS.limit_pct, earlier), earlier)).filter((v) => summary(v.map(closedAt(OURS.limit_pct))).judged >= DAY);
    return limits.map((limit_pct) => {
      const rule = ruleWith(limit_pct, earlier), marks = quiet.map((v) => summary(v.map(closedAt(limit_pct)))), judged = marks.reduce((n, m) => n + m.judged, 0), closed = marks.reduce((n, m) => n + m.refused, 0);
      return {
        limit_pct, earlier, february_refused: loansOf(FEBRUARY, rule).filter((l) => l.refused).length, february_refused_with_second_source: loansOf(FEBRUARY, asked(rule)).filter((l) => l.refused).length,
        cases_refused: stored.filter((id) => refusedCase(id, rule, earlier)).length,
        quiet_marks_judged: judged, quiet_marks_closed: closed, quiet_closed_pct: Math.round((closed / judged) * 1e5) / 1e3, quiet_cases_without_any: marks.filter((m) => !m.refused).length, quiet_cases: marks.length,
        loans: realLoans(rule, true), loans_with_second_source: realLoans(rule, false),
      };
    });
  });
}

/** What RULES.md calls the region, its edge, and better than ours. */
export function compare(rows: Row[]) {
  const at = (limit?: number, earlier?: number) => rows.find((r) => r.limit_pct === limit && r.earlier === earlier), ours = at(OURS.limit_pct, OURS.earlier)!, name = (r: Row) => `${r.limit_pct}% of ${r.earlier}`;
  const region = (loans: "loans" | "loans_with_second_source", february: "february_refused" | "february_refused_with_second_source") => {
    const inside = (r?: Row) => !!r && r[february] === 3 && r[loans].passed >= ours[loans].passed, l = LIMITS.indexOf(ours.limit_pct), n = LENGTHS.indexOf(ours.earlier);
    return { settings: rows.filter(inside).length, outside: rows.filter((r) => !inside(r)).map(name), ours_at_its_edge: [at(LIMITS[l - 1], ours.earlier), at(LIMITS[l + 1], ours.earlier), at(ours.limit_pct, LENGTHS[n - 1]), at(ours.limit_pct, LENGTHS[n + 1])].some((r) => !inside(r)) };
  };
  // More is better, so the closed share counts with a minus.
  const counts: Record<string, (r: Row) => number> = { "February's loans refused": (r) => r.february_refused, "cases refused": (r) => r.cases_refused, "quiet days closed, %": (r) => -r.quiet_marks_closed / r.quiet_marks_judged, "real loans passed": (r) => r.loans.passed }, each = Object.values(counts);
  const beats = rows.filter((r) => each.every((f) => f(r) >= f(ours)) && each.some((f) => f(r) > f(ours))), more = rows.filter((r) => r.cases_refused > ours.cases_refused);
  return {
    region: { without_second_source: region("loans", "february_refused"), with_second_source: region("loans_with_second_source", "february_refused_with_second_source") },
    beat_ours: { settings: beats.length, which: beats.map(name) },
    refuse_more_cases_than_ours: { settings: more.length, of_these_closed_no_longer: more.filter((r) => counts["quiet days closed, %"](r) >= counts["quiet days closed, %"](ours)).length },
    best_on_each_count: Object.fromEntries(Object.entries(counts).map(([k, f]) => { const top = Math.max(...rows.map(f)), who = rows.filter((r) => f(r) === top); return [k, { best: Math.round(Math.abs(top) * (k.endsWith("%") ? 1e5 : 1)) / (k.endsWith("%") ? 1e3 : 1), settings: who.length, ...(who.length < 20 ? { which: who.map(name) } : {}) }]; })),
  };
}

/** Steps of the shading: the share of the quiet days in which the rule would have been closed, in percent. */
const STEPS = [0.1, 0.5, 1, 2, Infinity];
const COLOURS = {
  "settings.svg": { ink: "#13212e", muted: "#4d5d6c", line: "#cfd7de", card: "#fff", bad: "#f2701d", shades: ["#f4f2fc", "#ddd5f6", "#b9a9ec", "#7052d5", "#3f2a94"], text: ["#13212e", "#13212e", "#13212e", "#fff", "#fff"] },
  "settings-dark.svg": { ink: "#e8edf2", muted: "#a5b3c0", line: "#3a4a59", card: "#13212e", bad: "#e8590c", shades: ["#1f2d3f", "#34335f", "#50439a", "#8a70e6", "#cfc3fb"], text: ["#e8edf2", "#e8edf2", "#fff", "#13212e", "#13212e"] },
};
/** One cell for each setting, in the style of docs/img/attack.svg. */
export function picture(rows: Row[], c: (typeof COLOURS)["settings.svg"]): string {
  const W = 46, H = 42, X = 136, Y = 172, x = (r: Row) => X + LIMITS.indexOf(r.limit_pct) * W, y = (r: Row) => Y + LENGTHS.indexOf(r.earlier) * H;
  const text = (x: number, y: number, size: number, words: string | number, more = "") => `<text x="${x}" y="${y}" font-size="${size}" ${more}>${words}</text>`, mid = 'text-anchor="middle"', bold = 'font-weight="700"', grey = `fill="${c.muted}"`;
  const ours = rows.find((r) => r.limit_pct === OURS.limit_pct && r.earlier === OURS.earlier)!, cases = rows.map((r) => r.cases_refused);
  const cell = (r: Row) => {
    const s = STEPS.findIndex((top) => r.quiet_closed_pct < top), out = r.loans.passed < ours.loans.passed;
    return `<rect x="${x(r) + 1}" y="${y(r) + 1}" width="${W - 2}" height="${H - 2}" rx="4" fill="${c.shades[s]}"/>${text(x(r) + W / 2, y(r) + 29, 22, r.cases_refused, `fill="${c.text[s]}" ${mid}${r === ours ? ` ${bold}` : ""}`)}${out ? `<rect x="${x(r) + 3}" y="${y(r) + 3}" width="${W - 6}" height="${H - 6}" rx="3" fill="none" stroke="${c.bad}" stroke-width="3" stroke-dasharray="6 4"/>` : ""}`;
  };
  const ends = ["under 0.1%", "to 0.5%", "to 1%", "to 2%", "more"];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 620" font-family="Segoe UI,Helvetica Neue,Helvetica,Arial,sans-serif" fill="${c.ink}">
<rect x="1" y="1" width="798" height="618" rx="12" fill="${c.card}" stroke="${c.line}" stroke-width="2"/>
${text(20, 46, 30, `The same rule with ${rows.length} settings`, bold)}
${text(20, 80, 23, `Number in a cell: attacks refused, of ${stored.length}. All refuse February's.`, grey)}
${text(20, 126, 21, "Earlier", grey)}${text(20, 152, 21, "prices", grey)}${text(X, 126, 21, "Refuses a price further away than, %", grey)}
${LIMITS.map((l, i) => text(X + i * W + W / 2, 160, 19, l, `${mid} ${l === OURS.limit_pct ? bold : grey}`)).join("")}
${LENGTHS.map((n, i) => text(X - 16, Y + i * H + 28, 21, n, `text-anchor="end" ${n === OURS.earlier ? bold : grey}`)).join("")}
${rows.map(cell).join("\n")}
<rect x="${x(ours) - 1}" y="${y(ours) - 1}" width="${W + 2}" height="${H + 2}" rx="5" fill="none" stroke="${c.ink}" stroke-width="5"/>
${text(20, 508, 21, "Share of the quiet days in which it is closed, less is better:", grey)}
${ends.map((words, i) => `<rect x="${20 + i * 152}" y="522" width="26" height="26" rx="4" fill="${c.shades[i]}" stroke="${c.line}"/>${text(54 + i * 152, 542, 20, words)}`).join("")}
<rect x="22" y="570" width="24" height="24" rx="4" fill="none" stroke="${c.ink}" stroke-width="5"/>${text(56, 590, 21, "Ours")}
<rect x="174" y="570" width="24" height="24" rx="3" fill="none" stroke="${c.bad}" stroke-width="3" stroke-dasharray="6 4"/>${text(208, 590, 21, "Passes fewer of the 912 real loans than ours")}
</svg>
`;
}
/** Every file that this script writes. */
export function files(rows = table()): Record<string, string> {
  const top = { settings: rows.length, limits_pct: LIMITS, earlier_prices: LENGTHS, ours: OURS, ...compare(rows) };
  return { "results.json": `${JSON.stringify(top, null, 1).slice(0, -2)},\n "rows": [\n${rows.map((r) => `  ${JSON.stringify(r)}`).join(",\n")}\n ]\n}\n`, ...Object.fromEntries(Object.entries(COLOURS).map(([name, c]) => [name, picture(rows, c)])) };
}

if (import.meta.main) {
  const rows = table(), { beat_ours, region } = compare(rows);
  for (const [name, text] of Object.entries(files(rows))) writeFileSync(here(name), text);
  for (const earlier of LENGTHS) console.table(rows.filter((r) => r.earlier === earlier).map((r) => ({ "limit, %": r.limit_pct, "earlier prices": r.earlier, "February, of 3": r.february_refused, [`cases, of ${stored.length}`]: r.cases_refused, "quiet days closed, %": r.quiet_closed_pct, "without a false alarm, of 16": r.quiet_cases_without_any, "real loans passed": r.loans.passed, "with the second source": r.loans_with_second_source.passed })));
  console.log(`${rows.length} settings. In the region: ${region.without_second_source.settings}, with the second source ${region.with_second_source.settings}. Better than ours on this data: ${beat_ours.settings}.`);
}
