// A copy of a real pool on the stand-in network of the page "Run our tests" (host.ts), without and with our lock.
// Real: the pool's program, its price contract, its admin contract, their settings and the pool's books, copied from the main network.
// Also as on the network: our lock, the small contract in between and the policy engine, put in with the owners' own calls.
// Played here: the two price sources, the tokens' program, the insurance fund, the owners, the borrowers and all signatures.
import {
  address,
  field,
  type Host,
  HostError,
  i128v,
  int,
  name,
  type Native,
  type Obj,
  string,
  struct,
  sym,
  u32v,
  u64v,
  type V,
  vec,
  VOID,
  bool,
} from "../lab/host.ts";
import { type Entry, load } from "./entries.ts";
import { PoolHost } from "./host.ts";

export const ASSETS = ["XLM", "USDC", "EURC"] as const;
export type Asset = (typeof ASSETS)[number];
export interface Policy {
  max_gap_bps: number;
  max_dev_bps: number;
  max_age: number;
  ref_age: number;
  ref_max_dev_bps: number;
  level: number;
  min_hold_ledgers: number;
  normal_rounds: number;
  band_bps: number;
}
/** src/generated/realpool.json, made by scripts/build-data.mjs out of eval/rehearsal. */
export interface Copy {
  ledger: number;
  closed_at: number;
  ids: Record<"pool" | "price" | "admin" | "fund" | "first" | "second" | "owner", string>;
  /** Addresses that nobody has, for what doesn't exist on the main network. */
  made: Record<"engine" | "switch" | "lock" | "honest" | "thief" | "stranger" | "debtor", string>;
  tokens: Record<Asset, string>;
  prices: Record<Asset, string>;
  policies: Record<Asset, Policy>;
  code: Record<"pool" | "price" | "admin", string>;
  entries: Entry[];
}
export type Codes = Record<"pool" | "price" | "admin" | "engine" | "switch" | "lock", WebAssembly.Module>;

const UNIT = 10_000_000n,
  ROUND = 300,
  CLOSED = 4;
/** So many earlier prices have to be there: docs/WORST-PRICE.md. */
const MIN_HISTORY = 18,
  RECORDS = 19;
/** Reflector hands out one price more than it is asked for: docs/WORST-PRICE.md. */
const EXTRA = 1;
/** How much of an asset's deposits may leave through the lock in an hour, as docs/REHEARSAL.md recommends for this pool. */
export const CEILING_PCT = 5;
/** Blend's request types. */
const BRING = 2,
  TAKE_OUT = 3,
  BORROW = 4;

export type Answer = { ok: true } | { ok: false; by: "lock" | "error"; why: number | null };
/** What one request came to: the answer, and what the asker has in tokens afterwards that they didn't have before. */
export interface Came {
  answer: Answer;
  got: number;
}
type Prices = Record<Asset, bigint>;

export class RealCopy {
  readonly host: Host;
  protected readonly c: Copy;
  protected readonly rounds: { at: number; first: Prices; second: Prices }[];
  readonly true: Prices;

  constructor(codes: Codes, c: Copy, h: Host = new PoolHost()) {
    this.host = h;
    this.c = c;
    this.true = Object.fromEntries(ASSETS.map((a) => [a, BigInt(c.prices[a])])) as Prices;
    const last = Math.floor(c.closed_at / ROUND) * ROUND;
    this.rounds = Array.from({ length: RECORDS + 1 + EXTRA }, (_, i) => ({
      at: last - i * ROUND,
      first: this.true,
      second: this.true,
    }));
    h.time = c.closed_at;
    h.ledger = c.ledger;
    for (const a of ASSETS) h.add(c.tokens[a], coin);
    h.add(c.ids.first, this.source("first"));
    h.add(c.ids.second, this.source("second"));
    h.add(c.ids.fund, fund);
    for (const k of ["pool", "price", "admin"] as const) h.add(c.ids[k], codes[k]);
    for (const k of ["engine", "switch", "lock"] as const) h.add(c.made[k], codes[k]);
    load(h, c.entries);
  }

  /** The owners' calls, in the order of docs/DOOR.md. */
  lockIn() {
    const {
        host: h,
        c: { ids, made, tokens, policies },
      } = this,
      owner = address(ids.owner),
      by = [ids.owner];
    h.create(by, made.engine, owner, owner);
    h.create(by, made.switch, owner, address(ids.pool), u32v(CLOSED));
    h.create(by, made.lock, owner, address(made.switch), address(made.engine));
    for (const a of ASSETS) {
      const p = policies[a],
        refs = vec(
          struct({
            source: vec(sym("Sep40"), address(ids.second), vec(sym("Stellar"), address(tokens[a]))),
            max_age: u64v(p.ref_age),
          }),
        );
      h.run(
        by,
        made.engine,
        "set_policy",
        address(made.switch),
        address(tokens[a]),
        struct({
          feed: address(ids.first),
          feed_asset: vec(sym("Other"), sym(a)),
          records: u32v(RECORDS),
          min_history: u32v(MIN_HISTORY),
          max_dev_bps: u32v(p.max_dev_bps),
          max_age: u64v(p.max_age),
          refs,
          ref_max_dev_bps: u32v(p.ref_max_dev_bps),
          require_ref: bool(true),
          level: u32v(p.level),
          min_hold_ledgers: u32v(p.min_hold_ledgers),
          normal_rounds: u32v(p.normal_rounds),
          band_bps: u32v(p.band_bps),
        }),
      );
      h.run(
        by,
        made.lock,
        "set_rule",
        address(tokens[a]),
        i128v((this.deposits(a) * BigInt(CEILING_PCT)) / 100n),
        u32v(p.max_gap_bps),
      );
    }
    h.run(by, made.switch, "hand_over", address(made.lock), u32v(h.ledger + 1000));
    h.run(by, made.lock, "install");
  }
  private deposits(a: Asset) {
    const d = field(this.host.run([], this.c.ids.pool, "get_reserve", address(this.c.tokens[a])), "data");
    return (int(field(d, "b_supply")) * int(field(d, "b_rate"))) / 10n ** 12n;
  }

