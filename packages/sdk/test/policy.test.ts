// policyProblems() against the engine's own valid() rules, one rule at a time.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { maxRefDev, policyProblems, recommendedRefDev, type PolicyJson } from "../src/policy.ts";

const A = { Other: "XLM" };
const ref = (id: string, asset = A) => ({ source: { Sep40: [id, asset] as [string, typeof A] }, max_age: 600 });
const link = (id: string, feed: string) => ({ source: { Chainlink: [id, feed] as [string, string] }, max_age: 600 });
const ok: PolicyJson = {
  feed: "FEED",
  feed_asset: A,
  records: 19,
  min_history: 9,
  max_dev_bps: 750,
  max_age: 600,
  refs: [],
  ref_max_dev_bps: 690,
  require_ref: false,
  level: 2,
  min_hold_ledgers: 360,
  normal_rounds: 6,
  band_bps: 750,
};
const good = (p: Partial<PolicyJson>) => policyProblems({ ...ok, ...p }).length === 0;

describe("policyProblems follows valid() in the engine", () => {
  it("limits the second price distance by the band, only once there is a second price", () => {
    expect(maxRefDev(750)).toBe(697);
    expect(recommendedRefDev(750)).toBe(690);
    expect(good({ refs: [ref("A")], ref_max_dev_bps: 697 })).toBe(true);
    expect(good({ refs: [ref("A")], ref_max_dev_bps: 698 })).toBe(false);
    expect(good({ ref_max_dev_bps: 750 })).toBe(true);
  });

  it("agrees with the contract inequality at every band", () => {
    for (let band = 3; band <= 10_000; band++) {
      const fits = (r: number) => (r + 1) * (10_001 + band) <= (band + 1) * 10_000;
      expect([fits(maxRefDev(band)), fits(maxRefDev(band) + 1)]).toEqual([true, false]);
      expect(recommendedRefDev(band)).toBeGreaterThan(0);
    }
  });

  it("holds every range at its ends", () => {
    const ends: [keyof PolicyJson, number[], number[]][] = [
      ["records", [9, 19], [0, 8, 20, 9.5]],
      ["min_history", [1, 19], [0, 20]],
      ["max_dev_bps", [750], [0, 749]],
      ["max_age", [1], [0]],
      ["ref_max_dev_bps", [1], [0]],
      ["level", [2, 4], [0, 1, 3, 5]],
      ["min_hold_ledgers", [1], [0]],
      ["normal_rounds", [1, 20], [0, 21]],
      ["band_bps", [1, 750], [0, 751]],
    ];
    for (const [k, yes, no] of ends) {
      for (const v of yes) expect([k, v, good({ [k]: v })]).toEqual([k, v, true]);
      for (const v of no) expect([k, v, good({ [k]: v })]).toEqual([k, v, false]);
    }
  });

  it("wants different, independent second prices", () => {
    expect(good({ refs: ["A", "B", "C", "D"].map((x) => ref(x)) })).toBe(true);
    expect(good({ refs: ["A", "B", "C", "D", "E"].map((x) => ref(x)) })).toBe(false);
    expect(good({ refs: [ref("FEED")] })).toBe(false);
    expect(good({ refs: [ref("A"), ref("A", { Other: "BTC" })] })).toBe(false);
    expect(good({ refs: [link("A", "1"), link("A", "2")] })).toBe(true);
    expect(good({ refs: [link("A", "1"), link("A", "1")] })).toBe(false);
    expect(good({ refs: [{ ...ref("A"), max_age: 0 }] })).toBe(false);
    expect(good({ require_ref: true })).toBe(false);
    expect(good({ require_ref: true, refs: [ref("A")] })).toBe(true);
  });

  it("accepts every policy in eval/etherfuse-example.json", () => {
    const { policies } = JSON.parse(
      readFileSync(join(import.meta.dirname, "..", "..", "..", "eval", "etherfuse-example.json"), "utf8"),
    ) as { policies: { policy: PolicyJson }[] };
    expect(policies.map((p) => policyProblems(p.policy))).toEqual(policies.map(() => []));
  });
});
