import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { Stop } from "./Stop";
import { FullStory, Story } from "./Story";
import { type Needs, WhoNeedsIt } from "./WhoNeedsIt";

const plain = (h: string) =>
  h
    .replace(/<!-- -->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ");

test("the start page is one button, who can use it, and one link to everything else", () => {
  const html = renderToStaticMarkup(<Story />),
    text = plain(html);
  expect(html.match(/<h1/g)).toHaveLength(1);
  expect(html.match(/<button/g)).toHaveLength(1);
  expect(text).toContain("Watch it stop a theft");
  for (const x of [
    "Anyone npx firebreak-check <pool> Nobody's Built",
    "Anyone, always on The lender alarm Nobody's See it",
    "Any wallet or app Checks the price before it sends a user's loan Only the app's own Example run on testnet",
    "Pool owner The lock The owner's On testnet",
    "Start alone today: check or watch any pool. Apps can protect their users without asking anyone. Pools get the full lock.",
  ])
    expect(text).toContain(x);
  for (const x of ["#/alarm", "#/app", "#/archive"]) expect(html).toContain(`href="${x}"`);
  expect(html).toContain("deployments/testnet-any-app.json");
  expect(text.indexOf("More evidence")).toBeGreaterThan(text.indexOf("Pools get the full lock."));
});

test("the full story is about the present lock: what it is, its buttons, what is new, what it can't do. Earlier versions are one link", () => {
  const html = renderToStaticMarkup(<FullStory />),
    text = plain(html);
  // The words are the README's too.
  expect(text).toContain(
    " On 22 February 2026 one false price let an attacker borrow $10.87 million from one pool on Stellar: YieldBlox, a lending pool on Blend's code. The pool's own price check refused the bad price once, then accepted it when it came again. Firebreak is a lock that a lending pool on Blend's code puts in front of its loans: when someone fakes a sudden price jump, the lock refuses the loan, and no money leaves the pool. Try to steal from it Pretend money, no wallet. Play it all for me . Where it loses ",
  );
  expect(html.match(/href="#\/[^"]*"/g)!.slice(0, 3)).toEqual(['href="#/rob"', 'href="#/rob/play"', 'href="#/limits"']);
  const order = [
    "How does it work?",
    "minimum-collateral setting (the smallest collateral a loan needs) to open and close it",
    "It can't freeze a pool: repaying goes on, also at a false price. A liquidator repays a failing loan and takes its collateral; one who repays and finishes in one request goes through.",
    "Against the 19 prices before it",
    "Who needs it?",
    "Whoever writes a contract that pays out by a price.",
    "awake contracts rely on a price feed",
    "None of them asked us.",
    "the team about to open a lending pool on Blend's code.",
    "What we found:",
    "How often:",
    "Why now:",
    "Others say it too, though not about us.",
    "Your contract pays out by a price",
    "You open a pool on Blend's code",
    "Where it loses It is beaten by a lie that lasts 95 minutes , and by two price sources that lie together from the start. Test network only, unaudited. 0 outside users.",
    "Two price sources that keep lying get through.",
    "Of 100 real loans, repeated on copies of two pools without their teams, it refuses 12: 6 at a ceiling of 5%",
    "No audit, no user.",
    "Why not just a better price feed?",
    "$11.46\u00a0million with such a feed and $1.34\u00a0million with the lock, there without its second check",
    "Same lie, no app changed: a new pool whose price feed is a price feed of ours that remembers its last prices",
    "Testnet only, unaudited, nobody uses it.",
    "Who pays?",
    "Why not wait for an audit?",
    "Run it yourself",
    "Any contract that pays out by a price can ask the same check first , in one line after a short setup. Or attack a copy of a real pool .",
    "Earlier versions",
  ].map((x) => text.indexOf(x.replaceAll("\u00a0", " ")));
  expect(order).toEqual([...order].sort((a, b) => a - b));
  expect(order[0]).toBeGreaterThan(0);
  for (const x of ["earlier", "archive", "door"]) expect(html).toContain(`href="#/${x}"`);
  expect(text).not.toMatch(
    /old lock|new lock|first version|emergency stop|\bdoor\b|switch|guardian|policy|memory feed|census|candidate/i,
  );
  const stop = plain(renderToStaticMarkup(<Stop arg="" />));
  for (const x of [
    "The emergency stop, for pools that want no lock",
    "Play dry run",
    "How much time did the pool have?",
    "Who can stop a loan?",
    "What if the loan lands first?",
  ])
    expect(stop).toContain(x);
  expect(stop).not.toContain("needs full pool administration");
});

test("who needs it: every pool is counted once, one that lends by its name, and without a record there is no block", () => {
  const pool = (name: string, lends: boolean | null, lock: Needs["pools"][number]["lock"]) => ({ name, lends, lock });
  const needs: Needs = {
    usd: 582_700_000,
    returned: 216_200_000,
    protocols: 57,
    cases: 62,
    largest: 20,
    refused: 16,
    at_real_prices: 14,
    read_at: "2026-12-28T00:10:00Z",
    opened: 15,
    soon: 10,
    young: { pools: 4, usd: 107_621_800, largest_usd: 107_051_948 },
    pools: [
      pool("A", true, "door+switch"),
      pool("B", true, "door+switch"),
      pool("C", false, "door"),
      pool("D", false, "door"),
      pool("E", false, "none"),
      pool("F", null, "unknown"),
    ],
  };
  const show = (n: Needs | null) =>
    renderToStaticMarkup(<WhoNeedsIt needs={n} />)
      .replace(/<!-- -->/g, "")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ");
  expect(show(needs)).toContain("since 2020 wrong prices took $582.7 million from 57 lending protocols.");
  expect(show(needs)).toContain("10 of the 15 opened pools");
  expect(show(needs)).toContain(
    "The 4 pools that opened in 2026 on code that the whole lock fits hold $107.6 million, $107.0 million of it in one.",
  );
  expect(show(needs)).toContain(
    "our rule would have refused 16 of the 20 largest cases: 14 at prices we read ourselves, 2 going by reports.",
  );
  expect(show(needs)).toContain(
    "2 pools on Blend or a copy of it lent on 28 Dec 2026. In our tests the lock fits both.",
  );
  expect(show(needs)).toMatch(
    / A On Fits, with a small contract in between\. Checks new loans only B On .* 2 more Off Fits\. .* 1 more Off Doesn&#x27;t fit 1 more Not read We can&#x27;t tell/,
  );
  expect(show({ ...needs, pools: [pool("A", true, "none"), ...needs.pools.slice(1)] })).toContain(
    "the lock fits 1 of them.",
  );
  // On Precept's code the small lock costs the owners every other right. That is no "Fits".
  expect(show({ ...needs, pools: [...needs.pools, pool("G", false, "not advised")] })).toContain(
    " 1 more Off We don&#x27;t recommend it. ",
  );
  expect(show(needs)).not.toContain("no price feed");
  expect(
    show({ ...needs, pools: [...needs.pools, pool("Orbit", false, "door"), pool("YieldBlent", false, "door")] }),
  ).toContain(
    " 4 more Off Fits. Checks new loans, and collateral that people in debt take out. But at Orbit and YieldBlent dollar tokens such as USDC count as exactly 1, with no price feed.",
  );
  expect(show(null)).toBe("");
});
