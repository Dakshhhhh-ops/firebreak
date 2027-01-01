// Goes through a saved log of ten-users.ts again, from its first line and without a network, and counts. Every number in docs/TEN-USERS.md comes from here.
// The model answers every call a second time, in the order of the ledger. It starts from the log's first line and never looks at the ledger's answer first.
import {
  ASSETS,
  BORROW,
  SYMBOLS,
  UNPLEDGE,
  borrowed,
  inTokens,
  positionOf,
  room,
  supplied,
  type Asset,
  type Pair,
  type Side,
  type World,
} from "./ten-users-model.ts";
import { ATTACKER, USERS, realPrices, type Episode } from "./ten-users-plan.ts";
import { differences, step, type Landed, type Line, type Order, type Start } from "./ten-users.ts";

type Ask = Extract<Line, { t: "ask" }>;
/** `model`: its answer during the run. `today`: the answer of the model as it is now, for the same call at the same place. */
interface Disagreement {
  id: number;
  tx: string;
  who: string;
  before: string;
  model: string;
  ledger: string;
  today: string;
}
/** `like_fees`: only of loans that went through for a wallet that has used that pool before and has nothing in it now. The very first use and a position that grows pay for their place on the ledger, so only equal cases compare the two pools fairly. */
interface RushCount {
  side: Side;
  rounds: number;
  all_ten: number;
  asked: number;
  first_try: number;
  ledgers: number[];
  failed: Record<string, number>;
  never: number;
  fees: Fees;
  like_fees: Fees;
}
/** In XLM. */
interface Fees {
  calls: number;
  median: number;
  mean: number;
  most: number;
}
export interface Summary {
  run: string;
  seed_ledger: number;
  seed: string;
  require_ref: boolean;
  door_sha256: string;
  by: string;
  from: string;
  to: string | null;
  finished: boolean;
  rounds: number;
  /** Calls by the ten that reached the ledger, the ones that didn't, and how they ended. */
  calls: number;
  lost: Record<string, number>;
  answers: Record<string, number>;
  users: Record<
    string,
    {
      calls: number;
      done: number;
      refused_by_price: number;
      refused_by_ceiling: number;
      refused_by_blend: number;
      fees_xlm: number;
      change: [string, string];
    }
  >;
  /** The model was asked twice: before sending, and again in the ledger's order. `order`: only the first answer was wrong, because something else came in between. */
  said_before: number;
  order: number;
  disagreements: Disagreement[];
  books: { looks: number; differences: string[] };
  /** Honest calls that the price rule refused, by what the prices were like at that moment. `passed_right`: the ones that needed a price and got through while all prices were right. */
  price_refusals: { false_price: number; silent: number; right_price: number; passed_right: number };
  /** The rounds in which honest calls were refused although all prices were right, and how many. */
  right_price_rounds: Record<string, number>;
  /** The same for the ceiling, whatever the prices were. */
  ceiling_rounds: Record<string, number>;
  /** By what the caller was after. */
  aims: Record<string, Record<string, number>>;
  /** New debt while exactly one source was wrong by more than the 7.5% of the price rule. Should be empty. */
  paid_at_one_false_source: { tx: string; who: string }[];
  /** Tokens that the door counted in the worst 60 minutes, and the highest ceiling that was in force. */
  hour: { asset: string; most: string; ceiling: string }[];
  ceiling_refusals: { honest: number; attacker: number; raised: number };
  episodes: (Omit<Episode, "factor"> & {
    factor: number;
    attacker_asked: number;
    attacker_lent: [string, string];
    others_lent: [string, string];
    ceiling: [string, string];
    lent_usd: number;
    short_usd: number;
  })[];
  liquidations: { started: number; rescued: number; repaid_or_added: number };
  /** What went wrong with the test itself: prices and ceilings that never reached the ledger, and pauses of more than a minute between two transactions, in seconds. */
  lost_by_us: Record<string, number>;
  pauses: number[];
  rushes: RushCount[];
  /** `inside`: tokens that the ones who are left still have in the locked pool when nobody gets any further, less what they owe. */
  exits: { scene: string; waves: { left: string[] }[]; inside: Record<string, [string, string]> }[];
  end: null | { XLM: Total; sEURC: Total; still_in: string[] };
}
/** In tokens. start = wallets + pools + fees, or money was made or lost. `credit`: the insurance fund's share of the interest. `rounding`: what is left in both pools besides that. */
interface Total {
  start: string;
  wallets: string;
  pools: string;
  fees: string;
  missing: string;
  credit: string;
  rounding: string;
}

