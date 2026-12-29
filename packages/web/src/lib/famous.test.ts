// Every answer of the page "Famous thefts, run again" against eval/attacks-elsewhere, by the contract file and by the page's own arithmetic.
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { compute } from "../../../../eval/attacks-elsewhere/count.ts";
import { loansThen, LENT, pricesOf, refusals } from "../../../../eval/attacks-elsewhere/quiet.ts";
import { CONTRACTS } from "../lab/settings";
import { byContract } from "./famous-contract";
import { type Ask, calculated, crashOf, DATA, lineOf, roundsOf, sumUp } from "./famous";

const d = DATA!,
  rows = compute().rows;
const engine = new WebAssembly.Module(readFileSync(new URL(`../../../../${CONTRACTS.engine.file}`, import.meta.url)));
const asked = (asks: Ask[]) =>
  byContract({ engine, policy: d.policy, asks: asks.map((a) => ({ at: a.at, rounds: roundsOf(a) })) });

test("the page has the 20 cases of the count in its order, with its sums, and prices only where the count has real ones", () => {
  expect(d.cases.map((c) => [c.id, c.loss_usd, c.returned_usd, c.prices, c.asks.length])).toEqual(
    rows.map(({ c, v }) => [c.id, c.loss_usd, c.returned_usd, c.prices, v.loans?.length ?? 0]),
  );
});

test("contract and arithmetic give every answer of count.ts, loan by loan", () => {
  let n = 0;
  for (const { c, v } of rows) {
    const { asks } = d.cases.find((x) => x.id === c.id)!;
    if (!v.loans) {
      expect(sumUp(asks, []).verdict).toBe("none");
      continue;
    }
    const loans = [...v.loans].sort((a, b) => a.at - b.at),
      contract = asked(asks);
    expect([c.id, contract.map((a) => a.refused)]).toEqual([c.id, loans.map((l) => l.refused)]);
    expect(asks.map((a) => [a.at, a.tx, a.size, Number(a.prices[0])])).toEqual(
      loans.map((l) => [l.at, l.tx, l.size, l.read]),
    );
    expect([c.id, contract]).toEqual([c.id, calculated(asks, d.policy)]);
    const s = sumUp(asks, contract);
    expect([c.id, s.verdict === "refused"]).toEqual([c.id, v.answer === "refused by the jump rule"]);
    expect(s.share).toBeCloseTo(v.share!, 12);
    n += asks.length;
  }
  expect(n).toBeGreaterThan(400);
});

test("LUNA's crash: all false alarms of quiet.ts there, by the contract too", () => {
  const { asks } = crashOf(d),
    all = refusals(pricesOf("venus-2022-05")!),
    mine = asked(asks);
  expect(mine).toEqual(calculated(asks, d.policy));
  expect(mine.map((a) => a.refused)).toEqual(all.slice(-asks.length).map(Boolean));
  expect(all.slice(-asks.length)).not.toContain(null);
  expect(mine.filter((a) => a.refused).length).toBe(all.filter(Boolean).length);
  for (const id of LENT)
    expect(d.real_loans.find((r) => r.id === id)).toMatchObject({
      judged: loansThen(id).judged,
      refused: loansThen(id).refused,
    });
});

test("the line has the prices in the order of time, and the loans' own", () => {
  const { asks } = d.cases.find((c) => c.id === "cream-2021-10")!,
    line = lineOf(asks);
  expect(line).toHaveLength(19 + asks.length);
  expect(line.every((p, i) => !i || p.ts >= line[i - 1].ts)).toBe(true);
  expect(Math.max(...line.map((p) => p.price))).toBe(Math.max(...asks.map((a) => Number(a.prices[0]))));
});
