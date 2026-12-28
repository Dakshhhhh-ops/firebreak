// Two copies of our test pool on the stand-in network: one behind the lock, one without. The pool, the lock and the policy engine are
// the deployed contract files. The price sources, the tokens and the insurance fund are played by this file.
import { address, bool, field, Host, HostError, i128v, int, name, Obj, string, struct, sym, u32v, u64v, type V, vec, VOID } from "./host.ts";

/** The contract files, as WebAssembly. */
export interface Codes { lock: WebAssembly.Module; engine: WebAssembly.Module; pool: WebAssembly.Module }
/** The numbers that the owner of our test pool has set on the test network, from deployments/testnet-worst-price.json. */
export interface Settings { records: number; min_history: number; max_dev_bps: number; max_age: number; ref_max_dev_bps: number; require_ref: boolean; level: number; min_hold_ledgers: number; normal_rounds: number; band_bps: number; max_gap_bps: number; cap: { collateral: string; loan: string } }

/** One round of a price source: a price with 14 decimals and when it was written, in seconds. */
export type Round = readonly [price: bigint, at: number];
export type Token = "collateral" | "loan";
/** Newest first. `null`: the source doesn't answer. */
export type Feed = Record<Token, readonly Round[]> | null;

export const RESOLUTION = 300, UNIT = 10_000_000n, ONE = 10n ** 14n;
export const ID = { collateral: "1collateral", loan: "1loan", first: "1feed-a", second: "1feed-b", pools: "1feed-pool", receiver: "1receiver", fund: "1fund", engine: "1engine", lock: "1lock", locked: "1pool-locked", open: "1pool-open" } as const;
const OWNER = "0owner", LENDER = "0lender";
export const THIEF = "0thief", DEBTOR = "0debtor"; // nobody can sign for a contract, so people begin with 0
const token = (t: Token) => address(ID[t]);
const list = (requests: readonly Request[]) => vec(...requests.map(([type, about, amount]) => struct({ request_type: u32v(type), address: about === "collateral" || about === "loan" ? token(about) : address(about), amount: i128v(amount) })));
const FACTORS: Record<Token, [collateral: number, debt: number]> = { collateral: [9_000_000, 9_000_000], loan: [0, 9_500_000] };
/** What a debt's worth may be, as a part of its collateral's: the two factors together. */
export const LIMIT = 0.9 * 0.95;
/** What the standing borrower has and owes, in tokens. */
export const STANDING = { collateral: 1_000n * UNIT, loan: 500n * UNIT };

/** Blend's request types. */
export const SUPPLY = 0, BRING = 2, TAKE_OUT = 3, BORROW = 4, REPAY = 5, LIQUIDATE = 6, END_AUCTION = 9;
/** For a liquidation, the borrower instead of the token, and percent instead of units. */
export type Request = readonly [type: number, about: Token | `0${string}`, amount: bigint];

export type Answer =
  | { ok: true }
  /** The lock's own words: its number for the reason. */
  | { ok: false; by: "lock"; why: number }
  /** The number of a contract's error. Up to 99 the lock's, from 1200 the pool's. Null: failed without a number. */
  | { ok: false; by: "error"; why: number | null };
const REASON: Record<number, string> = { 1: "no rule", 2: "the price is abnormal", 3: "the price can't be judged", 4: "no second source", 5: "the pool uses another price", 6: "the engine failed" };
const ERROR: Record<number, string> = { 1: "not in charge", 2: "over the ceiling", 8: "not covered at the worst price", 1205: "the pool's own limit", 1224: "the pool is shut" };
export const say = (a: Answer) => (a.ok ? "it went through" : a.by === "lock" ? `refused: ${REASON[a.why] ?? a.why}` : `refused: ${a.why === null ? "failed without a number" : (ERROR[a.why] ?? `error ${a.why}`)}`);

