// The live check of new loans, offline: against the saved study, and on events we write ourselves.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// The code under test lives in eval/real-loans, which has no node_modules of its own, so its tests run here.
import { judgePool, newLoans } from "../../../eval/real-loans/live.ts";
import { POOLS, SYMBOLS, loadFeed, type Request } from "../../../eval/real-loans/recompute.ts";
import { decode } from "../../../eval/real-loans/scval.ts";
import { nativeToScVal, scValToNative, xdr } from "../src/index.ts";

const FIXED21 = Object.keys(POOLS).find((id) => POOLS[id].name === "Fixed v2.1")!,
  XLM = Object.keys(SYMBOLS).find((a) => SYMBOLS[a] === "XLM")!;
const FEED = {
  exchanges: "CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN",
  dex: "CALI2BYU2JE6WVRUFYTS6MSBNEHGJ35P4AVCZYF3B6QOE3QKOB2PLE6M",
};
const b64 = (v: xdr.ScVal) => v.toXDR("base64"),
  sym = (s: string) => b64(nativeToScVal(s, { type: "symbol" }));
const event = (contractId: string, minute: number, topic: string[], value: xdr.ScVal) => ({
  id: `${1000 + minute * 12}`,
  contractId,
  ledger: 1000 + minute * 12,
  ledgerClosedAt: new Date(minute * 60_000).toISOString(),
  txHash: `${contractId.slice(0, 4)}${minute}`,
  topic,
  value: b64(value),
});
const round = (feed: keyof typeof FEED, minute: number, xlm: number) => {
  const prices: [xdr.ScVal, number][] =
    feed === "dex"
      ? [[nativeToScVal(XLM, { type: "address" }), xlm]]
      : [
          ["XLM", xlm],
          ["USDC", 1],
          ["EURC", 1.17],
        ].map(([s, p]) => [nativeToScVal(s, { type: "symbol" }), p as number]);
  const rows = xdr.ScVal.scvVec(
    prices.map(([a, p]) => xdr.ScVal.scvVec([a, nativeToScVal(BigInt(Math.round(p * 1e14)), { type: "i128" })])),
  );
  return event(
    FEED[feed],
    minute,
    [sym("REFLECTOR"), sym("update"), b64(nativeToScVal(BigInt(minute * 60_000), { type: "u64" }))],
    nativeToScVal(new Map([["update_data", rows]]) as never, { type: { update_data: ["symbol", null] } } as never),
  );
};
const loan = (minute: number) =>
  event(
    FIXED21,
    minute,
    [sym("borrow"), b64(nativeToScVal(XLM, { type: "address" })), b64(nativeToScVal(XLM, { type: "address" }))],
    xdr.ScVal.scvVec([5_0000000n, 4n].map((n) => nativeToScVal(n, { type: "i128" }))),
  );

describe("the live check of new loans", () => {
  it("allows all 842 saved loans of the two pools that lend, also when it judges every asset of the pool", () => {
    const feeds = { dex: loadFeed("dex"), exchanges: loadFeed("exchanges") };
    const saved = readFileSync(new URL("../../../eval/real-loans/requests.jsonl", import.meta.url), "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as Request)
      .filter((r) => r.pool !== "YieldBlent" && r.loans.length);
    expect(saved.flatMap((r) => r.loans)).toHaveLength(842);
    expect(saved.filter((r) => judgePool(feeds, r.pool, r.ledger, r.at).answer !== "allowed")).toEqual([]);
  });

  it("refuses a loan at a price that a second source contradicts, and leaves out loans from before the window", () => {
    const calm = Array.from({ length: 24 }, (_, i) => [
      round("exchanges", i * 5, 0.11),
      round("dex", i * 5, 0.11),
    ]).flat();
    const loans = newLoans(
      [...calm, loan(60), loan(118), round("exchanges", 120, 0.2), round("dex", 120, 0.11), loan(121)],
      100 * 60,
    );
    expect(loans.map((l) => [l.at / 60, l.asset, l.amount, l.answer, l.why])).toEqual([
      [118, "XLM", 5, "allowed", ""],
      [121, "XLM", 5, "refused", "XLM Deviation"],
    ]);
  });

  it("reads each kind of value as the Stellar library does", () => {
    const account = "GBCAS7XIGDRZY4BMABJMGGW7J3YTITRRV5BTEMFQE5ZZSSVWHHX2ZSS4";
    for (const [v, type] of [
      [XLM, "address"],
      [account, "address"],
      ["update", "symbol"],
      ["Grüße", "string"],
      [-5n * 10n ** 30n, "i128"],
      [10n ** 30n, "u128"],
      [2n ** 63n, "u64"],
      [-7n, "i64"],
      [7, "u32"],
      [-7, "i32"],
      [true, "bool"],
    ] as const) {
      const x = type === "bool" ? xdr.ScVal.scvBool(v as boolean) : nativeToScVal(v, { type });
      expect(decode(b64(x)), type).toEqual(scValToNative(x));
    }
    expect(
      decode(b64(xdr.ScVal.scvVec([nativeToScVal(1n, { type: "i128" }), nativeToScVal(XLM, { type: "address" })]))),
    ).toEqual([1n, XLM]);
    expect(() => decode(b64(xdr.ScVal.scvLedgerKeyContractInstance()))).toThrow(/kind/);
  });
});
