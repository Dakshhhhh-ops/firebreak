// Tests 1 to 3 again on a part of the moments, in about a minute, offline and with nothing to install (Node 22.18 or newer):
//   node eval/big-tests/try.ts          every 1,000th five-minute mark, compared with what the Rust program found there
//   node eval/big-tests/try.ts 100      more of them, slower
//   node eval/big-tests/try.ts pauses   how long the policy that refuses every jump stays shut, at every moment: results/pauses.json
// A second program: it shares no code with crates/backfill/src/bin/big_tests.rs. The price rule here is the one of our website.
// Feeds hand out prices as Reflector's deployed code does, and the lock asks for 18 earlier ones. See RULES.md, the note of 12:40 UTC.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { gunzipSync } from "node:zlib";
import { decide, type DecideCfg, type Round } from "../../packages/web/src/lib/decide.ts";
import type { Run } from "./results.ts";

const here = (f: string) => new URL(f, import.meta.url), json = (f: string) => JSON.parse(readFileSync(here(f), "utf8"));
const every = Number(process.argv[2] ?? 1000), file = `results/run-every-${every}-deployed-18.json`, saved = here(file);
const cfg: DecideCfg = { ...json("../thresholds.json").policy, min_history: 18 }, DATA = "../../crates/backfill/data/";
const FACTORS = [11n, 12n, 15n, 20n, 100n, 1000n], SIZES = [50n, 80n, 90n, 95n, 99n, 100n];

interface Slot { ledger: string; ts: number; closed: number }
/** One asset on one feed. The rounds are shared by all assets of a feed, `price[i]` is what it said in round `i`. */
interface Column { rounds: Slot[]; price: (bigint | undefined)[] }
const lines = (f: string) => gunzipSync(readFileSync(here(DATA + f))).toString().trim().split("\n").map((l) => l.split(","));

/** Reflector's feed of Stellar's exchange: "=" is the price before, nothing is no price. */
const dexRounds: Slot[] = [], dex: Column[] = Array.from({ length: 52 }, () => ({ rounds: dexRounds, price: [] }));
for (const file of ["calibration.csv.gz", "holdout.csv.gz"]) {
  const last: (bigint | undefined)[] = [];
  for (const [ledger, lag, ts, ...cells] of lines(file)) {
    dexRounds.push({ ledger, ts: Number(ts), closed: Number(ts) + Number(lag) });
    for (let a = 0; a < 52; a++) {
      const cell = cells[a] ?? "", price = cell === "" ? undefined : cell === "=" ? last[a] : BigInt(cell);
      if (price !== undefined) last[a] = price;
      dex[a].price.push(price);
    }
  }
}
const feed = (file: string, column: number, [t, lag] = [2, 1]): Column => {
  const all = lines(file);
  return { rounds: all.map((c) => ({ ledger: "", ts: Number(c[t]), closed: Number(c[t]) + Number(c[lag]) })), price: all.map((c) => BigInt(c[column])) };
};
const joined = (a: Column, b: Column): Column => {
  const from = b.rounds.findIndex((s) => s.ts > a.rounds.at(-1)!.ts);
  return { rounds: a.rounds.concat(b.rounds.slice(from)), price: a.price.concat(b.price.slice(from)) };
};
const early = "fixed-external-early.csv.gz", issuer = "etherfuse-issuer-feed.csv.gz";
const codes: (string | null)[] = json(DATA + "assets.json").map((a: { name: string | null }) => a.name && a.name.split(":")[0]);
const others: [Column, number | undefined][] = [
  [joined(feed(early, 3), feed("reference-cex.csv.gz", 2, [0, 1])), 7],
  [joined(feed(early, 5), feed("reference-cex.csv.gz", 3, [0, 1])), 9],
  [joined(feed(early, 4), feed("etherfuse-reflector-external.csv.gz", 4)), undefined],
  ...["USTRY", "CETES", "TESOURO"].map((code, i): [Column, number] => [feed(issuer, 3 + i), codes.indexOf(code)]),
];
const fit = new Set(json("../results.json").assets.filter((a: { suitability: string }) => a.suitability === "fit").map((a: { index: number }) => a.index));
interface Series { group: number; reflector: boolean; asset?: number; column: Column; other?: Column }
const series: Series[] = [
  ...dex.map((column, asset) => ({ group: fit.has(asset) ? 0 : 1, reflector: true, asset, column, other: others.find((o) => o[1] === asset)?.[0] })),
  ...others.map(([column, asset], i) => ({ group: 2, reflector: i < 3, column, other: asset === undefined ? undefined : dex[asset] })),
].filter((s) => s.column.price.some((p) => p !== undefined));

