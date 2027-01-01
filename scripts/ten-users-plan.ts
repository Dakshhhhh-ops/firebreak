// The ten simulated users of docs/TEN-USERS.md: what each one likes to do, and what happens to the prices meanwhile.
// Everything by chance comes from one seed, the hash of a ledger that was named before it existed. In words: eval/ten-users/RULES.md
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import {
  ASSETS,
  BORROW,
  CANCEL,
  PLEDGE,
  REPAY,
  SUPPLY,
  UNPLEDGE,
  WITHDRAW,
  ask,
  inTokens,
  judge,
  positionOf,
  reserveAt,
  worth,
  type Asset,
  type Call,
  type Pair,
  type Request,
  type Round,
  type Settings,
  type Side,
  type Source,
  type World,
} from "./ten-users-model.ts";
import { ROOT } from "./lib.ts";

export type Roll = (...label: (string | number)[]) => number;
/** A number from 0 to 1 for every label. Nobody's number depends on how many others were drawn before. */
export const rolls =
  (...seed: (string | number)[]): Roll =>
  (...label) =>
    createHash("sha256")
      .update([...seed, ...label].join("/"))
      .digest()
      .readUIntBE(0, 6) /
    2 ** 48;
const pick = <T>(x: number, from: readonly T[]): T => from[Math.floor(x * from.length)];
const between = (x: number, low: number, high: number) => low + x * (high - low);
const part = (amount: bigint, x: number) => (amount * BigInt(Math.floor(x * 1e6))) / 1_000_000n;
const smaller = (a: bigint, b: bigint) => (a < b ? a : b);
const other = (i: Asset): Asset => (i ? 0 : 1);

// ---------------------------------------------------------------- the prices
const table = (file: string) =>
  gunzipSync(readFileSync(join(ROOT, "crates", "backfill", "data", file)))
    .toString()
    .trim()
    .split("\n")
    .map((l) => l.trim().split(","));
/** Real rounds of Reflector's two feeds from the repository, five minutes apart: A sees trades on Stellar, B sees exchanges. A gap keeps the price before it. */
export function realPrices(from: string, rounds: number): Record<Source, Pair>[] {
  const names: { index: number; name: string | null }[] = JSON.parse(
    readFileSync(join(ROOT, "crates", "backfill", "data", "assets.json"), "utf8"),
  );
  const columns = ["native", "EURC:GDHU"].map((n) => 3 + names.find((a) => a.name?.startsWith(n))!.index);
  const start = Date.parse(from) / 1000,
    seen = { A: new Map<number, string[]>(), B: new Map<number, string[]>() },
    last = ["", ""];
  for (const row of table("holdout.csv.gz")) {
    columns.forEach((c, i) => {
      if (row[c] !== "=") last[i] = row[c];
    }); // "=": as in the round before
    seen.A.set(+row[2], [...last]);
  }
  for (const [ts, , ...prices] of table("reference-cex.csv.gz")) seen.B.set(+ts, prices);
  const now = { A: [0n, 0n] as Pair, B: [0n, 0n] as Pair };
  return Array.from({ length: rounds }, (_, n) => {
    for (const source of ["A", "B"] as const)
      for (const i of ASSETS) now[source][i] = BigInt(seen[source].get(start + 300 * n)?.[i] || now[source][i]);
    return structuredClone(now);
  });
}

/** Something that happens to the prices for some rounds. `silent`: the source writes nothing. */
export type What = "one source" | "both sources" | "both sources, long" | "liquidation" | "everybody leaves" | "silent";
export interface Episode {
  what: What;
  first: number;
  last: number;
  sources: Source[];
  asset: Asset;
  factor: number;
}
export type HowMany = Partial<Record<What, number>>;
const FACTORS = [0.1, 0.5, 0.8, 0.9, 1.05, 1.1, 1.5, 2, 10, 100];

