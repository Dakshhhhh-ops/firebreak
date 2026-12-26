import { expect, test } from "vitest";
import { defaults, scenarios, simulate, type Scenario, type Settings } from "./resilience";
const run = (scenario: Scenario, opts: Partial<Settings> = {}) => simulate({ ...defaults, scenario, ...opts });

test("10,000 copies leave recovery and incident count unchanged", () => {
  const single = run("storm", { alarms: 1 });
  expect(run("storm")).toEqual({ ...single, duplicates: 9999 });
  expect(single).toMatchObject({ incidents: 1, downtime: 15, restricted: false });
  expect(run("false")).toMatchObject({ incidents: 0, downtime: 0 });
});
test("repeated openings flag review without a cooldown", () => {
  expect(run("repeat")).toMatchObject({ incidents: 4, reviews: 1, downtime: 60 });
  expect(run("repeat", { hold: 60 }).incidents).toBe(1);
});
test("recovery needs fresh consecutive evidence and all assets clear", () => {
  expect(run("outage").downtime).toBe(35);
  expect(run("interrupt").downtime).toBe(30);
  expect(run("neighbour")).toMatchObject({ downtime: 25, incidents: 2 });
  expect(run("crash")).toMatchObject({ restricted: true, downtime: 90 });
});
test("a backup can see the price while the primary is offline", () => {
  expect(run("watcher", { watchers: 1 })).toMatchObject({ incidents: 0, missed: 1 });
  expect(run("watcher", { watchers: 2 })).toMatchObject({ incidents: 1, missed: 0 });
});
test("a late restriction cannot reverse a loan", () => {
  expect(run("race", { delay: 1999 }).loan).toBe("Blocked");
  expect(run("race", { delay: 2000 }).loan).toBe("Allowed");
  expect(run("congestion").loan).toBe("Allowed");
});
test("all presets are deterministic and bounded", () => {
  for (const scenario of Object.keys(scenarios) as Scenario[]) {
    expect(run(scenario)).toEqual(run(scenario));
    expect(run(scenario, { alarms: 1e12 }).duplicates).toBeLessThanOrEqual(19998);
  }
});
