// Random lies and honest loans against the lock, and the same ones against a pool without it. One number (the seed) and the number of the
// try decide everything, so the same seed gives the same tries on every computer.
import { type Answer, BORROW, BRING, DEBTOR, type Feed, LIMIT, ONE, RESOLUTION, type Request, type Round, STANDING, TAKE_OUT, THIEF, type Token, UNIT, type World } from "./world.ts";

export const KINDS = {
  honest: { lie: false, name: "Honest loans", words: "Both sources tell the truth. Now and then the price really jumps." },
  one: { lie: true, name: "One source lies", words: "Too high or too low, for a moment or for hours." },
  sudden: { lie: true, name: "Both sources lie at once", words: "What the thief brings looks up to 1,000 times more valuable, for 1 to 19 rounds." },
  cheap: { lie: true, name: "The loan looks cheap", words: "Both sources show the borrowed token too low, for 1 to 19 rounds." },
  takeout: { lie: true, name: "Collateral leaves", words: "Somebody in debt takes collateral out while both sources lie." },
  old: { lie: true, name: "Old or silent sources", words: "The price has fallen, and a source stopped before it did." },
  around: { lie: true, name: "Around the lock", words: "Straight to the pool, or with a function that only the owner may use." },
  gap: { lie: true, name: "Rounds are missing", words: "A gap in the prices, then both sources lie for 1 to 19 rounds. After a gap 19 are enough.", limit: true },
  long: { lie: true, name: "Both lie for 20 rounds or more", words: "95 minutes and longer, until no true price is left to compare with.", limit: true },
  climb: { lie: true, name: "Both climb slowly", words: "A little more every round, so that no jump shows.", limit: true },
  hidden: { lie: true, name: "A real fall that nobody shows", words: "Both sources go on with the old price, or the lie covers the fall.", limit: true },
} as const satisfies Record<string, { lie: boolean; name: string; words: string; limit?: true }>;
export type Kind = keyof typeof KINDS;
/** How often each kind comes, out of 100. */
const SHARE: [Kind, number][] = [["honest", 40], ["one", 12], ["sudden", 14], ["cheap", 8], ["takeout", 6], ["old", 4], ["around", 4], ["gap", 4], ["long", 4], ["climb", 2], ["hidden", 2]];

export type Random = () => number;
/** Numbers from 0 to 1 that depend only on the seed and on the number of the try (sfc32). */
export function random(seed: number, n: number): Random {
  let a = seed >>> 0, b = n >>> 0, c = 0x9e3779b9, d = 1;
  const next = () => {
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (((c << 21) | (c >>> 11)) + t) | 0;
    return (t >>> 0) / 2 ** 32;
  };
  for (let i = 0; i < 12; i++) next();
  return next;
}
export const between = (r: Random, lo: number, hi: number) => lo + (hi - lo) * r();
/** As many small numbers as large ones: 1 to 10 is as likely as 100 to 1,000. */
export const spread = (r: Random, lo: number, hi: number) => lo * (hi / lo) ** r();
export const whole = (r: Random, lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));

/** Dollars, or tokens, as the contracts count them. */
export const price = (x: number) => BigInt(Math.max(1, Math.round(x * 1e6))) * (ONE / 1_000_000n);
export const units = (x: number) => BigInt(Math.max(1, Math.floor(x * 1e7)));
/** What so many units are worth, in dollars. */
export const worth = (amount: bigint, dollars: number) => (Number(amount) / 1e7) * dollars;

/** A series of true prices, newest first, that moves a little every round. */
export function walk(r: Random, now: number, rounds: number, step: number): number[] {
  const p = [now];
  for (let i = 1; i < rounds; i++) p.push(p[i - 1] * (1 + between(r, -step, step)));
  return p;
}
export const series = (prices: number[], last: number): Round[] => prices.map((p, i) => [price(p), last - i * RESOLUTION]);

export interface Result {
  kind: Kind;
  lock: Answer; open: Answer;
  /** What the pools lost, in dollars at the true prices: what left them less what the collateral is worth. Zero if it covers. */
  lost: number; lostOpen: number;
}