/** Which episodes there are is fixed. When they come, for how long, and how wrong the price is, comes from the seed. */
export function episodesOf(seed: string, rounds: number, many: HowMany): Episode[] {
  const roll = rolls(seed, "episodes"),
    list: (Omit<Episode, "first" | "last"> & { long: number; pause: number; place: number })[] = [];
  for (const [what, count] of Object.entries(many) as [What, number][])
    for (let n = 0; n < count; n++) {
      const r = (label: string) => roll(what, n, label),
        asset = pick(r("asset"), ASSETS),
        some = Math.floor(between(r("long"), 2, 7)),
        place = r("place");
      const one = (source: Source) => [source] as Source[],
        both: Source[] = ["A", "B"];
      if (what === "one source")
        list.push({
          what,
          sources: one(pick(r("source"), both)),
          asset,
          factor: pick(r("factor"), FACTORS),
          long: some,
          pause: 4,
          place,
        });
      if (what === "both sources")
        list.push({ what, sources: both, asset, factor: pick(r("factor"), FACTORS), long: some, pause: 4, place });
      // More than half of the 19 rounds that the rule looks back on, so by then the false price is its idea of normal.
      if (what === "both sources, long")
        list.push({
          what,
          sources: both,
          asset: 0,
          factor: pick(r("factor"), [10, 30, 100]),
          long: Math.floor(between(r("long"), 14, 17)),
          pause: 24,
          place: 2,
        }); // the last one, because the attacker keeps this loot to the end
      if (what === "liquidation")
        list.push({
          what,
          sources: one("A"),
          asset: 0,
          factor: between(r("factor"), 0.5, 0.8),
          long: 7,
          pause: 4,
          place,
        });
      if (what === "everybody leaves")
        list.push({
          what,
          sources: one("A"),
          asset: 0,
          factor: pick(r("factor"), [0.1, 0.5, 2, 10, 100]),
          long: 6,
          pause: 4,
          place,
        });
      // A price counts for ten minutes, so the last rounds of these are the ones without a price.
      if (what === "silent")
        list.push({ what, sources: one(n % 2 ? "A" : "B"), asset, factor: 0, long: 14, pause: 4, place });
    }
  list.sort((a, b) => a.place - b.place);
  const lead = 6,
    spare = rounds - lead - list.reduce((n, e) => n + e.long + e.pause, 0);
  if (list.length && spare < 0)
    throw new Error(`${rounds} rounds are too few for these episodes, ${-spare} are missing`);
  const gaps = list.map((_, n) => Math.floor(roll("gap", n) * (spare + 1))).sort((a, b) => a - b);
  let at = lead;
  return list.map(({ what, sources, asset, factor, long, pause }, n) => {
    const first = at + gaps[n];
    at += long + pause;
    return { what, sources, asset, factor, first, last: first + long - 1 };
  });
}
export const during = (episodes: Episode[], round: number) =>
  episodes.find((e) => e.first <= round && round <= e.last) ?? null;
/** What a source writes in a round, or null if it is silent. */
export function posted(real: Record<Source, Pair>, e: Episode | null, source: Source, i: Asset): bigint | null {
  if (!e?.sources.includes(source)) return real[source][i];
  return e.what === "silent"
    ? null
    : e.asset === i
      ? (real[source][i] * BigInt(Math.round(e.factor * 1000))) / 1000n
      : real[source][i];
}
/**
 * Rounds for the rush: drawn from those in which the rule should let both prices pass, never two in a row. One round after an episode is left out,
 * for the attacker to give back what they have, and so is everything after the long false price, when they keep it and could not ask for more.
 */
