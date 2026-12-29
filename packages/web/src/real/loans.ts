// The real loans of the copied pool from 17 to 27 December 2026, asked again on the copy, in their order and at the prices of their time.
// Before each one the pool gets back what it held just before it on the main network. That is what crates/replay-lab/src/bin/rehearsal.rs
// does on Stellar's own host. The lock keeps its hourly count from one loan to the next.
import {
  address,
  type Host,
  HostError,
  i128v,
  int,
  keyOf,
  name,
  type Native,
  Obj,
  struct,
  sym,
  u32v,
  u64v,
  type V,
  vec,
  VOID,
} from "../lab/host.ts";
import { type Asset, ASSETS, type Codes, type Copy, holder, holding, RealCopy } from "./copy.ts";

type Shares = Record<string, string>;
type Reserve = Record<
  "b_rate" | "b_supply" | "backstop_credit" | "d_rate" | "d_supply" | "ir_mod" | "last_time",
  string
>;
interface Books {
  position: [Shares, Shares, Shares] | null;
  reserves: Partial<Record<Asset, Reserve>>;
  tokens: Partial<Record<Asset, string>>;
}
export interface Loan {
  at: number;
  calls: { fn: string; list: [number, Asset, string][]; loan?: [Asset, string] }[];
  second: Record<Asset, [number, number]>;
  before: Books;
  after: Books;
}
/** One round of the feed: when it closed, its own time, and the prices in the order of ASSETS. */
export type Round = [close: number, ts: number, ...prices: string[]];
export interface Days {
  loans: Loan[];
  rounds: Round[];
}

const HOUR = 3600,
  PLENTY = 10n ** 17n,
  MAP = 76,
  KEPT = 25;
/** Stands for a program of the borrower that a flash loan is paid to. It sends the money on. */
const RECEIVER = "receiver";
/** Whether the borrower owed more after the real transaction than before it. The others were repaid in the same transaction. */
export const stayedOpen = ({ before, after }: Loan) =>
  Object.entries(after.position![0]).some(([a, n]) => BigInt(n) > BigInt(before.position?.[0][a] ?? 0));

/** What a loan came to: `same` if everything ended as on the main network, or stayed as it was when it was refused. */
export interface Again {
  open: boolean;
  same: boolean;
  answer: "lent" | `reason ${number}` | `error ${number}` | "failed";
}

export class RealLoans extends RealCopy {
  private readonly days: Days;
  private readonly later: number;
  private readonly start: number;
  private next_round = 0;
  private readonly at: "pool" | "lock";

  constructor(codes: Codes, c: Copy, days: Days, locked: boolean, h?: Host) {
    super(codes, c, h);
    this.days = days;
    this.at = locked ? "lock" : "pool";
    if (locked) this.lockIn();
    this.start = Math.floor(days.loans[0].at / HOUR) * HOUR - 3 * HOUR;
    // The copy's rewards are newer than the loans, so all times move. By whole hours, because the lock's ceiling counts by the hour.
    this.later = (Math.floor(c.closed_at / HOUR) + 72) * HOUR - this.start;
    this.rounds.length = 0;
    while (days.rounds[this.next_round][0] <= this.start) this.next_round++;
    this.host.add(RECEIVER, this.passOn);
    this.host.add(c.ids.second, this.secondSource);
  }
  private passOn: Native = (_h, _fn, [who, token, n]) => {
    const a = ASSETS.find((x) => this.c.tokens[x] === (token as Obj).s)!;
    this.put(a, RECEIVER, this.balance(a, RECEIVER) - int(n));
    this.put(a, (who as Obj).s, this.balance(a, (who as Obj).s) + int(n));
    return VOID;
  };
  private put(a: Asset, who: string, n: bigint) {
    this.host.write(this.c.tokens[a], holder(address(who)), holding(n));
  }
  private reserve = (r: Reserve) =>
    struct(
      Object.fromEntries(
        Object.entries(r).map(([k, v]) => [
          k,
          k === "last_time" ? u64v(BigInt(v) + BigInt(this.later)) : i128v(BigInt(v)),
        ]),
      ),
    );
  private key = (a: Asset) => vec(sym("ResData"), address(this.c.tokens[a]));

