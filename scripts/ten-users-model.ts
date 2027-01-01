// The second program of docs/TEN-USERS.md. It says what a Blend pool will answer, with the price door in front of it or without, from the rules alone:
// Blend's source (blend-contracts-v2 at 0bf9b74) and docs/DOOR.md. It never asks the network, and nothing in it comes from a trial run of the call.
// It keeps its own books of both pools and every wallet, in the smallest units. eval/ten-users/RULES.md says how it is compared with the ledger.
// Not in it, because nobody does it in this run: taking over an auction, a pool that is not active, a third asset, BLND rewards.

export const SYMBOLS = ["XLM", "sEURC"] as const;
export type Asset = 0 | 1;
export const ASSETS: Asset[] = [0, 1];
export type Pair = [bigint, bigint];
/** `locked` has the price door, `open` has nothing. */
export type Side = "locked" | "open";
export type Source = "A" | "B";

/** Blend's loan rules for one asset, with 7 decimals. */
export interface Terms {
  c_factor: bigint;
  l_factor: bigint;
  util: bigint;
  max_util: bigint;
  r_base: bigint;
  r_one: bigint;
  r_two: bigint;
  r_three: bigint;
  reactivity: bigint;
  supply_cap: bigint;
}
/** What the owner has set. `minimum`: the least collateral of somebody in debt. `insurance`: the share of the interest that goes to Blend's insurance fund. `resolution`: seconds between two price rounds. */
export interface Settings {
  terms: [Terms, Terms];
  minimum: bigint;
  insurance: bigint;
  resolution: number;
  require_ref: boolean;
}
/** One asset in a pool. Deposits and debts are counted in shares, and the two rates (12 decimals) say what a share is worth. */
export interface Reserve {
  b_rate: bigint;
  d_rate: bigint;
  ir_mod: bigint;
  b_supply: bigint;
  d_supply: bigint;
  credit: bigint;
  last: number;
}
/** Shares of one user: what they owe, their collateral, and deposits that are not collateral. */
export interface Position {
  debt: Pair;
  coll: Pair;
  lent: Pair;
}
export interface Pool {
  reserves: [Reserve, Reserve];
  users: Record<string, Position>;
  auctions: string[];
  cash: Pair;
}
export interface Round {
  price: bigint;
  ts: number;
}
export type Left = [hour: number, earlier: bigint, now: bigint];
export interface World {
  /** Tokens in each wallet's own hands. */
  wallets: Record<string, Pair>;
  pools: Record<Side, Pool>;
  /** Newest first. The pools read source A, the door both. */
  prices: Record<Source, [Round[], Round[]]>;
  caps: Pair;
  /** What the door has counted, for each asset. */
  left: [Left, Left];
}
/** Blend's numbers for what a request can ask. */
export const SUPPLY = 0,
  WITHDRAW = 1,
  PLEDGE = 2,
  UNPLEDGE = 3,
  BORROW = 4,
  REPAY = 5,
  CANCEL = 9;
export type Request = [type: number, asset: Asset, amount: bigint];
/** One call by one user: a list of requests, a flash loan with such a list, or the start of a liquidation of somebody else: how many percent, and which of their debts and which collateral. */
export interface Call {
  who: string;
  pool: Side;
  via: "pool" | "door";
  list: Request[];
  flash?: [Asset, bigint];
  liquidate?: [whom: string, percent: number, debts?: Asset[], pledged?: Asset[]];
}
/** `answer` as the ledger will put it: `Done`, `Refused: <reason> (<asset>)` by the door, or `contract #<code>` of a failed transaction. */
export interface Verdict {
  answer: string;
  why: string;
  next: World;
}

const E7 = 10n ** 7n,
  E12 = 10n ** 12n,
  E14 = 10n ** 14n,
  YEAR = 31_536_000n;
/** `min_collateral` of a pool whose door is closed. */
const CLOSED = 2n ** 127n - 1n;
/** a * b / c, rounded up. Below zero it rounds towards zero, which is up as well. */
const up = (a: bigint, b: bigint, c: bigint) => {
  const x = a * b;
  return x / c + (x % c > 0n ? 1n : 0n);
};
const max = (a: bigint, b: bigint) => (a > b ? a : b);
const percent = (bps: bigint) => `${Number(bps) / 100}%`;

/** A refusal with Blend's or the door's own number. */
class No extends Error {
  readonly code: number;
  constructor(code: number, why: string) {
    super(why);
    this.code = code;
  }
}

