import { readFileSync } from "node:fs";
import { nativeToScVal, Networks, scValToNative, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { expect, test, vi } from "vitest";
import { type Recording, replayTransport, type Transport } from "../../../census/src/transport";
import { answer, DEFAULT_POOL } from "./verdict";

vi.spyOn(console, "error").mockImplementation(() => {});
// One real run of the endpoint against mainnet for FixedV2.1.
const rec = JSON.parse(readFileSync(new URL("../../test/verdict-recorded.json", import.meta.url), "utf8")) as Recording;
const FEED = "CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN",
  SECOND = "CALI2BYU2JE6WVRUFYTS6MSBNEHGJ35P4AVCZYF3B6QOE3QKOB2PLE6M",
  ORACLE = "CCVTVW2CVA7JLH4ROQGP3CU4T3EXVCK66AZGSM4MUQPXAI4QHCZPOATS";
const closed = Number(
  Object.entries(rec)
    .filter(([k]) => k.includes("getHealth"))
    .map(([, v]) => (v as { latestLedgerCloseTime: string }).latestLedgerCloseTime)[0],
);

interface Call {
  contract: string;
  fn: string;
  args: unknown[];
}
function callOf(params: unknown): Call {
  const tx = TransactionBuilder.fromXDR(
    (params as { transaction: string }).transaction,
    Networks.PUBLIC,
  ) as unknown as { operations: { func: any }[] };
  const c = JSON.parse(JSON.stringify(tx.operations[0].func.toJson())).invoke_contract;
  const raw = tx.operations[0].func.value ?? tx.operations[0].func.invokeContract;
  return { contract: c.contract_address, fn: c.function_name, args: (raw.args as xdr.ScVal[]).map(scValToNative) };
}
/** The recording, with some answers replaced. `null` means the contract call failed. */
const changed = (f: (c: Call, real: unknown) => unknown): Transport => {
  const base = replayTransport(rec);
  return {
    ...base,
    rpc: async (url, method, params) => {
      const r = await base.rpc(url, method, params);
      if (method !== "simulateTransaction") return r;
      const real = (r as { results?: { xdr: string }[] }).results?.[0]?.xdr,
        next = f(callOf(params), real && scValToNative(xdr.ScVal.fromXDR(real, "base64")));
      return next === undefined
        ? r
        : next === null
          ? { error: "HostError: broken on purpose", latestLedger: 1 }
          : { results: [{ xdr: (next as xdr.ScVal).toXDR("base64") }], latestLedger: 1 };
    },
  };
};
const price = (p: { price: bigint; timestamp: bigint }) =>
  nativeToScVal(p, { type: { price: ["symbol", "i128"], timestamp: ["symbol", "u64"] } });
const ask = async (transport: Transport = replayTransport(rec), clock = () => closed + 5) => {
  const a = await answer("GET", "/api/verdict", { transport, clock });
  return { status: a.status, cache: a.cache, body: a.body as any, xlm: (a.body as any).assets?.[0] };
};
const isXlm = (c: Call) => String(c.args[0]) === "Other,XLM";

test("a normal moment: every asset is judged, and the answer says what it is", async () => {
  const { status, cache, body } = await ask();
  expect([status, cache, body.verdict, body.pool, body.name, body.pool_status.borrowing_on]).toEqual([
    200,
    true,
    "ok",
    DEFAULT_POOL,
    "FixedV2.1",
    true,
  ]);
  expect(body.assets.map((a: any) => [a.symbol, a.verdict, a.reason, a.second_source.required])).toEqual([
    ["XLM", "ok", "Ok", true],
    ["USDC", "ok", "Ok", false],
    ["EURC", "ok", "Ok", false],
  ]);
  expect(body.notice).toContain("Warns only, stops nothing");
  expect(body.rule.version).toBe("frozen-24079e41f56f");
  expect(body.ledger).toBeGreaterThan(66_000_000);
  for (const a of body.assets)
    for (const p of [a.pool_price, a.feed.price, a.second_source.price]) expect(p).toBeGreaterThan(0);
});

test("a wrong price on the feed that the second source doesn't show: would_stop", async () => {
  const { body, xlm } = await ask(
    changed((c, real) =>
      c.fn === "prices" && isXlm(c)
        ? xdr.ScVal.scvVec((real as any[]).map((r, i) => price(i ? r : { ...r, price: r.price * 3n })))
        : undefined,
    ),
  );
  expect([body.verdict, xlm.verdict, xlm.reason]).toEqual(["would_stop", "would_stop", "Deviation"]);
  expect(xlm.distance_from_median_pct).toBeGreaterThan(190);
  expect(body.assets[1].verdict).toBe("ok");
});

test("a read that fails is never ok", async () => {
  const xlm = async (f: Parameters<typeof changed>[0]) => {
    const r = await ask(changed(f));
    return [r.body.verdict, r.xlm?.reason];
  };
  expect(await xlm((c) => (c.fn === "prices" && isXlm(c) ? null : undefined))).toEqual([
    "cannot_judge",
    "feed_unreadable",
  ]);
  expect(await xlm((c) => (c.contract === SECOND && c.fn === "lastprice" ? null : undefined))).toEqual([
    "cannot_judge",
    "second_source_missing",
  ]);
  expect(
    await xlm((c, r: any) =>
      c.contract === SECOND && c.fn === "lastprice" && r ? price({ ...r, timestamp: r.timestamp - 3600n }) : undefined,
    ),
  ).toEqual(["cannot_judge", "second_source_missing"]);
  expect(await xlm((c) => (c.contract === ORACLE && c.fn === "lastprice" ? xdr.ScVal.scvVoid() : undefined))).toEqual([
    "cannot_judge",
    "pool_has_no_price",
  ]);
  expect(
    await xlm((c, r) =>
      c.contract === FEED && c.fn === "prices"
        ? xdr.ScVal.scvVec((r as any[]).map((x) => price({ ...x, timestamp: x.timestamp - 3600n })))
        : undefined,
    ),
  ).toEqual(["cannot_judge", "Stale"]);
});

// Breaks each contract call in turn. Only calls whose answer is not part of the judgement may leave the result ok.
test("breaking any single call leaves ok only where the call doesn't matter", async () => {
  const calls = new Map<string, Call>();
  const id = (c: Call) => `${c.contract} ${c.fn} ${c.args}`;
  await ask(changed((c) => void calls.set(id(c), c)));
  expect(calls.size).toBeGreaterThan(15);
  const harmless: string[] = [];
  for (const [k, call] of calls)
    if ((await ask(changed((c) => (id(c) === k ? null : undefined)))).body.verdict === "ok")
      harmless.push(`${call.fn}${call.contract === SECOND ? " of the second source" : ""}`);
  // Token names, and the second source of USDC and EURC, which is shown but not used.
  expect([...new Set(harmless)].sort()).toEqual(["lastprice of the second source", "symbol"]);
  expect(harmless.filter((x) => x.startsWith("lastprice"))).toHaveLength(2);
});

test("no network, a slow network and a node that is behind end in cannot_judge, and are not cached", async () => {
  const dead: Transport = {
    getJson: async () => {
      throw new Error("secret detail");
    },
    rpc: async () => {
      throw new Error("secret detail");
    },
  };
  const a = await answer("GET", "/api/verdict", { transport: dead });
  expect([a.status, a.cache, a.body.verdict, a.body.error]).toEqual([503, undefined, "cannot_judge", "read_failed"]);
  expect(JSON.stringify(a.body)).not.toContain("secret");
  const never: Transport = { getJson: () => new Promise(() => {}), rpc: () => new Promise(() => {}) };
  const b = await answer("GET", "/api/verdict", { transport: never, deadlineMs: 20 });
  expect([b.status, b.body.verdict, b.body.error]).toEqual([504, "cannot_judge", "timeout"]);
  expect((await ask(undefined, () => closed + 600)).body.error).toBe("read_failed");
});

test("strict about what it is asked", async () => {
  const get = async (q: string, method = "GET") => {
    const a = await answer(method, `/api/verdict${q}`, { transport: replayTransport(rec), clock: () => closed });
    return [a.status, a.body.error];
  };
  for (const q of [
    "?pool=",
    "?pool=hello",
    `?pool=${DEFAULT_POOL}x`,
    `?pool=${DEFAULT_POOL.toLowerCase()}`,
    `?pool=%20${DEFAULT_POOL}`,
    "?pool=GBCAS7XIGDRZY4BMABJMGGW7J3YTITRRV5BTEMFQE5ZZSSVWHHX2ZSS4",
  ])
    expect(await get(q)).toEqual([400, "bad_address"]);
  expect(await get(`?pool=${DEFAULT_POOL}&pool=${DEFAULT_POOL}`)).toEqual([400, "bad_request"]);
  expect(await get("?url=http://x")).toEqual([400, "bad_request"]);
  expect(await get("", "POST")).toEqual([405, "method_not_allowed"]);
  expect((await get(`?pool=${DEFAULT_POOL}`))[0]).toBe(200);
});

test("a pool on BLNT's fork of Blend's code is known by its code's hash, as the census knows it", async () => {
  const both = JSON.parse(
    readFileSync(new URL("../../test/status-recorded.json", import.meta.url), "utf8"),
  ) as Recording;
  const at = Number(
    Object.entries(both)
      .filter(([k]) => k.includes("getHealth"))
      .map(([, v]) => (v as { latestLedgerCloseTime: string }).latestLedgerCloseTime)[0],
  );
  const a = await answer("GET", "/api/verdict?pool=CACSQWCMKG45TUHCQ3LXHOB7YEEJH4W376ZHQPXH2IZ3TE4NJHFZMCY7", {
    transport: replayTransport(both),
    clock: () => at + 5,
  });
  expect([a.status, a.body.verdict]).toEqual([200, "ok"]);
  for (const x of a.body.assets as any[]) expect(x.median_price).toBeGreaterThan(0);
});
