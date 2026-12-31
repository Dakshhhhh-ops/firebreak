// The books of the copied pool as they are on the main network now. Read only: nothing is signed or sent, and no address of a visitor is used.
// Whatever isn't as the page expects ends in an error, and then the page keeps the dated copy.
import { Contract, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { addr, Chain, MAINNET_RPC, MAINNET_RPC_BACKUP } from "../../../census/src/chain";
import { liveTransport, type Transport } from "../../../census/src/transport";
import data from "../generated/realpool.json";
import { ASSETS, type Asset, type Copy } from "./copy.ts";
import type { Entry, Plain } from "./entries.ts";
import { contractOf, entriesOf } from "./xdr.ts";

/** Blend numbers the reward streams of reserve i as 2i (its borrowers) and 2i + 1 (its lenders): 0 to 5 for the copy's three reserves. Not every stream is set. */
const REWARDS = [0, 1, 2, 3, 4, 5];
const at = (map: Plain, name: string) =>
  BigInt((map as ["map", [Plain, Plain][]])[1].find(([k]) => k[1] === name)![1][1] as string);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const key = (p: Plain): xdr.ScVal =>
  p[0] === "vec"
    ? xdr.ScVal.scvVec(p[1].map(key))
    : p[0] === "u32"
      ? nativeToScVal(Number(p[1]), { type: "u32" })
      : nativeToScVal(p[1], { type: p[0] as "symbol" | "address" });

/** What the pool's lenders have in it, in dollars at the copy's prices. */
export function supplied(c: Copy): number {
  return ASSETS.reduce((sum, a) => {
    const d = c.entries.find(
      ([id, , k]) =>
        id === c.ids.pool &&
        same(k, [
          "vec",
          [
            ["symbol", "ResData"],
            ["address", c.tokens[a]],
          ],
        ]),
    )![3];
    return sum + Number((at(d, "b_supply") * at(d, "b_rate") * BigInt(c.prices[a])) / 10n ** 25n) / 1e8;
  }, 0);
}

/** `dated` says what to read, and which programs we have the files of. */
export async function fresh(t: Transport, dated: Copy): Promise<Copy> {
  const chain = new Chain(t, MAINNET_RPC_BACKUP),
    { ids, code } = dated,
    ours = [ids.pool, ids.price, ids.admin];
  const kept: [string, Plain][] = dated.entries.filter(([, kind]) => kind === 1).map(([id, , k]) => [id, k]);
  for (const n of REWARDS) {
    const k: Plain = [
      "vec",
      [
        ["symbol", "EmisData"],
        ["u32", String(n)],
      ],
    ];
    if (!kept.some(([id, x]) => id === ids.pool && same(x, k))) kept.push([ids.pool, k]);
  }
  const keys = [
    ...ours.map((id) => [id, xdr.ScVal.scvLedgerKeyContractInstance()] as const),
    ...kept.map(([id, k]) => [id, key(k)] as const),
  ].map(([id, k]) =>
    xdr.LedgerKey.contractData(
      new xdr.LedgerKeyContractData({
        contract: new Contract(id).address().toScAddress(),
        key: k,
        durability: xdr.ContractDataDurability.persistent,
      }),
    ).toXDR("base64"),
  );
  // One request, so that all of it is from one ledger.
  const got = (await t.rpc(chain.rpcUrl, "getLedgerEntries", { keys })) as {
    entries?: { xdr: string }[];
    latestLedger: number;
  };
  const read = (got.entries ?? [])
    .map((e) => xdr.LedgerEntryData.fromXDR(e.xdr, "base64"))
    .map((d) => ({ id: contractOf(d)!, ...entriesOf(d) }));
  for (const k of ["pool", "price", "admin"] as const)
    if (read.find((r) => r.id === ids[k] && r.code)?.code !== code[k])
      throw new Error(`another program at the pool's ${k} contract`);
  const entries: Entry[] = read
    .flatMap((r) => r.entries)
    .map(([id, kind, k, v]) => [
      id,
      kind,
      k,
      id === ids.admin && same(k, ["vec", [["symbol", "Owner"]]]) ? ["address", ids.owner] : v,
    ]);
  const find = (all: readonly Entry[], [id, kind, k]: Entry) =>
    all.find((e) => e[0] === id && e[1] === kind && same(e[2], k));
  // Everything but rewards has to be there still, and the pool has to have the same assets, price contract and admin.
  for (const e of dated.entries) {
    const now = find(entries, e),
      name = (e[2][0] === "vec" ? e[2][1][0][1] : e[2][1]) as string;
    if (!now && name !== "EmisData") throw new Error(`no ${name} any more`);
    if (["ResList", "Admin", "Backstop"].includes(name) && !same(now![3], e[3])) throw new Error(`another ${name}`);
  }
  if (!same(oracle(entries, ids.pool), oracle(dated.entries, ids.pool))) throw new Error("another price contract");
  if (!(got.latestLedger >= dated.ledger)) throw new Error("older books");
  const [closed, ...said] = await Promise.all([
    // The network's time a moment after the books. This answer holds no event and is small, where getLatestLedger sends 2 MB.
    t.rpc(chain.rpcUrl, "getEvents", {
      startLedger: got.latestLedger,
      filters: [{ type: "contract", contractIds: [ids.pool] }],
      pagination: { limit: 1 },
    }) as Promise<{ latestLedgerCloseTime: string }>,
    ...ASSETS.map((a) =>
      chain.call(
        ids.second,
        "lastprice",
        xdr.ScVal.scvVec([nativeToScVal("Stellar", { type: "symbol" }), addr(dated.tokens[a])]),
      ),
    ),
  ]);
  const prices = Object.fromEntries(ASSETS.map((a, i) => [a, price(said[i], BigInt(dated.prices[a]))])) as Record<
    Asset,
    string
  >;
  if (!(Number(closed.latestLedgerCloseTime) >= dated.closed_at)) throw new Error("no usable time");
  return { ...dated, ledger: got.latestLedger, closed_at: Number(closed.latestLedgerCloseTime), prices, entries };
}
const oracle = (all: readonly Entry[], pool: string) =>
  (all.find(([id, , k]) => id === pool && same(k, ["symbol", "Config"]))![3] as ["map", [Plain, Plain][]])[1].find(
    ([k]) => k[1] === "oracle",
  )![1];
/** This source gives 8 decimals, and the copy counts with 14. */
const MORE = 10n ** 6n;
/** A price that is far from the dated one is more likely a mistake of ours than news. */
function price(r: Awaited<ReturnType<Chain["call"]>>, before: bigint): string {
  const p = r.ok ? BigInt((r.value as { price: bigint } | null)?.price ?? 0) * MORE : 0n;
  if (p * 5n < before || p > before * 5n) throw new Error("no usable price");
  return String(p);
}

/** What the page says about a copy. */
export const about = (c: Copy) => ({
  ledger: c.ledger,
  closed_at: c.closed_at,
  supplied_usd: supplied(c),
  xlm: Number(c.prices.XLM) / 1e14,
});
export const readNow = () => fresh(liveTransport({}, 2, MAINNET_RPC), data as unknown as Copy);