export const newPool = (now: number): Pool => {
  const reserve = (): Reserve => ({
    b_rate: E12,
    d_rate: E12,
    ir_mod: E7,
    b_supply: 0n,
    d_supply: 0n,
    credit: 0n,
    last: now,
  });
  return { reserves: [reserve(), reserve()], users: {}, auctions: [], cash: [0n, 0n] };
};
const nothing = (): Position => ({ debt: [0n, 0n], coll: [0n, 0n], lent: [0n, 0n] });
export const positionOf = (w: World, side: Side, who: string): Position => w.pools[side].users[who] ?? nothing();

// ---------------------------------------------------------------- interest
export const supplied = (r: Reserve) => (r.b_supply * r.b_rate) / E12;
export const borrowed = (r: Reserve) => up(r.d_supply, r.d_rate, E12);
/** The share of the deposits that is lent out, 7 decimals. */
function utilization(r: Reserve): bigint {
  const [out, all] = [borrowed(r), supplied(r)];
  return out === 0n ? 0n : out >= all ? E7 : up(out, E7, all);
}
/** Interest up to `now`. Blend books it whenever somebody touches the asset, so when it is booked matters for the last digits. */
export function accrue(r: Reserve, t: Terms, insurance: bigint, now: number): Reserve {
  const util = utilization(r),
    steep = 9_500_000n;
  if (now === r.last || util === 0n || r.b_supply === 0n) return { ...r, last: now };
  const rate =
    util <= t.util
      ? up(up(up(util, E7, t.util), t.r_one, E7) + t.r_base, r.ir_mod, E7)
      : util <= steep
        ? up(up(up(util - t.util, E7, steep - t.util), t.r_two, E7) + t.r_one + t.r_base, r.ir_mod, E7)
        : up(up(util - steep, E7, E7 - steep), t.r_three, E7) + up(r.ir_mod, t.r_two + t.r_one + t.r_base, E7);
  const seconds = BigInt(now - r.last),
    moved = r.ir_mod + (seconds * (util - t.util) * t.reactivity) / E7;
  const ir_mod = moved > 10n * E7 ? 10n * E7 : max(moved, E7 / 10n);
  const next = { ...r, ir_mod, last: now, d_rate: up(E12 + up((seconds * E12) / YEAR, rate, E7), r.d_rate, E12) };
  const interest = borrowed(next) - borrowed(r),
    share = (interest * insurance) / E7;
  if (interest > 0n) ((next.credit += share), (next.b_rate = ((supplied(r) + interest - share) * E12) / r.b_supply));
  return next;
}
/** The asset as anybody would see it at `now`. */
export const reserveAt = (w: World, s: Settings, side: Side, i: Asset, now: number) =>
  accrue(w.pools[side].reserves[i], s.terms[i], s.insurance, now);
/** What a position is in tokens. A debt is rounded up, a deposit down. */
export const inTokens = (p: Position, i: Asset, r: Reserve) => ({
  debt: up(p.debt[i], r.d_rate, E12),
  coll: (p.coll[i] * r.b_rate) / E12,
  lent: (p.lent[i] * r.b_rate) / E12,
});

// ---------------------------------------------------------------- health
/** Worth of a position in dollars, 14 decimals: as Blend weighs it, and plain. */
export function worth(p: Position, live: Reserve[], price: (i: Asset) => bigint, terms: Terms[]) {
  const sum = { coll: 0n, debt: 0n, plain_coll: 0n, plain_debt: 0n };
  for (const i of ASSETS) {
    if (!p.coll[i] && !p.debt[i]) continue;
    const { coll, debt } = inTokens(p, i, live[i]),
      x = price(i);
    ((sum.coll += (x * ((coll * terms[i].c_factor) / E7)) / E7), (sum.plain_coll += (x * coll) / E7));
    ((sum.debt += up(x, up(debt, E7, terms[i].l_factor), E7)), (sum.plain_debt += up(x, debt, E7)));
  }
  return sum;
}
const under = (h: { coll: bigint; debt: bigint }, limit: bigint) => h.debt > 0n && (h.coll * E14) / h.debt < limit * E7;
const over = (h: { coll: bigint; debt: bigint }, limit: bigint) =>
  h.debt === 0n || (h.coll * E14) / h.debt > limit * E7;