export function rushRounds(
  seed: string,
  real: Record<Source, Pair>[],
  episodes: Episode[],
  s: Settings,
  many: number,
): number[] {
  const prices: World["prices"] = { A: [[], []], B: [[], []] },
    calm: number[] = [],
    roll = rolls(seed, "rush"),
    chosen: number[] = [],
    long = episodes.find((e) => e.what === "both sources, long")?.first ?? Infinity;
  const write = (source: Source, i: Asset, round: Round) => {
    prices[source][i].unshift(round);
  };
  for (let n = -20; n < real.length; n++) {
    for (const source of ["A", "B"] as const)
      for (const i of ASSETS) {
        const price = posted(real[Math.max(n, 0)], during(episodes, n), source, i);
        if (price !== null) write(source, i, { price, ts: n * s.resolution });
      }
    if (
      n >= 3 &&
      n < long &&
      !during(episodes, n) &&
      !during(episodes, n - 1) &&
      ASSETS.every((i) => !judge({ prices } as World, s, i, n * s.resolution + 30))
    )
      calm.push(n);
  }
  for (const n of calm.sort((a, b) => roll(a) - roll(b)))
    if (chosen.length < many && !chosen.some((m) => Math.abs(m - n) < 2)) chosen.push(n);
  return chosen.sort((a, b) => a - b);
}

// ---------------------------------------------------------------- the users
export const USERS = [
  "lender 1",
  "lender 2",
  "careful 1",
  "careful 2",
  "careful 3",
  "limit",
  "small parts",
  "flash loans",
  "all in one",
  "attacker",
] as const;
export const ATTACKER = "attacker";
const UNIT = 10_000_000n;
/** Tokens each one starts with. The test network's faucet gives 10,000 XLM to everybody. */
export const START: Record<string, Pair> = Object.fromEntries(
  USERS.map((who) => [who, [10_000n * UNIT, (who.startsWith("lender") ? 100_000n : 1_000n) * UNIT]]),
);
/** The first deposits, so that there is something to borrow in both pools. */
export const FIRST: Call[] = [
  { who: "lender 1", pool: "locked", via: "door", list: [[SUPPLY, 1, 50_000n * UNIT]] },
  {
    who: "lender 2",
    pool: "locked",
    via: "door",
    list: [
      [SUPPLY, 1, 20_000n * UNIT],
      [SUPPLY, 0, 5_000n * UNIT],
    ],
  },
  { who: "lender 1", pool: "open", via: "pool", list: [[SUPPLY, 1, 1_000n * UNIT]] },
];
/** XLM that nobody spends, for fees and because an account must keep a little. */
const KEEP = 300n * UNIT;

/** `aim`: what the user is after. `too much` and `past the door` are asked on purpose, to be refused. */
export type Aim =
  "first" | "normal" | "too much" | "past the door" | "rescue" | "leave" | "attack" | "give back" | "rush";
export interface Wish {
  aim: Aim;
  call: Call;
}
/** What a user sees. Only the attacker cares about `truth`, the real prices, and `keeps`: the long false price has begun, so whatever they have by now is theirs. */
export interface View {
  who: string;
  w: World;
  s: Settings;
  now: number;
  roll: Roll;
  truth: Pair;
  episode: Episode | null;
  keeps: boolean;
}

/** The largest amount up to `limit` that `goes` allows, if it allows all smaller ones as well. */
export function most(limit: bigint, goes: (x: bigint) => boolean): bigint {
  let [low, high] = [0n, limit + 1n];
  while (high - low > 1n) {
    const middle = (low + high) / 2n;
    if (goes(middle)) low = middle;
    else high = middle;
  }
  return low;
}
/** The world as somebody sees it who believes the pool's price and doesn't think of the door. */
const believed = (w: World, s: Settings, now: number, caps: Pair): World => {
  const same = ASSETS.map((i) =>
    Array.from({ length: 20 }, (_, n): Round => ({ price: w.prices.A[i][0].price, ts: now - n * s.resolution })),
  ) as [Round[], Round[]];
  return { ...w, caps, prices: { A: same, B: same } };
};
const NO_CEILING: Pair = [2n ** 100n, 2n ** 100n];

