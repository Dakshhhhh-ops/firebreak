import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { check } from "../../../cli/src/check";
import { type Recording, replayTransport, type Transport } from "../../../census/src/transport";
import { answer as priceApi } from "../api/price";
import { readNow } from "../lib/live-now";
import { ASSETS, LiveNowPanel } from "./LiveNow";

vi.spyOn(console, "error").mockImplementation(() => {});
// Mainnet's real answers for XLM, USDC and EURC, read on 30 Dec 2026 at ledger 66257471.
const { rec, time } = JSON.parse(
  readFileSync(new URL("../../test/live-now-recorded.json", import.meta.url), "utf8"),
) as { rec: Recording; time: number };
const clock = () => time;
const plain = (h: string) =>
  h
    .replace(/<!-- -->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ");

test("the panel says what `npx firebreak-check <asset>` says about the same round, with the ledger", async () => {
  const rows = await readNow(ASSETS, replayTransport(rec), clock);
  const html = renderToStaticMarkup(<LiveNowPanel got={{ kind: "done", rows, ms: 1234 }} />),
    cells = [...html.matchAll(/<tr><td class="lead">(\w+)<\/td>(.*?)<\/tr>/g)].map(([, a, rest]) => [a, plain(rest)]);
  expect(cells.map(([a]) => a)).toEqual([...ASSETS]);
  for (const [i, a] of ASSETS.entries()) {
    const cli = await check(a, { transport: replayTransport(rec), clock });
    // What the panel fetches from the site is the same answer, word for word.
    const site = await priceApi("GET", `/api/price?asset=${a}&status=200`, {
      transport: replayTransport(rec),
      clock,
      allowed: () => true,
    });
    expect(site.body).toEqual(rows[i]);
    expect(cli.answer).toEqual(rows[i]);
    const said = cells[i][1];
    expect(said.includes("lets it through")).toBe(cli.refuses === false);
    expect(said.includes("refuses")).toBe(cli.refuses === true);
    expect(said).toContain(String((cli.answer as { ledger: number }).ledger));
  }
  // What mainnet said that day: two prices through, EURC refused for want of a second source.
  expect(cells.map(([, s]) => s.match(/lets it through|refuses[^0-9]*/)![0].trim())).toEqual([
    "lets it through",
    "lets it through",
    "refuses: no second source confirms it",
  ]);
  const text = plain(html);
  for (const w of ["read-only, nothing signed", "What lock v3 would say now", "Read at ledger 66257471, in 1.2 s."])
    expect(text).toContain(w);
  expect(text).not.toMatch(/deployed|customer|partner|\busers?\b/i);
  // The EURC row is the strict rule's answer, and the panel says so, so it can't read as a contradiction of docs/SOURCES.md.
  expect(text).toContain("Which rule: the ten-minute rule of firebreak-check and lock v3's test pool");
  expect(text).toContain("The lock's own EURC settings for these pools count RedStone's price for 13 hours");
  expect(html).toContain('href="https://github.com/Dakshhhhh-ops/firebreak/blob/main/docs/SOURCES.md#eurc"');
});

test("while it reads, and when mainnet can't be read, every asset keeps its row and nothing alarming is said", async () => {
  const loading = plain(renderToStaticMarkup(<LiveNowPanel got={{ kind: "loading" }} />));
  expect(loading.match(/Reading mainnet…/g)).toHaveLength(3);
  const dead: Transport = {
    getJson: async () => {
      throw new Error("down");
    },
    rpc: async () => {
      throw new Error("down");
    },
  };
  const rows = await readNow(ASSETS, dead, clock);
  expect(rows).toEqual([null, null, null]);
  const failed = plain(renderToStaticMarkup(<LiveNowPanel got={{ kind: "done", rows, ms: 1 }} />));
  expect(failed.match(/can't tell: mainnet could not be read/g)).toHaveLength(3);
  expect(failed).not.toMatch(/refuses:|lets it through|Read at ledger/);
});
