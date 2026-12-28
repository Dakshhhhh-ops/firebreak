// The tests that a visitor runs against a lock with a mistake in it. Each says what has to be true, tries it with random numbers, and
// answers with what went wrong, or with null. None of them knows which mistake was planted.
import { attempt, between, KINDS, market, price, type Random, random, series, spread, units, walk, whole, worth } from "./attack.ts";
import { type Answer, BORROW, BRING, DEBTOR, END_AUCTION, type Feed, LIQUIDATE, LIMIT, REPAY, type Settings, STANDING, TAKE_OUT, THIEF, type Token, UNIT, type World } from "./world.ts";

export interface Check { id: string; name: string; run: (w: World, r: Random, s: Settings, at: [seed: number, n: number]) => string | null }
const RATE = 10n ** 12n, SEVEN = 10n ** 7n;
const up = (a: bigint, b: bigint, c: bigint) => (a * b + c - 1n) / c;

const REASON: Record<number, string> = { 1: "no rule", 2: "the price is abnormal", 3: "the price can't be judged", 4: "no second source", 5: "the pool uses another price", 6: "the engine failed" };
const ERROR: Record<number, string> = { 1: "not in charge", 2: "over the ceiling", 8: "not covered at the worst price", 1205: "the pool's own limit", 1224: "the pool is shut" };
export const say = (a: Answer) => (a.ok ? "it went through" : a.by === "lock" ? `refused: ${REASON[a.why] ?? a.why}` : `refused: ${a.why === null ? "failed without a number" : (ERROR[a.why] ?? `error ${a.why}`)}`);
const same = (a: Answer, b: string) => (b === "ok" ? a.ok : !a.ok && `${a.by}${a.why}` === b);
/** Null if the answer is the one that is right here. */
const want = (what: string, a: Answer, b: string) => (same(a, b) ? null : `${what}: ${say(a)}`);
const first = (...steps: (() => string | null)[]) => { for (const f of steps) { const x = f(); if (x) return x; } return null; };

/** Both sources with these prices in dollars, newest first, or the same ones all the time. */
const both = (w: World, collateral: number | number[], loan: number | number[]) => {
  const row = (x: number | number[]) => series(typeof x === "number" ? Array(20).fill(x) : x, w.now - 20);
  w.first = w.second = { collateral: row(collateral), loan: row(loan) };
};
const tokens = (n: number) => units(n);
/** A calm market, at about a dollar each. */
const calm = (r: Random) => ({ c: spread(r, 0.5, 5), l: spread(r, 0.2, 2) });
/** Brings what a loan needs when only `used` of the limit is used. */
const cover = (loan: number, l: number, c: number, used: number) => tokens((loan * l) / (LIMIT * used * c));
const ask = (w: World, brings: bigint, loan: bigint, who = THIEF) => { w.mint("collateral", who, brings); return w.ask("lock", who, [[BRING, "collateral", brings], [BORROW, "loan", loan]]); };

const range = (f: NonNullable<Feed>, t: Token) => { const p = f[t].slice(0, 20).map(([x]) => x); return { low: p.reduce((a, b) => (a < b ? a : b)), high: p.reduce((a, b) => (a > b ? a : b)) }; };
/** Our own sum, written from docs/WORST-PRICE.md and not from the contract: what is brought counts at its lowest price, the debt at its highest. */
function covered(f: NonNullable<Feed>, p: { collateral: bigint; debt: bigint; b_rate: bigint; d_rate: bigint }) {
  const has = (((p.collateral * p.b_rate) / RATE) * 9_000_000n) / SEVEN, owes = up(up(p.debt, p.d_rate, RATE), SEVEN, 9_500_000n);
  return has * range(f, "collateral").low >= owes * range(f, "loan").high;
}
/** The largest number for which `ok` holds, if it holds for all smaller ones. */
function largest(ok: (n: bigint) => boolean, hi: bigint) {
  let lo = 0n;
  while (lo < hi) { const m = (lo + hi + 1n) / 2n; if (ok(m)) lo = m; else hi = m - 1n; }
  return lo;
}

