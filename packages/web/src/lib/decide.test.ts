import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import history from "../generated/history.json";
import thresholds from "../generated/thresholds.json";
import type { History, Thresholds } from "./data";
import { decide, type DecideCfg, type Round } from "./decide";
import { decode, gunzip, loadRule } from "./rule";

const h = history as History | null,
  th = thresholds as Thresholds;
const file = (p: string) => readFileSync(new URL(p, import.meta.url));
const cfg: DecideCfg = { ...th.policy, ref_max_dev_bps: 690, require_ref: false };

// With a freeze that ends at the next price, the Rust walk reports every single price that trips.
test.skipIf(!h).each(h?.assets ?? [])(
  "$name: trips on exactly the prices the contract's code trips on",
  async (a) => {
    const t = decode(await gunzip(file(`../../public/history/${a.file}`)));
    const run = await loadRule(file("../../rule/rule.wasm"), t, 0);
    for (const max_dev_bps of [150, 750]) {
      const want = run({ ...th.policy, max_dev_bps, band_bps: max_dev_bps, min_hold_ledgers: 4_000_000_000 }).map(
        (f) => [f.from, f.dev_bps, f.median],
      );
      const got: number[][] = [];
      for (let i = 0; i < t.n; i++) {
        const rounds: Round[] = [];
        for (let k = i; k >= 0 && k > i - 20; k--) rounds.push({ price: t.price[k], ts: t.ts[k] });
        const v = decide(t.close[i], rounds, [], { ...cfg, max_dev_bps });
        if (v.tripped) got.push([i, v.dev_bps, Number(v.median) / 1e14]);
      }
      expect(got).toEqual(want);
      if (max_dev_bps === 150) expect(got.length).toBeGreaterThan(0);
    }
  },
  120_000,
);

// The recorder is the same Rust code with second prices. Its log says what it was given and what it answered.
const LOG = new URL("../../../../eval/live-shadow-fixed-v2.1.jsonl", import.meta.url);
test.skipIf(!existsSync(LOG))("gives every verdict in the pool log, second prices included", () => {
  const text = readFileSync(LOG, "utf8"),
    lines = text
      .slice(0, text.lastIndexOf("\n"))
      .split("\n")
      .map((l) => JSON.parse(l));
  const policy = Object.fromEntries(
    lines
      .filter((l) => l.type === "watch")
      .at(-1)!
      .config.reserves.map((r: { name: string; policy: DecideCfg }) => [r.name, r.policy]),
  );
  const window: Record<string, Round[]> = {};
  let judged = 0,
    withRef = 0;
  for (const l of lines.filter((x) => x.type === "round")) {
    for (const [name, r] of Object.entries<any>(l.reserves)) {
      const w = (window[name] ??= []);
      if (r.price !== null) w.unshift({ price: BigInt(r.price), ts: l.ts });
      w.length = Math.min(w.length, 20);
      const refs = r.reference?.price
        ? [{ price: BigInt(r.reference.price), ts: r.reference.ts, max_age: r.reference.max_age }]
        : [];
      const v = decide(l.closed_at, r.price === null ? [] : w, refs, { ...policy[name], resolution: 300 });
      const want = r.verdict;
      expect([
        l.ts,
        name,
        v.tripped,
        v.reason,
        String(v.current),
        String(v.median),
        v.dev_bps,
        v.history,
        v.refs_used,
        v.refs_used ? v.ref_dev_bps : null,
      ]).toEqual([
        l.ts,
        name,
        want.tripped,
        want.reason,
        want.current,
        want.median,
        want.dev_bps,
        want.history,
        want.refs_used,
        want.ref_dev_bps,
      ]);
      judged++;
      withRef += v.refs_used;
    }
  }
  expect(judged).toBeGreaterThan(5000);
  expect(withRef).toBeGreaterThan(1500);
});

// The branches real prices never reached. Same cases as the comments in decide.rs.
test("second prices: every fresh one has to disagree, and a required one decides alone", () => {
  const now = 100_000,
    rounds = (p: number): Round[] =>
      Array.from({ length: 20 }, (_, i) => ({ price: BigInt(i ? 1000 : p), ts: now - 300 * i }));
  const ref = (price: number, age = 0) => ({ price: BigInt(price), ts: now - age, max_age: 600 });
  const c = (p: number, refs: ReturnType<typeof ref>[], require_ref = false) => {
    const v = decide(now, rounds(p), refs, { ...cfg, require_ref });
    return [v.tripped, v.reason, v.refs_used];
  };
  expect(c(1075, [])).toEqual([false, "Ok", 0]); // exactly at the limit
  expect(c(1076, [])).toEqual([true, "Deviation", 0]);
  expect(c(1100, [ref(1100)], true)).toEqual([false, "Ok", 1]);
  expect(c(1000, [ref(1069)])).toEqual([false, "Ok", 1]);
  expect(c(1000, [ref(1100)])).toEqual([true, "RefDivergence", 1]);
  expect(c(1000, [ref(1100), ref(1000)])).toEqual([false, "Ok", 2]);
  expect(c(1200, [ref(1000)], true)).toEqual([true, "Deviation", 1]);
  expect(c(1200, [ref(1000, 601)], true)).toEqual([false, "Ok", 0]); // nothing fresh to ask: the caller must not call this ok
  expect(decide(now, [], [], cfg).reason).toBe("NoPrice");
  expect(decide(now + 601, rounds(1000), [], cfg).reason).toBe("Stale");
  expect(decide(now - 61, rounds(1000), [], cfg).reason).toBe("BadData");
  expect(decide(now, rounds(0), [], cfg).reason).toBe("BadData");
  expect(decide(now, rounds(1000).slice(0, 9), [], cfg).reason).toBe("ShortHistory");
});
