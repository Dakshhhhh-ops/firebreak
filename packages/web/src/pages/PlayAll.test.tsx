import { expect, test, vi } from "vitest";
import type { Pair } from "../lib/door";
import type { Lie, Run } from "../lib/rob";

const asked: Lie[] = [];
let trouble: string | undefined;
vi.mock("../lib/rob", async (real) => ({ ...(await real<typeof import("../lib/rob")>()), rob: async (_: Pair, lie: Lie, show: (r: Partial<Run>) => void) => { asked.push(lie); show({ stage: "over", trouble }); } }));
const { playAll } = await import("./Rob");
const d = {} as Pair;

test("one press plays the sudden lie, then the one that beats the lock, and a second press meanwhile does nothing", async () => {
  await Promise.all([playAll(d, d, 1), playAll(d, d, 1)]);
  expect(asked).toEqual(["all", "always"]);
});

test("after a first run that went wrong it stops, so that the visitor sees why, and can be pressed again", async () => {
  asked.length = 0;
  trouble = "No network.";
  await playAll(d, d, 1);
  await playAll(d, d, 1);
  expect(asked).toEqual(["all", "all"]);
});
