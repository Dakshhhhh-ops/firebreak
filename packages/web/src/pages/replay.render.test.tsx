import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { parseReplay } from "../data/replay";
import { ReplayResult } from "./Replay";

// Synthetic shape-only input: checks the chart renders, not any real figure.
const report = parseReplay({
  fidelity: { status: "PASS" },
  runs: [
    { id: "baseline", txs: [{ ledger: 61340384, ok: true, drained_usd: 10 }, { ledger: 61340408, ok: true, drained_usd: 30 }] },
    { id: "guarded", label: "B@367", trip_ledger: 61340367, saved_usd: 40, txs: [{ ledger: 61340384, ok: false, error: "status", drained_usd: 10 }] },
  ],
}, "test.json");

describe("ReplayResult", () => {
  it("draws both series and the trip marker", () => {
    const html = renderToString(<ReplayResult report={report} />);
    expect(html).toContain("line-base");
    expect(html).toContain("line-guard");
    expect(html).toContain("TRIP L367");
    expect(html).toContain("Fidelity PASS");
  });
});
