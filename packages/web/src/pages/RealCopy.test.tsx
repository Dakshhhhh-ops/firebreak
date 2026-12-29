import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import type { Came } from "../real/copy";
import { ASKS, BRINGS, HONEST, type Story, TAKES } from "../real/scene";
import { BOTH, loansSaid, LoansTold, lost, RealCopy, Result, verdict, why } from "./RealCopy";

const yes = (got: number): Came => ({ answer: { ok: true }, got }),
  no = (by: "lock" | "error", n: number | null): Came => ({ answer: { ok: false, by, why: n }, got: 0 });
const s: Story = {
  lie: "one",
  price: 0.115,
  open: { honest: yes(HONEST), early: no("error", null), late: yes(ASKS), around: null },
  lock: { honest: yes(HONEST), early: no("lock", 2), late: no("lock", 2), around: no("error", 1206) },
};
const text = (h: string) =>
  h
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .replaceAll("&#x27;", "'");

test("the page says that it is a copy, that the price is assumed, and who had no part in it, before the button", () => {
  const h = text(renderToStaticMarkup(<RealCopy />)),
    button = h.indexOf("Fake the price");
  for (const x of [
    "This is a copy of",
    "Nothing is sent",
    "The false price is assumed",
    "team had no part in this",
    "doesn't use our lock",
    "the lock is unaudited",
  ]) {
    expect(h).toContain(x);
    expect(h.indexOf(x)).toBeLessThan(button);
  }
  expect(h).toContain("This one beats our lock");
  expect(h.match(/Try a false price on a copy of a real pool/g)).toHaveLength(1);
  expect(h).toMatch(
    /Copied The pool's \$107,000,000.*One XLM at \$0\.1147.*Assumed The false price, 100 times too high\. 10,000 XLM as security, the loans of \$500 and \$50,000/,
  );
  expect(h).not.toMatch(/signatures? of|of 7\b/);
});

test("nothing is shown before it has happened", () => {
  const h = (seen: number) => text(renderToStaticMarkup(<Result s={s} seen={seen} lie="one" />));
  expect(h(1)).not.toContain("The pool's own price rule");
  expect(h(2)).not.toContain("$48,850 lost");
  expect(h(3)).toContain("$48,850 lost");
  expect(h(3)).toContain("The same request around the lock: the pool refused");
});

test("a loss of ours is told as one", () => {
  const long: Story = { ...s, lie: "long", lock: { ...s.lock, late: yes(ASKS) } };
  expect(verdict(long)).toMatch(/^Our lock paid too\. After 100 minutes/);
  const side = { ...s.open, late: yes(TAKES) },
    out: Story = { ...s, lie: "out", open: side, lock: side };
  expect(lost(out, side)).toBeCloseTo(HONEST - (BRINGS - TAKES) * 0.115);
  expect(verdict(out)).toMatch(/^Both let it go/);
  expect(verdict(s)).toBe("Without the lock the copy lent $50,000 for security worth $1,150. With it, nothing.");
});

test("an unknown answer is not called a refusal by our rule", () => {
  expect(why(no("error", 77))).toBe("Refused with error 77");
  expect(why(no("lock", 5))).toBe("The lock refused, reason 5");
});

test("the real loans: what the lock costs is said, and a loan that ends differently is not hidden", () => {
  const t = { from: 1797479461, to: 1798378701, all: 794, same: 793, stayed: 79, repaid: 715, ceiling: 1, worst: 3 },
    h = text(renderToStaticMarkup(<LoansTold t={t} />));
  for (const x of [
    "gave 794 loans from 17 Dec 2026 to 27 Dec 2026",
    "team had no part",
    "793 of 794 end as on the main network",
    "4 of the 79 loans that stayed open are refused",
    "these 4 of 79, and 8 of 21 at BLNT Fixed",
  ])
    expect(h).toContain(x);
  const all = { all: 790, same: 790, stayed: 75, repaid: 715, repaidThrough: 715, refused: [] };
  expect(loansSaid({ without: all, locked: all })).toBe(
    "Without our lock: all 790 end as on the main network. With it: all go through. The 4 loans that it refuses were left out.",
  );
  expect(loansSaid({ without: { ...all, same: 789 }, locked: { ...all, refused: [{ n: 3, answer: "failed" }] } })).toBe(
    "Without our lock: 789 of 790 end as on the main network. With it: 1 refused. The 4 loans that it refuses were left out.",
  );
});

test("12 of 100 is what the two published records give together", () => {
  const json = (f: string) =>
    JSON.parse(readFileSync(new URL(`../../../../eval/${f}/results.json`, import.meta.url), "utf8"));
  const ceiling = Object.values(json("rehearsal") as Record<string, any>)
      .map((p) => p.ceilings?.["5% of the deposits"])
      .filter(Boolean),
    worst = json("worst-price").real_loans.windows["95"].loans;
  expect(ceiling.reduce((n, c) => n + c.stayed_open.loans, 0)).toBe(BOTH.stayed);
  expect(ceiling.reduce((n, c) => n + c.refused.length, 0) + worst.refused).toBe(BOTH.refused);
});