export class World {
  readonly host: Host;
  /** What the two price sources say. The lock judges the first and asks the second whether it agrees. */
  first: Feed = null;
  second: Feed = null;
  /** The source that the pool itself reads. If this is not set it says what the first one says, as on the test network. */
  pools: Feed | undefined;
  private readonly start: { mark: number; time: number; ledger: number };

  constructor(codes: Codes, s: Settings, h = new Host()) {
    this.host = h;
    h.time = 1_800_000_000;
    h.ledger = 1_000_000;
    const at = h.time - 20;
    this.first = this.second = { collateral: this.flat(ONE, at), loan: this.flat(ONE, at) };
    h.add(ID.first, this.feed(() => this.first));
    h.add(ID.second, this.feed(() => this.second));
    h.add(ID.pools, this.feed(() => (this.pools === undefined ? this.first : this.pools)));
    h.add(ID.receiver, () => VOID); // keeps what a flash loan brings
    for (const t of ["collateral", "loan"] as const) h.add(ID[t], coin);
    h.add(ID.fund, fund);
    this.create(ID.engine, codes.engine, [OWNER], address(OWNER), address(OWNER));
    for (const pool of [ID.open, ID.locked]) {
      this.create(pool, codes.pool, [OWNER], address(OWNER), string("Test"), address(ID.pools), u32v(1_000_000), u32v(4), i128v(ONE), address(ID.fund), address(ID.collateral));
      for (const [index, t] of (["loan", "collateral"] as const).entries()) {
        const [c, l] = FACTORS[t];
        h.run([OWNER], pool, "queue_set_reserve", token(t), struct({ index: u32v(index), decimals: u32v(7), c_factor: u32v(c), l_factor: u32v(l), util: u32v(5_000_000), max_util: u32v(9_500_000), r_base: u32v(5_000), r_one: u32v(300_000), r_two: u32v(2_000_000), r_three: u32v(10_000_000), reactivity: u32v(50), supply_cap: i128v(10n ** 20n), enabled: bool(true) }));
        h.run([], pool, "set_reserve", token(t));
      }
      h.run([OWNER], pool, "set_status", u32v(3));
      h.run([], pool, "update_status");
      this.mint("loan", LENDER, 10n ** 9n * UNIT);
      this.must(this.send(pool, LENDER, [[SUPPLY, "loan", 10n ** 9n * UNIT]]));
      this.mint("collateral", DEBTOR, STANDING.collateral);
      this.must(this.send(pool, DEBTOR, [[BRING, "collateral", STANDING.collateral], [BORROW, "loan", STANDING.loan]]));
      // Somebody pays interest on the other token as well. Then collateral grows, too.
      this.mint("collateral", LENDER, 1_000n * UNIT);
      this.must(this.send(pool, LENDER, [[BRING, "collateral", 1_000n * UNIT], [BORROW, "collateral", 500n * UNIT]]));
    }
    this.create(ID.lock, codes.lock, [OWNER], address(OWNER), address(ID.locked), address(ID.engine));
    for (const t of ["collateral", "loan"] as const) {
      const other = (id: string) => vec(sym(id), token(t));
      const refs = vec(struct({ source: vec(sym("Sep40"), address(ID.second), other("Stellar")), max_age: u64v(s.max_age) }));
      h.run([OWNER], ID.engine, "set_policy", address(ID.locked), token(t), struct({
        feed: address(ID.first), feed_asset: other("Stellar"), records: u32v(s.records), min_history: u32v(s.min_history), max_dev_bps: u32v(s.max_dev_bps), max_age: u64v(s.max_age), refs,
        ref_max_dev_bps: u32v(s.ref_max_dev_bps), require_ref: bool(s.require_ref), level: u32v(s.level), min_hold_ledgers: u32v(s.min_hold_ledgers), normal_rounds: u32v(s.normal_rounds), band_bps: u32v(s.band_bps),
      }));
      h.run([OWNER], ID.lock, "set_rule", token(t), i128v(BigInt(s.cap[t])), u32v(s.max_gap_bps));
    }
    h.run([OWNER], ID.locked, "propose_admin", address(ID.lock));
    h.run([OWNER], ID.lock, "install");
    // A year later debt and deposits have grown, so that one share is worth more than one token.
    h.time += 365 * 86_400;
    h.ledger += 365 * 17_280;
    this.start = { mark: h.mark(), time: h.time, ledger: h.ledger };
  }
  private create(id: string, code: WebAssembly.Module, signers: string[], ...args: V[]) { this.host.add(id, code); this.host.create(signers, id, ...args); }
  private must(a: Answer) { if (!a.ok) throw new Error(`setting up failed: ${JSON.stringify(a)}`); }
  private flat = (price: bigint, at: number): Round[] => Array.from({ length: 20 }, (_, i) => [price, at - i * RESOLUTION]);