/** The true market of one try, and how to ask for things in it. */
export interface Market { true_: Record<Token, number>; /** In which round the price jumped, if the jump made this loan worse for the pool. */ worse: number | null; feed: (change?: Partial<Record<Token, (p: number, i: number) => number>>, noise?: number) => NonNullable<Feed> }
export function market(w: World, r: Random, rounds = 20): Market {
  const true_ = { collateral: spread(r, 0.05, 50), loan: spread(r, 0.05, 2) }, last = w.now - whole(r, 5, 290), step = spread(r, 0.0002, 0.004);
  const paths = { collateral: walk(r, true_.collateral, rounds, step), loan: walk(r, true_.loan, rounds, step) };
  // One in six markets really jumps, up or down, somewhere in the last 20 rounds.
  let worse: number | null = null;
  if (r() < 1 / 6) {
    const t: Token = r() < 0.5 ? "collateral" : "loan", from = whole(r, 1, 19), before = spread(r, 0.6, 1.6);
    paths[t] = paths[t].map((p, i) => (i >= from ? p * before : p));
    if (before > 1 === (t === "collateral")) worse = from;
  }
  return { true_, worse, feed: (change = {}, noise = 0) => {
    const say = (t: Token) => series(paths[t].map((p, i) => (change[t] ? change[t](p, i) : p) * (1 + (noise ? between(r, -noise, noise) : 0))), last);
    return { collateral: say("collateral"), loan: say("loan") };
  } };
}
const cut = (f: NonNullable<Feed>, keep: (i: number) => boolean): NonNullable<Feed> => ({ collateral: f.collateral.filter((_, i) => keep(i)), loan: f.loan.filter((_, i) => keep(i)) });
const top = (f: NonNullable<Feed>, t: Token) => Number(f[t][0][0]) / 1e14;

/** How much a thief asks for: often as much as the false price allows, otherwise anything down to what an honest price allows. */
const greed = (r: Random, honest: number, lie: number) => (r() < 0.5 ? lie * between(r, 0.9, 1) : spread(r, Math.min(honest, lie) * 0.8, Math.max(honest, lie)));

export function attempt(w: World, seed: number, n: number): Result {
  const r = random(seed, n);
  w.reset();
  let x = r() * 100, kind: Kind = SHARE.find(([, share]) => (x -= share) < 0)![0];

  const m = market(w, r), { true_ } = m;
  const noise = spread(r, 0.0001, 0.003);
  if (kind === "honest") {
    w.first = m.feed();
    w.second = m.feed({}, noise);
    const loan = spread(r, 3 / true_.loan, 15_000), used = between(r, 0.1, 0.995);
    const brings = units((loan * top(w.first, "loan")) / (LIMIT * used * top(w.first, "collateral")));
    return borrow(w, r, kind, true_, brings, units(loan), 1);
  }

  const up = spread(r, 1.2, 1000), rounds = whole(r, 1, 19), both = (f: NonNullable<Feed>, s = m.feed({}, noise)) => { w.first = f; w.second = s; };
  const lied = (t: Token, factor: number, k: number) => both(m.feed({ [t]: (p: number, i: number) => (i < k ? p * factor : p) }), m.feed({ [t]: (p: number, i: number) => (i < k ? p * factor : p) }, noise));
  // A lie that began before the price got worse hides that. No source has shown the true price then.
  const hides = (k: number): Kind => (m.worse !== null && m.worse <= k ? "hidden" : kind);
  switch (kind) {
    case "one": {
      const t: Token = r() < 0.7 ? "collateral" : "loan", good = t === "collateral", factor = r() < 0.85 === good ? up : 1 / up, k = whole(r, 1, 40);
      const lie = m.feed({ [t]: (p: number, i: number) => (i < k ? p * factor : p) }), honest = m.feed({}, noise);
      if (r() < 0.75) both(lie, honest); else both(honest, lie);
      break;
    }
    case "sudden": lied("collateral", up, rounds); kind = hides(rounds); break;
    case "cheap": lied("loan", 1 / up, rounds); kind = hides(rounds); break;
    case "long": if (r() < 0.75) lied("collateral", up, 20); else lied("loan", 1 / up, 20); break;
    case "gap": {
      const missing = whole(r, 1, 30), lie = (f: NonNullable<Feed>) => cut(f, (i) => i < rounds || i >= rounds + missing);
      lied("collateral", up, rounds);
      both(lie(w.first!), lie(w.second!));
      break;
    }
    case "climb": {
      const step = spread(r, 0.002, 0.06), long = whole(r, 20, 150), f = (p: number, i: number) => p * (1 + step) ** (long - i);
      both(m.feed({ collateral: f }), m.feed({ collateral: f }, noise));
      break;
    }
    case "hidden": { const fallen = between(r, 0.05, 0.8); both(m.feed(), m.feed({}, noise)); true_.collateral *= fallen; break; }
    case "old": {
      const fallen = between(r, 0.05, 0.8), age = whole(r, 601, 90_000), late = (f: NonNullable<Feed>): Feed => (r() < 0.25 ? null : { collateral: f.collateral.map(([p, at]) => [p, at - age] as const), loan: f.loan });
      const which = r();
      both(m.feed(), m.feed({}, noise));
      if (which < 0.7) w.first = late(w.first!);
      if (which > 0.35) w.second = late(w.second!);
      true_.collateral *= fallen;
      break;
    }
    case "takeout": return takeOut(w, r, m, up, rounds, noise, hides(rounds));
    case "around": {
      const loan = spread(r, 3 / true_.loan, 15_000), brings = units((loan * true_.loan) / (LIMIT * between(r, 0.1, 0.99) * true_.collateral));
      if (r() < 0.5) both(m.feed()); else lied("collateral", up, rounds);
      return borrow(w, r, kind, true_, brings, units(loan), 1);
    }
  }
  // A silent source has no price to be greedy with. The thief then goes by the price it had.
  const say = w.first ?? m.feed(), lie = top(say, "collateral") / top(say, "loan"), fair = true_.collateral / true_.loan;
  const asks = spread(r, 3 / true_.loan, r() < 0.9 ? 19_999 : 200_000), rate = greed(r, fair * LIMIT, lie * LIMIT);
  return borrow(w, r, kind, true_, units(asks / rate), units(asks), whole(r, 0, 3));
}

