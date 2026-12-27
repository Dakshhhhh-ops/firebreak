import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import doorJson from "../generated/door.json";
import { asDoor } from "../lib/door";
import { usd } from "../lib/format";
import { Story } from "./Story";

test("the start page begins with the price door: its headline, its button, and its recorded loans, the same as on the door page", () => {
  const run = asDoor(doorJson)!.run!, lent = (at: "open" | "door" | "straight") => run.loans.reduce((n, l) => n + l[at].usd, 0);
  const html = renderToStaticMarkup(<Story arg="" />), text = html.replace(/<!-- -->/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  expect(text).toMatch(/^ Stellar Hacks \/ Full Orbit This pool checks the price before it lends\. .*Try to rob both pools Play the recorded attack Testnet only/);
  expect(html.match(/href="#\/[^"]*"/g)!.slice(0, 2)).toEqual(['href="#/door"', 'href="#/replay/play"']);
  const door = text.indexOf(`Without Firebreak ${usd(lent("open"))} paid out With Firebreak ${usd(lent("door") + lent("straight"))} paid out A lock on the pool that opens only for a checked price. With both of its price sources false, it paid too: ${usd(run.loss!.usd)}.`);
  expect(door).toBeGreaterThan(0);
  expect(text.indexOf("Emergency stop · Testnet")).toBeGreaterThan(door);
});
