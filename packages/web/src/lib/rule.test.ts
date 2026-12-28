import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import history from "../generated/history.json";
import results from "../generated/results.json";
import thresholds from "../generated/thresholds.json";
import { decode, gunzip, loadRule } from "./rule";
import type { History, Results, Thresholds } from "./data";

const h = history as History | null,
  r = results as unknown as Results | null,
  th = thresholds as Thresholds | null;
const wasm = readFileSync(new URL("../../rule/rule.wasm", import.meta.url));

// The page's walk must give exactly the freezes the evaluation published.
test.skipIf(!h || !r || !th).each(h?.assets ?? [])("$name: same freezes as eval/results.json", async (a) => {
  const t = decode(await gunzip(readFileSync(new URL(`../../public/history/${a.file}`, import.meta.url))));
  expect(t.n).toBe(a.rounds);
  const run = await loadRule(wasm, t, th!.calibration.unresolved_after_ledgers);
  const got = run(th!.policy)
    .filter((f) => t.close[f.from] >= h!.split_ts)
    .map((f) => [t.ledger[f.from], f.dev_bps, t.close[f.to] - t.close[f.from], f.outcome]);
  const want = r!.freezes.filter((f) => f.asset === a.name).map((f) => [f.ledger, f.dev_bps, f.open_secs, f.outcome]);
  expect(got).toEqual(want);
});

test("a tighter limit never needs a bigger price jump", async () => {
  const n = 40;
  const t = {
    n,
    price: new BigInt64Array(n).fill(100n),
    ts: new Uint32Array(n),
    close: new Uint32Array(n),
    ledger: new Uint32Array(n),
  };
  for (let i = 0; i < n; i++) {
    t.ts[i] = 1000 + 300 * i;
    t.close[i] = t.ts[i] + 25;
    t.ledger[i] = 60 * i;
  }
  t.price[25] = 106n;
  const run = await loadRule(wasm, t, 120_960);
  const cfg = { records: 19, min_history: 9, max_age: 600, resolution: 300, normal_rounds: 6, min_hold_ledgers: 360 };
  expect(run({ ...cfg, max_dev_bps: 600, band_bps: 600 })).toHaveLength(0); // exactly at the limit is allowed
  expect(run({ ...cfg, max_dev_bps: 599, band_bps: 599 })).toMatchObject([
    { from: 25, to: 31, dev_bps: 600, outcome: "recovered" },
  ]);
});