  /** Back to the fresh pools, for the next try. */
  reset() {
    this.host.rollback(this.start.mark);
    this.host.time = this.start.time;
    this.host.ledger = this.start.ledger;
    this.pools = undefined;
  }
  get now() { return this.host.time; }
  wait(seconds: number) { this.host.time += seconds; this.host.ledger += Math.ceil(seconds / 5); }

  mint(t: Token, who: string, amount: bigint) { this.host.write(ID[t], address(who), i128v(this.balance(t, who) + amount)); }
  balance = (t: Token, who: string) => int(this.host.read(ID[t], address(who)) ?? i128v(0n));

  /** A signed request to the lock, to the pool behind it, or to the pool without a lock. */
  ask = (where: "lock" | "locked" | "open", who: string, requests: readonly Request[]) => this.send(ID[where], who, requests);
  /** A flash loan that is not paid back in the same transaction, so it stays as a debt. The money goes to a contract of the borrower's. */
  flash(where: "lock" | "open", who: string, amount: bigint, requests: readonly Request[]): Answer {
    const loan = struct({ amount: i128v(amount), asset: token("loan"), contract: address(ID.receiver) });
    return this.answer(() => this.host.run([who], ID[where], "flash_loan", address(who), loan, list(requests)), where === "lock");
  }
  private send(to: string, who: string, requests: readonly Request[]): Answer {
    const me = address(who);
    return this.answer(() => this.host.run([who], to, "submit", me, me, me, list(requests)), to === ID.lock);
  }
  /** What somebody has and owes in a pool, in shares, and what a share is worth, with 12 decimals. */
  book(where: "locked" | "open", who: string) {
    const p = this.host.run([], ID[where], "get_positions", address(who)), of = (f: string, i: bigint) => { const m = field(p, f) as Obj, n = m.k.findIndex((k) => int(k) === i); return n < 0 ? 0n : int(m.a[n]); };
    const rate = (t: Token, f: string) => int(field(field(this.host.run([], ID[where], "get_reserve", token(t)), "data"), f));
    return { collateral: of("collateral", 1n), debt: of("liabilities", 0n), b_rate: rate("collateral", "b_rate"), d_rate: rate("loan", "d_rate") };
  }
  private answer(call: () => V, lock: boolean): Answer {
    try {
      const v = call();
      return !lock || name((v as Obj).a[0]) === "Done" ? { ok: true } : { ok: false, by: "lock", why: Number(int((v as Obj).a[2])) };
    } catch (e) {
      if (!(e instanceof HostError)) throw e;
      return { ok: false, by: "error", why: e.type === 0 ? e.code : null };
    }
  }
  /** Puts the whole position of somebody whose collateral no longer covers their debt up for liquidation, at the locked pool. */
  auction(who: string): Answer {
    return this.answer(() => this.host.run([], ID.locked, "new_auction", u32v(0), address(who), vec(token("loan")), vec(token("collateral")), u32v(100)), false);
  }
  /** The owner calls the lock: a new number for the pool, or gets the pool back. */
  owner(fn: "update_pool" | "give_back", min = 0n): Answer {
    return this.answer(() => this.host.run([OWNER], ID.lock, fn, ...(fn === "give_back" ? [address(OWNER)] : [u32v(1_000_000), u32v(4), i128v(min)])), false);
  }
  /** The pool's admin and the least that a position with debt has to be worth. */
  get rules() {
    const at = (fn: string) => this.host.run([], ID.locked, fn);
    return { admin: { [ID.lock]: "lock", [OWNER]: "owner" }[(at("get_admin") as Obj).s] ?? "somebody else", min: int(field(at("get_config"), "min_collateral")) };
  }
  /** A stranger tries what only the owner may do. The name of the first call that goes through, or null. */
  takeOver(who: string): string | null {
    const me = address(who), calls: [string, string, V[]][] = [
      [ID.lock, "give_back", [me]], [ID.lock, "set_rule", [token("loan"), i128v(10n ** 30n), u32v(9_999)]], [ID.lock, "update_pool", [u32v(0), u32v(4), i128v(0n)]], [ID.lock, "set_status", [u32v(0)]], [ID.lock, "install", []],
      [ID.locked, "update_pool", [u32v(0), u32v(4), i128v(0n)]], [ID.locked, "propose_admin", [me]], [ID.engine, "remove_policy", [address(ID.locked), token("collateral")]],
    ];
    return calls.find(([to, fn, args]) => this.answer(() => this.host.run([who], to, fn, ...args), false).ok)?.[1] ?? null;
  }
  /** The pool's own number that refuses every loan which doesn't come through the lock. */
  get closed() { return this.rules.min === 2n ** 127n - 1n; }

