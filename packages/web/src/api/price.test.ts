import { readFileSync } from "node:fs";
import { nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk";
import { expect, test, vi } from "vitest";
import { type Recording, replayTransport, type Transport } from "../../../census/src/transport";
import { run } from "../cli/price-check";
import { type PriceAnswer, written } from "../lib/price-answer";
import { answer, limiter, PER_MINUTE } from "./price";

vi.spyOn(console, "error").mockImplementation(() => {});
// Real answers of mainnet: for XLM, and for a contract that no feed lists.
const { rec, time, nobody } = JSON.parse(
  readFileSync(new URL("../../test/price-recorded.json", import.meta.url), "utf8"),
) as { rec: Recording; time: number; nobody: string };
const clock = () => time,
  always = () => true,
  get = (q: string, o = {}, method = "GET") =>
    answer(method, `/api/price${q}`, { transport: replayTransport(rec), clock, allowed: always, ...o });
const dead: Transport = {
  getJson: async () => {
    throw new Error("secret detail");
  },
  rpc: async () => {
    throw new Error("secret detail");
  },
};
const never: Transport = { getJson: () => new Promise(() => {}), rpc: () => new Promise(() => {}) };
/** The recording, with the nth request of a run failing on the server's side or inside the contract. */
const broken = (nth: number, how: "server" | "contract") => {
  let n = 0;
  const base = replayTransport(rec);
  return {
    asked: () => n,
    t: {
      ...base,
      rpc: async (...a: Parameters<Transport["rpc"]>) => {
        if (n++ !== nth) return base.rpc(...a);
        if (how === "server") throw new Error("secret detail");
        return a[1] === "simulateTransaction" ? { error: "HostError: broken on purpose", latestLedger: 1 } : {};
      },
    } as Transport,
  };
};

test("a real price of mainnet, with every number as text or in plain units", async () => {
  const a = await get("?asset=XLM"),
    b = a.body as unknown as PriceAnswer;
  expect([a.status, a.cache, b.verdict, b.reason]).toEqual([200, true, "ok", "ok"]);
  expect(b).toMatchObject({ asset: "XLM", unit: "USD", second_source: { name: expect.stringContaining("RedStone") } });
  for (const p of [b.price, b.low, b.high, b.second_source!.price]) expect(p).toMatch(/^0\.\d+$/);
  expect(Number(b.low)).toBeLessThanOrEqual(Number(b.price));
  expect(Number(b.high)).toBeGreaterThanOrEqual(Number(b.price));
  expect(b.time).toBe(new Date(Date.parse(b.time)).toISOString());
  expect(JSON.parse(JSON.stringify(b))).toEqual(b);
  for (const same of ["xlm", b.address]) expect((await get(`?asset=${same}`)).body).toEqual(b);
});

test("no request may fail without the answer changing to cannot_judge", async () => {
  const whole = broken(-1, "server");
  await get("?asset=XLM", { transport: whole.t });
  expect(whole.asked()).toBeGreaterThan(3);
  for (const how of ["server", "contract"] as const)
    for (let i = 0; i < whole.asked(); i++) {
      const a = await get("?asset=XLM", { transport: broken(i, how).t });
      expect([how, i, a.body.verdict]).toEqual([how, i, "cannot_judge"]);
      expect(JSON.stringify(a.body)).not.toMatch(/secret|HostError/);
    }
});

test("a server that is down is never shown as a fault of the price, and is not cached", async () => {
  const a = await get("?asset=XLM", { transport: dead }),
    b = await get("?asset=XLM", { transport: never, deadlineMs: 20 }),
    c = await get("?asset=XLM", { clock: () => time + 600 });
  expect([a.status, a.cache, a.body.verdict, a.body.error]).toEqual([503, undefined, "cannot_judge", "read_failed"]);
  expect([b.status, b.cache, b.body.verdict, b.body.error]).toEqual([504, undefined, "cannot_judge", "timeout"]);
  expect([c.status, c.body.error]).toEqual([503, "read_failed"]);
  for (const x of [a, b]) expect(x.body.message).toContain("says nothing about the price");
});

test("an asset that no feed knows gets its own answer", async () => {
  for (const q of [nobody, "NOPE", "toString"]) {
    const a = await get(`?asset=${q}`);
    expect([q, a.status, a.cache, a.body.verdict, a.body.error]).toEqual([q, 404, true, "cannot_judge", "no_price"]);
  }
});

test("strict about what it is asked, and asks nobody for a wrong question", async () => {
  const xlm = "CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA";
  for (const q of [
    "?asset=",
    "?asset=X-M",
    "?asset=XLM%0A",
    `?asset=${xlm}x`,
    `?asset=${xlm.toLowerCase()}`,
    `?asset=%20${xlm}`,
    `?asset=${xlm.slice(0, -1)}B`,
    `?asset=${"C".repeat(5000)}`,
  ]) {
    const a = await get(q, { transport: dead });
    expect([q.slice(0, 80), a.status, a.body.error]).toEqual([q.slice(0, 80), 400, "bad_asset"]);
  }
  for (const q of ["", "?asset=XLM&asset=XLM", "?url=http://x", "?asset=XLM&x=1"])
    expect((await get(q, { transport: dead })).body.error).toBe("bad_request");
  expect(await get("?asset=XLM", {}, "POST")).toMatchObject({ status: 405, headers: { Allow: "GET, HEAD, OPTIONS" } });
  expect((await get("", {}, "OPTIONS")).status).toBe(204);
});

test("one copy of the function asks the public nodes only so often", async () => {
  const allowed = limiter();
  for (let i = 0; i < PER_MINUTE; i++) expect(allowed(1000 + i / 2)).toBe(true);
  expect(allowed(1059)).toBe(false);
  expect(allowed(1060)).toBe(true);
  const a = await get("?asset=XLM", { allowed: () => false, transport: dead });
  expect([a.status, a.cache, a.body.error, a.headers]).toEqual([
    429,
    undefined,
    "too_many_requests",
    { "Retry-After": "60" },
  ]);
});

test("a jump that the second company doesn't show would be stopped, and ends the command with 1", async () => {
  const base = replayTransport(rec),
    type: Parameters<typeof nativeToScVal>[1] = { type: { price: ["symbol", "i128"], timestamp: ["symbol", "u64"] } };
  const jumped: Transport = {
    ...base,
    rpc: async (...a) => {
      const r = await base.rpc(...a),
        x = (r as { results?: { xdr: string }[] }).results?.[0]?.xdr,
        v = x && scValToNative(xdr.ScVal.fromXDR(x, "base64"));
      // Reflector counts in 14 decimals, RedStone in 8.
      if (!Array.isArray(v) || !(v[0]?.price > 10n ** 11n)) return r;
      const newest = v.reduce((p, q) => (q.timestamp > p.timestamp ? q : p));
      return {
        results: [
          {
            xdr: xdr.ScVal.scvVec(
              v.map((p) => nativeToScVal(p === newest ? { ...p, price: p.price * 100n } : p, type)),
            ).toXDR("base64"),
          },
        ],
        latestLedger: 1,
      };
    },
  };
  const a = await get("?asset=XLM", { transport: jumped });
  expect([a.status, a.body.verdict, a.body.reason]).toEqual([200, "would_stop", "jumped"]);
  const lines: string[] = [];
  expect(await run(["XLM"], (l) => lines.push(l), { transport: jumped, clock })).toBe(1);
  expect(lines[0]).toMatch(/^XLM: STOP\. /);
});

test("whole numbers are written out without losing a digit", () => {
  expect(
    [
      [10989357396994n, 14],
      [123n, 0],
      [5n, 3],
      [-1500n, 3],
      [100n, 2],
      [0n, 4],
    ].map(([n, d]) => written(n as bigint, d as number)),
  ).toEqual(["0.10989357396994", "123", "0.005", "-1.5", "1", "0"]);
});

test("the command says the same as the address, and ends with 0, 1 or 2", async () => {
  const cli = async (args: string[], transport: Transport = replayTransport(rec)) => {
    const lines: string[] = [],
      code = await run(args, (l) => lines.push(l), { transport, clock });
    return { code, lines };
  };
  const j = await cli(["XLM", "--json"]);
  expect([j.code, j.lines.length]).toEqual([0, 1]);
  expect(JSON.parse(j.lines[0])).toEqual((await get("?asset=XLM")).body);
  expect((await cli(["XLM"])).lines[0]).toMatch(/^XLM: OK\. /);
  const bad = await cli(["XLM", nobody, "no-pe", "--json"]);
  expect([bad.code, ...bad.lines.map((l) => JSON.parse(l).reason)]).toEqual([2, "ok", "no_price", "bad_asset"]);
  expect((await cli(["XLM"], dead)).code).toBe(2);
  expect((await cli(["XLM"], dead)).lines[0]).toContain("says nothing about the price");
  for (const args of [[], ["--jsn", "XLM"]]) expect((await cli(args, dead)).code).toBe(2);
  expect((await cli(["--help"], dead)).code).toBe(0);
});

test("with status=200 a failure keeps its error and real status in the body, and a good answer is unchanged", async () => {
  const busy = await get("?asset=XLM&status=200", { allowed: () => false });
  expect([busy.status, busy.body.error, busy.body.http_status]).toEqual([200, "too_many_requests", 429]);
  const bad = await get("?asset=!&status=200", { transport: dead });
  expect([bad.status, bad.body.error, bad.body.http_status]).toEqual([200, "bad_asset", 400]);
  expect((await get("?asset=XLM&status=500", { transport: dead })).status).toBe(400);
  expect((await get("?asset=XLM&status=200&status=200", { transport: dead })).status).toBe(400);
});