if (process.argv[2] === "pauses") {
  // A pause begins with the first price refused as a jump and ends with the next one that passes. While the asset has too few
  // prices, no policy can judge, so pauses with such a gap inside are counted apart. One still open at the end counts as unfinished.
  const whole: number[] = [], with_gap: number[] = [];
  let refused = 0, unfinished = 0;
  for (const { column: { rounds: slots, price } } of series) {
    let from = 0, gap = false;
    const row: Round[] = []; // newest first, the last 20 prices
    for (const [i, s] of slots.entries()) {
      if (price[i] === undefined) continue;
      row.unshift({ price: price[i]!, ts: s.ts });
      row.length = Math.min(row.length, 20);
      const { reason } = decide(s.closed, row, [], cfg);
      if (reason === "Deviation") { refused++; from ||= s.ts; }
      else if (reason !== "Ok") gap ||= from > 0;
      else if (from) { (gap ? with_gap : whole).push((s.ts - from) / 60); from = 0; gap = false; }
    }
    unfinished += Number(from > 0);
  }
  const say = (minutes: number[]) => { minutes.sort((a, b) => a - b); return { pauses: minutes.length, median_minutes: minutes[Math.floor(minutes.length / 2)], one_in_ten_longer_than_minutes: minutes[Math.floor(minutes.length * 0.9)], longest_minutes: minutes.at(-1) }; };
  const out = {
    what: "How long our price check stays shut after a jump of more than 7.5%, if a policy refuses every jump. From the first refused price to the next one that passes. Real prices, on a copy of the rule, not on the contract.",
    command: "node eval/big-tests/try.ts pauses", least_earlier_prices: 18, prices_refused: refused, judged_all_the_time: say(whole), with_a_gap_that_no_policy_can_judge: say(with_gap), all: say([...whole, ...with_gap]), unfinished,
  };
  writeFileSync(here("results/pauses.json"), `${JSON.stringify(out, null, 1)}\n`);
  console.log(out);
  process.exit();
}

const BAD = new Set(["13 61340315", "13 61340367", "11 61341193", "9 61342162", "1 62636193"]);
const prices = [0, 1, 2].map(() => ({ prices: 0, differ_from_the_one_before: 0, pass: 0, refused: 0, cannot_judge: 0, refused_and_bad: 0, refused_with_another_feed_there: 0, and_it_agreed_with_the_price: 0 }));
const lies = new Map<string, number[]>(), loans = new Map<string, number[]>(), pay = [0, 0, 0, 0];
/** Lies that began less than 95 minutes before, by lock: [lies, paid, paid without a true price], [moments, moments without one], the largest gain with one. */
const quick = pay.map(() => ({ lies: [0, 0, 0], moments: [0, 0], gains: [] as number[] }));
let lieMoments = 0, loanMoments = 0;
const add = (m: Map<string, number[]>, key: string, what: boolean[]) => { const c = m.get(key) ?? what.map(() => 0); what.forEach((w, i) => (c[i] += Number(w))); m.set(key, c); };

/** The two policies: every jump is refused, or the second source, which says the same as the feed, decides. */
function passes(now: number, rounds: Round[]): [boolean, boolean] {
  const said = decide(now, rounds, [{ ...rounds[0], max_age: cfg.max_age }], { ...cfg, require_ref: false }).reason;
  return [said === "Ok", said === "Ok" || said === "Deviation"];
}
const least = (rounds: Round[]) => rounds.reduce((a, r) => (r.price < a ? r.price : a), rounds[0].price), most = (rounds: Round[]) => rounds.reduce((a, r) => (r.price > a ? r.price : a), rounds[0].price);

