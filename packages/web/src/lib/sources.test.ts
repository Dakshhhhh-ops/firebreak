import { Contract, nativeToScVal, StrKey, xdr } from "@stellar/stellar-sdk";
import { expect, test } from "vitest";
import type { Chain } from "../../../census/src/chain";
import { FEEDS, lookUp, NAMED, Sources } from "./sources";

const NOW = 1_798_484_000,
  T = NOW - 200,
  [EXCHANGES, DEX, REDSTONE, CURRENCIES] = ["CAFJZQ", "CALI2B", "CBMGLK", "CBKGPW"].map((x) =>
    [...FEEDS.keys()].find((k) => k.startsWith(x))!,
  );
const id = (n: number) => StrKey.encodeContract(new Uint8Array(32).fill(n) as Buffer),
  [app, adapter, lone, token] = [1, 2, 3, 4].map(id);
const rounds = (price: bigint) => Array.from({ length: 21 }, (_, i) => ({ price, timestamp: BigInt(T - i * 300) }));
const lists: Record<string, unknown> = {
  [EXCHANGES]: [
    ["Other", "XLM"],
    ["Other", "XRP"],
  ],
  [DEX]: [
    ["Stellar", NAMED.XLM],
    ["Stellar", token],
  ],
  [REDSTONE]: [["Stellar", NAMED.XLM]],
  [CURRENCIES]: [["Other", "EUR"]],
};
const quiet: Record<string, unknown> = {
  [EXCHANGES]: rounds(10n ** 13n),
  [DEX]: null,
  [REDSTONE]: rounds(10n ** 7n).reverse(),
};
const stores: Record<string, unknown> = {
  [app]: { Oracle: adapter },
  [adapter]: { Feed: EXCHANGES, Assets: [["Other", "XLM"]] },
  [lone]: { Admin: 5 },
};

function network(down = false, broken = "") {
  const answers: Record<string, (c: string) => unknown> = {
    assets: (c) => lists[c],
    prices: (c) => quiet[c],
    decimals: (c) => (c === REDSTONE ? 8 : 14),
    resolution: (c) => (c === REDSTONE ? 43_200 : 300),
  };
  const call = async (c: string, fn: string) => {
    if (down) throw new Error("HTTP 503");
    const value = fn === broken ? undefined : answers[fn]?.(c);
    return value === undefined ? { ok: false, error: "refused" } : { ok: true, value, latestLedger: 1 };
  };
  const entry = (c: string) => ({ key: new Contract(c).getFootprint().toXDR("base64"), xdr: made(c) });
  const rpc = async (_: string, method: string, { keys = [] }: { keys?: string[] }) =>
    method === "getHealth"
      ? { latestLedger: 7, latestLedgerCloseTime: String(NOW) }
      : {
          entries: Object.keys(stores)
            .map(entry)
            .filter((e) => keys.includes(e.key)),
        };
  return new Sources({ call, t: { rpc }, rpcUrl: "" } as unknown as Chain);
}
function made(c: string) {
  const storage = Object.entries(stores[c] as object).map(
    ([k, v]) => new xdr.ScMapEntry({ key: nativeToScVal(k), val: nativeToScVal(v) }),
  );
  const val = xdr.ScVal.scvContractInstance(
    new xdr.ScContractInstance({
      executable: xdr.ContractExecutable.contractExecutableWasm(new Uint8Array(32) as any),
      storage: storage as any,
    }),
  );
  return xdr.LedgerEntryData.contractData(
    new xdr.ContractDataEntry({
      ext: xdr.ExtensionPoint.v0(),
      contract: new Contract(c).address().toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent,
      val,
    } as any),
  ).toXDR("base64");
}

test("a token by name or by address: the feed, another company's price in the same decimals, and the answer", async () => {
  for (const asked of ["XLM", "xlm", NAMED.XLM])
    expect(await lookUp(network(), asked)).toMatchObject({
      kind: "price",
      checked: {
        feed: { address: EXCHANGES },
        resolution: 300,
        now: NOW,
        judged: { answer: "ok", missing: 0 },
        second: { feed: { operator: "RedStone" }, price: 10n ** 13n, ts: T, apart_pct: 0 },
      },
    });
  // Reflector's other feed is no second company.
  expect(await lookUp(network(), "XRP")).toMatchObject({
    checked: { second: null, judged: { answer: "no_second_source" } },
  });
  expect(await lookUp(network(), `XLM@${REDSTONE}`)).toMatchObject({
    checked: { second: { feed: { operator: "Reflector" } }, judged: { answer: "cannot_judge" } },
  });
});
test("no price, no such name and no network are three different things", async () => {
  expect(await lookUp(network(), token)).toMatchObject({
    checked: { judged: { answer: "cannot_judge", reason: "The feed has no price for this token now." } },
  });
  expect(await lookUp(network(), "NOPE")).toMatchObject({
    kind: "nothing",
    title: 'We found no feed with a price for "NOPE"',
  });
  expect(await lookUp(network(), "not-an-address")).toMatchObject({ kind: "nothing" });
  await expect(lookUp(network(true), "XLM")).rejects.toThrow("503");
  await expect(lookUp(network(false, "assets"), "NOPE")).rejects.toThrow("list of tokens");
});
test("a contract: which feeds it names, itself or one step further, and which tokens", async () => {
  expect(await lookUp(network(), app)).toMatchObject({
    kind: "contract",
    names: { direct: false, found: [{ feed: { address: EXCHANGES }, tokens: [{ symbol: "XLM" }] }] },
    rows: [{ checked: { judged: { answer: "ok" } } }],
    left: 0,
  });
  expect(await lookUp(network(), adapter)).toMatchObject({ names: { direct: true } });
  expect(await lookUp(network(), lone)).toMatchObject({ kind: "contract", names: { found: [] }, rows: [] });
  expect(await lookUp(network(), id(9))).toMatchObject({
    kind: "nothing",
    title: "There is no contract at this address",
  });
});
