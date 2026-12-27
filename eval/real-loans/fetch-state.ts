// Reads the pools' newest state from a public node: what each asset holds, and the debts and collateral of everyone who took collateral out.
// rebuild.ts walks back from it through the saved events. Needs `npm ci` in packages/web.
//
// To add newer days, from the root of the repo:
//   1. Save the raw records, then straight away:  node eval/real-loans/fetch-state.ts <raw folder>
//   2. Fetch the prices, each feed into its own empty folder (a folder with older rounds is not extended):
//        python crates/backfill/fetch/fetch_reflector.py <dex> 66030000 <last ledger>
//        python crates/backfill/fetch/pack_feed.py <dex> eval/real-loans/prices-dex.csv.gz 7,9,1,11,13,12,50,51,49
//        python crates/backfill/fetch/fetch_reflector.py <exchanges> 66030000 <last ledger> GCJ2RDQLOVNOYBD2LELEGEVIDZ3LRLPHGANVOFJZXTUQHKHVZX2LMRFB CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN
//        python crates/backfill/fetch/pack_feed.py <exchanges> eval/real-loans/prices-exchanges.csv.gz 13,5,15
//   3. node eval/real-loans/rebuild.ts <raw folder>, then recompute.ts, the test, and the figures in README.md
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const { Contract, nativeToScVal, scValToNative, xdr } = createRequire(new URL("../../packages/web/", import.meta.url))("@stellar/stellar-sdk");
const NODE = "https://rpc.lightsail.network";
const POOLS = ["CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO", "CAUTPSQDAJEUV5XEU3EXFVYRGDJLEJGVTFJCFZCSPTDCREAMZ573VF4D", "CACSQWCMKG45TUHCQ3LXHOB7YEEJH4W376ZHQPXH2IZ3TE4NJHFZMCY7"];
const raw = process.argv[2];

const wanted = new Map<string, [pool: string, kind: "ResData" | "Positions", of: string]>();
for (const line of readFileSync(join(raw, "events.jsonl"), "utf8").trim().split("\n")) {
  const e = JSON.parse(line);
  if (!POOLS.includes(e.contractId)) continue;
  const [name, asset, user] = e.topic.map((t: string) => scValToNative(xdr.ScVal.fromXDR(t, "base64")));
  const add = (kind: "ResData" | "Positions", of: string) => wanted.set([e.contractId, kind, of].join(), [e.contractId, kind, of]);
  if (["supply", "withdraw", "supply_collateral", "withdraw_collateral", "borrow", "repay", "flash_loan"].includes(name)) add("ResData", asset);
  if (name === "withdraw_collateral") add("Positions", user);
}
const keys = [...wanted.values()].map(([pool, kind, of]) => xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
  contract: new Contract(pool).address().toScAddress(), durability: xdr.ContractDataDurability.persistent,
  key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(kind), nativeToScVal(of, { type: "address" })]),
})).toXDR("base64"));

const plain = (shares: any) => Object.fromEntries(Object.entries(shares instanceof Map ? Object.fromEntries(shares) : shares).map(([k, v]) => [k, String(v)]));
const rows = [];
let ledger = 0;
for (let i = 0; i < keys.length; i += 100) {
  const res = await fetch(NODE, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getLedgerEntries", params: { keys: keys.slice(i, i + 100) } }) });
  const { result, error } = await res.json();
  if (error) throw new Error(error.message);
  ledger = Math.max(ledger, result.latestLedger);
  for (const e of result.entries) {
    const d = xdr.LedgerEntryData.fromXDR(e.xdr, "base64").contractData;
    const [kind, of] = scValToNative(d.key), val = scValToNative(d.val), pool = scValToNative(xdr.ScVal.scvAddress(d.contract));
    // A person is stored as the start of a hash. The address itself is public on-chain; it is left out here because nothing needs it.
    rows.push(kind === "ResData" ? { pool, asset: of, written: e.lastModifiedLedgerSeq, b_supply: String(val.b_supply), b_rate: String(val.b_rate) }
      : { pool, person: createHash("sha256").update(of).digest("hex").slice(0, 16), written: e.lastModifiedLedgerSeq, debts: plain(val.liabilities), collateral: plain(val.collateral) });
  }
}
writeFileSync(new URL("state.json", import.meta.url), `{"ledger":${ledger},"asked":${keys.length},"entries":[\n${rows.map((r) => JSON.stringify(r)).join(",\n")}\n]}\n`);
console.log(`${rows.length} of ${keys.length} entries at ledger ${ledger}`);