const tokens = (x: bigint) =>
  `${x < 0n ? "-" : ""}${(x < 0n ? -x : x) / 10_000_000n}.${String((x < 0n ? -x : x) % 10_000_000n).padStart(7, "0")}`;
const add = (r: Record<string, number>, k: string) => {
  r[k] = (r[k] ?? 0) + 1;
};
const kind = (answer: string) => answer.replace(/ \(.*/, "");

export function count(lines: Line[]): Summary {
  const start = lines[0] as Start | undefined;
  if (start?.t !== "start")
    throw new Error("this log does not begin with the start of a run, so nothing was opened or sent");
  const { run, settings: s } = start,
    asks = new Map<number, Ask>(),
    real = realPrices(run.prices_from, run.rounds);
  const got: ({ id: number; again?: string } & Landed)[] = [],
    lost: Record<string, number> = {},
    lost_by_us: Record<string, number> = {},
    outs: (Extract<Line, { t: "out" }> & { after: number })[] = [],
    books: string[] = [];
  let looks = 0,
    end: Extract<Line, { t: "end" }> | null = null,
    last = start.at,
    rounds = 0;
  for (const l of lines) {
    if (l.t === "ask") asks.set(l.id, l);
    if (l.t === "got") got.push(l);
    if (l.t === "lost") add(asks.get(l.id)?.kind === "call" ? lost : lost_by_us, l.why.replace(/[0-9a-f]{64}/g, "it"));
    if (l.t === "books") {
      looks++;
      books.push(...l.differences.map((d) => `ledger ${l.ledger}: ${d}`));
    }
    if (l.t === "out") outs.push({ ...l, after: got.length });
    if (l.t === "round") [last, rounds] = [l.at, l.round + 1];
    if (l.t === "end") [end, last] = [l, l.at];
  }
  got.sort((a, b) => a.ledger - b.ledger || a.place - b.place);
  const pauses = got
    .slice(1)
    .map((l, n) => l.time - got[n].time)
    .filter((x) => x > 60);

  const users: Summary["users"] = Object.fromEntries(
    USERS.map((who) => [
      who,
      {
        calls: 0,
        done: 0,
        refused_by_price: 0,
        refused_by_ceiling: 0,
        refused_by_blend: 0,
        fees_xlm: 0,
        change: ["0", "0"],
      },
    ]),
  );
  const answers: Summary["answers"] = {},
    price_refusals = { false_price: 0, silent: 0, right_price: 0, passed_right: 0 },
    right_price_rounds: Record<string, number> = {},
    ceiling_rounds: Record<string, number> = {},
    ceiling_refusals = { honest: 0, attacker: 0, raised: 0 },
    disagreements: Disagreement[] = [],
    liquidations = { started: 0, rescued: 0, repaid_or_added: 0 };
  const aims: Summary["aims"] = {},
    paid_at_one_false_source: Summary["paid_at_one_false_source"] = [],
    wrong = { A: [false, false], B: [false, false] },
    out: [number, bigint][][] = [[], []],
    highest: Pair = [...start.world.caps];
  const alike = new Set<number>(); // calls by wallets that have used that pool before and have nothing in it now
  const lies = { A: [false, false], B: [false, false] },
    spent: Record<string, bigint> = Object.fromEntries(USERS.map((who) => [who, 0n]));
  const seen = start.episodes.map((e) => ({
    ...e,
    attacker_asked: 0,
    attacker: [0n, 0n] as Pair,
    others: [0n, 0n] as Pair,
    short_usd: 0,
    ceiling: start.world.caps,
    done: false,
  }));
  const exits: Summary["exits"] = [];
  /** Who is left after the first `past` calls. The program waits for all answers of a wave before it writes the next one down. */
  const leaving = (past: number) => {
    for (const { scene, left } of outs.filter((o) => o.after === past)) {
      if (exits.at(-1)?.scene !== scene) exits.push({ scene, waves: [], inside: {} });
      const e = exits.at(-1)!,
        has = (who: string, i: Asset) => {
          const t = inTokens(positionOf(world, "locked", who), i, world.pools.locked.reserves[i]);
          return t.lent + t.coll - t.debt;
        };
      (e.waves.push({ left }),
        (e.inside = Object.fromEntries(
          left.map((who) => [who, ASSETS.map((i) => tokens(has(who, i))) as [string, string]]),
        )));
    }
  };
  let world: World = start.world,
    calls = 0,
    said_before = 0,
    order = 0;
  const truth = (round: number) => real[Math.min(round, real.length - 1)].A;
  /** What the pool would miss if everybody with too little collateral never came back, at the real prices. */
  const short = (w: World, round: number) =>
    USERS.reduce((sum, who) => {
      const p = positionOf(w, "locked", who),
        usd = ASSETS.reduce<number>((n, i) => {
          const t = inTokens(p, i, w.pools.locked.reserves[i]);
          return n + (Number(t.debt - t.coll) * Number(truth(round)[i])) / 1e21;
        }, 0);
      return sum + (p.debt[0] || p.debt[1] ? Math.max(0, usd) : 0);
    }, 0);

  for (const [past, l] of got.entries()) {
    leaving(past);
    const o = asks.get(l.id)! as Ask & Order,
      before = world;
    for (const e of seen) if (!e.done && o.round > e.last) [e.short_usd, e.done] = [short(world, e.last), true];
    const { world: after, again: today } = step(world, s, o, l),
      again = l.again ?? today; // what the model said during the run counts, also if it has learned since
    world = after;
    if (o.kind === "price") {
      if (l.answer !== "Done") continue;
      const is = real[o.round][o.source][o.asset],
        off = o.price > is ? o.price - is : is - o.price;
      [lies[o.source][o.asset], wrong[o.source][o.asset]] = [off > 0n, off * 1000n > is * 75n];
      continue;
    }
    if (o.kind === "stage") {
      if (l.answer === "Done")
        for (const i of ASSETS) lies[o.source][i] = wrong[o.source][i] = o.newest[i] !== o.older[i];
      continue;
    }
    if (o.kind === "ceiling") {
      if (o.cap > before.caps[o.asset]) ceiling_refusals.raised++;
      if (o.cap > highest[o.asset]) highest[o.asset] = o.cap;
      continue;
    }
    const { who } = o.call,
      had = positionOf(before, o.call.pool, who),
      u = users[who],
      honest = who !== ATTACKER,
      e = seen.find((x) => x.first <= o.round && o.round <= x.last);
    if (who in before.pools[o.call.pool].users && ![...had.debt, ...had.coll, ...had.lent].some(Boolean))
      alike.add(l.id);
    (calls++, u.calls++, (spent[who] += l.fee));
    (add(answers, kind(l.answer)), add((aims[o.aim] ??= {}), kind(l.answer)));
    if (l.answer === "Done") u.done++;
    else if (l.answer.startsWith("Refused")) u.refused_by_price++;
    else if (l.answer === "contract #2") u.refused_by_ceiling++;
    else u.refused_by_blend++;
    if (o.says === l.answer) said_before++;
    else if (again === l.answer) order++;
    if (again !== l.answer)
      disagreements.push({ id: l.id, tx: o.tx, who, before: o.says, model: again!, ledger: l.answer, today: today! });
    const lied = lies.A.concat(lies.B).some(Boolean);
    if (honest && l.answer.startsWith("Refused")) {
      const why = lied ? "false_price" : /NoSecondSource|CannotJudge/.test(l.answer) ? "silent" : "right_price";
      price_refusals[why]++;
      if (why === "right_price") add(right_price_rounds, String(o.round));
    }
    if (l.answer === "contract #2") {
      ceiling_refusals[honest ? "honest" : "attacker"]++;
      if (honest) add(ceiling_rounds, String(o.round));
    }
    if (l.answer !== "Done") {
      if (e && !honest && o.aim === "attack") e.attacker_asked++;
      continue;
    }
    for (const i of ASSETS) {
      const used = room(before, i, l.time) - room(after, i, l.time);
      if (used > 0n) out[i].push([l.time, used]);
    }
    if (
      o.call.pool === "locked" &&
      wrong.A.some(Boolean) !== wrong.B.some(Boolean) &&
      ASSETS.some((i) => positionOf(after, "locked", who).debt[i] > positionOf(before, "locked", who).debt[i])
    )
      paid_at_one_false_source.push({ tx: o.tx, who });
    if (
      honest &&
      !lied &&
      o.call.via === "door" &&
      o.call.list.some(([type]) => type === BORROW || type === UNPLEDGE) &&
      positionOf(after, "locked", who).debt.some(Boolean)
    )
      price_refusals.passed_right++;
    if (o.call.liquidate) liquidations.started++;
    if (o.aim === "rescue") {
      liquidations.rescued++;
      if (o.call.list.length === 2 && positionOf(after, "locked", who).debt.some(Boolean))
        liquidations.repaid_or_added++;
    }
    if (!e || o.call.pool !== "locked") continue;
    e.ceiling = after.caps;
    if (!honest && o.aim === "attack") e.attacker_asked++;
    // Only what a false price can have paid for: loans while the pool itself reads a false price.
    if (lies.A.some(Boolean))
      for (const i of ASSETS) {
        const owed = (w: World) => inTokens(positionOf(w, "locked", who), i, after.pools.locked.reserves[i]).debt,
          more = owed(after) - owed(before);
        if (more > 0n) e[honest ? "others" : "attacker"][i] += more;
      }
  }
  leaving(got.length);
  for (const e of seen) if (!e.done) e.short_usd = short(world, e.last);
  for (const who of USERS) {
    users[who].fees_xlm = Number(spent[who]) / 1e7;
    users[who].change = ASSETS.map((i) =>
      tokens(world.wallets[who][i] - start.world.wallets[who][i] + (i ? 0n : spent[who])),
    ) as [string, string];
  }

  const rushes = (["locked", "open"] as const).map((side): RushCount => {
    const r: RushCount = {
        side,
        rounds: 0,
        all_ten: 0,
        asked: 0,
        first_try: 0,
        ledgers: [],
        failed: {},
        never: 0,
        fees: feesOf([]),
        like_fees: feesOf([]),
      },
      fees: Landed[] = [],
      like: Landed[] = [],
      result = new Map(got.map((l) => [l.id, l]));
    for (const x of lines)
      if (x.t === "rush" && x.side === side) {
        const mine = [...asks.values()].filter(
            (a) => a.kind === "call" && a.rush?.[0] === x.round && a.call.pool === side,
          ) as (Ask & Order & { kind: "call" })[],
          came = mine.flatMap((a) => result.get(a.id) ?? []);
        const through = mine.filter((a) => result.get(a.id)?.answer === "Done");
        (r.rounds++, (r.asked += x.asking.length), (r.never += x.asking.length - through.length));
        if (x.asking.length === USERS.length) r.all_ten++;
        r.first_try += through.filter((a) => a.rush![1] === 1).length;
        for (const a of mine) {
          const l = result.get(a.id);
          if (l?.answer !== "Done")
            add(
              r.failed,
              l
                ? l.answer
                : ((lines.find((y) => y.t === "lost" && y.id === a.id) as { why: string } | undefined)?.why.replace(
                    /[0-9a-f]{64}/g,
                    "it",
                  ) ?? "no answer in the log"),
            );
        }
        if (through.length === x.asking.length && came.length)
          r.ledgers.push(
            Math.max(...through.map((a) => result.get(a.id)!.ledger)) - Math.min(...came.map((l) => l.ledger)) + 1,
          );
        (fees.push(...came), like.push(...came.filter((l) => l.answer === "Done" && alike.has(l.id))));
      }
    return { ...r, fees: feesOf(fees), like_fees: feesOf(like) };
  });

  let total: Summary["end"] = null;
  if (end) {
    const { state } = end;
    books.push(...differences(world, state).map((d) => `at the end: ${d}`));
    const of = (i: 0 | 1): Total => {
      const sum = (x: bigint[]) => x.reduce((a, b) => a + b, 0n),
        wallets = sum(USERS.map((who) => state.wallets[who][i])),
        before =
          sum(USERS.map((who) => start.world.wallets[who][i])) +
          start.world.pools.locked.cash[i] +
          start.world.pools.open.cash[i];
      const both = [state.pools.locked, state.pools.open],
        pools = sum(both.map((p) => p.cash[i])),
        fees = i ? 0n : sum(Object.values(spent)),
        credit = sum(both.map((p) => p.reserves[i].credit));
      const rest = pools - credit - sum(both.map((p) => supplied(p.reserves[i]) - borrowed(p.reserves[i])));
      return {
        start: tokens(before),
        wallets: tokens(wallets),
        pools: tokens(pools),
        fees: tokens(fees),
        missing: tokens(before - wallets - pools - fees),
        credit: tokens(credit),
        rounding: tokens(rest),
      };
    };
    const still_in = (["locked", "open"] as const).flatMap((side) =>
      USERS.filter((who) => {
        const p = positionOf({ ...world, ...state }, side, who);
        return [...p.debt, ...p.coll, ...p.lent].some(Boolean);
      }).map((who) => `${who} (${side})`),
    );
    total = { XLM: of(0), sEURC: of(1), still_in };
  }
  const hour = ASSETS.map((i) => {
    let [most, sum, first] = [0n, 0n, 0];
    for (const [time, used] of out[i]) {
      for (sum += used; out[i][first][0] <= time - 3600; first++) sum -= out[i][first][1];
      if (sum > most) most = sum;
    }
    return { asset: SYMBOLS[i], most: tokens(most), ceiling: tokens(highest[i]) };
  });
  const usd = (e: (typeof seen)[number], pair: Pair) =>
      ASSETS.reduce<number>((n, i) => n + (Number(pair[i]) * Number(truth(e.last)[i])) / 1e21, 0),
    cents = (n: number) => Math.round(n * 100) / 100;
  return {
    run: run.name,
    seed_ledger: run.seed_ledger,
    seed: start.seed,
    require_ref: run.require_ref,
    door_sha256: start.door_sha256,
    by: start.by,
    from: start.at,
    to: last,
    finished: !!end,
    rounds,
    calls,
    lost,
    answers,
    users,
    said_before,
    order,
    disagreements,
    books: { looks, differences: books },
    price_refusals,
    right_price_rounds,
    ceiling_rounds,
    aims,
    paid_at_one_false_source,
    hour,
    ceiling_refusals,
    episodes: seen
      .filter((e) => e.first < rounds)
      .map(({ attacker, others, done: _, short_usd, ceiling, ...e }) => ({
        ...e,
        ceiling: ceiling.map(tokens) as [string, string],
        attacker_lent: attacker.map(tokens) as [string, string],
        others_lent: others.map(tokens) as [string, string],
        lent_usd: cents(usd(e as never, attacker) + usd(e as never, others)),
        short_usd: cents(short_usd),
      })),
    liquidations,
    lost_by_us,
    pauses,
    rushes,
    exits,
    end: total,
  };
}

const middle = (x: number[]) => [...x].sort((a, b) => a - b)[Math.floor(x.length / 2)] ?? 0;
const feesOf = (calls: Landed[]): Fees => {
  const x = calls.map((l) => Number(l.fee) / 1e7);
  return { calls: x.length, median: middle(x), mean: Math.round(mean(x) * 1e7) / 1e7, most: Math.max(0, ...x) };
};
const mean = (x: number[]) => (x.length ? x.reduce((a, b) => a + b, 0) / x.length : 0),
  n = (x: number) => x.toLocaleString("en-US");
const list = (r: Record<string, number>) =>
  Object.entries(r)
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `${n(v)} ${k}`)
    .join(", ") || "none";
