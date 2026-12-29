import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import plan from "../generated/plan.json";
import type { Answer, Kind, Lied } from "../lib/plan";
import { advice, inShort, ofThousand, Plan, widest, worst } from "./Plan";

const lie = (factor: number, rounds: number, per100: number): Lied => ({
  factor,
  paid: 9,
  rounds,
  per100,
  least: rounds,
});
const answer = (kind: Kind, one: Lied[], all: Lied[]): Answer => ({
  kind,
  one,
  all,
  climb: 32,
  honest: { moments: 25_920, from: 0, to: 1, refused: kind.startsWith("lock") ? [0, 26, 259, 12_960] : [0, 0, 0, 0] },
  lie_moments: 259,
  lies: 4144,
});
const top = [lie(100, 1, 8550)],
  late = [lie(100, 21, 8550)];
const all = {
  one: answer("one", top, top),
  jump: answer("jump", top, top),
  three: answer("three", [], top),
  lock: answer("lock", [], late),
  lock2: answer("lock2", [], late),
};
const says = (kind: Kind, limit: number, c_factor = 90) => {
  const a = advice({ kind, limit, c_factor }, all, 95)!;
  return `${a.title} ${renderToStaticMarkup(<>{a.body}</>)}`;
};

test("the advice says so when our lock isn't needed", () => {
  for (const k of ["one", "jump", "three"] as const)
    expect(says(k, k === "one" ? 0 : 5)).toMatch(/You don't need our lock|don&#x27;t need our lock/);
  // Whoever opens a pool reads first what the lock adds, and still that one liar doesn't need it.
  expect(says("one", 0)).toMatch(
    /two that lie at once.*two sources that lie together.*our simulation.*\$11\.46.million.*\$1\.34.million with our earlier lock.*not audited.*Against one lying source you don&#x27;t need our lock\.<\/strong> A median of three is cheaper/,
  );
  for (const k of ["lock", "lock2"] as const)
    expect(says(k, 7.5)).toMatch(
      /^Start with a median of three sources.*21 prices in a row instead of 1.*borrow all of their limit: about 500 of 1,000.*At 95% it is about 1.*not audited/,
    );
  expect(advice({ kind: "one", limit: 0, c_factor: 90 }, { one: all.one }, 95)).toBe(null); // not before it can compare
});
test("a limit so wide that a lie inside it pays", () => {
  // 90% x 95% x 1.169 is just under 1, x 1.17 just over.
  expect(widest(90)).toBe(16.9);
  for (const k of ["jump", "three", "lock"] as const) expect(says(k, 25)).toMatch(/^Make the limit tighter.*16\.9%/);
  expect(says("lock", 25)).not.toMatch(/need our lock/);
  expect(says("three", 16.9)).not.toMatch(/tighter/);
});
test("numbers in words", () => {
  expect([0, 12, 26, 2816].map((n) => ofThousand(n, 25_920).words)).toEqual([
    "under 1",
    "under 1",
    "about 1",
    "about 109",
  ]);
  expect(worst([])).toBe(undefined);
  expect(worst([lie(1.05, 1, 101), lie(100, 21, 8550)])).toMatchObject({ rounds: 21, sooner: { rounds: 1 } });
  expect(inShort({ coll: "PYUSD", kind: "three" }, all.three)).toBe(
    "PYUSD, median of three sources: one lying source gets $0 for each $100 of collateral, all together $8,550. Simulated.",
  );
});
test("the page says that it is a simulation, what it leaves out, and where an open pool belongs", () => {
  const html = renderToStaticMarkup(<Plan />);
  for (const x of [
    "simulated, on real prices",
    "What this setup doesn&#x27;t cover",
    "Liquidations",
    "Copy these settings",
    'href="#/check"',
  ])
    expect(html).toContain(x);
  // No command and no link before the thorough test is in the repository.
  for (const x of [
    "node scripts/pool-test.ts my-pool.json",
    "docs/TEST-YOUR-POOL.md",
    "uses: Dakshhhhh-ops/firebreak@main",
    "Nobody outside our project uses it yet",
  ])
    expect(html.includes(x)).toBe(plan.thorough);
});