  /** Our test feed's answers: the last 20 periods, newest first. */
  private feed(now: () => Feed) {
    const made = new WeakMap<readonly Round[], V[]>();
    const rounds = (f: Feed, asset: V): V[] => {
      const r = f![(asset as Obj).a[1] && ((asset as Obj).a[1] as Obj).s === ID.loan ? "loan" : "collateral"];
      let v = made.get(r);
      if (!v) made.set(r, v = r.map(([price, at]) => struct({ price: i128v(price), timestamp: u64v(at) })));
      return v;
    };
    return (_: Host, fn: string, args: V[]): V => {
      const f = now();
      if (fn === "decimals") return u32v(14);
      if (fn === "resolution") return u32v(RESOLUTION);
      if (!f) throw new HostError(0, 1);
      const r = rounds(f, args[0]);
      if (fn === "lastprice") return r[0] ?? VOID;
      if (fn === "prices") { const n = Number(int(args[1])); return n > 20 || !r.length ? VOID : vec(...r.slice(0, n)); }
      throw new Error(`the price source has no ${fn}`);
    };
  }
}

/** A token as the network's own ones: whoever pays has to sign, and nobody pays more than they have. */
function coin(h: Host, fn: string, args: V[]): V {
  const id = h.current, of = (who: V) => int(h.read(id, who) ?? i128v(0n));
  if (fn === "balance") return i128v(of(args[0]));
  if (fn === "decimals") return u32v(7);
  if (fn !== "transfer" && fn !== "transfer_from") throw new Error(`the token has no ${fn}`);
  // Everybody here has allowed the pool to take tokens, which a flash loan needs.
  const [from, to, amount] = args.slice(-3), n = int(amount);
  if (fn === "transfer_from") h.requireAuth((args[0] as Obj).s); else
    h.requireAuth((from as Obj).s);
  if (n < 0n) throw new HostError(0, 8);
  if (of(from) < n) throw new HostError(0, 10);
  h.write(id, from, i128v(of(from) - n));
  h.write(id, to, i128v(of(to) + n));
  return VOID;
}
/** The insurance fund only says that it is full. */
function fund(_: Host, fn: string): V {
  if (fn !== "pool_data") throw new Error(`the insurance fund has no ${fn}`);
  const n = i128v(1_000_000n * UNIT);
  return struct({ blnd: n, q4w_pct: i128v(0n), shares: n, token_spot_price: i128v(UNIT), tokens: n, usdc: n });
}
