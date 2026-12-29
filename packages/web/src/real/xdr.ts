// From the network's own format to entries.ts. For the build, and for reading the pool's books from the network.
import { Address, type xdr } from "@stellar/stellar-sdk";
import { hex } from "../lib/helpers.ts";
import type { Entry, Plain } from "./entries.ts";

// The SDK's classes differ by kind, and `type` says which one it is.
const inner = (x: any): any => (x instanceof Uint8Array || typeof x === "string" ? x : inner(x.value ?? x.bytes));
const list = (x: any): any[] => x?.value ?? x ?? [];
const text = (x: any) => {
  const v = inner(x);
  return typeof v === "string" ? v : new TextDecoder().decode(v);
};
const hexOf = (x: any) => hex(inner(x));

export function plain(v: any): Plain {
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
      return ["vec", list(v.vec).map(plain)];
    case "scvMap":
      return ["map", list(v.map).map((x) => [plain(x.key), plain(x.val)])];
    default:
      throw new Error(`no plain form for ${v.type}`);
  }
}
/** Which contract an entry belongs to. Null for a program file and everything else. */
export const contractOf = (d: xdr.LedgerEntryData): string | null => {
  const c = (d as any).contractData;
  return c ? Address.fromScAddress(c.contract).toString() : null;
};
/** What one entry of a contract's data holds, and the hash of the contract's program if it is the contract itself. */
export function entriesOf(d: xdr.LedgerEntryData): { code: string | null; entries: Entry[] } {
  const c = (d as any).contractData,
    id = contractOf(d)!;
  if (c.key.type !== "scvLedgerKeyContractInstance")
    return { code: null, entries: [[id, c.durability.value, plain(c.key), plain(c.val)]] };
  const { executable, storage } = c.val.instance;
  return {
    code: executable.type === "contractExecutableWasm" ? hexOf(executable.wasmHash) : null,
    entries: list(storage).map((x) => [id, 2, plain(x.key), plain(x.val)]),
  };
}
