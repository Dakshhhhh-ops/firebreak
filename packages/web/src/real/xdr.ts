// From the network's own format to entries.ts. For the build, and for reading the pool's books from the network.
import { Address, type xdr } from "@stellar/stellar-sdk";
import { hex } from "../lib/helpers.ts";
import type { Entry, Plain } from "./entries.ts";

const text = (s: { bytes: Uint8Array }) => new TextDecoder().decode(s.bytes);
const hexOf = (b: { value: Uint8Array }) => hex(b.value);

export function plain(v: xdr.ScVal): Plain {
  switch (v.type) {
    case "scvVoid":
      return ["void"];
    case "scvBool":
      return ["bool", v.b];
    case "scvU32":
      return ["u32", String(v.u32)];
    case "scvU64":
      return ["u64", String(v.u64)];
    case "scvI128":
      return ["i128", String((BigInt(v.i128.hi) << 64n) + BigInt(v.i128.lo))];
    case "scvU128":
      return ["u128", String((BigInt(v.u128.hi) << 64n) + BigInt(v.u128.lo))];
    case "scvSymbol":
      return ["symbol", text(v.sym)];
    case "scvString":
      return ["string", text(v.str)];
    case "scvBytes":
      return ["bytes", hexOf(v.bytes)];
    case "scvAddress":
      return ["address", Address.fromScAddress(v.address).toString()];
    case "scvVec":
      return ["vec", (v.vec ?? []).map(plain)];
    case "scvMap":
      return ["map", (v.map ?? []).map((x) => [plain(x.key), plain(x.val)])];
    default:
      throw new Error(`no plain form for ${v.type}`);
  }
}
/** Which contract an entry belongs to. Null for a program file and everything else. */
export const contractOf = (d: xdr.LedgerEntryData): string | null =>
  d.type === "contractData" ? Address.fromScAddress(d.contractData.contract).toString() : null;
/** What one entry of a contract's data holds, and the hash of the contract's program if it is the contract itself. */
export function entriesOf(d: xdr.LedgerEntryData): { code: string | null; entries: Entry[] } {
  if (d.type !== "contractData") throw new Error(`not contract data: ${d.type}`);
  const c = d.contractData,
    id = contractOf(d)!;
  if (c.key.type !== "scvLedgerKeyContractInstance")
    return { code: null, entries: [[id, c.durability.value as 0 | 1, plain(c.key), plain(c.val)]] };
  if (c.val.type !== "scvContractInstance") throw new Error(`not a contract instance: ${c.val.type}`);
  const { executable, storage } = c.val.instance;
  return {
    code: executable.type === "contractExecutableWasm" ? hexOf(executable.wasmHash) : null,
    entries: (storage ?? []).map((x) => [id, 2, plain(x.key), plain(x.val)]),
  };
}