/** The price the pool takes: the newest of source A, whatever it is, if it is less than a day old. */
const poolPrice = (w: World, now: number) => (i: Asset) => {
  const [r] = w.prices.A[i];
  if (!r || r.ts + 86_400 < now) throw new No(1210, `the pool has no price for ${SYMBOLS[i]}`);
  return r.price;
};
// ---------------------------------------------------------------- Blend
/** What the pool does with a call. Throws `No` if it refuses. `forced`: the ledger said it went through, so only the books matter. */
function blend(w: World, s: Settings, c: Call, now: number, minimum: bigint, forced = false): World {
  const pool = w.pools[c.pool],
    live = ASSETS.map((i) => reserveAt(w, s, c.pool, i, now)),
    me = structuredClone(positionOf(w, c.pool, c.who));
  const pay: Pair = [0n, 0n],
    get: Pair = [0n, 0n],
    touched = new Set<Asset>(),
    lentOut = new Set<Asset>();
  const need = (ok: boolean, code: number, why: string) => {
    if (!ok && !forced) throw new No(code, why);
  };
  let check = false,
    auctions = pool.auctions;
  const loan = (i: Asset, amount: bigint) => {
    const shares = up(amount, E12, live[i].d_rate);
    need(shares > 0n, 1218, "a loan of nothing");
    ((me.debt[i] += shares), (live[i].d_supply += shares), (check = true));
    lentOut.add(i);
    need(utilization(live[i]) < E7, 1207, `the pool does not have that much ${SYMBOLS[i]}`);
  };
  if (c.flash) (touched.add(c.flash[0]), loan(...c.flash));
  for (const [type, i, amount] of c.list) {
    const r = live[i],
      own = type === SUPPLY || type === WITHDRAW ? me.lent : me.coll;
    if (type !== CANCEL) touched.add(i);
    if (type === SUPPLY || type === PLEDGE) {
      const shares = (amount * E12) / r.b_rate;
      need(shares > 0n, 1216, "a deposit of nothing");
      ((own[i] += shares), (r.b_supply += shares), (pay[i] += amount));
      need(supplied(r) <= s.terms[i].supply_cap, 1220, "more than the pool takes");
    } else if (type === WITHDRAW || type === UNPLEDGE) {
      const all = up(amount, E12, r.b_rate) > own[i],
        shares = all ? own[i] : up(amount, E12, r.b_rate);
      need(shares > 0n, 1217, `no ${SYMBOLS[i]} to take out`);
      get[i] += all ? (shares * r.b_rate) / E12 : amount;
      ((own[i] -= shares), (r.b_supply -= shares), (check ||= type === UNPLEDGE));
      need(utilization(r) < E7, 1207, `the pool does not have that much ${SYMBOLS[i]} left`);
    } else if (type === BORROW) {
      loan(i, amount);
      get[i] += amount;
    } else if (type === REPAY) {
      const all = (amount * E12) / r.d_rate > me.debt[i],
        shares = all ? me.debt[i] : (amount * E12) / r.d_rate;
      if (all) get[i] += amount - up(shares, r.d_rate, E12); // what is too much comes back
      need(shares > 0n, 1219, `no ${SYMBOLS[i]} to pay back`);
      ((pay[i] += amount), (me.debt[i] -= shares), (r.d_supply -= shares));
    } else if (type === CANCEL) {
      need(auctions.includes(c.who), 1200, "there is no liquidation to cancel");
      ((auctions = auctions.filter((x) => x !== c.who)), (check = true));
    } else throw new Error(`the model has no request ${type}`);
  }
  need(!auctions.includes(c.who), 1212, "their loan is being liquidated, and this does not cancel it");
  for (const i of lentOut)
    need(
      utilization(live[i]) <= s.terms[i].max_util,
      1207,
      `more than ${percent(s.terms[i].max_util / 1000n)} of the ${SYMBOLS[i]} would be lent out`,
    );
  if (check && !forced && (me.debt[0] || me.debt[1])) {
    const h = worth(me, live, poolPrice(w, now), s.terms),
      x = Number((h.coll * E7) / h.debt) / 1e7;
    need(!under(h, 10_000_100n), 1205, `health ${x}: the collateral covers too little of the debt`);
    need(
      h.coll >= minimum,
      1224,
      minimum === CLOSED
        ? "the pool is closed: nobody may borrow, or take collateral out while in debt, past the door"
        : "less collateral than the pool's minimum",
    );
  }
  const purse: Pair = [...w.wallets[c.who]],
    cash: Pair = [...pool.cash];
  for (const i of ASSETS) {
    const loaned = c.flash?.[0] === i ? c.flash[1] : 0n;
    need(purse[i] + loaned + (c.flash ? get[i] : 0n) >= pay[i], 10, `they don't have that much ${SYMBOLS[i]}`); // only after a flash loan are the two sides settled at once
    ((purse[i] += loaned + get[i] - pay[i]), (cash[i] += pay[i] - get[i] - loaned));
  }
  const reserves = ASSETS.map((i) => (touched.has(i) ? live[i] : pool.reserves[i])) as Pool["reserves"];
  return {
    ...w,
    wallets: { ...w.wallets, [c.who]: purse },
    pools: { ...w.pools, [c.pool]: { reserves, users: { ...pool.users, [c.who]: me }, auctions, cash } },
  };
}