  /** Five minutes later both sources have written a new price. `times`: how many times too high they show XLM. */
  next(first = 1, second = 1) {
    const h = this.host,
      say = (times: number): Prices => ({ ...this.true, XLM: this.true.XLM * BigInt(times) });
    this.rounds.unshift({ at: this.rounds[0].at + ROUND, first: say(first), second: say(second) });
    h.time = this.rounds[0].at + 20;
    h.ledger += 60;
  }

  /** Somebody leaves XLM and borrows USDC, in one request. */
  borrow = (at: "lock" | "pool", who: "honest" | "thief" | "stranger" | "debtor", brings: number, asks: number) => {
    this.give("XLM", who, brings);
    return this.ask(at, who, "USDC", [
      [BRING, "XLM", brings],
      [BORROW, "USDC", asks],
    ]);
  };
  /** Somebody takes XLM out that secures their debt. */
  takeOut = (at: "lock" | "pool", who: "debtor", xlm: number) => this.ask(at, who, "XLM", [[TAKE_OUT, "XLM", xlm]]);

  private ask(
    at: "lock" | "pool",
    who: keyof Copy["made"],
    wants: Asset,
    list: [type: number, asset: Asset, tokens: number][],
  ): Came {
    const { ids, made, tokens } = this.c,
      me = address(made[who]),
      before = this.balance(wants, made[who]);
    const requests = vec(
      ...list.map(([type, a, n]) =>
        struct({ request_type: u32v(type), address: address(tokens[a]), amount: i128v(BigInt(n) * UNIT) }),
      ),
    );
    let answer: Answer;
    try {
      const v = this.host.run([made[who]], at === "lock" ? made.lock : ids.pool, "submit", me, me, me, requests);
      answer =
        at === "pool" || name((v as Obj).a[0]) === "Done"
          ? { ok: true }
          : { ok: false, by: "lock", why: Number(int((v as Obj).a[2])) };
    } catch (e) {
      if (!(e instanceof HostError)) throw e;
      answer = { ok: false, by: "error", why: e.type === 0 ? e.code : null };
    }
    return { answer, got: Math.max(0, Number(this.balance(wants, made[who]) - before)) / Number(UNIT) };
  }
  protected balance = (a: Asset, who: string) => balanceOf(this.host, this.c.tokens[a], address(who));
  private give(a: Asset, who: keyof Copy["made"], n: number) {
    const w = this.c.made[who];
    this.host.write(this.c.tokens[a], holder(address(w)), holding(this.balance(a, w) + BigInt(n) * UNIT));
  }

  private source(which: "first" | "second"): Native {
    const { tokens } = this.c;
    return (_, fn, args) => {
      if (fn === "decimals") return u32v(14);
      if (fn === "resolution") return u32v(ROUND);
      if (fn === "last_timestamp") return u64v(this.rounds[0].at);
      const [k, x] = (args[0] as Obj).a,
        asset = name(k) === "Other" ? name(x) : ASSETS.find((a) => tokens[a] === (x as Obj).s)!;
      const say = (r: (typeof this.rounds)[number]) =>
        struct({ price: i128v(r[which][asset as Asset]), timestamp: u64v(r.at) });
      if (fn === "lastprice") return say(this.rounds[0]);
      if (fn === "price") {
        const r = this.rounds.find((r) => BigInt(r.at) === int(args[1]));
        return r ? say(r) : VOID;
      }
      if (fn === "prices") return vec(...this.rounds.slice(0, Number(int(args[1])) + EXTRA).map(say));
      throw new Error(`the price source has no ${fn}`);
    };
  }
}

// The network's own token program keeps a contract's balance like this.
export const holder = (who: V) => vec(sym("Balance"), who),
  holding = (n: bigint) => struct({ amount: i128v(n), authorized: bool(true), clawback: bool(false) });
const balanceOf = (h: Host, token: string, who: V) => {
  const v = h.read(token, holder(who));
  return v ? int(field(v, "amount")) : 0n;
};
function coin(h: Host, fn: string, args: V[]): V {
  const id = h.current;
  if (fn === "balance") return i128v(balanceOf(h, id, args[0]));
  if (fn === "decimals") return u32v(7);
  if (fn === "symbol") return string("TOKEN");
  // Taking money back after a flash loan. shortcut: whoever takes it signs, and no allowance is asked for. Add them if a page ever shows one.
  const [by, ...rest] = fn === "transfer_from" ? args : [args[0], ...args];
  if (fn !== "transfer" && fn !== "transfer_from") throw new Error(`the token has no ${fn}`);
  const [from, to, amount] = rest,
    n = int(amount),
    has = balanceOf(h, id, from);
  h.requireAuth((by as Obj).s);
  if (n < 0n) throw new HostError(0, 8);
  if (has < n) throw new HostError(0, 10);
  h.write(id, holder(from), holding(has - n));
  h.write(id, holder(to), holding(balanceOf(h, id, to) + n));
  return VOID;
}
/** The insurance fund only says that it is full. */
function fund(_: Host, fn: string): V {
  if (fn !== "pool_data") throw new Error(`the insurance fund has no ${fn}`);
  const n = i128v(1_000_000n * UNIT);
  return struct({ blnd: n, q4w_pct: i128v(0n), shares: n, token_spot_price: i128v(UNIT), tokens: n, usdc: n });
}