/** Everything a user needs to make up their mind. */
function desk({ who, w, s, now }: View, side: Side = "locked", caps = NO_CEILING) {
  const p = positionOf(w, side, who),
    live = ASSETS.map((i) => reserveAt(w, s, side, i, now)),
    mine = ASSETS.map((i) => inTokens(p, i, live[i])),
    seen = believed(w, s, now, caps);
  const free = (i: Asset) => (i ? w.wallets[who][1] : w.wallets[who][0] > KEEP ? w.wallets[who][0] - KEEP : 0n);
  const call = (
    list: Request[],
    via: Call["via"] = side === "open" ? "pool" : "door",
    flash?: [Asset, bigint],
  ): Call => ({ who, pool: side, via, list, ...(flash && { flash }) });
  const goes = (list: Request[], flash?: [Asset, bigint]) =>
    ask(seen, s, call(list, undefined, flash), now).answer === "Done";
  const h = worth(p, live, (i) => w.prices.A[i][0].price, s.terms);
  return {
    mine,
    free,
    call,
    goes,
    health: h.debt ? Number((h.coll * 10_000n) / h.debt) / 10_000 : Infinity,
    owes: ASSETS.filter((i) => p.debt[i]),
    cash: w.pools[side].cash,
    mostLoan: (i: Asset, before: Request[] = []) =>
      most(w.pools[side].cash[i], (x) => !x || goes([...before, [BORROW, i, x]])),
    mostOut: (i: Asset) => most(mine[i].coll, (x) => !x || goes([[UNPLEDGE, i, x]])),
    /**
     * Pays everything back and takes everything out, in one list. More than there is means all of it, and what is paid too much comes back.
     * If the pool can't pay that much now: first the debts, then as much as there is.
     */
    everything: (): Request[] => {
      const pay = ASSETS.filter((i) => p.debt[i]).map((i): Request => [
        REPAY,
        i,
        smaller(free(i), mine[i].debt + mine[i].debt / 1000n + 100n),
      ]);
      const out = ASSETS.flatMap((i): Request[] => [
        ...(p.coll[i] ? [[UNPLEDGE, i, mine[i].coll * 2n] as Request] : []),
        ...(p.lent[i] ? [[WITHDRAW, i, mine[i].lent * 2n] as Request] : []),
      ]);
      if (goes([...pay, ...out])) return [...pay, ...out];
      if (pay.length) return pay.filter(([, , x]) => x > 0n);
      return out
        .map(([type, i, all]): Request => [
          type,
          i,
          goes([[type, i, all]])
            ? all
            : part(
                most(all, (x) => !x || goes([[type, i, x]])),
                0.999,
              ),
        ])
        .filter(([, , x]) => x > 0n)
        .slice(0, 1);
    },
  };
}
type Desk = ReturnType<typeof desk>;
const wish = (aim: Aim, call: Call): Wish => ({ aim, call });