for (const { group, reflector, asset, column: { rounds: slots, price }, other } of series) {
  /** The newest real price at round `i`. */
  const truth = (i: number): bigint => { while (price[i] === undefined) i--; return price[i]!; };
  /** What the feed hands out, newest first, with a false price in the newest `k` rounds: the last 20 periods, and Reflector then one older price. */
  const seen = (end: number, k: number, lie: (real: bigint) => bigint): Round[] => {
    const out: Round[] = [];
    for (let i = end; i >= 0; i--) {
      const age = (slots[end].ts - slots[i].ts) / 300;
      if (age > (reflector ? 255 : 19)) break;
      const p = i > end - k ? lie(truth(i)) : price[i];
      if (p !== undefined) out.push({ price: p, ts: slots[i].ts });
      if (p !== undefined && age > 19) break;
    }
    return out;
  };
  for (const [i, s] of slots.entries()) {
    const own = price[i];
    if (own === undefined || (s.ts / 300) % every) continue;
    // Test 1: the price and the 19 before it, however old. The rule itself leaves out the old ones.
    const row: Round[] = [];
    for (let j = i; j >= 0 && row.length < 20; j--) if (price[j] !== undefined) row.push({ price: price[j]!, ts: slots[j].ts });
    const p = prices[group], v = decide(s.closed, row, [], cfg);
    p.prices++;
    p.differ_from_the_one_before += Number(row[1]?.price !== own);
    if (v.reason === "Ok") p.pass++;
    else if (v.reason !== "Deviation") p.cannot_judge++;
    else {
      p.refused++;
      p.refused_and_bad += Number(BAD.has(`${asset} ${s.ledger}`));
      const at = other ? other.rounds.findLastIndex((o, j) => o.closed <= s.closed && other.price[j] !== undefined) : -1;
      if (at >= 0 && other!.rounds[at].ts + 600 >= s.closed) {
        p.refused_with_another_feed_there++;
        const there = other!.price[at]!, d = own > there ? own - there : there - own;
        p.and_it_agreed_with_the_price += Number((d * 10_000n) / there <= 690n);
      }
    }
    // Test 3
    if (i < 20) continue;
    loanMoments++;
    const now = seen(i, 0, (x) => x), checks = passes(s.closed, now), low = least(now), high = most(now);
    for (const size of SIZES) for (const [got, fair] of [[own, high], [low, own]]) for (let lock = 0; lock < 4; lock++) {
      const passed = checks[lock % 2], covered = got * 100n * 100_001n >= fair * size * 100_000n;
      add(loans, `${group} ${lock} ${size}`, [true, !passed, passed && lock > 1 && !covered]);
    }
    // Test 2
    if (i + 25 > slots.length) continue;
    lieMoments++;
    const short = pay.map(() => false), fast = pay.map(() => [false, false]), gain = pay.map(() => 0);
    for (const f of FACTORS) for (const up of [false, true]) for (let k = 1; k <= 25; k++) {
      const end = i + k - 1, rounds = seen(end, k, (x) => (up ? (x * f) / 10n : (x * 10n) / f)), checks = passes(slots[end].closed, rounds), real = truth(end), worst = up ? least(rounds) : most(rounds);
      for (let lock = 0; lock < 4; lock++) {
        const used = lock < 2 ? rounds[0].price : worst, [got, fair] = up ? [used, real] : [real, used], passed = checks[lock % 2], paid = passed && got * 9025n > fair * 10_000n;
        add(lies, `${lock} ${k < 20 ? "1 to 19" : k === 20 ? "20" : "21 to 25"} rounds`, [true, !passed, passed && got * 10_000n > fair * 10_001n, paid]);
        if (paid && k < 20) short[lock] = true;
        if (slots[end].ts - s.ts >= 5700) continue;
        const silent = paid && rounds.at(-1)!.ts >= s.ts;
        [true, paid, silent].forEach((x, n) => (quick[lock].lies[n] += Number(x)));
        fast[lock][0] ||= paid;
        fast[lock][1] ||= silent;
        if (paid && !silent) gain[lock] = Math.max(gain[lock], Number(got) / Number(fair));
      }
    }
    short.forEach((x, lock) => (pay[lock] += Number(x)));
    quick.forEach((q, lock) => {
      fast[lock].forEach((x, n) => (q.moments[n] += Number(x)));
      if (gain[lock]) q.gains.push(gain[lock]);
    });
  }
}

const LOCKS = ["present, refuses every jump", "present, second source decides", "worst-price, refuses every jump", "worst-price, second source decides"];
console.log(`${prices.reduce((n, p) => n + p.prices, 0)} real prices, ${prices.reduce((n, p) => n + p.refused, 0)} refused. ${lieMoments * 300} simulated lies at ${lieMoments} moments, ${loanMoments * 12} simulated honest loans at ${loanMoments} moments.`);
console.log(Object.fromEntries(LOCKS.map((l, i) => [`${l}: moments at which a lie of under 20 rounds pays`, pay[i]])));
if (!existsSync(saved)) console.log(`No saved result for every ${every}th mark, so nothing to compare with.`);
else {
  const want: Run = json(file), group = want.prices.map((g) => g.group);
  const same = {
    prices: isDeepStrictEqual(want.prices.map((g) => Object.fromEntries(Object.entries(g).filter(([k]) => k !== "group"))), prices),
    lies: want.lie_moments === lieMoments && want.lies.every((r) => isDeepStrictEqual(r.slice(2), lies.get(`${LOCKS.indexOf(r[0])} ${r[1]}`))),
    quick: want.began_less_than_95_minutes_before.every((r) => {
      const { lies, moments, gains } = quick[LOCKS.indexOf(r[0])], at = (share: number) => (gains[Math.floor(gains.length * share)] ?? gains.at(-1))?.toFixed(2) ?? null;
      gains.sort((a, b) => a - b);
      return isDeepStrictEqual(r.slice(1), [...lies, ...moments, gains.length, at(0.5), at(0.99), at(1)]);
    }),
    moments: LOCKS.every((l, i) => want.moments_at_which_a_lie_of_under_20_rounds_pays[l] === pay[i]),
    loans: want.loan_moments === loanMoments && want.loans.every((r) => isDeepStrictEqual(r.slice(3), loans.get(`${group.indexOf(r[0])} ${LOCKS.indexOf(r[1])} ${r[2]}`))),
  };
  console.log(Object.values(same).every(Boolean) ? "Every count is the same as in the Rust program." : `NOT the same as the Rust program: ${JSON.stringify(same)}`);
  if (!Object.values(same).every(Boolean)) process.exit(1);
}
