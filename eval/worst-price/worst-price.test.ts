// Offline, needs nothing installed:  node --test eval/worst-price/worst-price.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { type Asset, type Case, compute, counts, left, moves, odd, planned, sides, table, windowOf } from "./worst-price.ts";

const text = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8").replace(/\r\n/g, "\n"), page = text("README.md");
const asset = (low: bigint, high: bigint, factor = 5_000_000n): Asset => ({ b_rate: 10n ** 12n, d_rate: 10n ** 12n, c_factor: factor, l_factor: 10_000_000n, low, high });
const passes = (p: Parameters<typeof sides>[0], of: Record<string, Asset>, first = false) => { const { covers, owes } = sides(p, (a) => of[a], first); return covers >= owes; };

test("collateral counts at the lowest price and debt at the highest, to the last unit", () => {
  const p = (debt: number) => ({ collateral: { XLM: "1000" }, debts: { USDC: String(debt) } }), of = { XLM: asset(8n, 10n), USDC: asset(9n, 10n) };
  assert.deepEqual([passes(p(400), of), passes(p(401), of)], [true, false]); // 1000 × 0.5 × 8 = 4000 = 400 × 10
  assert.equal(passes(p(400), { ...of, USDC: { ...of.USDC, d_rate: 10n ** 12n + 1n } }), false); // rounded against the borrower
});

test("lending and owing the same asset is netted, which the first form did not do", () => {
  const same = { collateral: { USDC: "1000" }, debts: { USDC: "500" } }, of = { USDC: asset(9n, 10n) };
  assert.deepEqual([passes(same, of), passes(same, of, true)], [true, false]);
});

test("what counts is what counts for the lock", () => {
  const p = (debt: number, collateral: number) => ({ debts: { USDC: String(debt) }, collateral: { XLM: String(collateral) } });
  assert.deepEqual([counts(p(100, 100), p(101, 100)), counts(p(100, 100), p(100, 99)), counts(p(100, 100), p(50, 50)), counts(p(100, 100), p(50, 49)), counts(p(100, 100), p(100, 150))], ["loan", "withdrawal", null, "withdrawal", null]);
});

test("a window ends where the engine's does, and one odd round stays in it for 19 more", () => {
  const every = (step: number) => Array.from({ length: 30 }, (_, i) => ({ ts: 100_000 - step * i, price: 1n }));
  assert.deepEqual([windowOf(every(300), 20).length, windowOf(every(600), 20).length], [20, 11]);
  const jump = [...Array(25).fill(100n), 200n, ...Array(25).fill(100n)].map((price, i) => ({ ts: 300 * i, price })), m = moves(jump, 20);
  assert.deepEqual([m[6].below, m.filter((x) => x.above === 1).length], [0.5, 19]);
  assert.deepEqual([odd(jump).outside, odd(jump).alone], [1, 1]);
});

test("a sudden lie leaves nothing, a held one everything", () => {
  const sudden = [100, ...Array(19).fill(1)], held = Array(20).fill(100), climb = [100, 50, 10, 1.3, ...Array(16).fill(1)];
  assert.deepEqual([left(sudden, 1, 4), left(held, 1, 20)], [0, 99]);
  assert.deepEqual([left(climb, 1, 4) > 0.075, left(climb, 1, 7) > 0.075, planned(climb, 1, 7)], [true, false, false]);
});

const r = compute();
test("results.json is what the script gives", () => assert.deepEqual(JSON.parse(JSON.stringify(r)), JSON.parse(text("results.json"))));

test("the page says what the results say", () => {
  const w = r.real_loans.windows, { all, loans, by_pool } = w["95"], less = r.quiet_days.borrow_less_pct_with_XLM_as_collateral_and_USDC_as_debt.thirteen_months["95"], xlm = r.quiet_days.odd_rounds.the_pools_feed_thirteen_months;
  const says = [
    `refused ${all.refused} of ${all.asked} real requests that the current lock lets through (${all.pct}%)`, `${loans.refused} of the ${loans.asked} new loans (${loans.pct}%), which is above our own 5% line.** They came from ${all.people_refused} of ${all.people} people, and none was above $${all.largest_refused_usd}`,
    `borrow ${less.median.toFixed(1)}% less on a normal day`, `it is ${less.p95.toFixed(1)}%, one in 1,000 ${less["p99.9"].toFixed(1)}%`, `lent ${r.february["95"].all_pct.toFixed(1)}% of what was borrowed`,
    ...Object.keys(w).map((k) => `| ${k} | ${w[k].all.refused} | ${r.elsewhere.gains_nothing_as_planned[k]} | ${r.elsewhere.gains_nothing[k]} |`), `${r.elsewhere.gains_nothing_as_planned["95"]} of ${r.elsewhere.cases} is our number`,
    `BLNT Fixed it refuses ${by_pool["BLNT Fixed"].refused} of ${by_pool["BLNT Fixed"].asked}`, `XLM had ${xlm.XLM.outside} rounds more than 7.5% off, ${xlm.XLM.alone} of them alone`, `${((100 * xlm.XLM.fewer_than_19_before) / xlm.XLM.rounds).toFixed(1)}% of rounds`,
  ];
  for (const s of says) assert(page.includes(s), s);
  assert.equal(xlm.USDC.outside + xlm.EURC.outside, 0);
  assert(all.furthest_from_the_limit_of_the_refused! <= 1.0004 && all.would_pass_if_smaller_by_pct["at most 1"] === 5);
  assert.deepEqual([r.real_loans.position_missing, r.real_loans.fail_blends_own_test_at_the_newest_price, all.cannot_tell], [0, 0, 0]);
});

test("a request with too short a past counts as refused, and there was none", () => {
  const months = r.quiet_days.odd_rounds.the_pools_feed_thirteen_months.XLM as Record<string, number>, real = r.real_loans as Record<string, unknown>;
  assert.deepEqual([r.min_history, real.fewer_than_18_earlier_rounds, r.real_loans.looked_at], [18, 0, 164]);
  assert(page.includes(`${((100 * months.fewer_than_18_before) / months.rounds).toFixed(1)}% of the rounds had fewer, ${months.fewer_than_18_before.toLocaleString("en")} in all`));
});

test("cases.json is what the script gives, and its numbers alone lead to its answers", () => {
  const list: Case[] = JSON.parse(text("cases.json")), { all } = r.real_loans.windows["95"], real = list.filter((c) => c.real), edges = list.filter((c) => !c.real);
  assert.deepEqual(list, JSON.parse(JSON.stringify(table())));
  for (const c of list) {
    const net = c.assets.map((a) => {
      const n = (((BigInt(a.after.collateral) * BigInt(a.b_rate)) / 10n ** 12n) * BigInt(a.c_factor)) / 10n ** 7n, up = (x: bigint, y: bigint) => (x + y - 1n) / y, owes = up(up(BigInt(a.after.debt) * BigInt(a.d_rate), 10n ** 12n) * 10n ** 7n, BigInt(a.l_factor)), sorted = a.prices.map(BigInt).sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
      return (n - owes) * (n > owes ? sorted[0] : sorted.at(-1)!);
    }).reduce((x, y) => x + y, 0n);
    if (c.counts) assert.equal(net >= 0n ? "passes" : "refused", c.answer);
  }
  assert.deepEqual([real.length, real.filter((c) => c.answer === "refused").length], [170, all.refused]);
  assert.deepEqual(edges.map((c) => c.answer), Array.from({ length: all.refused }, () => ["passes", "refused"]).flat());
  assert(!/[GC][A-Z2-7]{55}|[0-9a-f]{64}/.test(text("cases.json")));
});
