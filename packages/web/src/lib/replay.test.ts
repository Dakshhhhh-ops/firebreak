import { expect, test } from "vitest";
import replay from "../generated/replay.json";
import type { Replay } from "./data";
import { type Borrow, borrowsOf, outcome, segments } from "./replay";

const b = (ts: number, usd: number): Borrow => ({ ts, usd, asset: "USDC", amount: usd, tx: "" });
// Times and USDC amounts from docs/SPEC.md section 1. The third amount is made up: only the arithmetic is tested here.
const three = [b(1771719650, 14_000), b(1771719729, 1_000_196), b(1771719867, 9_000_000)];
const FIRST_BAD = 1771719322,
  ACCEPTED = 1771719627;

test("each borrow flips one second before it lands", () => {
  for (const [i, s] of [328, 407, 545].entries()) {
    expect(outcome(three, FIRST_BAD + s - 1).blocked[i]).toBe(true);
    expect(outcome(three, FIRST_BAD + s).blocked[i]).toBe(false);
  }
  for (const [i, s] of [23, 102, 240].entries()) {
    expect(outcome(three, ACCEPTED + s - 1).blocked[i]).toBe(true);
    expect(outcome(three, ACCEPTED + s).blocked[i]).toBe(false);
  }
});

test("blocked and lost money always add up", () => {
  const total = 10_014_196;
  expect(outcome(three, FIRST_BAD)).toEqual({ blocked: [true, true, true], blockedUsd: total, throughUsd: 0 });
  expect(outcome(three, ACCEPTED + 60)).toEqual({
    blocked: [false, true, true],
    blockedUsd: total - 14_000,
    throughUsd: 14_000,
  });
  expect(outcome(three, ACCEPTED + 300)).toEqual({ blocked: [false, false, false], blockedUsd: 0, throughUsd: total });
});

test("price segments are clipped, merged and keep refusals", () => {
  expect(
    segments(
      [
        { ts: 0, price: 1 },
        { ts: 10, price: 1 },
        { ts: 20, price: null },
        { ts: 30, price: 9 },
      ],
      5,
      40,
    ),
  ).toEqual([
    { from: 5, to: 20, price: 1 },
    { from: 20, to: 30, price: null },
    { from: 30, to: 40, price: 9 },
  ]);
});

// The slider moves in seconds; the contracts were run at fixed points. Both must agree at every one of them.
test.skipIf(!replay)("the slider agrees with every contract run in eval/replay-yieldblox.json", () => {
  const r = replay as unknown as Replay;
  const borrows = borrowsOf(r);
  expect(borrows).toHaveLength(3);
  for (const run of r.response_times) {
    const o = outcome(borrows, r.starts[run.start].ts + run.delay_s);
    expect([run.start, run.delay_s, o.blocked]).toEqual([run.start, run.delay_s, run.borrows_blocked]);
    expect(o.blockedUsd).toBeCloseTo(run.blocked_usd, 2);
    expect(o.blockedUsd + o.throughUsd).toBeCloseTo(r.borrowed_usd_without_firebreak, 2);
  }
});