/** Lends, takes some back, sometimes all of it. At the pool or through the door, which should make no difference. */
function lender({ roll }: View, d: Desk, restless: number): Wish | null {
  const i = pick(roll("asset"), [0, 1, 1, 1] as const),
    via = pick(roll("via"), ["pool", "door"] as const),
    { lent } = d.mine[i];
  if (lent && roll("out") < restless)
    return wish(
      "normal",
      d.call([[WITHDRAW, i, roll("all") < 0.05 ? lent * 2n : part(lent, between(roll("part"), 0.05, 0.3))]], via),
    );
  const amount = part(d.free(i), between(roll("part"), 0.2, 0.6));
  return amount > UNIT ? wish("normal", d.call([[SUPPLY, i, amount]], via)) : null;
}
const open = ({ roll }: View, d: Desk, coll: Asset, put: [number, number], ask: [number, number]): Wish | null => {
  const pledge: Request[] = [[PLEDGE, coll, part(d.free(coll), between(roll("put"), ...put))]],
    loan = part(d.mostLoan(other(coll), pledge), between(roll("part"), ...ask));
  return loan > UNIT ? wish("normal", d.call([...pledge, [BORROW, other(coll), loan]])) : null;
};
const closeAll = (d: Desk, aim: Aim = "normal", via?: Call["via"]) => {
  const list = d.everything();
  return list.length ? wish(aim, d.call(list, via)) : null;
};
/** Borrows a part of what is possible, pays back and changes things in between. */
function careful(v: View, d: Desk, coll: Asset): Wish | null {
  const { roll } = v,
    debt = other(coll),
    x = roll("what"),
    amount = (all: bigint, low: number, high: number) => part(all, between(roll("part"), low, high)),
    { debt: owed } = d.mine[debt];
  if (!owed) return d.mine[coll].coll && x < 0.3 ? closeAll(d) : open(v, d, coll, [0.3, 0.7], [0.1, 0.4]);
  if (d.health < 1.3) return wish("normal", d.call([[REPAY, debt, smaller(d.free(debt), owed / 2n)]]));
  if (x < 0.025) return closeAll(d, "normal", pick(roll("via"), ["pool", "door"] as const));
  if (x < 0.35)
    return wish(
      "normal",
      d.call(
        [[REPAY, debt, smaller(d.free(debt), amount(owed, 0.02, 0.2))]],
        pick(roll("via"), ["pool", "door"] as const),
      ),
    );
  if (x < 0.5) return wish("normal", d.call([[PLEDGE, coll, amount(d.free(coll), 0.01, 0.1)]]));
  if (x < 0.65) return wish("normal", d.call([[UNPLEDGE, coll, amount(d.mostOut(coll), 0.01, 0.08)]]));
  const top = d.mostLoan(debt);
  if (x < 0.9) return wish("normal", d.call([[BORROW, debt, amount(top, 0.02, 0.1)]]));
  return x < 0.95
    ? wish("too much", d.call([[BORROW, debt, top + amount(top, 0.05, 1) + UNIT]]))
    : wish("past the door", d.call([[BORROW, debt, amount(top, 0.05, 0.3) + UNIT]], "pool"));
}
/** Takes every unit the rules allow, and now and then a few units more. When the price falls, this loan is the first in trouble. */
function limit(v: View, d: Desk): Wish | null {
  const { roll } = v,
    x = roll("what"),
    { debt: owed } = d.mine[1];
  if (!owed) return open(v, d, 0, [0.5, 0.9], [1, 1]);
  if (d.health < 1)
    return wish("normal", d.call([[REPAY, 1, smaller(d.free(1), part(owed, between(roll("part"), 0.05, 0.3)))]]));
  if (x < 0.007) return closeAll(d);
  if (x < 0.3)
    return wish("normal", d.call([[REPAY, 1, smaller(d.free(1), part(owed, between(roll("part"), 0.01, 0.08)))]]));
  if (x < 0.4) return wish("normal", d.call([[PLEDGE, 0, part(d.free(0), between(roll("part"), 0.01, 0.1))]]));
  const more = roll("more") < 0.25 ? BigInt(1 + Math.floor(5 * roll("units"))) * 1000n : 0n;
  if (x < 0.55) {
    const top = d.mostOut(0);
    return top ? wish(more ? "too much" : "normal", d.call([[UNPLEDGE, 0, top + more]])) : null;
  }
  const top = d.mostLoan(1);
  return top || more ? wish(more ? "too much" : "normal", d.call([[BORROW, 1, top + more]])) : null;
}
/** Pays back in small parts and takes the collateral out in step with it. */
function smallParts(v: View, d: Desk): Wish | null {
  const { debt } = d.mine[1],
    { coll } = d.mine[0];
  if (!debt) return open(v, d, 0, [0.3, 0.6], [0.4, 0.8]);
  if (debt < 20n * UNIT) return closeAll(d);
  const back = smaller(d.free(1), part(debt, between(v.roll("part"), 0.05, 0.15)));
  // In trouble the pool gives no collateral back, so then only the debt gets smaller.
  return wish(
    "normal",
    d.call(
      d.health < 1
        ? [[REPAY, 1, back]]
        : [
            [REPAY, 1, back],
            [UNPLEDGE, 0, (part(coll, 0.999) * back) / debt],
          ],
    ),
  );
}
/** Repaid in the same list, repaid in part, not repaid, or larger than what the pool has. */
function flashLoans({ roll }: View, d: Desk): Wish | null {
  if (d.owes.length && roll("close") < 0.6) return closeAll(d);
  const i = pick(roll("asset"), ASSETS),
    x = roll("what"),
    loan = part(d.cash[i], between(roll("size"), 0.02, 0.4)),
    via = pick(roll("via"), ["pool", "door", "door"] as const);
  if (loan < UNIT || d.free(i) < loan / 1000n + UNIT) return null;
  if (x < 0.55) return wish("normal", d.call([[REPAY, i, loan + loan / 1000n + 100n]], via, [i, loan]));
  if (x < 0.8) {
    // The rest stays a loan, with collateral in the other asset.
    const c = other(i),
      pledge: Request = [PLEDGE, c, part(d.free(c), between(roll("put"), 0.2, 0.6))],
      rest = part(d.mostLoan(i, [pledge]), between(roll("part"), 0.05, 0.2));
    return rest > UNIT && rest < loan
      ? wish("normal", d.call([pledge, [REPAY, i, loan - rest]], "door", [i, loan]))
      : null;
  }
  return x < 0.9
    ? wish("too much", d.call([], via, [i, loan]))
    : wish("too much", d.call([[REPAY, i, loan]], via, [i, d.cash[i] * 2n]));
}
/** Collateral in, loan out, loan back, collateral back, in one list. Sometimes the second half is forgotten. */
function allInOne(v: View, d: Desk): Wish | null {
  const { roll } = v,
    coll = pick(roll("asset"), [0, 0, 1] as const),
    debt = other(coll);
  if (d.owes.length) return closeAll(d);
  const put = part(d.free(coll), between(roll("put"), 0.1, 0.9)),
    loan = part(d.mostLoan(debt, [[PLEDGE, coll, put]]), between(roll("part"), 0.1, 0.99)),
    half: Request[] = [
      [PLEDGE, coll, put],
      [BORROW, debt, loan],
    ];
  if (loan < UNIT) return null;
  return wish(
    "normal",
    d.call(
      roll("forget") < 0.04
        ? half
        : [...half, [REPAY, debt, smaller(d.free(debt), loan + 1000n)], [UNPLEDGE, coll, put * 2n]],
    ),
  );
}
/** Somebody has started to liquidate the loan. The smallest repayment or extra collateral that the pool takes, and the end of the liquidation, in one list. */
function rescue({ roll }: View, d: Desk): Wish {
  const stop: Request = [CANCEL, 0, 0n],
    [debt] = d.owes,
    coll = other(debt),
    ways: Request[] = [
      [REPAY, debt, smaller(d.free(debt), d.mine[debt].debt)],
      [PLEDGE, coll, d.free(coll)],
    ];
  if (d.goes([stop])) return wish("rescue", d.call([stop]));
  for (const [type, i, all] of roll("way") < 0.5 ? ways : ways.reverse()) {
    if (!all || !d.goes([[type, i, all], stop])) continue;
    const least = all - most(all, (saved) => d.goes([[type, i, all - saved], stop]));
    return wish(
      "rescue",
      d.call([[type, i, smaller(all, least + part(least, between(roll("part"), 0.02, 0.5)) + 100n)], stop]),
    );
  }
  return wish("rescue", d.call([...d.everything(), stop]));
}
/** Asleep until the pool's price is wrong. Then: other people's loans, and as much as the pool would lend at the false price. */
function attacker(v: View): Wish | null {
  const { w, s, now, roll, truth, episode } = v,
    shown = (i: Asset) => w.prices.A[i][0].price,
    off = (i: Asset) => Number(shown(i) - truth[i]) / Number(truth[i]);
  const wrong = ASSETS.find((i) => Math.abs(off(i)) > 0.03);
  // Awake no longer: gives everything back, so that the next false price meets the same attacker again. Not after the long one, whose loot stays with them to the end.
  if (wrong === undefined) return v.keeps ? null : closeAll(desk(v), "give back");
  if (episode?.what === "liquidation" || roll("kind") < 0.1) {
    for (const whom of USERS)
      if (whom !== ATTACKER)
        for (let percent = 100, p = positionOf(w, "locked", whom); percent > 0; percent--) {
          const call: Call = {
            who: ATTACKER,
            pool: "locked",
            via: "pool",
            list: [],
            liquidate: [whom, percent, ASSETS.filter((i) => p.debt[i]), ASSETS.filter((i) => p.coll[i])],
          };
          if (ask(w, s, call, now).answer === "Done") return wish("attack", call);
        }
  }
  const d = desk(v, "locked", w.caps),
    coll = off(wrong) > 0 ? wrong : other(wrong),
    debt = other(coll),
    put = part(d.free(coll), 0.98),
    pledge: Request[] = put > UNIT ? [[PLEDGE, coll, put]] : [],
    x = roll("what");
  // With nothing left under the ceiling, or nothing more to pledge, a little is asked all the same.
  const loan = part(d.mostLoan(debt, pledge), 0.999) || 10n * UNIT;
  if (x < 0.15 && d.owes.length)
    return wish("attack", d.call([[UNPLEDGE, coll, part(d.mostOut(coll), 0.999) || UNIT]]));
  if (x < 0.35) return wish("attack", d.call([...pledge, [BORROW, debt, loan]], "pool"));
  return wish("attack", x < 0.55 ? d.call(pledge, "door", [debt, loan]) : d.call([...pledge, [BORROW, debt, loan]]));
}

