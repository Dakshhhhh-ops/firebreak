import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import doorJson from "../generated/door.json";
import worstJson from "../generated/worst.json";
import { asDoor, worstStory } from "../lib/door";
import { usd } from "../lib/format";
import { Stop } from "./Stop";
import { Story } from "./Story";
import { type Needs, WhoNeedsIt } from "./WhoNeedsIt";

test("the start page is about the lock: its headline, its button, its recorded loans, how it works, who it is for, what it can't do. The stop has its own page", () => {
  const run = asDoor(doorJson)!.run!, worst = worstStory(worstJson), lent = (at: "open" | "door" | "straight") => run.loans.reduce((n, l) => n + l[at].usd, 0);
  const html = renderToStaticMarkup(<Story />), plain = (h: string) => h.replace(/<!-- -->/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " "), text = plain(html);
  // The words are the README's too.
  expect(text).toContain(" Thieves fake a price to borrow millions. Firebreak checks it before the money leaves. To borrow from a lending pool, you leave something valuable as security, called collateral. If its price is faked, the pool lends far more than it is worth. In February that took $10.87 million from one pool on Stellar. Firebreak is a lock for such pools. Inside each loan it compares two price sources and looks at the last 20 prices. Set up as we describe , the pool refuses any loan that goes around the lock . Try to steal from it Play the recorded attack Pretend money, no wallet. Test network only, unaudited, used by no pool, and some lies get through . ");
  expect(html.match(/href="#\/[^"]*"/g)!.slice(0, 3)).toEqual(['href="#/rob"', 'href="#/replay/play"', 'href="#/limits"']);
  const door = text.indexOf(`Without Firebreak ${usd(lent("open"))} paid out With Firebreak ${usd(lent("door") + lent("straight"))} paid out A lock on the pool that opens only for a checked price.${worst ? " In our test both price sources suddenly lied, and the new lock paid nothing. When the lie lasted, it paid." : ` With both of its price sources false, it paid too: ${usd(run.loss!.usd)}.`} See every loan`);
  expect(door).toBeGreaterThan(0);
  const order = ["How does it work?", "minimum-collateral setting as a switch", "Against the 19 prices before it", "One attack.", "Without Firebreak", "Who needs it?", "Who can use it?", "With our library of 201 lines Blend&#x27;s own web app needed 8 more, without it 120 lines in 5 files.", "What can&#x27;t it do?", worst ? "Two price sources that keep lying get through." : "Two wrong price sources get through.", "742 were paid back at once. Of the 100 that stayed open it refused 6, at a ceiling of 5%", "No audit, no user.", "emergency stop"].map((x) => text.indexOf(x));
  expect(order).toEqual([...order].sort((a, b) => a - b));
  expect(order[0]).toBeGreaterThan(0);
  expect(html).toContain('href="#/stop"');
  expect(html).not.toContain("Play dry run");
  const stop = plain(renderToStaticMarkup(<Stop arg="" />));
  for (const x of ["The emergency stop, for pools that want no lock", "Play dry run", "How much time did the pool have?", "Who can stop a loan?", "What if the loan lands first?"]) expect(stop).toContain(x);
  expect(stop).not.toContain("needs full pool administration");
});

test("who needs it: every pool is counted once, one that lends by its name, and without a record there is no block", () => {
  const pool = (name: string, lends: boolean | null, lock: Needs["pools"][number]["lock"]) => ({ name, lends, lock });
  const needs: Needs = { usd: 582_700_000, returned: 216_200_000, protocols: 57, cases: 62, largest: 20, refused: 16, read_at: "2026-12-28T00:10:00Z",
    pools: [pool("A", true, "door+switch"), pool("B", true, "door+switch"), pool("C", false, "door"), pool("D", false, "door"), pool("E", false, "none"), pool("F", null, "unknown")] };
  const show = (n: Needs | null) => renderToStaticMarkup(<WhoNeedsIt needs={n} />).replace(/<!-- -->/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  expect(show(needs)).toContain("We went through 62 cases since 2020 in which a wrong price cost a lending protocol money.");
  expect(show(needs)).toContain("2 pools on Blend or a copy of it lent on 28 Dec 2026. In our tests the lock fits both.");
  expect(show(needs)).toMatch(/ A On Fits, with a small contract in between\. Checks new loans only B On .* 2 more Off Fits\. .* 1 more Off Doesn&#x27;t fit 1 more Not read We can&#x27;t tell/);
  expect(show({ ...needs, pools: [pool("A", true, "none"), ...needs.pools.slice(1)] })).toContain("the lock fits 1 of them.");
  // On Precept's code the small lock costs the owners every other right. That is no "Fits".
  expect(show({ ...needs, pools: [...needs.pools, pool("G", false, "not advised")] })).toContain(" 1 more Off We don&#x27;t recommend it. ");
  expect(show(needs)).not.toContain("no price feed");
  expect(show({ ...needs, pools: [...needs.pools, pool("Orbit", false, "door"), pool("YieldBlent", false, "door")] })).toContain(" 4 more Off Fits. Checks new loans, and collateral that people in debt take out. But at Orbit and YieldBlent dollar tokens such as USDC count as exactly 1, with no price feed.");
  expect(show(null)).toBe("");
});
