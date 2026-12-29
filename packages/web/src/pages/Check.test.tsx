import { pilotPlan } from "./Pilot";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { POOL_CODES } from "../../../census/src/lock";
import type { PoolRow } from "../../../census/src/pool";
import censusJson from "../generated/census.json";
import type { Census } from "../lib/data";
import { RECORDED } from "../lib/holders";
import { Check, Report } from "./Check";

const fixed = (censusJson as unknown as Census).pools.find((p) => p.name === "FixedV2.1")!;
const code = (name: string) => Object.keys(POOL_CODES).find((k) => POOL_CODES[k] === name)!;
const show = (row: Partial<PoolRow>) =>
  renderToStaticMarkup(
    <Report
      row={{ ...fixed, ...row } as PoolRow}
      ledger={1}
      at={0}
      prices={null}
      locks={null}
      shares={RECORDED}
      retry={() => {}}
    />,
  );

test("the answer names the lock and, right below, what it would not check", () => {
  const h = show({ wasm: code("Blend v2") });
  expect(h).toContain("Our lock fits this pool, with a small contract in between");
  expect(h.indexOf("can still take collateral out at a false price")).toBeLessThan(h.indexOf("Is borrowing on now?"));
  expect(h).toContain("4 of 7 signatures.");
  expect(h).toContain("Could it install the emergency stop?");
  expect(h).toMatch(
    /a copy of this pool<\/a>, on a test machine, with simulated signatures\. The pool&#x27;s team was not involved\./,
  );
  const page = renderToStaticMarkup(<Check arg="" />).replace(/<!-- -->/g, "");
  expect(page).toContain("the 7 opened pools we found on Blend&#x27;s own code, and BLNT Fixed, which lends too");
  expect(page.match(/href="#\/check\/C[A-Z2-7]{55}"/g)).toHaveLength(8);
  expect(show({ id: "another pool" })).not.toContain("a copy of this pool");
});

test("for a pool on a fork's code nothing says who can sign, and there are no steps for the stop we didn't test there", () => {
  const h = show({ wasm: code("BLNT V3") });
  expect(h).toContain("Our lock fits this pool, with a small contract in between");
  expect(h).toContain("We don&#x27;t list them for this pool.");
  for (const x of [
    "Who has to sign",
    "Route",
    "of 7",
    "How it would be installed",
    "What the owners keep",
    "Could it install the emergency stop?",
    fixed.contract!.owner!.slice(0, 4),
  ])
    expect(h).not.toContain(x);
});

test("an unknown code gets no answer instead of a guess", () => {
  expect(show({ wasm: "0".repeat(64) })).toContain("We can&#x27;t tell if our lock fits this pool");
});

test("a pool that counts an asset fully as collateral is told not to install the lock before that is lowered", () => {
  const factor = (...f: (number | null)[]) =>
    show({
      wasm: code("Blend v2"),
      reserves: fixed.reserves.map((r, i) => ({ ...r, symbol: `T${i}`, c_factor: f[i] ?? null })),
    }).replace(/<!-- -->/g, "");
  const h = factor(0.95, 1);
  expect(h).toContain("<strong>Don&#x27;t install the lock here yet.</strong> This pool counts T1 fully as collateral");
  expect(h.indexOf("install the lock here yet")).toBeGreaterThan(h.indexOf("&quot;Fits&quot; means"));
  expect(factor(1, 1)).toContain("counts T0 and T1 fully as collateral");
  // Just below, unread, and as the census has every pool: nothing.
  for (const x of [
    factor(0.9999999, 0.95),
    factor(null),
    show({ wasm: code("Blend v2") }),
    show({ wasm: "0".repeat(64), reserves: fixed.reserves.map((r) => ({ ...r, c_factor: 1 })) }),
  ])
    expect(x).not.toContain("install the lock here yet");
});

test("an offline pilot keeps unknown limits blank and names the withdrawal gap", () => {
  const unknown = pilotPlan({ ...fixed, wasm: "0".repeat(64) }, 99, null);
  expect(unknown.blockers).toContain("No verified installation route");
  const plan = pilotPlan({ ...fixed, wasm: code("Blend v2") }, 99, null);
  expect(plan.directWithdrawalCheck).toBe("unavailable");
  expect(plan.blockers).toContain("Direct collateral withdrawals bypass this adapter");
  expect(plan.assets.length).toBeGreaterThan(0);
  expect(plan.assets.every((a) => a.needsReference && a.hourly === null)).toBe(true);
  const asset = fixed.reserves[0]!.asset;
  const flat = pilotPlan(fixed, 100, [
    {
      asset,
      kind: "fixed",
      feed: null,
      feed_asset: null,
      max_dev_pct: null,
      rounds: null,
      newest_ts: null,
      price: 1,
      second: null,
    },
  ]);
  expect(flat.assets[0]?.history).toContain("separate raw history");
  expect(flat.mode).toBe("offline-review");
});
