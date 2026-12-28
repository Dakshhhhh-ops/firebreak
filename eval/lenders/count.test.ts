// Offline, after `npm ci --prefix packages/census`:  node --test eval/lenders/count.test.ts
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { lendAgain, paidBack, type Position, worth } from "./count.ts";

const text = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("the rules are the ones published before the count", () => {
  assert.equal(createHash("sha256").update(text("RULES.md")).digest("hex"), "9bd59035571d0334ab5c20927e757d4c5fdfeaacf41f4ab4cf3af3e1b0b9d9d6");
});

test("an account paid in two currencies counts once, and a contract apart", () => {
  const pay = (account: string, asset: string, amount: number) => ({ account, destination: account, asset, amount });
  const { table } = paidBack([pay("GA", "XLM", 10), pay("GA", "USDC", 1), pay("GB", "USDC", 6), pay("CC", "USDC", 200)], { XLM: 0.2, USDC: 1 });
  assert.deepEqual([table.lenders, table.contracts, table.payments, table.total_usd, table.median_usd, table.less_than_100_usd], [3, 1, 4, 209, 6, 2]);
});

test("deposits and collateral add up, and an asset without a price is marked", () => {
  const reserves = [{ index: 0, price: 2 }, { index: 1, price: null }];
  assert.deepEqual(worth({ 0: 10n }, { 0: 5n }, reserves, () => 0.1), { usd: 3, unpriced: false });
  assert.deepEqual(worth({ 1: 10n }, {}, reserves, () => 0.1), { usd: 0, unpriced: true });
  assert.throws(() => worth({ 7: 1n }, {}, reserves, () => 1));
});

test("each lender falls into one group", () => {
  const at = (who: string, pool: string, usd: number, written = 70_000_000, unpriced = false): Position => ({ who, pool, usd, unpriced, archived: false, written });
  const r = lendAgain(["again", "both", "old", "yb", "dust", "blind", "empty", "none"], [
    at("again", "new", 1), at("both", "yb", 50), at("both", "fixed", 5), at("old", "fixed", 5, 61_426_606), at("yb", "yb", 9), at("dust", "fixed", 0.99), at("blind", "fixed", 0, 70_000_000, true), at("empty", "yb", 0), at("stranger", "new", 100),
  ], "yb", ["new"]);
  assert.deepEqual([r.lend_today, r.lend_again, r.in_a_pool_opened_after_the_payment, r.only_in_yieldblox, r.elsewhere_but_untouched_since], [4, 2, 1, 1, 1]);
  assert.deepEqual(r.without_a_position, { all: 4, only_without_a_price: 1, only_dust: 1, only_empty_entries: 1, no_entry: 1 });
});

test("the README says what the saved result says, and the result names nobody", () => {
  const saved = text("results.json"), { paid_back: p, lend_today: l } = JSON.parse(saved), page = text("README.md"), n = (x: number) => Math.round(x).toLocaleString("en-US"), big = l.paid_100_usd_or_more;
  assert(!/\b[GC][A-Z2-7]{55}\b/.test(saved + page));
  assert.equal(l.all.lend_again + l.all.only_in_yieldblox + l.all.elsewhere_but_untouched_since, l.all.lend_today);
  for (const s of [
    `**${p.lenders} accounts lent to YieldBlox and were paid back. Half got less than $${n(p.median_usd)}. Ten months later, at most ${l.all.lend_again} of them (${l.all.lend_again_pct}%) lend again`,
    `| $${n(p.quarter_got_less_than_usd)}, $${n(p.median_usd)}, $${n(p.quarter_got_more_than_usd)} |`, `| ${p.less_than_100_usd}, ${p.less_than_1000_usd}, ${p.less_than_10000_usd} of ${p.lenders} |`,
    `| ${p.largest_pct_of_money}%, ${p.ten_largest_pct_of_money}% of $${n(p.total_usd)} |`, `| In any of 15 pools | ${l.all.lend_today} |`, `| **${l.all.lend_again}** |`, `| Elsewhere, untouched | ${l.all.elsewhere_but_untouched_since} |`,
    `| Only in YieldBlox | ${l.all.only_in_yieldblox} |`, `it is ${big.lend_again} of ${big.of}. ${l.all.in_a_pool_opened_after_the_payment} of the ${l.all.lend_again} are in pools that opened later. ${l.all.without_a_position.only_dust} have only dust.`, `${p.contracts} accounts are contracts`,
  ]) assert(page.includes(s), `README.md should say: ${s}`);
});
