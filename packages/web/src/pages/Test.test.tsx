import { existsSync, readFileSync } from "node:fs";
import { standIn } from "../../../../scripts/browser-tests/stand-in";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import type { Own, Verdict } from "../test/own";
import { Compared, HOLDS, Judged, outcome, record, short, Test } from "./Test";
import { useKept } from "../lib/done";
import type { Noticed, Planted } from "../test/planted";
import { Found, tally } from "./TestBreak";
import { totals } from "./TestClaims";

const a: Own = { who: "both", times: 100, rounds: 20, brings: 100, asks: 5000 }, no = { answer: { ok: false, by: "error", why: 8 }, lost: 0 } as const, paid = { answer: { ok: true }, lost: 4900 } as const;
const each = (from: number): Verdict["each"] => Array.from({ length: 26 }, (_, i) => (i >= from ? paid : no));

test("before a press the page says what is real, what is simulated, and shows no numbers", () => {
  const html = renderToStaticMarkup(<Test arg="" />);
  expect(html).toContain("The contract files are real.</strong> Prices, tokens, the insurance fund and signatures are simulated here in your browser.");
  expect(html).toContain("Attack the lock");
  expect(html).not.toContain("tries run");
});
test("the sentence about its limit is the README's", () => {
  const readme = readFileSync(new URL("../../../../README.md", import.meta.url), "utf8").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  expect(readme).toContain(HOLDS);
  expect(renderToStaticMarkup(<Judged a={a} v={{ lock: paid, open: paid, each: each(20) }} />)).toContain(HOLDS);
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
  expect(outcome({ ...run, tally: { one: { ...row, tries: 8, got: 0 }, long: { ...row, tries: 2, got: 1 } } })).toBe("10 tries: among 8 lies that the lock should stop we found none that got through. At its known limits 1 of 2 did, and took $0.");
  expect(outcome({ ...run, tally: { one: { ...row, tries: 8, got: 1, lost: 12 } } })).toContain("1 lie got $12.00 past the lock");
  expect(short({ ...run, tally: {}, trouble: "x" })).toBe("Broke off after 10 tries");
});
test("what couldn't be checked is not counted as passed", () => {
  const c = { asked: 5, same: 3, different: [{ hash: "a", why: "b" }], unreachable: 1, why: "x", requests: 1 };
  expect(totals([{ pass: true, detail: "" }, { pass: false, detail: "" }, { unknown: "" }, "checking", undefined], { records: { of: 5, note: "", c, over: true }, "attack-log": { of: 0, note: "", c: null, over: true, trouble: "x" } })).toEqual({ passed: 4, failed: 2, unreachable: 3 });
});
test("a finished run marks its step of the tour, with the losses at the known limits, and a run without a try doesn't", () => {
  const Kept = () => <>{useKept().done.test?.result ?? "nothing"}</>, seen = () => renderToStaticMarkup(<Kept />);
  const row = { refused: 0, gotWithout: 0, without: 0, worst: null }, run = { stage: "over", seed: 1, limit: 10, ms: 1, workers: 1 } as const;
  record({ ...run, tries: 0, tally: {}, trouble: "offline" });
  expect(seen()).toBe("nothing");
  record({ ...run, tries: 10, tally: { one: { ...row, tries: 7, got: 0, lost: 0 }, long: { ...row, tries: 3, got: 2, lost: 5000 } } });
  expect(seen()).toBe("10 tries, 0 past the lock, 2 of 3 at its known limits ($5,000)");
});
test("a broken lock: noticed, not noticed, and one that couldn't run", () => {
  const p: Planted = { id: "P02", what: "engine", harm: "Shadow mode freezes the pool.", from: "a", to: "b", sha256: "", terminal: "policy: x" }, show = (r: Noticed, q: Planted | null = p) => renderToStaticMarkup(<Found p={q} r={r} />);
  expect(show({ tries: 3, test: "Nobody can steal", said: "it went through" })).toContain("Noticed after 3 tests");
  expect(show({ tries: 1400, test: null, said: null })).toMatch(/Not noticed in 1,400 tests[^]*emergency stop[^]*policy: x/);
  expect(show({ tries: 1400, test: null, said: null }, null)).toContain("Nothing wrong in 1,400 tests");
  expect(tally({ real: { tries: 1, test: null, said: null }, A: { tries: 1, test: "x", said: "y" }, B: { tries: 9, test: null, said: null }, C: { tries: 0, test: null, said: null, trouble: "x" } })).toEqual({ tried: 2, noticed: 1 });
});
test("the page says what was compared with Stellar's host, its limits too, or nothing at all", () => {
  expect(renderToStaticMarkup(<Compared c={null} />)).toBe("");
  const html = renderToStaticMarkup(<Compared c={{ cases: 102000, transactions: 400000, run: "https://x" }} />);
  expect(html).toContain("No difference found in 102,000 cases");
  expect(html).toContain("A missing signature and another failure without a number count as the same answer.");
  // If the stand-in has changed since, the comparison has to run again.
  const f = new URL("../../../../eval/browser-tests/results.json", import.meta.url);
  if (existsSync(f)) expect(JSON.parse(readFileSync(f, "utf8")).standIn).toBe(standIn());
});
