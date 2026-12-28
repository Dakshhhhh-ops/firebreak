// Offline, needs nothing installed, about 30 seconds:  node --test eval/settings/settings.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { decide, type RefPrice, type Round } from "../../packages/web/src/lib/decide.ts";
import { cases, compute as attacks, loansOf } from "../attacks-elsewhere/count.ts";
import { compute as quiet, pricesOf, verdicts } from "../attacks-elsewhere/quiet.ts";
import { judge, loadFeed, type Request } from "../real-loans/recompute.ts";
import { compare, files, longer, olderOf, OURS, ruleWith, table } from "./settings.ts";

const text = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8").replace(/\r\n/g, "\n"), rows = table(), ours = rows.find((r) => r.limit_pct === OURS.limit_pct && r.earlier === OURS.earlier)!;

test("our own setting gives the published numbers", () => {
  const { checked } = attacks(), { known, all } = quiet(), real = JSON.parse(text("../real-loans/results.json")), counted = (t: { allowed: number; refused: number; "can't be judged": number }) => ({ passed: t.allowed, refused: t.refused, cannot_judge: t["can't be judged"] });
  assert.equal(ours.cases_refused, checked.real_prices.refused.cases);
  assert.equal(checked.real_prices.all.cases, 16);
  assert.deepEqual([ours.quiet_marks_judged, ours.quiet_marks_closed, ours.quiet_cases_without_any, ours.quiet_cases], [all.judged, all.refused, all.without_any, known.length]);
  assert.deepEqual(ours.loans, counted(real.other_choices["frozen numbers for every pool, no second price"]));
  assert.deepEqual(ours.loans_with_second_source, counted(real.total));
  assert.deepEqual([ours.february_refused, loansOf("yieldblox-2026-02").filter((l) => l.refused).length], [3, 3]);
});

test("the wrapper for long rows agrees with the unchanged code wherever both can run", () => {
  const cfg = JSON.parse(text("../thresholds.json")).policy;
  let asked = 0;
  // Both on the same question: each price series of the quiet days, every loan of the 16 cases and the 912 real loans, with our setting and with each other length up to 19.
  const both = (earlier: number): typeof decide => (now, row, refs, c) => {
    const own = { ...c, records: earlier, min_history: Math.floor(earlier / 2) }, v = decide(now, row, refs, own), w = longer(now, row, refs, own);
    for (const k of ["tripped", "reason", "current", "median", "dev_bps", "history", "refs_used", "ref_dev_bps"] as const) if (v[k] !== w[k]) assert.fail(`${k}: ${v[k]} and ${w[k]}`);
    asked++;
    return v;
  };
  for (const earlier of [5, 8, 10, 15, 19]) for (const c of cases.checked) {
    const p = pricesOf(c.id);
    if (p) verdicts(earlier === 19 ? p : p.slice(-2000), cfg, both(earlier));
    if (c.prices === "real") loansOf(c.id, both(earlier));
  }
  // The 912 real loans, with and without the second source.
  const feeds = { dex: loadFeed("dex"), exchanges: loadFeed("exchanges") }, requests: Request[] = text("../real-loans/requests.jsonl").trim().split("\n").map((l) => JSON.parse(l));
  for (const earlier of [5, 8, 10, 15, 19]) for (const r of requests) for (const l of r.loans) for (const a of new Set([l.asset, ...r.held])) for (const plain of [true, false]) judge(feeds, r.pool, a, r.ledger, r.at, plain, both(earlier), 39);
  assert(asked > 200_000, String(asked));
  assert.deepEqual(ruleWith(OURS.limit_pct, OURS.earlier)(0, [{ price: 1075n, ts: 0 }, ...Array.from({ length: 19 }, (_, k) => ({ price: 1000n, ts: -300 * (k + 1) }))], [], cfg).dev_bps, 750);
  // A second price, a missing price, an old one and too short a row.
  const row = (n: number, now = 1000n) => [{ price: now, ts: 0 }, ...Array.from({ length: n }, (_, k) => ({ price: k === 3 ? 0n : 1000n + BigInt(k), ts: -300 * (k + 1) }))];
  for (const [now, r, refs] of [[0, row(19), [{ price: 2000n, ts: 0, max_age: 600 }]], [900, row(19), []], [0, row(8), []], [0, row(19, 0n), []], [0, [], []], [0, row(1), []]] as [number, Round[], RefPrice[]][]) both(19)(now, r, refs, cfg);
});

test("the prices before the 19 marks fit the marks", () => {
  for (const c of cases.checked) if (c.prices === "real" && c.id !== "yieldblox-2026-02") {
    const p = JSON.parse(text(`../attacks-elsewhere/prices/${c.id}.json`)), first = [...p.loans].sort((a, b) => a.ts - b.ts)[0];
    if (p.rounds) continue;
    // Asked for a moment 7 marks later, the 20th to 26th mark before it are the 13th to 19th of the first loan, which both files have.
    assert.deepEqual(olderOf(c.id, 26)(first.ts + 7 * 300), first.marks.slice(12).map((m: { price: string }) => m.price), c.id);
  }
});

test("the saved table, the pictures and the README are what the script gives", () => {
  for (const [name, saved] of Object.entries(files(rows))) assert.equal(saved, text(name), name);
  const page = text("README.md"), { region, beat_ours, refuse_more_cases_than_ours: more, best_on_each_count: best } = compare(rows), of = (l: number, n: number) => rows.find((r) => r.limit_pct === l && r.earlier === n)!;
  for (const s of [
    `**${beat_ours.settings} of the ${rows.length - 1} other settings do better than ours on this data.**`, `all ${rows.length} settings refuse`, `${Math.min(...rows.map((r) => r.cases_refused))} to ${Math.max(...rows.map((r) => r.cases_refused))} of the 16`,
    `${region.without_second_source.settings} of ${rows.length}`, `${region.with_second_source.settings} with the second source`, `${more.settings} settings refuse one attack more`,
    ...[[7.5, 19], [3, 19], [15, 19], [7.5, 5], [40, 5]].map(([l, n]) => { const r = of(l, n); return `| ${r.cases_refused} | ${((100 * r.quiet_marks_closed) / r.quiet_marks_judged).toFixed(2)}% | ${r.loans.passed} |`; }),
  ]) assert(page.includes(s), `README.md should say: ${s}`);
  assert(!region.without_second_source.ours_at_its_edge && !region.with_second_source.ours_at_its_edge && more.of_these_closed_no_longer === 0 && best["February's loans refused"].settings === rows.length);
});
