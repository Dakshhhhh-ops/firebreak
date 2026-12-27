// Offline, needs nothing installed:  node --test eval/attacks-elsewhere/count.test.ts
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { decide } from "../../packages/web/src/lib/decide.ts";
import { cases, type Checked, compute, loansJson, loansOf } from "./count.ts";

const text = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8").replace(/\r\n/g, "\n"), json = (f: string) => JSON.parse(text(f));
const result = compute(), page = text("README.md");
const m = (x: number) => `$${(Math.round(x / 1e5) / 10).toFixed(1)} million`;

test("the rules above the dated note are the ones published before the count", () => {
  const before = text("RULES.md").split("\n---\n")[0].trimEnd() + "\n";
  assert.equal(createHash("sha256").update(before).digest("hex"), "8d70826dde51818bb4bcd387dbf59ef2c137ecff8261d0ce71cad49638b32e08");
});

test("every entry we read has one answer and a reason", () => {
  assert.equal(cases.entries.length, cases.list.entries_we_read);
  assert.equal(new Set(cases.entries.map((e) => e.list_index)).size, cases.entries.length);
  for (const e of cases.entries) assert(e.group && e.why.length > 10 && e.date >= "2020", `${e.list_index} ${e.name}`);
});

test("the checked cases are the 20 largest that count, and never at more than the list says", () => {
  const largest = cases.entries.filter((e) => e.group === "counts").sort((a, b) => b.amount_usd! - a.amount_usd!).slice(0, 20);
  assert.deepEqual(cases.checked.map((c) => c.list_index).sort(), largest.map((e) => e.list_index).sort());
  for (const c of cases.checked as (Checked & { sources: { url?: string }[] })[]) {
    assert(c.loss_usd <= largest.find((e) => e.list_index === c.list_index)!.amount_usd!, c.id);
    assert(c.returned_usd <= c.loss_usd && c.sources.some((s) => s.url?.startsWith("https://")), c.id);
  }
  // Every case on Stellar has to be among them.
  for (const e of cases.entries) if (e.group === "counts" && (e as any).chain?.includes("Stellar")) assert(largest.includes(e), e.name);
});

test("the saved prices belong to the saved loans", () => {
  for (const [id, loans] of Object.entries(loansJson)) {
    const p = json(`prices/${id}.json`), known = new Set(loans.map((l) => `${l.tx} ${l.pool} ${l.amount}`));
    for (const l of p.taken ?? p.loans) assert(known.has(`${l.tx} ${l.pool} ${l.amount}`), `${id} ${l.tx}`);
  }
  for (const c of cases.checked) if (c.prices === "real" && c.id !== "yieldblox-2026-02") {
    const p = json(`prices/${c.id}.json`);
    // 19 earlier prices, none missing, none from the loan's own moment or later.
    for (const l of p.rounds ? [] : p.loans) assert(l.marks.length === 19 && l.marks.every((x: any, k: number) => x.price && x.ts === l.ts - 300 * (k + 1)), `${c.id} ${l.tx}`);
    if (p.rounds) for (const l of p.loans) assert(p.rounds[0].ts <= l.ts - 19 * 300, `${c.id}: no price for the first mark of ${l.tx}`);
  }
});

test("a wrong price held for an hour gets through, and so does a feed that stands still", () => {
  const cfg = json("../thresholds.json").policy, [right, wrong] = [394n, 20_927n], ask = (bad: number) => decide(6000, Array.from({ length: 20 }, (_, k) => ({ price: k <= bad ? wrong : right, ts: 6000 - 300 * k })), [], cfg).reason;
  assert.deepEqual([ask(0), ask(9), ask(10), ask(19)], ["Deviation", "Deviation", "Ok", "Ok"]);
  const venus = loansOf("venus-2022-05"), still = venus.filter((l) => l.before === l.read);
  // Two loans of about $100 came minutes after the feed stopped, when the median was still a little higher.
  assert(venus.every((l) => !l.refused) && still.length === venus.length - 2);
});

test("the README shows what count.ts gives", () => {
  const { count: c, checked: k, rows } = result, of = (id: string) => rows.find((r) => r.c.id === id)!;
  const line = (r: (typeof rows)[number]) => page.split("\n").find((l) => l.startsWith("|") && l.includes(`<!-- ${r.c.id} -->`)) ?? "";
  for (const r of rows) assert(line(r).includes(`${(r.c.loss_usd / 1e6).toFixed(1)}`) && line(r).toLowerCase().includes(r.v.answer) && line(r).includes(r.c.prices === "real" ? "real" : r.c.prices === "report" ? "report" : "none"), `README row of ${r.c.id}: ${(r.c.loss_usd / 1e6).toFixed(1)}, ${r.v.answer}`);
  const held = (id: string) => of(id).v.held!;
  for (const s of [
    `**Since 2020 wrong prices took ${m(c.main.usd)} from ${c.main.protocols} lending protocols, in ${c.main.cases} cases. The same rule would have refused ${k.refused.cases} of the ${k.all.cases} largest`,
    `${m(k.refused.usd)} of ${m(k.all.usd)}`, `${m(c.main.returned_usd)} came back`,
    `${m(c.with_stolen_rights.usd)} from ${c.with_stolen_rights.protocols} protocols in ${c.with_stolen_rights.cases} cases`, `${c.own_coin.cases} of the ${c.main.cases} cases (${m(c.own_coin.usd)})`,
    ...Object.entries(c.per_year).map(([y, v]) => `| ${y} | ${v.cases} | ${(v.usd / 1e6).toFixed(1)} | ${(v.returned_usd / 1e6).toFixed(1)} |`),
    ...Object.entries({ own_books: "Own books", real_move: "Real moves", liquidations: "Liquidations", trades: "Trades", stolen_rights: "Stolen rights", cant_tell: "Can't tell" }).map(([g, name]) => `| ${name} | ${c.apart[g].cases} | ${(c.apart[g].usd / 1e6).toFixed(1)} |`),
    `The rule refuses ${k.real_prices.refused.cases} of the ${k.real_prices.all.cases} cases with real prices`, `Without February's attack, it is ${k.without_february.refused.cases} of ${k.without_february.all.cases}`,
    `${m(held("venus-2022-05").refused_usd)} of ${m(held("venus-2022-05").usd)}`,
  ]) assert(page.includes(s), `README.md should say: ${s}`);
});