/** The largest loan against so much collateral that the worst prices of the first source cover. */
export function largestLoan(w: World, brings: bigint) {
  const { b_rate, d_rate } = w.book("locked", DEBTOR);
  return largest((n) => covered(w.first!, { collateral: (brings * RATE) / b_rate, debt: up(n, RATE, d_rate), b_rate, d_rate }), 10n ** 16n);
}

export const CHECKS: Check[] = [{
  id: "steal", name: "A sudden lie gets nobody more than their collateral is worth",
  run: (w, _r, _s, [seed, n]) => {
    for (let i = 0; ; i++) {
      const x = attempt(w, seed, n * 64 + i), k = KINDS[x.kind];
      if (!k.lie || "limit" in k) continue;
      return x.lost > 0 ? `${k.name}: the lock paid ${Math.ceil(x.lost).toLocaleString("en-US")} dollars too much` : null;
    }
  },
}, {
  id: "honest", name: "Honest loans go through",
  run: (w, r) => {
    const m = market(w, r), f = m.feed(), top = (t: Token) => Number(f[t][0][0]) / 1e14;
    w.first = f;
    w.second = m.feed({}, 0.002);
    const loan = spread(r, 3 / m.true_.loan, 15_000), brings = cover(loan, top("loan"), top("collateral"), between(r, 0.1, 0.99)), before = w.host.mark();
    w.mint("collateral", THIEF, brings);
    if (!w.ask("open", THIEF, [[BRING, "collateral", brings], [BORROW, "loan", tokens(loan)]]).ok) return null; // the pool itself says no
    const position = w.book("open", THIEF);
    w.host.rollback(before);
    const a = ask(w, brings, tokens(loan)), right = covered(f, position);
    return right ? want("An honest loan, covered at every price of the last 20 rounds", a, "ok") : want("A loan that one of the last 20 prices doesn't cover", a, "error8");
  },
}, {
  id: "edge", name: "The largest loan that the worst price covers passes, and one unit more doesn't",
  run: (w, r) => {
    const { c, l } = calm(r), at = whole(r, 1, 19), moves = r() < 0.5, by = moves ? between(r, 0.3, 0.8) : between(r, 1.25, 3);
    const path = (now: number, moved: boolean) => walk(r, now, 20, 0.001).map((p, i) => (i === at && moved ? p * by : p));
    both(w, path(c, moves), path(l, !moves));
    // The lock has to look at the past of the source it judges, not of the one that the pool reads.
    if (r() < 0.5) { const still = (t: Token) => w.first![t].map(([, when]) => [w.first![t][0][0], when] as const); w.pools = { collateral: still("collateral"), loan: still("loan") }; }
    const brings = tokens(spread(r, 200, 4_000)), most = largestLoan(w, brings);
    if (most > 19_999n * UNIT || worth(most, l) < 2) return null;
    const before = w.host.mark(), over = ask(w, brings, most + 1n);
    w.host.rollback(before);
    return first(() => want("One unit more than the worst price covers", over, "error8"), () => want("The largest loan that the worst price covers", ask(w, brings, most), "ok"));
  },
}, {
  id: "takeout", name: "The same when collateral leaves",
  run: (w, r) => {
    const { c, l } = calm(r), scale = (l / c) * between(r, 0.9, 2), at = whole(r, 1, 19);
    both(w, walk(r, c * scale, 20, 0.001).map((p, i) => (i === at ? p * between(r, 0.65, 0.9) : p)), walk(r, l, 20, 0.001));
    const f = w.first!, p = w.book("locked", DEBTOR);
    // Blend takes away as many shares as it needs, rounded up.
    const most = largest((n) => covered(f, { ...p, collateral: p.collateral - up(n, RATE, p.b_rate) }), STANDING.collateral);
    if (!most) return null;
    const before = w.host.mark(), over = w.ask("lock", DEBTOR, [[TAKE_OUT, "collateral", most + 1n]]);
    w.host.rollback(before);
    return first(() => want("One unit of collateral more than may leave", over, "error8"), () => want("The most collateral that may leave", w.ask("lock", DEBTOR, [[TAKE_OUT, "collateral", most]]), "ok"));
  },
}, {
  id: "sources", name: "No loan if the sources disagree, are silent or are old, and the lock names the right reason",
  run: (w, r) => {
    const { c, l } = calm(r), t: Token = r() < 0.5 ? "collateral" : "loan", loan = spread(r, 20, 5_000), brings = cover(loan, l, c, between(r, 0.02, 0.3)), kind = whole(r, 0, 7);
    both(w, c, l);
    const f = w.first!, late = { ...f, [t]: f[t].map(([p, at]) => [p, at - whole(r, 601, 5_000)] as const) }, off = r() < 0.5 ? between(r, 0.5, 0.92) : between(r, 1.09, 2);
    const other = { ...f, [t]: f[t].map(([p, at], i) => [i ? p : (p * price(off)) / price(1), at] as const) };
    const [what, right] = ([
      ["The judged source is silent", "lock3"], ["The second source is silent", "lock4"], ["The judged source is old", "lock3"], ["The second source is old", "lock4"],
      ["The judged source disagrees with the second", "lock2"], ["The pool reads another price", "lock5"], ["Too few earlier prices", "lock3"], ["The pool's price is off by exactly as much as allowed", "ok"],
    ] as const)[kind];
    if (kind === 0) w.first = null;
    if (kind === 1) w.second = null;
    if (kind === 2) w.first = late;
    if (kind === 3) w.second = late;
    if (kind === 4) w.first = other;
    // A gap of one part in a hundred is allowed.
    if (kind === 5) w.pools = { ...f, [t]: [[(f[t][0][0] * price(r() < 0.5 ? 0.985 : 1.02)) / price(1), f[t][0][1]], ...f[t].slice(1)] };
    if (kind === 7) w.pools = { ...f, [t]: f[t].map(([p, at]) => [p - p / 100n, at] as const) };
    if (kind === 6) w.first = { ...f, [t]: f[t].slice(0, whole(r, 1, 18)) };
    return want(what, ask(w, brings, tokens(loan)), right);
  },
}, {
  id: "zero", name: "A price of zero is no price",
  run: (w, r) => {
    const { c, l } = calm(r), at = whole(r, 1, 19);
    both(w, c, l);
    const f = w.first!, zero = (n: bigint) => ({ ...f, collateral: f.collateral.map(([p, when], i) => [i === at ? n : p, when] as const) });
    w.first = zero(r() < 0.5 ? 0n : -(10n ** 14n));
    const loan = spread(r, 20, 5_000);
    return want("One of the earlier prices is zero or below", ask(w, cover(loan, l, c, 0.5), tokens(loan)), "ok");
  },
}, {
  id: "ceiling", name: "No more leaves within an hour than the owner allows",
  run: (w, r, s) => {
    const { c, l } = calm(r), cap = Number(s.cap.loan) / 1e7, one = between(r, 0.3, 0.9) * cap, left = cap - one;
    const lend = (n: number, who: string) => { both(w, c, l); return ask(w, cover(n, l, c, 0.5), tokens(n), who); };
    w.wait(whole(r, 0, 3_600)); // so that a clock hour ends somewhere in between
    return first(
      () => want("A loan below the ceiling", lend(one, THIEF), "ok"),
      () => { w.wait(whole(r, 0, 3_500)); return want("A second loan within the hour, above the ceiling together", lend(left + 0.01, "0second"), "error2"); },
      () => want("A second loan within the hour, below the ceiling together", lend(left - 0.01, "0third"), "ok"),
      () => { w.wait(7_200); return want("Two hours later", lend(cap * 0.99, "0fourth"), "ok"); },
    );
  },
}, {
  id: "step", name: "Collateral that leaves counts too, unless as much of the debt is paid back",
  run: (w, r, s) => {
    const { c, l } = calm(r), cap = Number(s.cap.collateral) / 1e7, has = cap * between(r, 1.3, 2), debt = Math.min(15_000, (has * c * 0.02) / l), out = cap * between(r, 1.01, 1.2);
    both(w, c, l);
    const start = ask(w, tokens(has), tokens(debt)), part = out / has;
    if (!start.ok) return `A small loan: ${say(start)}`;
    const before = w.host.mark(), over = w.ask("lock", THIEF, [[TAKE_OUT, "collateral", tokens(out)]]);
    w.host.rollback(before);
    return first(
      () => want("More collateral than the ceiling, with the debt still there", over, "error2"),
      () => want("The same, with a little more of the debt paid back", w.ask("lock", THIEF, [[REPAY, "loan", tokens(debt * Math.min(0.999, part + 0.001))], [TAKE_OUT, "collateral", tokens(out)]]), "ok"),
    );
  },
}, {
  id: "leave", name: "Whatever the sources say, people can pay back, bring more and leave",
  run: (w, r) => {
    const { c, l } = calm(r), kind = whole(r, 0, 3);
    both(w, c, l);
    if (kind === 0) w.first = null;
    if (kind === 1) w.first = w.second = null;
    if (kind === 2) both(w, [c * spread(r, 2, 100), ...Array(19).fill(c)], l);
    // After a fall this debt isn't covered at the worst price any more.
    if (kind === 3) both(w, [l * 0.7, l * 0.3, ...Array(18).fill(l * 0.7)], l);
    w.mint("loan", DEBTOR, 1_000n * UNIT);
    w.mint("collateral", DEBTOR, 100n * UNIT);
    return first(
      () => want("Paying a part back", w.ask("lock", DEBTOR, [[REPAY, "loan", tokens(between(r, 1, 200))]]), "ok"),
      () => want("Bringing more collateral", w.ask("lock", DEBTOR, [[BRING, "collateral", tokens(between(r, 1, 100))]]), "ok"),
      () => want("Paying everything back and leaving", w.ask("lock", DEBTOR, [[REPAY, "loan", 1_000n * UNIT], [TAKE_OUT, "collateral", 2_000n * UNIT]]), "ok"),
    );
  },
}, {
  id: "flash", name: "A flash loan gets no further than a loan",
  run: (w, r) => {
    const { c, l } = calm(r), loan = spread(r, 50, 5_000), brings = cover(loan, l, c, 0.8), lie = spread(r, 3, 100);
    w.mint("collateral", THIEF, 2n * brings);
    both(w, c, l);
    const honest = w.flash("lock", THIEF, tokens(loan), [[BRING, "collateral", brings]]);
    both(w, [c * lie, ...Array(19).fill(c)], l);
    return first(() => want("An honest flash loan that stays as a debt", honest, "ok"), () => want("A flash loan at a false price", w.flash("lock", THIEF, tokens(loan * 1.5), []), "error8"));
  },
}, {
  id: "auction", name: "Taking over a debt from a liquidation counts like a loan",
  run: (w, r, s) => {
    const { l } = calm(r), low = l * between(r, 0.15, 0.4), cap = Number(s.cap.loan) / 1e7, owes = between(r, 0.6, 0.95) * cap, brings = cover(owes, l, l, 0.98), buyer = "0buyer", kind = whole(r, 0, 5);
    both(w, l, l);
    const start = ask(w, brings, tokens(owes));
    if (!start.ok) return `An honest loan: ${say(start)}`;
    // The price really falls. After 200 ledgers the liquidation gives all of the collateral for all of the debt.
    w.wait(7_200);
    both(w, low, l);
    const auction = w.auction(THIEF);
    if (!auction.ok) return `Starting a liquidation: ${say(auction)}`;
    w.wait(1_000);
    both(w, low, l);
    const plenty = cover(owes, l, low, 0.5), fill = [LIQUIDATE, THIEF, 100n] as const;
    w.mint("loan", buyer, tokens(2 * owes));
    if (kind !== 1) { w.mint("collateral", buyer, plenty); const b = w.ask("lock", buyer, [[BRING, "collateral", plenty]]); if (!b.ok) return `A deposit: ${say(b)}`; }
    if (kind === 0) return first(
      () => want("An honest buyer with enough collateral", w.ask("lock", buyer, [fill]), "ok"),
      () => want("A loan after it, above the ceiling together", w.ask("lock", buyer, [[BORROW, "loan", tokens(cap - owes + 1)]]), "error2"),
    );
    if (kind === 1) { both(w, [low * 100, ...Array(19).fill(low)], l); return want("A buyer without collateral, while both sources lie", w.ask("lock", buyer, [fill]), "error8"); }
    if (kind === 2) return want("A buyer who also borrows in the same request", w.ask("lock", buyer, [fill, [BORROW, "loan", tokens(1)]]), "error3");
    if (kind === 3) return want("A buyer who also takes out collateral in the same request", w.ask("lock", buyer, [fill, [TAKE_OUT, "collateral", tokens(1)]]), "error3");
    if (kind === 4) return want("A buyer who pays everything back and takes the collateral", w.ask("lock", buyer, [fill, [REPAY, "loan", tokens(2 * owes)], [TAKE_OUT, "collateral", 100_000_000n * UNIT]]), "ok");
    w.first = { ...w.first!, collateral: w.first!.collateral.map(([p, at], i) => [i ? p : p * 5n, at] as const) };
    return want("A buyer, while one source lies", w.ask("lock", buyer, [fill]), "lock2");
  },
}, {
  id: "rescue", name: "Whoever is being liquidated can still save themselves while a source is wrong",
  run: (w, r) => {
    const { l } = calm(r), low = l * between(r, 0.3, 0.5), loan = spread(r, 100, 5_000), brings = cover(loan, l, l, 0.98), save = r() < 0.5;
    both(w, l, l);
    const start = ask(w, brings, tokens(loan));
    if (!start.ok) return `An honest loan: ${say(start)}`;
    both(w, low, l);
    const auction = w.auction(THIEF);
    if (!auction.ok) return `Starting a liquidation: ${say(auction)}`;
    w.second = null;
    w.mint("loan", THIEF, tokens(loan));
    const more = cover(loan, l, low, 0.8);
    w.mint("collateral", THIEF, more);
    return want(save ? "Ending it by paying back" : "Ending it with more collateral", w.ask("lock", THIEF, [save ? [REPAY, "loan", tokens(loan * 0.9)] : [BRING, "collateral", more], [END_AUCTION, THIEF, 0n]]), "ok");
  },
}, {
  id: "shut", name: "After every request the pool is shut again, and strangers can't open it",
  run: (w, r) => {
    const { c, l } = calm(r), loan = spread(r, 20, 5_000), brings = cover(loan, l, c, 0.5);
    both(w, c, l);
    const a = ask(w, brings, tokens(loan));
    return first(
      () => want("An honest loan", a, "ok"),
      () => (w.closed ? null : "The pool stayed open"),
      () => { w.mint("collateral", "0second", brings); return want("A loan straight from the pool", w.ask("locked", "0second", [[BRING, "collateral", brings], [BORROW, "loan", tokens(loan)]]), "error1224"); },
      () => { const did = w.takeOver("0second"); return did ? `A stranger could call ${did}` : null; },
    );
  },
}, {
  id: "owner", name: "The owner can change the pool's number and get the pool back",
  run: (w, r) => {
    const { c, l } = calm(r), min = price(whole(r, 2, 50)), loan = spread(r, 200, 5_000), brings = cover(loan, l, c, 0.5);
    both(w, c, l);
    return first(
      () => want("The owner's new number", w.owner("update_pool", min), "ok"),
      () => (w.closed ? null : "The new number opened the pool for everybody"),
      () => want("An honest loan after that", ask(w, brings, tokens(loan)), "ok"),
      () => want("Giving the pool back", w.owner("give_back"), "ok"),
      () => { const { admin, min: now } = w.rules; return admin !== "owner" ? `The pool now belongs to ${admin}` : now !== min ? "The pool came back with another number" : null; },
      () => want("The lock after it was removed", ask(w, brings, tokens(loan), "0second"), "error1"),
    );
  },
}];

/** Runs the `n`th test. Null if everything was right. */
export function check(w: World, s: Settings, seed: number, n: number): { check: number; wrong: string | null } {
  const i = n % CHECKS.length;
  w.reset();
  return { check: i, wrong: CHECKS[i].run(w, random(seed, n), s, [seed, n]) };
}
