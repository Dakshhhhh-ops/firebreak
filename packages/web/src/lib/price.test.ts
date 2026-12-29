import { expect, test } from "vitest";
import type { Round } from "./decide";
import { judge } from "./price";

const NOW = 1_798_484_000,
  T = NOW - 200;
const rounds = (newest = 100_000n, n = 20): Round[] =>
  Array.from({ length: n }, (_, i) => ({ price: i ? 100_000n : newest, ts: T - i * 300 }));
const at = (price: bigint, age = 100): Round => ({ price, ts: NOW - age });
const ask = (prices: Round[], second: Round | null = at(100_100n), resolution = 300) =>
  judge({ prices, second, now: NOW, resolution });

test("a quiet price with a second source is fine, in whatever order the feed gives it", () => {
  expect(ask(rounds())).toMatchObject({
    answer: "ok",
    now: 100_000n,
    low: 100_000n,
    high: 100_000n,
    age_seconds: 200,
    rounds: 20,
    missing: 0,
    from_median_bps: 0,
    from_second_bps: 9,
  });
  expect(ask(rounds(103_000n).reverse())).toEqual(ask(rounds(103_000n)));
  expect(ask(rounds(103_000n))).toMatchObject({ answer: "ok", now: 103_000n, high: 103_000n });
});
test("a jump: refused if the second source doesn't show it, a real move if it does", () => {
  expect(ask(rounds(107_600n))).toMatchObject({ answer: "jumped", from_median_bps: 760 });
  expect(ask(rounds(107_600n), at(107_500n))).toMatchObject({
    answer: "ok",
    reason: expect.stringContaining("takes it for real"),
  });
  expect(ask(rounds(), at(90_000n))).toMatchObject({ answer: "sources_differ", from_second_bps: 1111 });
});
test("nothing is called fine that could not be checked", () => {
  expect(ask(rounds(), null)).toMatchObject({ answer: "no_second_source", from_second_bps: null });
  expect(ask(rounds(), at(100_000n, 601)).reason).toContain("10 minutes old");
  expect(ask(rounds(200_000n), null)).toMatchObject({
    answer: "no_second_source",
    reason: expect.stringContaining("just jumped"),
  });
  expect(ask(rounds().map((r) => ({ ...r, ts: r.ts - 401 })))).toMatchObject({ answer: "too_old", age_seconds: 601 });
  expect(ask([])).toMatchObject({ answer: "cannot_judge", now: null, low: null, age_seconds: null });
  expect(ask(rounds(0n)).answer).toBe("cannot_judge");
  expect(ask(rounds(), at(100_000n), 43_200)).toMatchObject({ answer: "cannot_judge", missing: null });
});
test("missing rounds are counted, and with more than one the rule can't judge", () => {
  const r = rounds();
  expect(ask(r.filter((_, i) => i !== 5))).toMatchObject({ answer: "ok", missing: 1 });
  expect(ask(r.filter((_, i) => i !== 5 && i !== 6))).toMatchObject({ answer: "cannot_judge", missing: 2 });
});
