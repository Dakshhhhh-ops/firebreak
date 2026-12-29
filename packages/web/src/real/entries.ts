// The ledger entries of a real pool, as plain data: scripts/build-data.mjs takes them out of eval/rehearsal, and the stand-in network reads them.
import {
  address,
  bool,
  compare,
  i128v,
  type Host,
  Obj,
  string,
  sym,
  u32v,
  u64v,
  type V,
  vec,
  VOID,
} from "../lab/host.ts";

/** A stored value with its kind. Whole numbers are text, because JSON would round them. */
export type Plain =
  | ["void"]
  | ["bool", boolean]
  | ["u32" | "u64" | "i128" | "u128" | "symbol" | "string" | "address" | "bytes", string]
  | ["vec", Plain[]]
  | ["map", [Plain, Plain][]];
/** kind: 0 kept for a while, 1 for good, 2 in the contract itself, as in host.ts. */
export type Entry = [contract: string, kind: 0 | 1 | 2, key: Plain, value: Plain];

/** The network's numbers for these kinds. */
const U128 = 68,
  BYTES = 72,
  MAP = 76;

export function value(p: Plain): V {
  switch (p[0]) {
    case "void":
      return VOID;
    case "bool":
      return bool(p[1]);
    case "u32":
      return u32v(Number(p[1]));
    case "u64":
      return u64v(BigInt(p[1]));
    case "i128":
      return i128v(BigInt(p[1]));
    case "u128":
      return new Obj(U128, BigInt(p[1]), "", [], [], null);
    case "symbol":
      return sym(p[1]);
    case "string":
      return string(p[1]);
    case "address":
      return address(p[1]);
    case "bytes":
      return new Obj(
        BYTES,
        0n,
        "",
        [],
        [],
        Uint8Array.from(p[1].match(/../g) ?? [], (x) => parseInt(x, 16)),
      );
    case "vec":
      return vec(...p[1].map(value));
    case "map": {
      const k = p[1].map((x) => value(x[0]));
      // Contracts look keys up by halving. In another order they would miss some.
      if (k.some((x, i) => i && compare(k[i - 1], x) >= 0))
        throw new Error("a stored map isn't in the network's order");
      return new Obj(
        MAP,
        0n,
        "",
        p[1].map((x) => value(x[1])),
        k,
        null,
      );
    }
  }
}
export function load(h: Host, entries: readonly Entry[]) {
  for (const [id, kind, k, v] of entries) h.write(id, value(k), value(v), kind);
}
