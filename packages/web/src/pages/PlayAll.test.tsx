import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import type { Pair } from "../lib/door";
import type { Lie, Run } from "../lib/rob";

const asked: Lie[] = [];
let trouble: string | undefined, loans: Run["loans"];
const finish = vi.hoisted(() => vi.fn());
vi.mock("../lib/done", async (real) => ({ ...(await real<typeof import("../lib/done")>()), finish }));
vi.mock("../lib/rob", async (real) => ({
  ...(await real<typeof import("../lib/rob")>()),
  rob: async (_: Pair, lie: Lie, show: (r: Partial<Run>) => void) => {
    asked.push(lie);
    show({ stage: "over", trouble, loans });
  },
}));
const { playAll, Played, Rob } = await import("./Rob");
const d = { loans: [{ symbol: "XLM", amount: "6124927831", usd: 98.57 }] } as Pair;

test("one press plays the lie that beats the lock first and ends on the sudden lie, which it refuses. A second press meanwhile does nothing", async () => {
  await Promise.all([playAll(d, d), playAll(d, d)]);
  expect(asked).toEqual(["always", "all"]);
});

const lent = { hash: "e".repeat(64), verdict: "lent" as const, got: 612.4927831 },
  html = () => renderToStaticMarkup(<Rob />).replace(/<!-- -->/g, "");
test("if the first lie goes wrong the second one still runs, and the box at the end says that nothing was clear", async () => {
  asked.length = 0;
  trouble = "No network.";
  await playAll(d, d);
  expect(asked).toEqual(["always", "all"]);
  expect(html()).toMatch(
    /Your sudden lie\..*We got no clear answer from our lock, which counts neither as refused nor as paid\..*At the same time, when both sources had lied all along, we got no clear answer/,
  );
  expect(html()).toContain("Play it all again");
  // The saved run below it may say so: that is the run of the page, not the visitor's.
  expect(html().match(/<div class="answer-box">.*?<\/div>/)![0]).not.toMatch(
    /our lock refused|our lock paid you|beats our lock\./,
  );
});

test("an unclear answer of our lock is no try: no line in the table, no mark in the tour, and the box says so. Two clear ones are", async () => {
  trouble = undefined;
  loans = { present: lent, new: { hash: "f".repeat(64), verdict: "unclear", got: 0 } };
  await playAll(d, d);
  expect(html()).toContain("we got no clear answer from our lock");
  expect(html().match(/Not tried yet/g)).toHaveLength(3);
  expect(finish).not.toHaveBeenCalled();
  loans = { present: lent, new: { ...loans.new!, verdict: "refused" } };
  await playAll(d, d);
  expect(html()).toContain(
    "Your sudden lie.</strong> The pool without a lock paid you $98.57, and our lock refused: $0 stolen.",
  );
  expect(html()).toContain("At the same time, when both sources had lied all along, our lock refused.");
  expect(html()).not.toContain("Play it all again");
  expect(html().match(/Not tried yet/g)).toHaveLength(1);
  expect(finish).toHaveBeenCalledOnce();
});

test("the run ends on the refusal: the sudden lie is the one on screen, and the lie that beats the lock is one line above it, with the way to the limits", async () => {
  loans = { present: lent, new: { hash: "f".repeat(64), verdict: "refused", got: 0 } };
  await playAll(d, d);
  const page = html();
  expect(page).toMatch(/checked="" value="all"/);
  expect(page.indexOf("Your sudden lie.")).toBeLessThan(page.indexOf("At the same time, when"));
  const box = renderToStaticMarkup(
    <Played
      tries={[
        { lie: "always", got: { present: 98.57, new: 98.57 } },
        { lie: "all", got: { present: 98.57, new: 0 } },
      ]}
    />,
  ).replace(/<!-- -->/g, "");
  expect(box).toMatch(
    /^<div class="answer-box"><p><strong>Your sudden lie\.<\/strong> The pool without a lock paid you \$98\.57, and our lock refused: \$0 stolen\.<\/p><p class="muted">At the same time, when both sources had lied all along, our lock paid you \$98\.57\. That lie beats our lock\. <a href="#\/limits">What gets through<\/a>/,
  );
  expect(box).not.toMatch(/6,749|\$499/);
});
