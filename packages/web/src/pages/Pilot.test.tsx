import { expect, test } from "vitest";
import { render } from "../../test/text";
import censusJson from "../generated/census.json";
import type { Census } from "../lib/data";
import { Pilot, pilotPlan } from "./Pilot";

const snapshot = censusJson as unknown as Census | null,
  pool = snapshot?.pools.find((p) => p.name === "FixedV2.1");

test.skipIf(!pool)("the trial plan names the pool and ledger, starts folded, and lists each asset of its plan", () => {
  const plan = pilotPlan(pool!, snapshot!.latest_ledger, null),
    { html, text } = render(<Pilot pool={pool!} ledger={snapshot!.latest_ledger} prices={null} recorded />);
  expect(text).toContain(`Recorded example · ${pool!.name} · Ledger ${snapshot!.latest_ledger}`);
  expect(text).toContain("It cannot submit a transaction.");
  expect(html).toContain('aria-expanded="false"');
  expect(html).toContain('id="pilot-plan" hidden=""');
  for (const a of plan.assets) expect(html).toContain(`<code>${a.asset}</code>`);
});