/** Starts a liquidation. Blend wants the loan under water, only assets that the user really owes and has pledged, and a loan that is healthy but not too healthy afterwards. */
function liquidation(w: World, s: Settings, c: Call, now: number): World {
  const pool = w.pools[c.pool],
    [whom, size, debts = [], pledged = []] = c.liquidate!,
    p = positionOf(w, c.pool, whom),
    live = ASSETS.map((i) => reserveAt(w, s, c.pool, i, now));
  const need = (ok: boolean, code: number, why: string) => {
    if (!ok) throw new No(code, why);
  };
  need(!pool.auctions.includes(whom), 1212, "one is running already");
  const price = poolPrice(w, now),
    h = worth(p, live, price, s.terms);
  need(h.debt > h.coll, 1211, "the loan is healthy");
  need(debts.length > 0 && debts.every((i) => p.debt[i]), 1221, "names a debt that is not there, or none");
  need(pledged.length > 0 && pledged.every((i) => p.coll[i]), 1222, "names collateral that is not there, or none");
  const only = (x: Pair, some: Asset[]) => x.map((n, i) => (some.includes(i as Asset) ? n : 0n)) as Pair,
    named: Position = { lent: p.lent, coll: only(p.coll, pledged), debt: only(p.debt, debts) },
    n = worth(named, live, price, s.terms);
  const all = n.plain_coll === h.plain_coll,
    full = all && n.plain_debt === h.plain_debt && size > 95,
    part = (BigInt(full ? 95 : size) * E14) / 100n;
  const bonus = up(E14 - up((n.coll * E14) / n.plain_coll, E14, (n.debt * E14) / n.plain_debt), E14, 2n * E14) + E14;
  const out = (((n.plain_debt * part) / E14) * bonus) / E14,
    share = up(out, E14, n.plain_coll),
    taken = share > E14 ? E14 : share;
  need(share <= E14 || all, 1211, "leaves out collateral that is needed");
  const rest: Position = {
      lent: p.lent,
      coll: p.coll.map((x, i) => x - up(named.coll[i], taken, E14)) as Pair,
      debt: p.debt.map((x, i) => x - up(named.debt[i], part, E14)) as Pair,
    },
    after = worth(rest, live, price, s.terms);
  need(!over(after, 11_500_000n) || (full && out >= h.plain_coll), 1213, "a smaller part would be enough");
  need(full || !under(after, 10_300_000n), 1214, "too small a part");
  return { ...w, pools: { ...w.pools, [c.pool]: { ...pool, auctions: [...pool.auctions, whom] } } };
}

// ---------------------------------------------------------------- the door
const bps = (a: bigint, b: bigint) => ((a > b ? a - b : b - a) * 10_000n) / b;
export interface Doubt {
  reason: "Abnormal" | "CannotJudge" | "NoSecondSource";
  why: string;
}
/** The price rule of docs/DOOR.md. Null: the price passes. The pool reads source A itself, so its price can't differ from the judged one. */
export function judge(w: World, s: Settings, i: Asset, now: number): Doubt | null {
  const [newest, ...before] = w.prices.A[i],
    [second] = w.prices.B[i],
    fresh = (r?: Round) => !!r && r.ts <= now + 60 && r.ts + 600 >= now;
  if (!fresh(newest)) return { reason: "CannotJudge", why: "the newest price is older than ten minutes" };
  const window = before
      .slice(0, 19)
      .filter((r) => r.ts >= newest.ts - 20 * s.resolution)
      .map((r) => r.price)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    n = window.length;
  if (n < 9) return { reason: "CannotJudge", why: `only ${n} earlier prices` };
  const median = n % 2 ? window[(n - 1) / 2] : (window[n / 2 - 1] + window[n / 2]) / 2n,
    off = bps(newest.price, median),
    apart = fresh(second) ? bps(newest.price, second.price) : null;
  if (apart !== null && apart > 690n)
    return { reason: "Abnormal", why: `the two sources are ${percent(apart)} apart on ${SYMBOLS[i]}` };
  if (off > 750n && !s.require_ref)
    return {
      reason: "Abnormal",
      why: `${SYMBOLS[i]} is ${percent(off)} away from the middle of the ${n} prices before`,
    };
  return apart === null ? { reason: "NoSecondSource", why: "the second source is silent" } : null;
}
const hourOf = (now: number) => Math.floor(now / 3600);
/** What still counts against the ceiling: this clock hour, and the whole one before it. */
export const counted = ([then, earlier, now]: Left, hour: number): [earlier: bigint, now: bigint] =>
  hour === then ? [earlier, now] : hour === then + 1 ? [now, 0n] : [0n, 0n];
