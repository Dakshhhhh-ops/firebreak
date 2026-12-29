import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import settings from "../generated/poolsettings.json";
import visitors from "../generated/visitors.json";
import type { Settings } from "../lib/loan";
import { attack, TryLie } from "./TryLie";

const show = (times: number, lasting = false) => renderToStaticMarkup(<TryLie times={times} lasting={lasting} />);
const plain = (html: string) =>
  html
    .replace(/<!-- -->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const at = (times: number, lasted: boolean) =>
  attack(settings as unknown as Settings, BigInt(visitors!.collateral), visitors!.prices.normal, times, lasted);

test("from twice to 100 times the true price the lock pays the thief nothing and the honest borrower everything. When the lie has lasted, it pays the thief like the pool without a lock", () => {
  const honest = at(1, false);
  expect(honest.locked).toBe(honest.open);
  expect(honest.open).toBeLessThan(honest.worth);
  for (let times = 2, before = honest.open; times <= 100; times++) {
    const now = at(times, false),
      later = at(times, true);
    expect(now).toMatchObject({ locked: 0, honest: honest.open });
    expect(now.open).toBeGreaterThan(before);
    expect(later.locked).toBe(now.open);
    before = now.open;
  }
});

test("the page says so in words, for eyes and for screen readers", () => {
  expect(plain(show(100))).toContain(
    "Without a lock $138.27 stolen With Firebreak $0 stolen, loan refused Refused: the 19 prices before the jump say $1.06. An honest loan of $1.38 still goes through.",
  );
  expect(show(100)).toContain(
    'aria-valuetext="$105.70, 100 times the true price. The pool without a lock lends $138.27. The pool with Firebreak lends $0."',
  );
  expect(plain(show(100, true))).toContain(
    "With Firebreak $138.27 stolen The lock pays too. All of the last 20 prices are false",
  );
  expect(plain(show(1))).toContain("No lie yet.");
  expect(plain(show(1))).not.toContain("stolen");
  expect(plain(show(20))).toContain("Calculated in your browser with the lock's own rule.".replaceAll("'", "&#x27;"));
});

test("the handle is where the line ends, in the same box, so at every width", () => {
  for (const lasting of [false, true])
    for (const times of [1, 2, 3, 5, 10, 20, 50, 99, 100]) {
      const html = show(times, lasting),
        end = html.match(/L19 ([\d.e-]+)"/)![1],
        handle = html.match(/<b[^>]*style="bottom:([\d.e-]+)%"/)![1];
      expect(Number(handle) / 100).toBeCloseTo(1 - Number(end), 10);
    }
});
