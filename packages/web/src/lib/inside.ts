// What happened inside one loan at our lock, step by step, from the events that the network kept of its transaction.
import { scValToNative, StrKey, type xdr } from "@stellar/stellar-sdk";

/** The number that the pool's minimum rests at. No position is ever worth this much, so the pool refuses every loan. */
const CLOSED = 2n ** 127n - 1n;
/** Our test price sources count with 14 decimals, the tokens with 7. */
const PRICE = 1e14,
  TOKEN = 1e7;

export interface Inside {
  /** The last prices of the first source, from low to high, each with how often it stands there. */
  prices: [price: number, times: number][];
  /** The newest price of the first source, and of the second. */
  newest: number;
  second: number;
  /** Tokens that the pool sent while the lock had it open. */
  sent: number;
  /** `shut`: the two sources didn't agree, and the pool was never opened. `undone`: after the pool had sent the loan, the collateral didn't cover it at the worst price, so the whole transaction failed. */
  end: "shut" | "undone" | "paid";
}
export interface Places {
  lock: string;
  pool: string;
  collateral: string;
  token: string;
}

const ENDS: Record<string, Inside["end"]> = {
  shut: "shut",
  "down sent up undone": "undone",
  "down sent up paid": "paid",
};

/** Null if this is no loan at this lock, or if the record holds anything but one of the three ways above, in their order. Nothing is filled in. */
export function inside(events: xdr.DiagnosticEvent[], { lock, pool, collateral, token }: Places): Inside | null {
  const path: string[] = [],
    calls: { to: string; fn: string; args: unknown }[] = [];
  let feed = "",
    prices: number[] = [],
    second = NaN,
    sent = 0;
  for (const { event } of events) {
    const from = event.contractId ? StrKey.encodeContract(event.contractId.value) : "",
      { topics, data } = event.body.v0;
    const [name, a, b] = topics.map((t) => scValToNative(t)),
      value = scValToNative(data);
    if (event.type.name === "contract") {
      if (from === pool && name === "update_pool") path.push(value[2] === CLOSED ? "up" : "down");
      if (from === token && name === "transfer" && a === pool) {
        path.push("sent");
        sent += Number(value) / TOKEN;
      }
    } else if (name === "fn_call") {
      const to = StrKey.encodeContract(a);
      if (!calls.length && (to !== lock || b !== "submit")) return null;
      calls.push({ to, fn: b, args: value });
    } else if (name === "fn_return") {
      // A call that failed inside has no answer of its own, so what is above this one is over too.
      const { to, fn, args } = calls.findLast((c) => c.to === from && c.fn === a) ?? {};
      if (!to) return null;
      calls.splice(calls.findLastIndex((c) => c.to === from && c.fn === a));
      const about = JSON.stringify(args, (_, x) => (typeof x === "bigint" ? String(x) : x))?.includes(collateral);
      if (fn === "prices" && about && value) {
        feed = to;
        prices = value.map((p: { price: bigint }) => Number(p.price) / PRICE);
        if (path.length) path.push("prices");
      }
      if (fn === "lastprice" && about && value && feed && to !== feed) second = Number(value.price) / PRICE;
      if (to === lock && fn === "submit") path.push(value[0] === "Done" ? "paid" : value[2] === 2 ? "shut" : "other");
    } else if (name === "error" && from === lock && a?.type === "contract" && path.at(-1) !== "undone")
      path.push(a.code === 8 ? "undone" : "other");
  }
  const end = ENDS[path.join(" ")];
  if (!end || !prices.length || !second) return null;
  const times = new Map<number, number>();
  for (const p of prices) times.set(p, (times.get(p) ?? 0) + 1);
  return { prices: [...times].sort(([p], [q]) => p - q), newest: prices[0], second, sent, end };
}
