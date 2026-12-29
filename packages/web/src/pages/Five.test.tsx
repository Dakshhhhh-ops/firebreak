import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import type { Pair } from "../lib/door";
import type { Shot, ShotName } from "../lib/rob";

vi.mock("../lib/rob", async (real) => ({
  ...(await real<typeof import("../lib/rob")>()),
  five: async (_: Pair, show: (n: ShotName, s: Shot | "asking") => void) => {
    show("one", "asking");
    show("one", { hash: "a".repeat(64), refused: true, answer: "Refused" });
    show("owner", { hash: "b".repeat(64), refused: true, answer: "Failed on the ledger: not the owner" });
    show("pull", { hash: null, refused: false, answer: "The test network didn't answer." });
  },
}));
const { fireAll, Rob } = await import("./Rob");
const d = { loans: [{ symbol: "XLM", amount: "6124927831", usd: 98.57 }] } as Pair;

test("one button sends the bad calls; each answer stays with its transaction, an unclear one says so, and the stale price says why it is not sent", async () => {
  await fireAll(d);
  const html = renderToStaticMarkup(<Rob />).replace(/<!-- -->/g, "");
  expect(html).toContain("Five bad calls at the lock");
  expect(html).toMatch(/A fake price: one source says[^]*?refused[^]*?tx\/a{64}/);
  expect(html).toMatch(/An owner-only call from a stranger[^]*?refused[^]*?tx\/b{64}/);
  expect(html).toMatch(/Take collateral out at a false price[^]*?no clear answer/);
  expect(html).toMatch(/A jump: both sources[^]*?not sent yet/);
  expect(html).toContain("missing_stale_or_too_little_history_is_refused");
});
