import { existsSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import dryJson from "../generated/dryrun.json";
import { type Dry, DryRun, tableRows } from "./DryRun";

const dry = dryJson as Dry;
const plain = (x: React.ReactNode) =>
  renderToStaticMarkup(x)
    .replace(/<!-- -->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .replaceAll("&#x27;", "'");

test("the page says exactly what a simulation does and doesn't show", () => {
  expect(plain(<DryRun />)).toContain(
    `Simulated on mainnet at ledger ${dry.ledger}. Nothing signed or sent. A yes means mainnet accepts the call and what it costs today, not that the owners agree. That loans are then refused is shown on testnet copies.`,
  );
});

test("every row links its saved RPC answer, and no dollar amount is shown", () => {
  const rows = tableRows(dry);
  expect(rows.length).toBeGreaterThan(2);
  for (const r of rows) expect(existsSync(new URL(`../../../../${r.proof}`, import.meta.url)), r.proof).toBe(true);
  expect(plain(<DryRun />)).not.toMatch(/\$\d/);
});

test("both pools that lend today are in it, and a refusal is never shown as a yes", () => {
  const rows = tableRows(dry);
  for (const pool of ["FixedV2.1", "BLNT Fixed"]) expect(rows.some((r) => r.pool === pool)).toBe(true);
  for (const r of rows) expect(r.shown === "Yes").toBe(r.accepted === "yes");
});
