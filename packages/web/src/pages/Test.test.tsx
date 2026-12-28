import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import type { Own, Verdict } from "../test/own";
import { Judged, outcome, short, Test } from "./Test";
import { totals } from "./TestClaims";

const a: Own = { who: "both", times: 100, rounds: 20, brings: 100, asks: 5000 }, no = { answer: { ok: false, by: "error", why: 8 }, lost: 0 } as const, paid = { answer: { ok: true }, lost: 4900 } as const;
const each = (from: number): Verdict["each"] => Array.from({ length: 26 }, (_, i) => (i >= from ? paid : no));

test("before a press the page says what is real, what is simulated, and shows no numbers", () => {
  const html = renderToStaticMarkup(<Test arg="" />);
  expect(html).toContain("The contract files are real.</strong> Prices, tokens, the insurance fund and signatures are simulated here in your browser.");
  expect(html).toContain("Attack the lock");
  expect(html).not.toContain("tries run");
});
test("a link brings its seed and number of tries, and nonsense in it does no harm", () => {
  expect(renderToStaticMarkup(<Test arg="123-4000" />)).toMatch(/value="4000"[^]*value="123"/);
  expect(renderToStaticMarkup(<Test arg="x-9999999999" />)).toMatch(/value="10000"[^]*value="1"/);
});
test("beaten, refused, and a loss nobody expected", () => {
  const beaten = renderToStaticMarkup(<Judged a={a} v={{ lock: paid, open: paid, each: each(20) }} />);
  expect(beaten).toContain("You beat it. $4,900 is gone");
  expect(beaten).toContain("holds up to 19 and pays from 20");
  expect(renderToStaticMarkup(<Judged a={{ ...a, rounds: 3 }} v={{ lock: no, open: paid, each: each(20) }} />)).toMatch(/Refused\. You got nothing[^]*not covered at the worst price[^]*Without the lock the same request took \$4,900/);
  expect(renderToStaticMarkup(<Judged a={{ ...a, rounds: 3 }} v={{ lock: paid, open: paid, each: each(3) }} />)).toContain("a mistake of ours");
});
test("the sentence after a run, also if a lie got through or the run broke off", () => {
  const row = { refused: 0, lost: 0, gotWithout: 0, without: 0, worst: null }, run = { stage: "over", seed: 1, limit: 10, ms: 1, workers: 1, tries: 10 } as const;
  expect(outcome({ ...run, tally: { one: { ...row, tries: 8, got: 0 }, long: { ...row, tries: 2, got: 1 } } })).toBe("10 tries: we found none among 8 lies that got past the lock. At its known limits 1 of 2 did.");
  expect(outcome({ ...run, tally: { one: { ...row, tries: 8, got: 1, lost: 12 } } })).toContain("1 lie got $12.00 past the lock");
  expect(short({ ...run, tally: {}, trouble: "x" })).toBe("Broke off after 10 tries");
});
test("what couldn't be checked is not counted as passed", () => {
  const c = { asked: 5, same: 3, different: [{ hash: "a", why: "b" }], unreachable: 1, why: "x", requests: 1 };
  expect(totals([{ pass: true, detail: "" }, { pass: false, detail: "" }, { unknown: "" }, "checking", undefined], { records: { of: 5, note: "", c, over: true }, "attack-log": { of: 0, note: "", c: null, over: true, trouble: "x" } })).toEqual({ passed: 4, failed: 2, unreachable: 3 });
});
