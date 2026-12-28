import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import doorJson from "../generated/door.json";
import { asDoor } from "../lib/door";
import { usd } from "../lib/format";
import { Story } from "./Story";
import { type Needs, WhoNeedsIt } from "./WhoNeedsIt";

test("the start page begins with the price door: its headline, its button, and its recorded loans, the same as on the door page", () => {
  const run = asDoor(doorJson)!.run!, lent = (at: "open" | "door" | "straight") => run.loans.reduce((n, l) => n + l[at].usd, 0);
  const html = renderToStaticMarkup(<Story arg="" />), text = html.replace(/<!-- -->/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  expect(text).toMatch(/^ Stellar Hacks \/ Full Orbit This pool checks the price before it lends\. .*Try to rob both pools Play the recorded attack Testnet only/);
  expect(html.match(/href="#\/[^"]*"/g)!.slice(0, 2)).toEqual(['href="#/door"', 'href="#/replay/play"']);
  const door = text.indexOf(`Without Firebreak ${usd(lent("open"))} paid out With Firebreak ${usd(lent("door") + lent("straight"))} paid out A lock on the pool that opens only for a checked price. With both of its price sources false, it paid too: ${usd(run.loss!.usd)}.`);
  expect(door).toBeGreaterThan(0);
  expect(text.indexOf("Emergency stop · Testnet")).toBeGreaterThan(door);
});

test("who needs it: every pool is counted once, one that lends by its name, and without a record there is no block", () => {
  const pool = (name: string, lends: boolean | null, lock: Needs["pools"][number]["lock"]) => ({ name, lends, lock });
  const needs: Needs = { usd: 582_700_000, returned: 216_200_000, protocols: 57, cases: 62, largest: 20, refused: 16, read_at: "2026-12-28T00:10:00Z",
    pools: [pool("A", true, "door+switch"), pool("B", true, "door+switch"), pool("C", false, "door"), pool("D", false, "door"), pool("E", false, "none"), pool("F", null, "unknown")] };
  const show = (n: Needs | null) => renderToStaticMarkup(<WhoNeedsIt needs={n} />).replace(/<!-- -->/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  expect(show(needs)).toContain("wrong prices took $582.7 million from 57 lending protocols, in 62 cases. $216.2 million came back.");
  expect(show(needs)).toContain("2 pools on Blend&#x27;s code lent on 28 Dec 2026. In our tests the lock fits both.");
  expect(show(needs)).toMatch(/ A On Fits, with a small contract in between\. Checks new loans only B On .* 2 more Off Fits\. .* 1 more Off Doesn&#x27;t fit 1 more Not read We can&#x27;t tell/);
  expect(show({ ...needs, pools: [pool("A", true, "none"), ...needs.pools.slice(1)] })).toContain("the lock fits 1 of them.");
  expect(show(null)).toBe("");
});
