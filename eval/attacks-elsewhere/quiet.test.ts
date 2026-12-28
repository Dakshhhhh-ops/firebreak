// Offline, needs nothing installed:  node --test eval/attacks-elsewhere/quiet.test.ts
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { gunzipSync } from "node:zlib";
import { cases, loansOf } from "./count.ts";
import { compute, LENT, loansThen, pricesOf, refusals, summary } from "./quiet.ts";

const file = (f: string) => new URL(f, import.meta.url), page = readFileSync(file("README.md"), "utf8");
const at = (n: number, price: string) => Array<string>(n).fill(price);

test("a jump that stays is refused for ten marks, one that goes back for one, and 7.5% itself passes", () => {
  assert.deepEqual(summary(refusals([...at(19, "1000"), ...at(20, "1200")])), { marks: 20, judged: 20, refused: 10, share: 0.5, times: 1, longest_minutes: 50 });
  assert.equal(summary(refusals([...at(19, "1000"), "1200", ...at(19, "1000")])).refused, 1);
  assert.deepEqual([refusals([...at(19, "1000"), "1075"]), refusals([...at(19, "1000"), "1076"])], [[false], [true]]);
});

test("without a price, or with fewer than nine earlier ones, a mark is not counted as allowed", () => {
  assert.deepEqual(refusals([...at(19, "1000"), null]), [null]);
  assert.deepEqual(refusals([...Array(11).fill(null), ...at(8, "1000"), "1000"]), [null]);
  assert.deepEqual(refusals([...Array(10).fill(null), ...at(9, "1000"), "1000"]), [false]);
  assert.deepEqual(summary([true, null, true, true, false]), { marks: 5, judged: 4, refused: 3, share: 0.75, times: 2, longest_minutes: 10 });
});

test("the saved prices are 30 days of the source that we judged, and end an hour before the first loan", () => {
  for (const name of readdirSync(file("quiet/"))) {
    const q = JSON.parse(gunzipSync(readFileSync(file(`quiet/${name}`))).toString()), id = name.replace(".json.gz", ""), saved = existsSync(file(`prices/${id}.json`)) && JSON.parse(readFileSync(file(`prices/${id}.json`), "utf8"));
    assert(cases.checked.some((c) => c.id === id), id);
    assert.equal(q.prices.length, 30 * 288 + 19, id);
    const loan = saved ? Math.min(...saved.loans.map((l: { ts: number }) => l.ts)) : Date.parse("2026-08-30T12:49:39Z") / 1000;
    assert.equal(q.from + 300 * (q.prices.length - 1), loan - 3600, id);
    if (saved) assert.deepEqual([q.asset, q.asked ?? q.feed], [saved.asset, saved.asked ?? saved.feed], id);
  }
  assert.equal(pricesOf("yieldblox-2026-02")!.length, 30 * 288 + 19);
  assert(loansOf("yieldblox-2026-02").length > 0);
});

test("the page has the numbers of this count", () => {
  const { rows, all } = compute(), part = page.split("## False alarms")[1].split("\n## ")[0];
  for (const r of rows) {
    const line = part.split("\n").find((l) => l.includes(`<!-- ${r.id} -->`));
    if ("no_data" in r) assert(!line && part.includes(`<!-- no data: ${rows.filter((x) => "no_data" in x).map((x) => x.id).join(", ")} -->`), r.id);
    else assert(line?.includes(`| ${r.judged.toLocaleString("en-US")} | ${r.refused.toLocaleString("en-US")} | ${(r.share * 100).toFixed(2)}% | ${r.times} | ${r.longest_minutes} |`), `${r.id}: ${JSON.stringify(r)}`);
  }
  assert(part.includes(`**${all.without_any} of ${all.cases}**`), JSON.stringify(all));
  const loans = LENT.map(loansThen), sum = (f: (l: (typeof loans)[number]) => number) => loans.reduce((n, l) => n + f(l), 0);
  assert(part.includes(`**${sum((l) => l.refused.length)} of ${sum((l) => l.judged).toLocaleString("en-US")} real loans**`), JSON.stringify(loans.map((l) => [l.all_loans, l.judged, l.refused.length])));
  for (const l of loans) for (const tx of l.refused) assert(part.includes(tx), tx);
});
