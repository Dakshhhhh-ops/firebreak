import { expect, test } from "vitest";
import { watch } from "./watch";

test("the shadow watch counts from the committed records, per asset or overall, with no pool named", () => {
  const w = watch();
  const e = w.every_round!,
    b = w.both_feeds!;
  for (const t of Object.values(e.by_asset)) expect(t.passed + t.refused + t.unjudged).toBe(t.rounds);
  // Every refused round is listed, so the list and the counts can't disagree.
  expect(e.refusals.length).toBe(Object.values(e.by_asset).reduce((n, t) => n + t.refused, 0));
  expect(b.passed + b.refused).toBeLessThanOrEqual(b.prices_judged);
  expect(JSON.stringify(w)).not.toMatch(/Fixed|BLNT|YieldBlox|Orbit|Etherfuse|Forex|\bC[A-Z2-7]{55}\b|\$/);
});

test("refusals and alarms are shown when there are some", () => {
  const w = watch({
    every: {
      from: "2026-02-21",
      until_round: "2026-02-22 00:00:00",
      by_asset: { XLM: { rounds: 10, refused: 1, unjudged: 2 } },
      refusals: [{ at: "2026-02-21 12:00:00", asset: "XLM", off_pct: 8 }],
    },
    both: {
      start_utc: "a",
      end_utc: "b",
      status: "ended",
      rounds: 4,
      live: 4,
      prices: { judged: 20, trips: 3, unjudgeable: { too_old: 2 } },
      alarms: 1,
    },
  });
  expect(w.every_round!.by_asset.XLM.passed).toBe(7);
  expect(w.both_feeds!.passed).toBe(15);
  expect(w.both_feeds!.alarms).toBe(1);
});