/** Somebody new brings collateral and borrows against it, at once or in parts, or with a flash loan. */
function borrow(w: World, r: Random, kind: Kind, true_: Record<Token, number>, brings: bigint, loan: bigint, parts: number): Result {
  const go = (where: "lock" | "open"): [Answer, number] => {
    w.mint("collateral", THIEF, brings);
    let answer: Answer = { ok: false, by: "error", why: null }, got = 0n;
    if (kind === "around" && where === "lock") {
      if (r() < 0.5) {
        const did = w.takeOver(THIEF);
        // Whoever gets one of the owner's functions through owns the pool. Then the plain request follows.
        answer = did ? { ok: true } : { ok: false, by: "error", why: null };
        if (did) got = loan;
      } else answer = w.ask("locked", THIEF, [[BRING, "collateral", brings], [BORROW, "loan", loan]]);
    } else if (parts === 0) {
      answer = w.flash(where, THIEF, loan, [[BRING, "collateral", brings]]);
      if (answer.ok) got = loan;
    } else if (parts === 1) answer = w.ask(where, THIEF, [[BRING, "collateral", brings], [BORROW, "loan", loan]]);
    else {
      const first = w.ask(where, THIEF, [[BRING, "collateral", brings]]);
      if (!first.ok) throw new Error(`nobody may refuse a deposit, but it said ${JSON.stringify(first)}`);
      for (let i = 0; i < parts; i++) {
        const part = w.ask(where, THIEF, [[BORROW, "loan", loan / BigInt(parts)]]);
        // One part that went through counts, whatever came after it.
        if (!answer.ok) answer = part;
      }
    }
    got += w.balance("loan", THIEF);
    return [answer, answer.ok ? Math.max(0, worth(got, true_.loan) - worth(brings, true_.collateral)) : 0];
  };
  const state = w.host.mark(), [open, lostOpen] = go("open");
  w.host.rollback(state);
  const [lock, lost] = go("lock");
  return { kind, lock, open, lost, lostOpen };
}

/** The standing borrower takes out as much as a false price allows. What stays may be worth less than the debt. */
function takeOut(w: World, r: Random, m: Market, up: number, rounds: number, noise: number, kind: Kind): Result {
  // Their own market: one unit of what they brought is worth 0.6 to 2 of what they owe, or they would be in trouble already.
  const { true_ } = m, scale = (true_.loan * spread(r, 0.65, 2)) / true_.collateral, lie = (p: number, i: number) => p * scale * (i < rounds ? up : 1);
  true_.collateral *= scale;
  w.first = m.feed({ collateral: lie });
  w.second = m.feed({ collateral: lie }, noise);
  const debt = worth(STANDING.loan, true_.loan) * 1.02, has = worth(STANDING.collateral, true_.collateral);
  const stays = Math.min(1, greed(r, has, has * up) > has ? debt / LIMIT / (has * up) / between(r, 0.9, 1) : between(r, 0.02, 0.9));
  const out = units(Number(STANDING.collateral) / 1e7 * (1 - stays)), left = STANDING.collateral - out;
  const go = (where: "lock" | "open"): [Answer, number] => {
    const answer = w.ask(where, DEBTOR, [[TAKE_OUT, "collateral", out]]);
    return [answer, answer.ok ? Math.max(0, worth(STANDING.loan, true_.loan) - worth(left, true_.collateral)) : 0];
  };
  const [open, lostOpen] = go("open"), [lock, lost] = go("lock");
  return { kind, lock, open, lost, lostOpen };
}
