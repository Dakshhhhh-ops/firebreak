import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { type Asset, covered, largest, lockLends, poolLends, range, type Settings } from "./loan";

const root = new URL("../../../../", import.meta.url),
  json = (f: string) => JSON.parse(readFileSync(new URL(f, root), "utf8"));
const s: Settings & {
  largest_loans: {
    prices: "normal" | "always_false";
    pool: string;
    collateral_price: number;
    collateral: string;
    pays: string;
    refuses: string;
  }[];
} = json("deployments/testnet-pool-settings.json");
const price = (usd: number) => BigInt(Math.round(usd * 1e14)),
  TRUTH = price(1.057),
  LIE = price(106.74);
/** The last 20 prices, newest first, of which this many are false. */
const rounds = (wrong: number) => Array.from({ length: 20 }, (_, i) => (i < wrong ? LIE : TRUTH));

test("the largest loans are the ones that the test network named when it was asked", () => {
  expect(s.largest_loans.length).toBeGreaterThanOrEqual(3);
  for (const { prices, pool, collateral_price, collateral, pays, refuses } of s.largest_loans) {
    const at = price(collateral_price),
      all = rounds(prices === "normal" ? 0 : 20),
      lends = pool === "open_pool" ? poolLends : lockLends;
    expect(all[0]).toBe(at);
    const most = largest((n) => lends(s, BigInt(collateral), n, all));
    expect(most, `${prices} ${pool}`).toBeGreaterThanOrEqual(BigInt(pays));
    expect(most, `${prices} ${pool}`).toBeLessThan(BigInt(refuses));
  }
});

test("every loan of the recorded run ends as it did on the ledger", () => {
  const { story, collateral, loans } = json("deployments/testnet-worst-price.json"),
    security = BigInt(collateral),
    big = BigInt(loans[0].amount);
  const windows: Record<string, number> = {
    normal: 0,
    "normal again": 0,
    "every source suddenly false": 1,
    "19 of 20 rounds false": 19,
    "the whole window false": 20,
  };
  let seen = 0;
  for (const { pool, prices, step, answer } of story.steps as {
    pool: string;
    prices: string;
    step: string;
    answer: string;
  }[]) {
    // Only requests for a loan against the whole collateral. The second wallet of the last attack met the hourly ceiling, which isn't part of this rule.
    const asked =
      step.startsWith("THE ATTACK") || step.startsWith("A LOSS")
        ? big
        : BigInt(Math.round(Number(step.match(/([\d.]+) XLM/)?.[1] ?? 0) * 1e7));
    if (pool !== "new" || !asked || !/against|same false minutes/.test(step) || answer === "contract #2") continue;
    expect(lockLends(s, security, asked, rounds(windows[prices])), `${prices}: ${step}`).toBe(answer === "Done");
    if (!/same false minutes/.test(step)) expect(poolLends(s, security, asked, rounds(windows[prices]))).toBe(true);
    seen++;
  }
  expect(seen).toBe(8);
});

test("one lying source of two is enough for a refusal, and so is one true price of 20", () => {
  const security = 15_300_323n,
    honest = largest((n) => poolLends(s, security, n, [TRUTH])),
    greedy = largest((n) => poolLends(s, security, n, [LIE]));
  expect(lockLends(s, security, honest, rounds(1), rounds(0))).toBe(false);
  expect(lockLends(s, security, honest, rounds(1))).toBe(true);
  for (const wrong of [1, 10, 19]) expect(lockLends(s, security, greedy, rounds(wrong))).toBe(false);
  expect(lockLends(s, security, greedy, rounds(20))).toBe(true);
});

test("the worst-price rule answers every case of contracts/firebreak-door as the contract does", () => {
  const all = json("eval/worst-price/cases.json") as {
    answer: string;
    assets: {
      after: { collateral: string; debt: string };
      b_rate: string;
      d_rate: string;
      c_factor: number;
      l_factor: number;
      prices: string[];
    }[];
  }[];
  expect(all.length).toBeGreaterThan(0);
  for (const { answer, assets } of all) {
    // Nothing left the pool there, so the contract didn't ask.
    if (answer === "not looked at") continue;
    const of = assets.map((a): Asset => ({
      has: BigInt(a.after.collateral),
      owes: BigInt(a.after.debt),
      ...range(a.prices.map(BigInt))!,
      b_rate: BigInt(a.b_rate),
      d_rate: BigInt(a.d_rate),
      c_factor: BigInt(a.c_factor),
      l_factor: BigInt(a.l_factor),
      decimals: 7,
      feed_decimals: 14,
    }));
    expect(covered(of)).toBe(answer === "passes");
  }
});