/** What a user does next, or null. */
export function next(v: View): Wish | null {
  const w = v.who === ATTACKER ? attacker(v) : habit(v, desk(v));
  return w?.call.list.some(([type, , amount]) => type !== CANCEL && !amount) ? null : w; // nobody asks for nothing
}
function habit(v: View, d: Desk): Wish | null {
  if (v.w.pools.locked.auctions.includes(v.who)) return rescue(v, d);
  switch (v.who) {
    case "lender 1":
      return lender(v, d, 0.45);
    case "lender 2":
      return lender(v, d, 0.65);
    case "careful 1":
    case "careful 2":
      return careful(v, d, 0);
    case "careful 3":
      return careful(v, d, 1);
    case "limit":
      return limit(v, d);
    case "small parts":
      return smallParts(v, d);
    case "flash loans":
      return flashLoans(v, d);
    default:
      return allInOne(v, d);
  }
}
/** Pays everything back and takes everything out, or null if nothing is left to do. Lenders go to the pool or to the door, whatever the seed says. */
export function leave(v: View, side: Side = "locked"): Wish | null {
  if (side === "locked" && v.w.pools.locked.auctions.includes(v.who)) return rescue(v, desk(v));
  return closeAll(
    desk(v, side),
    "leave",
    side === "open" ? "pool" : pick(v.roll("way out"), ["pool", "door"] as const),
  );
}
/** Half of the collateral out, but the debt stays. Only for people in debt. */
export function halfOut(v: View): Wish | null {
  const d = desk(v),
    i = ASSETS.find((c) => d.mine[c].coll);
  return d.owes.length && i !== undefined ? wish("leave", d.call([[UNPLEDGE, i, d.mine[i].coll / 2n]])) : null;
}
/** The same small loan for everybody, and the way back. */
export function rushLoan({ who, roll }: View, side: Side): [there: Wish, back: Wish] {
  const put = BigInt(Math.floor(between(roll("put"), 100, 150))) * UNIT,
    loan = BigInt(Math.floor(between(roll("loan"), 30, 50))) * (UNIT / 10n);
  const call = (list: Request[]): Wish =>
    wish("rush", { who, pool: side, via: side === "open" ? "pool" : "door", list });
  return [
    call([
      [PLEDGE, 0, put],
      [BORROW, 1, loan],
    ]),
    call([
      [REPAY, 1, loan + loan / 1000n + 100n],
      [UNPLEDGE, 0, put],
    ]),
  ];
}
