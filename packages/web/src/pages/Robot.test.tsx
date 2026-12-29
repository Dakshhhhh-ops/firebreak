import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { type State, wall } from "../../../census/src/wall";
import { isOurs, markOf } from "../lib/rob";
import { type Cause, causeOf, type Checked, type RobotRun } from "../lib/robot";
import { LastCheck } from "./Robot";

const NOW = Date.parse("2026-12-28T18:00:00Z"),
  HOUR = 3_600_000;
/** A check some hours ago: passed, or not and why. */
const run = (hours: number, cause?: Cause, ok = !cause): RobotRun => ({
  cause,
  at: new Date(NOW - hours * HOUR).toISOString(),
  ok,
  why: ok ? "" : "RAW <words>",
  seconds: 28,
  open: ok ? "a".repeat(64) : null,
  locked: ok ? "b".repeat(64) : null,
  site: "x",
  job: null,
});
const show = (all: RobotRun[]) => {
  const c: Checked = {
    runs: all.length,
    passed: 0,
    newest: all.slice(0, 3),
    last_passed: all.find((r) => r.ok) ?? null,
    last_fault: all.find((r) => r.cause === "site") ?? null,
  };
  return renderToStaticMarkup(<LastCheck c={c} now={NOW} />);
};
const text = (html: string) =>
  html
    .split(/<[^>]+>/)
    .join("")
    .replaceAll("&#x27;", "'");

test("a fresh check that passed is told with both transactions", () => {
  const html = show([run(0.2), run(1, "site")]);
  expect(text(html)).toBe(
    "Last checked by our robot 12 minutes ago: the pool without a lock paid, ours refused. All checks",
  );
  for (const x of ["a", "b"]) expect(html).toContain(`/testnet/tx/${x.repeat(64)}`);
});

const PASS = (ago: string) =>
  ` The last one that passed was ${ago} ago: the pool without a lock paid, ours refused. All checks`;
test("a check that failed and an old one are said, never hidden behind an older success", () => {
  expect(text(show([run(0.5, "site"), run(1.5)]))).toBe(
    `Our robot tried 30 minutes ago, and this check failed.${PASS("90 minutes")}`,
  );
  expect(text(show([run(0.5, "site"), run(1.5, "site"), run(2.5, "site"), run(3)]))).toBe(
    `None of the last three checks by our robot passed. It last tried 30 minutes ago, and this check failed.${PASS("3 hours")}`,
  );
  expect(text(show([run(1, "site")]))).toBe(
    "Our robot tried 60 minutes ago, and this check failed. None has passed so far. All checks",
  );
  expect(text(show([run(7), run(8), run(9)]))).toBe(
    `Our robot has not checked this page for 7 hours.${PASS("7 hours")}`,
  );
  expect(text(show([run(7, "site"), run(8)]))).toBe(
    `Our robot has not checked this page for 7 hours. Back then it did not pass.${PASS("8 hours")}`,
  );
  expect(text(show([run(5.9)]))).toMatch(/^Last checked/);
  expect(show([run(1, "site")])).not.toContain("RAW");
  expect(show([])).toBe("");
});

test("a network that is down is not blamed on this page, and hides no fault of ours", () => {
  expect(text(show([run(0.5, "network"), run(1.5)]))).toBe(
    `Our robot tried 30 minutes ago, but Stellar's test network was down. That says nothing about this page.${PASS("90 minutes")}`,
  );
  expect(text(show([run(0.5, "network"), run(1.5, "network"), run(2.5, "network"), run(3)]))).toMatch(
    /^None of the last three checks by our robot passed\. It last tried 30 minutes ago, but Stellar's test network was down\./,
  );
  // Our fault came first and nothing has passed since, also when it is no longer among the last three.
  expect(text(show([run(0.5, "network"), run(1.5, "site"), run(2.5)]))).toContain(
    "A check 90 minutes ago failed because of this page, and none has passed since.",
  );
  expect(text(show([run(0.5, "network"), run(1, "network"), run(1.5, "host"), run(3, "site"), run(4)]))).toContain(
    "A check 3 hours ago failed because of this page, and none has passed since.",
  );
  // A later success has cleared it.
  expect(text(show([run(0.5, "network"), run(1.5), run(2.5, "site")]))).not.toContain("because of this page");
  for (const c of ["host", "robot"] as const)
    expect(text(show([run(1, c)]))).toContain("That says nothing about this page.");
  expect(text(show([run(1, "unclear")]))).toContain("We don't know yet if this page was at fault.");
});

test("the network gets the blame only if it is down when asked, and never for a proven fault", () => {
  const e = { proven: false, checkpoint: false, said: "", down: [], stumbled: [] },
    down = ["the test network's faucet answered 503"];
  expect(causeOf({ ...e, down })).toBe("network");
  expect(causeOf({ ...e, proven: true, down, stumbled: down })).toBe("site");
  // Nothing was wrong with the servers: ours, also if the page says something else.
  expect(
    causeOf({ ...e, said: "Stellar's test network doesn't answer right now. That has nothing to do with our lock." }),
  ).toBe("site");
  // They answer again now, but failed a request during the visit.
  expect(causeOf({ ...e, stumbled: ["friendbot.stellar.org 503"] })).toBe("unclear");
  expect(causeOf({ ...e, said: "Many visitors are using these two pools right now." })).toBe("unclear");
  expect(causeOf({ ...e, checkpoint: true, down })).toBe("host");
});

test("what the robot steals is counted as ours on the wall of thieves, never as a visitor's", () => {
  const bytes = new Uint8Array([1, 2, 3, 4, 5]);
  const count = (automated: boolean, search: string) => {
    const mark = markOf(isOurs(automated, search, undefined), bytes);
    const loan = {
      mark,
      run: 0,
      pair: "visitors" as const,
      at: "2026-12-28T17:00:00Z",
      exact: true,
      wrote: { feed_a: true, feed_b: true },
    };
    const state: State = {
      made_at: "2026-12-28T17:01:00Z",
      trades: "0",
      offered: 0,
      keys: {},
      loans: [
        { ...loan, key: "GA".padEnd(56, "A"), pool: "open", tx: "a", ok: true, taken: 612.49 },
        { ...loan, key: "GB".padEnd(56, "B"), pool: "locked", tx: "b", ok: false, error: 8, taken: 0 },
      ],
    };
    const w = wall(state);
    return [w.us.attempts, w.visitors.attempts, w.us.refused + w.visitors.refused];
  };
  // Its browser says that it is automated, and its address has "?us". Each of the two is enough.
  expect([count(true, ""), count(false, "?us"), count(true, "?us")]).toEqual([
    [1, 0, 1],
    [1, 0, 1],
    [1, 0, 1],
  ]);
  expect(count(false, "")).toEqual([0, 1, 1]);
});
