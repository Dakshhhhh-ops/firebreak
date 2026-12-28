import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { type State, wall } from "../../../census/src/wall";
import { isOurs, markOf } from "../lib/rob";
import type { Checked, RobotRun } from "../lib/robot";
import { LastCheck } from "./Robot";

const NOW = Date.parse("2026-12-28T18:00:00Z"), HOUR = 3_600_000;
const run = (hours: number, ok = true): RobotRun => ({ at: new Date(NOW - hours * HOUR).toISOString(), ok, why: ok ? "" : "RAW <words>", seconds: 28, open: ok ? "a".repeat(64) : null, locked: ok ? "b".repeat(64) : null, site: "x", job: null });
const show = (newest: RobotRun[], last_passed: RobotRun | null = newest.find((r) => r.ok) ?? null) => {
  const c: Checked = { runs: newest.length, passed: 0, newest, last_passed };
  return renderToStaticMarkup(<LastCheck c={c} now={NOW} />);
};
const text = (html: string) => html.replace(/<[^>]+>/g, "").replaceAll("&#x27;", "'");

test("a fresh check that passed is told with both transactions", () => {
  const html = show([run(0.2), run(1, false)]);
  expect(text(html)).toBe("Last checked by our robot 12 minutes ago: the pool without a lock paid, ours refused. All checks");
  for (const x of ["a", "b"]) expect(html).toContain(`/testnet/tx/${x.repeat(64)}`);
});

test("failures and old checks are said, never hidden behind an older success", () => {
  expect(text(show([run(0.5, false), run(1.5), run(2.5)]))).toBe("Last checked by our robot 30 minutes ago: that check failed. The last one that passed was 90 minutes ago: the pool without a lock paid, ours refused. All checks");
  expect(text(show([run(0.5, false), run(1.5, false), run(2.5, false)], run(3)))).toMatch(/^The last three checks by our robot failed, the newest 30 minutes ago\. The last one that passed was 3 hours ago:/);
  expect(text(show([run(0.5, false), run(1.5, false), run(2.5, false)]))).toBe("The last three checks by our robot failed, the newest 30 minutes ago. None has passed so far. All checks");
  expect(text(show([run(7), run(8), run(9)]))).toMatch(/^Our robot has not checked this page for 7 hours\. The last one that passed was 7 hours ago:/);
  expect(text(show([run(5.9)]))).toMatch(/^Last checked/);
  expect(show([run(1, false)])).not.toContain("RAW");
  expect(show([])).toBe("");
});

test("what the robot steals is counted as ours on the wall of thieves, never as a visitor's", () => {
  const bytes = new Uint8Array([1, 2, 3, 4, 5]);
  const count = (automated: boolean, search: string) => {
    const mark = markOf(isOurs(automated, search, undefined), bytes);
    const loan = { mark, run: 0, pair: "visitors" as const, at: "2026-12-28T17:00:00Z", exact: true, wrote: { feed_a: true, feed_b: true } };
    const state: State = { made_at: "2026-12-28T17:01:00Z", trades: "0", offered: 0, keys: {}, loans: [
      { ...loan, key: "GA".padEnd(56, "A"), pool: "open", tx: "a", ok: true, taken: 612.49 },
      { ...loan, key: "GB".padEnd(56, "B"), pool: "locked", tx: "b", ok: false, error: 8, taken: 0 },
    ] };
    const w = wall(state);
    return [w.us.attempts, w.visitors.attempts, w.us.refused + w.visitors.refused];
  };
  // Its browser says that it is automated, and its address has "?us". Each of the two is enough.
  expect([count(true, ""), count(false, "?us"), count(true, "?us")]).toEqual([[1, 0, 1], [1, 0, 1], [1, 0, 1]]);
  expect(count(false, "")).toEqual([0, 1, 1]);
});
