import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import type { Attempt, Count, Side, Wall } from "../../../census/src/wall";
import { Thieves } from "./Wall";

const none: Count = { attempts: 0, refused: 0, paid: 0, failed: 0, incomplete: 0, taken_open: 0, taken_locked: 0 }, LOAN = 612.4927831;
const side = (n: string, result: Side["result"]): Side => ({ who: "GAAA…AAAA", tx: n.repeat(64), at: "2026-12-28T14:03:56Z", result, error: null, taken: result === "paid" ? LOAN : 0, tries: 1 });
const stole: Attempt = { at: "2026-12-28T14:03:56Z", lie: "all", by_us: false, complete: true, open: side("a", "paid"), locked: side("b", "refused") };
const ours: Attempt = { ...stole, by_us: true, open: side("c", "paid"), locked: side("d", "paid"), lie: "always" };
const us: Count = { ...none, attempts: 21, refused: 14, paid: 7, incomplete: 6, taken_open: 21 * LOAN, taken_locked: 7 * LOAN };
const show = (w: Partial<Wall>) => renderToStaticMarkup(<Thieves again={() => {}} w={{ made_at: "2026-12-28T14:04:14Z", visitors: none, us, newest: [ours], ...w }} />).replace(/<!-- -->/g, "");
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").replaceAll("&#x27;", "'");

test("without a visitor the wall says so, and our own runs are called ours", () => {
  const t = text(show({}));
  expect(t).toContain("No visitor has tried yet. Be the first.");
  expect(t).toContain("Until then, our own test runs");
  expect(t).toContain("Our own test runs are counted apart: 21 attempts (at our lock: 14 refused, 7 paid) and 6 that stopped halfway. They took $2,070.00 from the pool without a lock, which one test emptied, and $690.00 from ours.");
  expect(t).toContain("28 Dec 2026, 14:04 UTC");
  expect(t).not.toMatch(/by visitors/);
});

test("a visitor's attempts stand alone in the numbers and in the list, with their transactions", () => {
  const html = show({ visitors: { ...none, attempts: 3, refused: 2, paid: 1, incomplete: 1, taken_open: 3 * LOAN, taken_locked: LOAN }, newest: [ours, stole] }), t = text(html);
  for (const x of ["3 attempts by visitors", "At the pool with our lock: 2 refused, 1 paid. Another 1 stopped halfway.", "$295.71 taken from the pool without a lock", "$98.57 taken from the pool with our lock"]) expect(t).toContain(x);
  expect(html).toContain(`/testnet/tx/${"a".repeat(64)}`);
  expect(html).toContain(`/testnet/tx/${"b".repeat(64)}`);
  expect(html).not.toContain("c".repeat(64));
  // Money left our pool, so its number is not shown as a good one.
  expect(html.match(/<strong class="bad">/g)).toHaveLength(2);
  expect(t).not.toContain("Be the first");
});

test("what is not known is not called a refusal", () => {
  const odd: Attempt = { ...stole, lie: null, complete: false, open: null, locked: side("e", "failed") }, t = text(show({ visitors: { ...none, incomplete: 1 }, newest: [odd] }));
  for (const x of ["0 attempts by visitors", "none finished. Another 1 stopped halfway.", "Not known", "Not asked", "Failed for another reason"]) expect(t).toContain(x);
  expect(t).not.toMatch(/Refused/);
});
