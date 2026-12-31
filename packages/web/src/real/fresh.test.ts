// Fresh books, read from a network that answers with the entries of eval/rehearsal: they have to come out as the dated copy.
import { readFileSync } from "node:fs";
import { nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { expect, test } from "vitest";
import type { Transport } from "../../../census/src/transport";
import data from "../generated/realpool.json";
import type { Copy } from "./copy";
import { fresh, supplied } from "./fresh";

const dated = data as unknown as Copy,
  ASKED = ["XLM", "USDC", "EURC"] as const;
const saved = (
  JSON.parse(readFileSync(new URL("../../../../eval/rehearsal/fixed-v2.1.json", import.meta.url), "utf8")).entries as {
    xdr: string;
  }[]
).flatMap(({ xdr: x }) => {
  const e = xdr.LedgerEntryData.fromXDR(x, "base64");
  if (e.type !== "contractData") return [];
  const d = e.contractData;
  return [
    {
      xdr: x,
      key: xdr.LedgerKey.contractData(
        new xdr.LedgerKeyContractData({ contract: d.contract, key: d.key, durability: d.durability }),
      ).toXDR("base64"),
    },
  ];
});
interface Change {
  drop?: (key: string, i: number) => boolean;
  price?: (p: bigint) => bigint;
  ledger?: number;
}
function net({ drop, price = (p) => p, ledger = dated.ledger + 500 }: Change = {}) {
  let asked = 0;
  const t: Transport = {
    getJson: async () => {
      throw new Error("not asked for");
    },
    rpc: async (_url, method, params) => {
      if (method === "getEvents") return { latestLedgerCloseTime: String(dated.closed_at + 2500) };
      if (method === "getLedgerEntries")
        return {
          latestLedger: ledger,
          entries: saved
            .filter((e) => (params as { keys: string[] }).keys.includes(e.key))
            .filter((e, i) => !drop?.(e.key, i)),
        };
      const p = price(BigInt(dated.prices[ASKED[asked++]]) / 10n ** 6n);
      return {
        latestLedger: ledger,
        results: [
          {
            xdr: nativeToScVal(
              { price: p, timestamp: 1n },
              { type: { price: ["symbol", "i128"], timestamp: ["symbol", "u64"] } },
            ).toXDR("base64"),
          },
        ],
      };
    },
  };
  return t;
}
const sorted = (c: Copy) => c.entries.map((e) => JSON.stringify(e)).sort();

test("the same entries give the same books, with the new time, and the owner stays made up", async () => {
  const now = await fresh(net(), dated);
  expect(sorted(now)).toEqual(sorted(dated));
  expect({ ...now, entries: 0 }).toEqual({
    ...dated,
    entries: 0,
    ledger: dated.ledger + 500,
    closed_at: dated.closed_at + 2500,
  });
  // The census counted the pool 25 ledgers earlier, at its own prices.
  expect(supplied(now) / 107_051_948).toBeCloseTo(1, 1);
});

test("anything unexpected ends in an error, so that the page keeps the dated copy", async () => {
  await expect(fresh(net(), { ...dated, code: { ...dated.code, pool: "00" } })).rejects.toThrow(
    "another program at the pool's pool contract",
  );
  await expect(fresh(net({ drop: (_, i) => i > 8 }), dated)).rejects.toThrow();
  await expect(fresh(net({ price: () => 0n }), dated)).rejects.toThrow("no usable price");
  await expect(fresh(net({ price: (p) => p * 100n }), dated)).rejects.toThrow("no usable price");
  await expect(fresh(net({ ledger: dated.ledger - 1 }), dated)).rejects.toThrow("older books");
  await expect(
    fresh(
      {
        ...net(),
        rpc: async () => {
          throw new Error("busy");
        },
      },
      dated,
    ),
  ).rejects.toThrow("busy");
});
