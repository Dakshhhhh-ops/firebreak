import { readFileSync } from "node:fs";
import { nativeToScVal, Networks, scValToNative, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { expect, test, vi } from "vitest";
import { type Recording, replayTransport, type Transport } from "../../../census/src/transport";
import { answer, POOLS, poolLock } from "./status";

vi.spyOn(console, "error").mockImplementation(() => {});
// The real run of /api/verdict for Fixed v2.1. It holds nothing for BLNT Fixed, so that pool's reads fail.
const rec = JSON.parse(readFileSync(new URL("../../test/verdict-recorded.json", import.meta.url), "utf8")) as Recording;
const closed = Number(
  Object.entries(rec)
    .filter(([k]) => k.includes("getHealth"))
    .map(([, v]) => (v as { latestLedgerCloseTime: string }).latestLedgerCloseTime)[0],
);
const clock = () => closed + 5;
const ask = (q = "", transport: Transport = replayTransport(rec), deadlineMs?: number) =>
  answer("GET", `/api/status${q}`, { transport, clock, deadlineMs });

/** The recording, with the newest XLM round three times higher on the feed. */
const lie: Transport = (() => {
  const base = replayTransport(rec);
  return {
    ...base,
    rpc: async (url, method, params) => {
      const r = await base.rpc(url, method, params);
      if (method !== "simulateTransaction") return r;
      const tx = TransactionBuilder.fromXDR((params as { transaction: string }).transaction, Networks.PUBLIC) as any;
      const c = JSON.parse(JSON.stringify(tx.operations[0].func.toJson())).invoke_contract;
      const raw = tx.operations[0].func.value ?? tx.operations[0].func.invokeContract;
      const name = c.function_name,
        arg = String(scValToNative((raw.args as xdr.ScVal[])[0] ?? xdr.ScVal.scvVoid()));
      if (name !== "prices" || arg !== "Other,XLM") return r;
      const rounds = scValToNative(xdr.ScVal.fromXDR((r as any).results[0].xdr, "base64")) as any[];
      const v = nativeToScVal(
        rounds.map((x, i) => (i ? x : { ...x, price: x.price * 3n })),
        { type: { price: ["symbol", "i128"], timestamp: ["symbol", "u64"] } },
      );
      return { ...(r as object), results: [{ xdr: v.toXDR("base64") }] };
    },
  };
})();

// A real run of this endpoint on 29 Dec 2026, both pools read.
const both = JSON.parse(readFileSync(new URL("../../test/status-recorded.json", import.meta.url), "utf8")) as Recording;
const bothClosed = Number(
  Object.entries(both)
    .filter(([k]) => k.includes("getHealth"))
    .map(([, v]) => (v as { latestLedgerCloseTime: string }).latestLedgerCloseTime)[0],
);

test("both pools that lend today, read on mainnet: every asset judged, and the answer is kept for a minute", async () => {
  const a = await answer("GET", "/api/status", { transport: replayTransport(both), clock: () => bothClosed + 5 });
  const b = a.body as any;
  expect([a.status, a.cache, b.line]).toEqual([200, true, "Fixed v2.1 calm, BLNT Fixed calm"]);
  for (const p of b.pools) {
    expect(p.ledger).toBeGreaterThan(66_000_000);
    expect(p.assets.map((x: any) => x.symbol)).toEqual(["XLM", "USDC", "EURC"]);
    for (const x of p.assets) expect([x.lock, x.age_seconds < 600, x.deviation_pct < 1]).toEqual(["calm", true, true]);
  }
  const svg = await answer("GET", "/api/status?format=svg", {
    transport: replayTransport(both),
    clock: () => bothClosed + 5,
  });
  expect([svg.cache, svg.text?.includes("Fixed v2.1 calm, BLNT Fixed calm"), svg.text?.includes("#2e7d32")]).toEqual([
    true,
    true,
    true,
  ]);
});

test("each pool and asset: price, median, gap and the lock's word; a pool that can't be read says why", async () => {
  const a = await ask();
  const b = a.body as any;
  expect(a.status).toBe(200);
  expect(b.pools.map((p: any) => p.name)).toEqual(POOLS.map(([n]) => n));
  const [fixed, blnt] = b.pools;
  expect(fixed.assets.map((x: any) => [x.symbol, x.lock])).toEqual([
    ["XLM", "calm"],
    ["USDC", "calm"],
    ["EURC", "calm"],
  ]);
  for (const x of fixed.assets) {
    expect(x.price).toBeGreaterThan(0);
    expect(x.median).toBeGreaterThan(0);
    expect(Math.abs(x.price / x.median - 1) * 100).toBeCloseTo(x.deviation_pct, 1);
  }
  expect([blnt.lock, blnt.error, blnt.assets]).toEqual(["cannot judge", "read_failed", undefined]);
  expect(blnt.why).toContain("says nothing about the prices");
  expect(b.line).toBe("Fixed v2.1 calm, BLNT Fixed cannot judge");
  // A pool missing from the answer is never kept for a minute.
  expect(a.cache).toBe(false);
  expect(JSON.stringify(b)).not.toContain("not in recording");
  for (const w of Object.values(b.words) as string[]) expect(w.split(" ").length).toBeLessThanOrEqual(5);
});

test("a lie on the feed: refuse now, in JSON, the badge and the feed", async () => {
  const fixed = ((await ask("", lie)).body as any).pools[0];
  expect(fixed.lock).toBe("refuse now");
  expect(fixed.assets[0]).toMatchObject({ symbol: "XLM", lock: "refuse now", reason: "Deviation" });
  expect(fixed.assets[0].deviation_pct).toBeGreaterThan(190);
  const svg = await ask("?format=svg", lie);
  expect(svg.headers?.["Content-Type"]).toContain("image/svg+xml");
  expect(svg.text).toContain("Fixed v2.1 refuse now");
  expect(svg.text).toContain("#c62828");
  const rss = await ask("?format=rss", lie);
  expect(rss.headers?.["Content-Type"]).toContain("application/rss+xml");
  expect(rss.text).toMatch(/^<\?xml[^]*<rss version="2.0">[^]*<title>Fixed v2.1: refuse now<\/title>/);
  expect(rss.text).toContain("XLM: refuse now, ");
});

test("the word of a pool is the worst word of its assets", () => {
  expect(poolLock(["calm", "calm"])).toBe("calm");
  expect(poolLock(["calm", "no second source"])).toBe("no second source");
  expect(poolLock(["no second source", "cannot judge"])).toBe("cannot judge");
  expect(poolLock(["cannot judge", "refuse now"])).toBe("refuse now");
  expect(poolLock([])).toBe("cannot judge");
});

test("no network or a slow one: an answer with the reason, never a bare 500", async () => {
  const dead: Transport = {
    getJson: async () => {
      throw new Error("secret detail");
    },
    rpc: async () => {
      throw new Error("secret detail");
    },
  };
  const a = await ask("", dead);
  expect([a.status, a.cache, (a.body as any).line]).toEqual([
    200,
    false,
    "Fixed v2.1 cannot judge, BLNT Fixed cannot judge",
  ]);
  expect(JSON.stringify(a.body)).not.toContain("secret");
  const never: Transport = { getJson: () => new Promise(() => {}), rpc: () => new Promise(() => {}) };
  const b = await ask("", never, 20);
  expect([b.status, b.cache, (b.body as any).error]).toEqual([504, undefined, "timeout"]);
  const badge = await ask("?format=svg", never, 20);
  expect([badge.status, badge.cache]).toEqual([200, false]);
  expect(badge.text).toContain("mainnet too slow");
  expect((await ask("?format=rss", never, 20)).text).toContain("Mainnet could not be read");
});

test("strict about what it is asked", async () => {
  for (const q of ["?format=png", "?format=svg&format=rss", "?pool=x"])
    expect([(await ask(q)).status, (await ask(q)).body.error]).toEqual([400, "bad_request"]);
  expect((await answer("POST", "/api/status")).status).toBe(405);
  expect((await answer("OPTIONS", "/api/status")).status).toBe(204);
});
