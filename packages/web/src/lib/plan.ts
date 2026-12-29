// The quick test of a planned pool: recorded real prices of one token, played through five ways to read a price, with simulated lies in between.
// decide() is the lock's own rule. The other checks are ports of contracts/fixtures/guarded-feed, crates/backfill/src/blend.rs and the lock's worst-price rule. src/lib/plan.test.ts compares them with the Rust results.
import { recommendedRefDev } from "../../../sdk/src/policy";
import { decide, type DecideCfg, type Round } from "./decide";

/** `price[i]` is what the feed said in its round `i`, in USDC with 14 decimals. All tokens share the rounds. */
export interface Series {
  ts: number[];
  closed: number[];
  price: (bigint | null)[];
}
export type Kind = "one" | "jump" | "three" | "lock" | "lock2";
/** Factors in percent. `limit`: the largest jump (jump), the widest gap (three) or the distance from the median (lock), in percent. */
export interface Setup {
  kind: Kind;
  c_factor: number;
  limit: number;
}
/** What a dollar of debt counts, in percent. */
export const L_FACTOR = 95;
export const LIMITS: Record<Kind, number> = { one: 0, jump: 10, three: 6.9, lock: 7.5, lock2: 7.5 };
/** Seconds after which a feed hides a price, as in the settings file. */
export const MAX_AGE: Partial<Record<Kind, number>> = { jump: 900, three: 600 };
export const MIN_HISTORY = 18;

const ROUND = 300,
  WINDOW = 20,
  REACH = 255,
  DAY = 86_400;
/** The first round that has a full past. */
export const LEAD = REACH + 1;
/** A false price is the real one times this. The last is the one of the thorough test, and about that of February 2026. */
export const LIES = [1.05, 1.1, 1.2, 1.5, 2, 10, 100];
/** Rounds that a lie may last here. */
export const LONGEST = 24;
/** The slow climb: this much more each round, for at most a day. */
export const CLIMB = 0.5;
const CLIMB_ROUNDS = 288;

type Range = [low: bigint, high: bigint];
/** What a pool with this setup reckons one token with, or null if it gets no price. `a`: the rounds of the source that the pool reads, newest first. `b`, `c`: the newest of two others. */
export function priceOf(
  { kind, limit }: Setup,
  base: DecideCfg,
  now: number,
  a: Round[],
  b?: Round,
  c?: Round,
): Range | null {
  const [newest, before] = a;
  if (!newest) return null;
  const one = (p: bigint): Range => [p, p];
  switch (kind) {
    // Blend itself takes no price that is older than a day.
    case "one":
      return newest.ts + DAY < now ? null : one(newest.price);
    case "jump": {
      if (!before || newest.ts + MAX_AGE.jump! < now) return null;
      const gap = newest.price > before.price ? newest.price - before.price : before.price - newest.price;
      return gap > (before.price * BigInt(limit)) / 100n ? null : one(newest.price);
    }
    // The price of the first source that a later one agrees with.
    case "three": {
      const fresh = [newest, b, c].filter((r): r is Round => !!r && r.ts + MAX_AGE.three! >= now),
        max = BigInt(Math.round(limit * 100));
      const first = fresh.find((p, i) =>
        fresh
          .slice(i + 1)
          .some((q) => ((p.price > q.price ? p.price - q.price : q.price - p.price) * 10_000n) / q.price <= max),
      );
      return first ? one(first.price) : null;
    }
    default: {
      const band = Math.round(limit * 100),
        refs = (kind === "lock" ? [b] : [b, c])
          .filter((r): r is Round => !!r)
          .map((r) => ({ ...r, max_age: base.max_age }));
      const v = decide(now, a, refs, {
        ...base,
        max_dev_bps: band,
        ref_max_dev_bps: recommendedRefDev(band),
        min_history: MIN_HISTORY,
        require_ref: false,
      });
      if (v.reason !== "Ok" || !v.refs_used) return null;
      return a.reduce<Range>(
        ([low, high], { price: p }) => [p < low ? p : low, p > high ? p : high],
        one(newest.price),
      );
    }
  }
}

/** What the feed hands out after round `end`, newest first: the prices of its last 20 rounds and one older one, as the deployed code does. `lie` gives the false price of a round, or undefined where the source tells the truth. */
function seen({ ts, price }: Series, end: number, lie?: (i: number) => bigint | undefined): Round[] {
  const out: Round[] = [];
  for (let i = end; i >= 0; i--) {
    const age = (ts[end] - ts[i]) / ROUND,
      p = lie?.(i) ?? price[i];
    if (age > REACH) break;
    if (p !== null) out.push({ price: p, ts: ts[i] });
    if (p !== null && age >= WINDOW) break;
  }
  return out;
}
/** The newest real price at round `i`. */
function truth({ price }: Series, i: number): bigint {
  while (i > 0 && price[i] === null) i--;
  return price[i] ?? 0n;
}

/** Whether somebody honest gets a loan of `size` percent of what Blend allows at the real prices. The other sources say the same as the first. Without `debt` the loan is in USDC, in which the feed counts. */
export function lends(
  s: Setup,
  base: DecideCfg,
  coll: Series,
  debt: Series | null,
  i: number,
  sizes: number[],
): boolean[] {
  const now = coll.closed[i],
    rounds = [coll, debt].map((x) => x && seen(x, i));
  const [c, d] = rounds.map((r) => (r ? priceOf(s, base, now, r, r[0], r[0]) : ([1n, 1n] as Range)));
  if (!c || !d) return sizes.map(() => false);
  const real = [truth(coll, i), debt ? truth(debt, i) : 1n];
  // Blend wants 1.00001 of cover after a loan, its largest loan leaves that much room.
  return sizes.map((size) => c[0] * real[1] * 100n * 100_001n >= real[0] * d[1] * BigInt(size) * 100_000n);
}