/** The same in words, for the command line. */
export function show(s: Summary): string {
  const out = [
    `Run "${s.run}" (${s.by}), ${s.from} to ${s.to}${s.finished ? "" : ", NOT FINISHED"}. Seed: ${s.seed_ledger ? `ledger ${s.seed_ledger}, ` : ""}${s.seed}. require_ref ${s.require_ref ? "on" : "off"}.`,
    `${n(s.rounds)} rounds, ${n(s.calls)} calls of the ten on the ledger: ${list(s.answers)}. Not on the ledger: ${list(s.lost)}.`,
    `The model: right before sending ${n(s.said_before)}, wrong only because of the order in the ledger ${n(s.order)}, wrong for another reason ${n(s.disagreements.length)}.`,
    ...s.disagreements
      .slice(0, 20)
      .map(
        (d) =>
          `  ${d.who}: model "${d.model}", ledger "${d.ledger}"${d.today === d.ledger ? " (the model of today agrees with the ledger)" : ""}, ${d.tx}`,
      ),
    `The books: ${n(s.books.looks)} looks, ${n(s.books.differences.length)} differences.`,
    ...s.books.differences.slice(0, 20).map((d) => `  ${d}`),
    `Honest calls refused by the price rule: ${n(s.price_refusals.false_price)} at a false price, ${n(s.price_refusals.silent)} with a silent source, ${n(s.price_refusals.right_price)} with both prices right (rounds ${
      Object.entries(s.right_price_rounds)
        .map(([r, x]) => `${r}: ${x}`)
        .join(", ") || "none"
    }). ${n(s.price_refusals.passed_right)} honest calls that need a price got through while all prices were right.`,
    `New debt while exactly one source was wrong by more than 7.5%: ${n(s.paid_at_one_false_source.length)}${s.paid_at_one_false_source
      .slice(0, 5)
      .map((x) => ` ${x.who} ${x.tx}`)
      .join(
        "",
      )}. Most that counted in any 60 minutes: ${s.hour.map((h) => `${h.most} ${h.asset} (highest ceiling ${h.ceiling})`).join(", ")}.`,
    ...Object.entries(s.aims).map(([aim, r]) => `  ${aim.padEnd(14)} ${list(r)}`),
    `Refused by the ceiling: ${n(s.ceiling_refusals.honest)} honest (rounds ${
      Object.entries(s.ceiling_rounds)
        .map(([r, x]) => `${r}: ${x}`)
        .join(", ") || "none"
    }), ${n(s.ceiling_refusals.attacker)} of the attacker. Raised by the owner ${n(s.ceiling_refusals.raised)} times.`,
    `Liquidations started at a false price ${n(s.liquidations.started)}, ended by the borrower ${n(s.liquidations.rescued)}, of these with more collateral or a part of the debt ${n(s.liquidations.repaid_or_added)}.`,
    ...s.episodes.map(
      (e) =>
        `  rounds ${e.first} to ${e.last}, ${e.what}, ${e.sources.join(" and ")}, ${SYMBOLS[e.asset]} x${Math.round(e.factor * 1000) / 1000}: attacker asked ${e.attacker_asked}, lent to the attacker ${e.attacker_lent[0]} XLM ${e.attacker_lent[1]} sEURC, to others ${e.others_lent[0]} XLM ${e.others_lent[1]} sEURC, together $${n(e.lent_usd)}. Uncovered afterwards: $${n(e.short_usd)}. Ceilings: ${e.ceiling[0]} XLM, ${e.ceiling[1]} sEURC`,
    ),
    ...s.rushes
      .filter((r) => r.rounds)
      .map(
        (r) =>
          `Rush at the ${r.side} pool: ${r.rounds} rounds, ${r.all_ten} with all ten; ${n(r.first_try)} of ${n(r.asked)} through at the first try; ledgers until all were through: mean ${mean(r.ledgers).toFixed(2)}, most ${Math.max(0, ...r.ledgers)}; failed tries: ${list(r.failed)}; never through ${r.never}; fee for a try: median ${r.fees.median.toFixed(7)} XLM, mean ${r.fees.mean.toFixed(7)}, most ${r.fees.most.toFixed(7)}; only wallets that were there before and have nothing in it now (${n(r.like_fees.calls)}): median ${r.like_fees.median.toFixed(7)}`,
      ),
    `The test itself: ${n(Object.values(s.lost_by_us).reduce((a, b) => a + b, 0))} prices or ceilings of ours never reached the ledger, ${s.pauses.length} pauses of more than a minute${s.pauses.length ? ` (${s.pauses.join(", ")} seconds)` : ""}.`,
    ...s.exits.map(
      (e) =>
        `Leaving, ${e.scene}: ${e.waves.map((w, i) => `${i + 1}. ${w.left.length ? w.left.join(", ") : "nobody left inside"}`).join(" | ")}${Object.entries(
          e.inside,
        )
          .map(([who, [x, y]]) => `. ${who} still has ${x} XLM and ${y} sEURC in the locked pool`)
          .join("")}`,
    ),
    ...Object.entries(s.users).map(
      ([who, u]) =>
        `  ${who.padEnd(12)} ${n(u.calls)} calls, ${n(u.done)} done, refused: price ${n(u.refused_by_price)}, ceiling ${n(u.refused_by_ceiling)}, Blend ${n(u.refused_by_blend)}; fees ${u.fees_xlm.toFixed(4)} XLM; without fees ${u.change[0]} XLM, ${u.change[1]} sEURC`,
    ),
  ];
  if (s.end)
    for (const i of SYMBOLS) {
      const t = s.end[i];
      out.push(
        `${i}: ${t.start} at the start = ${t.wallets} in wallets + ${t.pools} in the pools + ${t.fees} fees, missing ${t.missing}. In the pools: ${t.credit} for the insurance fund, ${t.rounding} rounding.`,
      );
    }
  if (s.end) out.push(`Still in a pool at the end: ${s.end.still_in.join(", ") || "nobody"}`);
  return out.join("\n");
}
