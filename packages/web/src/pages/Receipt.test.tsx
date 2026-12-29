import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import type { Attempt, Count, Side } from "../../../census/src/wall";
import { asPair } from "../lib/door";
import { remember, type Run, yours } from "../lib/rob";
import { answered, Receipt } from "./Rob";
import { Thieves } from "./Wall";

const id = (c: string) => ({ id: `C${c.repeat(55)}` });
const d = asPair({
  contracts: {
    collateral: id("X"),
    token_xlm: id("U"),
    feed_a: id("A"),
    feed_b: id("B"),
    present_pool: id("E"),
    present_lock: id("F"),
    new_pool: id("G"),
    new_lock: id("H"),
  },
  asset: { code: "sUSTRY", issuer: `G${"A".repeat(55)}` },
  loans: [{ symbol: "XLM", amount: "6124927831", usd: 98.57 }],
  collateral: "15300324",
  small_loan: "50000000",
  prices: { normal: 1.057, bad: 106.74 },
})!;
const key = (c: string) => `G${c.repeat(55)}`,
  h = (c: string) => c.repeat(64);
const html = (run: Run) => renderToStaticMarkup(<Receipt d={d} run={run} choose={() => {}} />).replace(/<!-- -->/g, "");

test("a sudden lie: both keys, both transactions, the paid amount, the failed transaction with error #8, and $0 left our pool", () => {
  const page = html({
    stage: "over",
    keys: { present: key("P"), new: key("N") },
    loans: {
      present: { hash: h("e"), verdict: "lent", got: 612.4927831, answer: "Done" },
      new: { hash: h("f"), verdict: "refused", got: 0, answer: "contract #8" },
    },
  });
  expect(page).toContain(`<code>${key("P")}</code>`);
  expect(page).toContain(`<code>${key("N")}</code>`);
  expect(page).toContain(`Transaction ${h("e")}`);
  expect(page).toContain(`Transaction ${h("f")}`);
  expect(page).toContain("Paid you 612.49 XLM, worth $98.57.");
  expect(page).toContain("The transaction failed with error #8, NotCovered");
  expect(page).toContain("Raw answer: <code>contract #8</code>");
  expect(page).toContain("$0 left the pool with our lock.");
  expect(page).toContain("Choose your own lie");
  expect(page).toContain("Your row on the wall of thieves");
});

test("one lying source: a successful transaction that returns Refused(Abnormal). An answer that isn't a refusal never says $0 left", () => {
  const loan = { hash: h("a"), verdict: "refused" as const, got: 0, answer: "Refused: Abnormal" };
  expect(answered(d, loan)).toBe(
    "The transaction succeeded and the lock returned Refused(Abnormal). Nothing was lent.",
  );
  expect(answered(d, { ...loan, hash: null, answer: "contract #8" })).toMatch(/^Stopped before anything was sent/);
  expect(answered(d, { ...loan, answer: undefined })).toBe("No answer was recorded for this loan.");
  const page = html({
    stage: "over",
    loans: { present: loan, new: { hash: h("b"), verdict: "unclear", got: 0, answer: "contract #1205" } },
  });
  expect(page).toContain("The network answered &quot;contract #1205&quot;");
  expect(page).not.toContain("$0 left");
});

test("no receipt while a run is under way or when nothing was asked", () => {
  expect(html({ stage: "loans", loans: {} })).toBe("");
  expect(html({ stage: "over", trouble: "No network." })).toBe("");
});

test("the visitor's keys are kept for the tab, and the wall puts their row first, marked you", () => {
  const store = new Map<string, string>(),
    s = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
  remember([key("P"), key("N")], s);
  remember([key("P")], s);
  expect(yours(s)).toEqual([key("P"), key("N")]);
  const none: Count = { attempts: 1, refused: 1, paid: 0, failed: 0, incomplete: 0, taken_open: 0, taken_locked: 0 };
  const side = (who: string, tx: string): Side => ({
    who,
    tx: h(tx),
    at: "2026-12-29T12:00:00Z",
    result: "refused",
    error: 8,
    taken: 0,
    tries: 1,
  });
  const try_ = (who: string, tx: string, at: string): Attempt => ({
    at,
    lie: "all",
    by_us: false,
    complete: true,
    open: side(who, tx),
    locked: side(who, String.fromCharCode(tx.charCodeAt(0) + 1)),
  });
  const newest = [
    ...["1", "3", "5", "7", "9"].map((t) => try_("GOTH…ERSS", t, "2026-12-29T13:00:00Z")),
    try_(`${key("N").slice(0, 4)}…${key("N").slice(-4)}`, "a", "2026-12-29T12:00:00Z"),
  ];
  const page = renderToStaticMarkup(
    <Thieves
      w={{ made_at: "2026-12-29T13:00:00Z", visitors: none, us: none, newest }}
      again={() => {}}
      you={yours(s)}
    />,
  );
  expect(page.match(/<tr class="you">/g)).toHaveLength(1);
  expect(page.indexOf('class="you"')).toBeLessThan(page.indexOf(h("1")));
  expect(page).toContain("<strong> (you)</strong>");
});