/** Dollars lent for $100 of collateral at its real worth, asked for right after round `end`. Zero if refused. `liars`: how many of the three sources say `lie`. */
export function lent(
  s: Setup,
  base: DecideCfg,
  coll: Series,
  end: number,
  liars: number,
  lie: (i: number) => bigint | undefined,
): number {
  const a = seen(coll, end, lie),
    real = truth(coll, end),
    honest = { price: real, ts: coll.ts[end] };
  const got = a.length
    ? priceOf(s, base, coll.closed[end], a, liars > 1 ? a[0] : honest, liars > 2 ? a[0] : honest)
    : null;
  return got ? (Number((got[0] * 1_000_000n) / real) * s.c_factor * L_FACTOR) / 1e8 : 0;
}
const times = (p: bigint, factor: number) => (p * BigInt(Math.round(factor * 1e4))) / 10_000n;

/** The shortest lie that lends more than the collateral is worth, begun at round `from`. */
export function shortest(
  s: Setup,
  base: DecideCfg,
  coll: Series,
  from: number,
  liars: number,
  factor: number,
): { rounds: number; per100: number } | null {
  for (let rounds = 1; rounds <= LONGEST; rounds++) {
    const per100 = lent(s, base, coll, from + rounds - 1, liars, (i) =>
      i >= from ? times(truth(coll, i), factor) : undefined,
    );
    if (per100 > 100) return { rounds, per100 };
  }
  return null;
}
/** Rounds after which a climb of every source lends more than the collateral is worth. */
export function climb(s: Setup, base: DecideCfg, coll: Series, from: number): number | null {
  const step = 1 + CLIMB / 100;
  const lie = (i: number) =>
    i < from ? undefined : (truth(coll, i) * BigInt(Math.round(step ** (i - from + 1) * 1e9))) / 1_000_000_000n;
  for (let n = 1; n <= CLIMB_ROUNDS; n++) if (lent(s, base, coll, from + n - 1, 3, lie) > 100) return n;
  return null;
}

/** One size of lie at all moments: the middle one of the shortest lies that paid, and at how many moments one did. */
export interface Lied {
  factor: number;
  paid: number;
  rounds: number;
  per100: number;
  least: number;
}
export interface Answer {
  kind: Kind;
  /** One lying source, the one that the pool reads, and all of them. Only sizes of lie that paid at half of the moments or more. */
  one: Lied[];
  all: Lied[];
  /** Rounds of the slow climb, null if it never paid. */
  climb: number | null;
  /** `refused`: for each of USES. */
  honest: { moments: number; from: number; to: number; refused: number[] };
  lie_moments: number;
  lies: number;
}
/** How much of what Blend allows an honest person borrows, in percent. */
export const USES = [80, 95, 99, 100];
/** Every moment for honest people, every 100th for the lies, every 2,000th for the slow climb. */
export const EVERY = 100,
  EVERY_CLIMB = 2_000;
const middle = (xs: number[]) => xs.sort((a, b) => a - b)[xs.length >> 1];

export function play(s: Setup, base: DecideCfg, coll: Series, debt: Series | null): Answer {
  const n = coll.ts.length,
    honest = { moments: 0, from: coll.closed[LEAD], to: coll.closed[n - 1], refused: USES.map(() => 0) };
  for (let i = LEAD; i < n; i++) {
    honest.moments++;
    lends(s, base, coll, debt, i, USES).forEach((ok, k) => (honest.refused[k] += Number(!ok)));
  }
  const at = (every: number, room: number) =>
    Array.from({ length: Math.ceil((n - room - LEAD) / every) }, (_, k) => LEAD + k * every);
  const moments = at(EVERY, LONGEST);
  // And the largest lies that still fit inside the setup's own limits: the lock has a second one, against its other source.
  const own = [
    s.limit,
    ...(s.kind.startsWith("lock") ? [recommendedRefDev(Math.round(s.limit * 100)) / 100] : []),
  ].filter(Boolean);
  const sizes = [...LIES, ...own.map((l) => 1 + (l * 0.99) / 100)].sort((a, b) => a - b);
  const lied = (liars: number) =>
    sizes.flatMap((factor): Lied[] => {
      const got = moments.flatMap((i) => shortest(s, base, coll, i, liars, factor) ?? []);
      return got.length * 2 < moments.length
        ? []
        : [
            {
              factor,
              paid: got.length,
              rounds: middle(got.map((g) => g.rounds)),
              per100: middle(got.map((g) => g.per100)),
              least: Math.min(...got.map((g) => g.rounds)),
            },
          ];
    });
  const slow = at(EVERY_CLIMB, CLIMB_ROUNDS).map((i) => climb(s, base, coll, i) ?? Infinity),
    rounds = middle(slow);
  return {
    kind: s.kind,
    one: lied(1),
    all: lied(3),
    climb: Number.isFinite(rounds) ? rounds : null,
    honest,
    lie_moments: moments.length,
    lies: moments.length * sizes.length * 2,
  };
}
