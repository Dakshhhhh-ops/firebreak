import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import type { Pair } from "../lib/door";
import type { Lie, Run } from "../lib/rob";

const asked: Lie[] = [];
let trouble: string | undefined, loans: Run["loans"];
const finish = vi.hoisted(() => vi.fn());
vi.mock("../lib/done", async (real) => ({ ...(await real<typeof import("../lib/done")>()), finish }));
vi.mock("../lib/rob", async (real) => ({ ...(await real<typeof import("../lib/rob")>()), rob: async (_: Pair, lie: Lie, show: (r: Partial<Run>) => void) => { asked.push(lie); show({ stage: "over", trouble, loans }); } }));
const { CEILING, playAll, Played, Rob } = await import("./Rob");
const d = { loans: [{ symbol: "XLM", amount: "6124927831", usd: 98.57 }] } as Pair;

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

test("an unclear answer of our lock is no try: no box with both results, no line in the table, no mark in the tour. Two clear ones are", async () => {
  trouble = undefined;
  const lent = { hash: "e".repeat(64), verdict: "lent" as const, got: 612.4927831 }, html = () => renderToStaticMarkup(<Rob />);
  loans = { present: lent, new: { hash: "f".repeat(64), verdict: "unclear", got: 0 } };
  await playAll(d, d, 1);
  expect(html()).not.toContain("Your two lies.");
  expect(html().match(/Not tried yet/g)).toHaveLength(3);
  expect(finish).not.toHaveBeenCalled();
  loans = { present: lent, new: { ...loans.new!, verdict: "refused" } };
  await playAll(d, d, 1);
  expect(html()).toContain("Your two lies.");
  expect(html().match(/Not tried yet/g)).toHaveLength(1);
  expect(finish).toHaveBeenCalledOnce();
});

test("after the lie that beats the lock the box shows what an hourly limit let out, as another test. If the lock refused, it doesn't", () => {
  const box = (ours: number) => renderToStaticMarkup(<Played tries={[{ lie: "all", got: { present: 98.57, new: 0 } }, { lie: "always", got: { present: 98.57, new: ours } }]} />);
  expect(box(98.57)).toMatch(/That lie beats our lock\.[^]*In an earlier test of ours, not in this run,[^]*\$6,749 for security worth \$100, and \$499 with a limit of \$500 an hour/);
  expect(box(0)).not.toContain("earlier test");
  const row = readFileSync(new URL("../../../../docs/WORST-PRICE.md", import.meta.url), "utf8").split("\n").find((l) => l.startsWith("| **20 rounds, 95 minutes"))!.split("|").map((x) => x.replaceAll("*", "").trim());
  expect([row[4], row[5]]).toEqual([CEILING.without, CEILING.with]);
});
