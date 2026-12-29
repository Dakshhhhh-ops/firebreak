import { useState } from "react";
import { lockFit } from "../../../census/src/fit";
import type { PoolRow } from "../../../census/src/pool";
import type { PriceSource } from "../../../census/src/prices";
import { readable, reserveName } from "../lib/policies";
import { Section } from "../ui";

export function pilotPlan(pool: PoolRow, ledger: number, prices: PriceSource[] | null) {
  const fit = lockFit(pool);
  const route = fit.lock;
  const assets = pool.reserves.map((r) => {
    const source = prices?.find((p) => p.asset === r.asset);
    const history =
      source?.kind === "fixed"
        ? "Supply separate raw history for the fixed quote"
        : !source || !readable(source) || !source.feed || !source.price
          ? "Collect fresh price history"
          : "Verify quote currency, scale and timestamps";
    return {
      asset: r.asset,
      symbol: reserveName(r.symbol),
      history,
      rawFeed: source?.feed ?? null,
      referenceCandidate: source?.second?.feed ?? null,
      needsReference: !source?.second?.price || source.second.feed === source.feed,
      hourly: null,
    };
  });
  return {
    version: 1,
    mode: "offline-review",
    pool: pool.id,
    ledger,
    route,
    oracle: pool.oracle,
    directWithdrawalCheck: route === "door" ? "full admin required" : "unavailable",
    blockers: [
      ...(route === "door" || route === "door+switch" ? [] : ["No verified installation route"]),
      ...(pool.errors.length || !pool.oracle || !assets.length ? ["Incomplete pool data"] : []),
      ...(route === "door+switch" ? ["Direct collateral withdrawals bypass this adapter"] : []),
      "Verify every price source and simulate capacity limits on a private copy",
      "Independent review and owner approval outstanding",
    ],
    assets,
  };
}

export function Pilot({
  pool,
  ledger,
  prices,
  recorded = false,
}: {
  pool: PoolRow;
  ledger: number;
  prices: PriceSource[] | null;
  recorded?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const plan = pilotPlan(pool, ledger, prices);
  function download() {
    const file = new Blob([JSON.stringify(plan, null, 2) + "\n"], { type: "application/json" });
    const url = URL.createObjectURL(file);
    Object.assign(document.createElement("a"), { href: url, download: "firebreak-pilot.json" }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <Section
      id="pilot"
      title="Plan a private trial"
      note={
        <p>
          {recorded ? "Recorded example" : "Read-only snapshot"} · {pool.name} · Ledger {ledger}
        </p>
      }
    >
      <p>
        Review the permissions and price history for each reserve. The draft leaves unverified sources and limits blank.
        It cannot submit a transaction.
      </p>
      <p>
        This is for a pool that is already there. If yours isn't open yet, <a href="#/plan">Plan a pool</a> tests your
        settings before you open it.
      </p>
      <button aria-expanded={open} aria-controls="pilot-plan" onClick={() => setOpen(!open)}>
        {open ? "Hide trial plan" : "Review trial plan"}
      </button>
      <div id="pilot-plan" hidden={!open}>
        <ul className="plain">
          {plan.blockers.map((b) => (
            <li key={b}>{b}</li>
          ))}
        </ul>
        <ul className="claims">
          {plan.assets.map((a) => (
            <li key={a.asset}>
              <strong>{a.symbol}</strong>
              <code>{a.asset}</code>
              <span>
                {a.history}. {a.needsReference ? "Find an independent reference." : "Verify the suggested reference."}
              </span>
            </li>
          ))}
        </ul>
        <p>
          For a fixed quote, use a separate feed with real history. Keep the pool quote comparison enabled. If data is
          missing, leave borrowing disabled for that asset.
        </p>
        <button className="primary" onClick={download}>
          Download trial plan
        </button>
      </div>
    </Section>
  );
}
