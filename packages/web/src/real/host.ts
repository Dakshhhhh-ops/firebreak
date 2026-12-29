// The stand-in network of the page "Run our tests", with two more of the network's functions. The price contract and the admin contract of
// the copied pool ask for them. Only the copy loads this file.
import { Host, HostError, Obj, u32v, type V } from "../lab/host.ts";

/** For so many ledgers the network keeps an entry at most. */
export const MAX_TTL = 3_110_400;
/** What a list is called inside a value, and the network's answer to a value of another kind. */
const VEC = 75,
  VALUE = 8,
  TYPE = 8;
interface Inside {
  imports: Record<string, Record<string, (...a: bigint[]) => bigint>>;
  out(v: V): bigint;
  in(v: bigint): V;
}

export class PoolHost extends Host {
  constructor() {
    super();
    const me = this as unknown as Inside;
    const list = (v: bigint) => {
      const o = me.in(v);
      if (typeof o === "bigint" || o.t !== VEC) throw new HostError(VALUE, TYPE);
      return o.a;
    };
    // Two lists, one after the other.
    me.imports.v.b = (a, b) => me.out(new Obj(VEC, 0n, "", [...list(a), ...list(b)], [], null));
    // The last ledger until which something can be kept.
    me.imports.x[8] = () => u32v(this.ledger + MAX_TTL - 1) as bigint;
  }
}
