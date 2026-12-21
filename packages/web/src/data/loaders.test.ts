import { describe, expect, it } from "vitest";
import { loadCensus, parseCensus, ledgersToHuman, SPEC_SAMPLE } from "./census";
import { cumulativeUsd, loadReplay, parseReplay } from "./replay";
import { findId } from "./deployments";

describe("census loader", () => {
  it("falls back to the labelled spec sample when no snapshot exists", () => {
    const { snapshot, error } = loadCensus({});
    expect(snapshot.origin).toBe("spec-sample");
    expect(snapshot).toBe(SPEC_SAMPLE);
    expect(error).toBeNull();
  });

  it("picks the newest snapshot and sums governor delay parts", () => {
    const old = { pools: [{ id: "OLD" }] };
    const latest = {
      ledger: 66015084,
      pools: [{ id: "CPOOL", admin_type: "governor", governor: { vote_delay: 34560, vote_period: 51840, timelock: 34560 }, status: 3, q4w: 0.424, coverage: "not_covered" }],
    };
    const { snapshot } = loadCensus({ "x/census-2026-12-01.json": old, "x/census-2026-12-16.json": latest });
    expect(snapshot.origin).toBe("census");
    expect(snapshot.file).toBe("packages/census/snapshots/census-2026-12-16.json");
    const p = snapshot.pools[0];
    expect(p.delayLedgers).toBe(120960);
    expect(p.q4wPct).toBeCloseTo(42.4);
    expect(p.coverage).toBe("NotCovered");
  });

  it("reports a broken snapshot instead of inventing rows", () => {
    const { snapshot, error } = loadCensus({ "x/census-2026-12-16.json": { nope: 1 } });
    expect(snapshot.origin).toBe("spec-sample");
    expect(error).toMatch(/no pools array/);
    expect(() => parseCensus({ pools: [{}] }, null)).toThrow(/no id/);
  });

  it("turns 120,960 ledgers into about 7 days", () => {
    expect(ledgersToHuman(120960)).toBe("7.0 days");
  });
});

describe("replay loader", () => {
  it("returns no report (not fake numbers) when the replay has not run", () => {
    expect(loadReplay({})).toEqual({ report: null, error: null });
  });

  it("parses runs and builds cumulative USD from successful txs only", () => {
    const raw = {
      fidelity: { status: "PASS" },
      runs: [
        { id: "baseline", txs: [{ ledger: 61340408, ok: true, drained_usd: 5 }, { ledger: 61340384, ok: true, drained_usd: 2 }] },
        { id: "guarded_b367", trip_ledger: 61340367, txs: [{ ledger: 61340384, ok: false, error: "Error(Contract, #1206)", drained_usd: 2 }] },
      ],
    };
    const { report } = loadReplay({ "../target/replay/yieldblox-2026-02.json": raw });
    expect(report!.fidelity.status).toBe("PASS");
    const [base, guard] = report!.runs;
    expect(base.guarded).toBe(false);
    expect(cumulativeUsd(base)).toEqual([{ ledger: 61340384, total: 2 }, { ledger: 61340408, total: 7 }]);
    expect(guard.guarded).toBe(true);
    expect(guard.tripLedger).toBe(61340367);
    expect(cumulativeUsd(guard)).toEqual([]);
    expect(guard.txs[0].error).toBe("Error(Contract, #1206)");
  });

  it("rejects a report without runs", () => {
    expect(() => parseReplay({ runs: [] }, "f")).toThrow(/no runs/);
  });
});

describe("deployment id lookup", () => {
  it("finds nested ids by key name", () => {
    const d = { contracts: { policy_oracle: { id: "CORACLE" }, pools: { "p-guarded": "CPOOL" } } };
    expect(findId(d, ["policy_oracle"])).toBe("CORACLE");
    expect(findId(d, ["p_guarded"])).toBe("CPOOL");
    expect(findId(d, ["missing"])).toBeNull();
  });
});