  one(n: number): Again {
    const {
        host: h,
        days: { loans, rounds },
        later,
        c: { ids, made, tokens },
      } = this,
      l = loans[n],
      who = `${made.stranger} ${n}`,
      me = address(who),
      pool = ids.pool;
    // Every round that the feed wrote before this loan.
    for (; rounds[this.next_round]?.[0] < l.at; this.next_round++) {
      const [, ts, ...p] = rounds[this.next_round],
        first = Object.fromEntries(ASSETS.map((a, i) => [a, BigInt(p[i])])) as Record<Asset, bigint>;
      this.rounds.unshift({ at: ts + later, first, second: first });
      this.rounds.length = Math.min(this.rounds.length, KEPT);
    }
    h.time = l.at + later;
    h.ledger += 1;
    this.said = l.second;
    h.write(pool, vec(sym("Positions"), me), position(l.before));
    for (const [a, r] of Object.entries(l.before.reserves)) h.write(pool, this.key(a as Asset), this.reserve(r));
    for (const [a, x] of Object.entries(l.before.tokens)) this.put(a as Asset, pool, BigInt(x));
    for (const a of ASSETS) this.put(a, who, PLENTY);
    let answer: Again["answer"] = "lent";
    for (const call of l.calls) {
      const list = vec(
        ...call.list.map(([t, a, x]) =>
          struct({ request_type: u32v(t), address: address(tokens[a]), amount: i128v(BigInt(x)) }),
        ),
      );
      const flash =
        call.loan &&
        struct({
          asset: address(tokens[call.loan[0]]),
          amount: i128v(BigInt(call.loan[1])),
          contract: address(RECEIVER),
        });
      try {
        const to = this.at === "lock" ? made.lock : pool,
          v = flash ? h.run([who], to, "flash_loan", me, flash, list) : h.run([who], to, "submit", me, me, me, list);
        if (this.at === "lock" && name((v as Obj).a[0]) !== "Done") answer = `reason ${Number(int((v as Obj).a[2]))}`;
      } catch (e) {
        if (!(e instanceof HostError)) throw e;
        answer = e.type === 0 ? `error ${e.code}` : "failed";
      }
      if (answer !== "lent") break;
    }
    const side = answer === "lent" ? l.after : l.before,
      equal = (a: V, b: V) => keyOf(a) === keyOf(b);
    const same =
      equal(h.read(pool, vec(sym("Positions"), me))!, position(side)) &&
      Object.entries(side.reserves).every(([a, r]) => equal(h.read(pool, this.key(a as Asset))!, this.reserve(r))) &&
      Object.entries(side.tokens).every(([a, x]) => this.balance(a as Asset, pool) === BigInt(x));
    return { open: stayedOpen(l), same, answer };
  }
  /** What the second source said at the loan's time. It gives 8 decimals, and the copy counts with 14. */
  private said: Loan["second"] | null = null;
  private secondSource: Native = (_h, fn, args) => {
    if (fn === "decimals") return u32v(14);
    if (fn !== "lastprice") throw new Error(`the second source has no ${fn}`);
    const [ts, price] = this.said![ASSETS.find((a) => this.c.tokens[a] === ((args[0] as Obj).a[1] as Obj).s)!];
    return struct({ price: i128v(BigInt(price) * 1_000_000n), timestamp: u64v(ts + this.later) });
  };
}
const shares = (s: Shares = {}) => {
  const k = Object.keys(s)
    .map(Number)
    .sort((a, b) => a - b);
  return new Obj(
    MAP,
    0n,
    "",
    k.map((x) => i128v(BigInt(s[x]))),
    k.map(u32v),
    null,
  );
};
const position = ({ position: p }: Books) =>
  struct({ liabilities: shares(p?.[0]), collateral: shares(p?.[1]), supply: shares(p?.[2]) });

/** What all of them came to: how many ended as in reality, how many stayed open or were repaid at once, and which ones were refused. */
export interface Tally {
  all: number;
  same: number;
  stayed: number;
  repaid: number;
  repaidThrough: number;
  refused: { n: number; answer: Again["answer"] }[];
}
export function runAll(codes: Codes, c: Copy, days: Days, locked: boolean): Tally {
  const w = new RealLoans(codes, c, days, locked),
    out = days.loans.map((_, i) => w.one(i)),
    repaid = out.filter((o) => !o.open);
  return {
    all: out.length,
    same: out.filter((o) => o.answer === "lent" && o.same).length,
    stayed: out.length - repaid.length,
    repaid: repaid.length,
    repaidThrough: repaid.filter((o) => o.answer === "lent").length,
    refused: out.flatMap(({ answer }, n) => (answer === "lent" ? [] : [{ n, answer }])),
  };
}