/** Tokens of an asset that may still leave through the door at `now`. */
export const room = (w: World, i: Asset, now: number) => {
  const [earlier, sum] = counted(w.left[i], hourOf(now));
  return max(0n, w.caps[i] - earlier - sum);
};

/** Counts what a user takes out for good: new debt, and collateral that leaves faster than the debt that shrank least. */
function count(w: World, next: World, s: Settings, who: string, now: number): World {
  const was = positionOf(w, "locked", who),
    is = positionOf(next, "locked", who),
    left = [...next.left] as World["left"];
  const owed = ASSETS.filter((i) => is.debt[i])
    .map((i) => (is.debt[i] < was.debt[i] ? up(is.debt[i], E12, was.debt[i]) : E12))
    .reduce(max, 0n);
  if (owed === 0n) return next;
  for (const i of ASSETS) {
    const debt = max(0n, is.debt[i] - was.debt[i]),
      taken = max(0n, up(was.coll[i], owed, E12) - is.coll[i]);
    if (!debt && !taken) continue;
    const r = reserveAt(next, s, "locked", i, now),
      tokens = up(debt * r.d_rate + taken * r.b_rate, 1n, E12),
      [earlier, sum] = counted(left[i], hourOf(now));
    if (earlier + sum + tokens > w.caps[i])
      throw new No(2, `over the ceiling: ${tokens} units of ${SYMBOLS[i]} asked, ${room(w, i, now)} left for now`);
    left[i] = [hourOf(now), earlier, sum + tokens];
  }
  return { ...next, left };
}

/** What will come of a call that reaches the ledger at `now`, and the books after it. */
export function ask(w: World, s: Settings, c: Call, now: number): Verdict {
  const done = (next: World, why = ""): Verdict => ({ answer: "Done", why, next });
  try {
    if (c.liquidate) return done(liquidation(w, s, c, now));
    if (c.via === "pool") return done(blend(w, s, c, now, c.pool === "locked" ? CLOSED : s.minimum));
    const held = positionOf(w, "locked", c.who),
      kinds = c.list.map(([type]) => type),
      brings = [SUPPLY, PLEDGE, REPAY, CANCEL];
    // Nothing can leave the pool with these, so the door passes them on at any price (its version 2, 27 December 2026).
    const harmless = !c.flash && kinds.every((k) => brings.includes(k));
    for (const i of harmless ? [] : ASSETS) {
      const matters =
        held.debt[i] ||
        held.coll[i] ||
        c.flash?.[0] === i ||
        c.list.some(([type, asset]) => asset === i && [PLEDGE, UNPLEDGE, BORROW].includes(type));
      const doubt = matters ? judge(w, s, i, now) : null;
      if (!doubt) continue;
      // The door stays closed, but what ends without a debt goes through anyway.
      try {
        return done(blend(w, s, c, now, CLOSED), "it ends without a debt, so the price does not matter");
      } catch (e) {
        if (e instanceof No) return { answer: `Refused: ${doubt.reason} (${SYMBOLS[i]})`, why: doubt.why, next: w };
        throw e;
      }
    }
    return done(count(w, blend(w, s, c, now, s.minimum), s, c.who, now));
  } catch (e) {
    if (e instanceof No) return { answer: `contract #${e.code}`, why: e.message, next: w };
    throw e;
  }
}
/** The books after a call that the ledger has answered. Only if model and ledger disagree does this differ from `ask`: then the ledger is right. */
export function follow(w: World, s: Settings, c: Call, now: number, answer: string): World {
  const said = ask(w, s, c, now);
  if ((answer === "Done") === (said.answer === "Done")) return said.next;
  return answer !== "Done" || c.liquidate ? w : blend(w, s, c, now, 0n, true);
}
/** A new price round, newest first. The feed keeps 64. */
export const priced = (w: World, source: Source, i: Asset, round: Round): World => {
  const both = [...w.prices[source]] as [Round[], Round[]];
  both[i] = [round, ...both[i]].slice(0, 64);
  return { ...w, prices: { ...w.prices, [source]: both } };
};
/** A fee leaves the wallet in XLM. */
export const charged = (w: World, who: string, fee: bigint): World => ({
  ...w,
  wallets: { ...w.wallets, [who]: [w.wallets[who][0] - fee, w.wallets[who][1]] },
});
