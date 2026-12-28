// Tests 1 to 3 again on a part of the moments, in about a minute, offline and with nothing to install (Node 22.18 or newer):
//   node eval/big-tests/try.ts          every 500th five-minute mark, compared with what the Rust program found there
//   node eval/big-tests/try.ts 100      more of them, slower
// A second program: it shares no code with crates/backfill/src/bin/big_tests.rs. The price rule here is the one of our website.
import { existsSync, readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { gunzipSync } from "node:zlib";
import { decide, type DecideCfg, type Round } from "../../packages/web/src/lib/decide.ts";

const here = (f: string) => new URL(f, import.meta.url), json = (f: string) => JSON.parse(readFileSync(here(f), "utf8"));
const every = Number(process.argv[2] ?? 500), saved = here(`results/copy-every-${every}.json`);
const cfg: DecideCfg = json("../thresholds.json").policy, DATA = "../../crates/backfill/data/";
const FACTORS = [11n, 12n, 15n, 20n, 100n, 1000n], SIZES = [50n, 80n, 90n, 95n, 99n, 100n];

interface Slot { ledger: string; ts: number; closed: number; price?: bigint }
const lines = (f: string) => gunzipSync(readFileSync(here(DATA + f))).toString().trim().split("\n").map((l) => l.split(","));

/** Reflector's feed of Stellar's exchange: "=" is the price before, nothing is no price. */
const dex: Slot[][] = Array.from({ length: 52 }, () => []);
for (const file of ["calibration.csv.gz", "holdout.csv.gz"]) {
  const last: (bigint | undefined)[] = [];
  for (const [ledger, lag, ts, ...cells] of lines(file)) for (let a = 0; a < 52; a++) {
    const cell = cells[a] ?? "", price = cell === "" ? undefined : cell === "=" ? last[a] : BigInt(cell);
    if (price !== undefined) last[a] = price;
    dex[a].push({ ledger, ts: Number(ts), closed: Number(ts) + Number(lag), price });
  }
}
const feed = (file: string, column: number, [t, lag] = [2, 1]): Slot[] => lines(file).map((c) => ({ ledger: "", ts: Number(c[t]), closed: Number(c[t]) + Number(c[lag]), price: BigInt(c[column]) }));
const joined = (a: Slot[], b: Slot[]) => [...a, ...b.filter((s) => s.ts > a.at(-1)!.ts)];
const early = "fixed-external-early.csv.gz", issuer = "etherfuse-issuer-feed.csv.gz";
const codes: (string | null)[] = json(DATA + "assets.json").map((a: any) => a.name && a.name.split(":")[0]);
const others: [Slot[], number | undefined][] = [
  [joined(feed(early, 3), feed("reference-cex.csv.gz", 2, [0, 1])), 7],
  [joined(feed(early, 5), feed("reference-cex.csv.gz", 3, [0, 1])), 9],
  [joined(feed(early, 4), feed("etherfuse-reflector-external.csv.gz", 4)), undefined],
  ...["USTRY", "CETES", "TESOURO"].map((code, i): [Slot[], number] => [feed(issuer, 3 + i), codes.indexOf(code)]),
];
const fit = new Set(json("../results.json").assets.filter((a: any) => a.suitability === "fit").map((a: any) => a.index));
interface Series { group: number; asset?: number; slots: Slot[]; other: Slot[] }
const priced = (s: Slot[]) => s.filter((x) => x.price !== undefined);
const series: Series[] = [
  ...dex.map((slots, asset) => ({ group: fit.has(asset) ? 0 : 1, asset, slots, other: priced(others.find((o) => o[1] === asset)?.[0] ?? []) })),
  ...others.map(([slots, asset]) => ({ group: 2, slots, other: asset === undefined ? [] : priced(dex[asset]) })),
].filter((s) => priced(s.slots).length);

const BAD = new Set(["13 61340315", "13 61340367", "11 61341193", "9 61342162", "1 62636193"]);
const prices = [0, 1, 2].map(() => ({ prices: 0, differ_from_the_one_before: 0, pass: 0, refused: 0, cannot_judge: 0, refused_and_bad: 0, refused_with_another_feed_there: 0, and_it_agreed_with_the_price: 0 }));
const lies = new Map<string, number[]>(), loans = new Map<string, number[]>(), pay = [0, 0, 0, 0];
let lieMoments = 0, loanMoments = 0;
const add = (m: Map<string, number[]>, key: string, what: boolean[]) => { const c = m.get(key) ?? what.map(() => 0); what.forEach((w, i) => (c[i] += Number(w))); m.set(key, c); };

/** The two policies: every jump is refused, or the second source, which says the same as the feed, decides. */
function passes(now: number, rounds: Round[]): [boolean, boolean] {
  const second = [{ ...rounds[0], max_age: cfg.max_age }];
  return [false, true].map((require_ref) => decide(now, rounds, second, { ...cfg, require_ref }).reason === "Ok") as [boolean, boolean];
}
const least = (rounds: Round[]) => rounds.reduce((a, r) => (r.price < a ? r.price : a), rounds[0].price), most = (rounds: Round[]) => rounds.reduce((a, r) => (r.price > a ? r.price : a), rounds[0].price);

for (const { group, asset, slots, other, } of series) {
  const truth: (bigint | undefined)[] = [];
  slots.forEach((s, i) => truth.push(s.price ?? truth[i - 1]));
  /** The last 20 periods, newest first, with a false price in the newest `k` rounds. */
  const seen = (end: number, k: number, lie: (true_: bigint) => bigint): Round[] =>
    slots.slice(Math.max(0, end - 19), end + 1).map((s, j, all) => ({ ts: s.ts, price: j >= all.length - k ? lie(truth[end - all.length + 1 + j]!) : s.price }))
      .filter((r): r is Round => r.price !== undefined && r.ts >= slots[end].ts - 5700).reverse();
  let before: Slot[] = [];
  for (const [i, s] of slots.entries()) {
    if (s.price === undefined) continue;
    const older = before;
    before = [s, ...before.slice(0, 18)];
    if ((s.ts / 300) % every) continue;
    // Test 1
    const p = prices[group], v = decide(s.closed, before.concat(older.slice(18, 19)).map((x) => ({ price: x.price!, ts: x.ts })), [], cfg);
    p.prices++;
    p.differ_from_the_one_before += Number(older[0]?.price !== s.price);
    if (v.reason === "Ok") p.pass++;
    else if (v.reason !== "Deviation") p.cannot_judge++;
    else {
      p.refused++;
      p.refused_and_bad += Number(BAD.has(`${asset} ${s.ledger}`));
      const there = other.findLast((o) => o.closed <= s.closed);
      if (there && there.ts + 600 >= s.closed) {
        p.refused_with_another_feed_there++;
        const d = s.price > there.price! ? s.price - there.price! : there.price! - s.price;
        p.and_it_agreed_with_the_price += Number((d * 10_000n) / there.price! <= 690n);
      }
    }
    // Test 3
    if (i < 20) continue;
    loanMoments++;
    const now = seen(i, 0, (x) => x), checks = passes(s.closed, now), low = least(now), high = most(now);
    for (const size of SIZES) for (const [got, fair] of [[s.price, high], [low, s.price]]) for (let lock = 0; lock < 4; lock++) {
      const passed = checks[lock % 2], covered = got * 100n * 100_001n >= fair * size * 100_000n;
      add(loans, `${group} ${lock} ${size}`, [true, !passed, passed && lock > 1 && !covered]);
    }
    // Test 2
    if (i + 25 > slots.length) continue;
    lieMoments++;
    const short = [false, false, false, false];
    for (const f of FACTORS) for (const up of [false, true]) for (let k = 1; k <= 25; k++) {
      const end = i + k - 1, rounds = seen(end, k, (x) => (up ? (x * f) / 10n : (x * 10n) / f)), checks = passes(slots[end].closed, rounds), real = truth[end]!, worst = up ? least(rounds) : most(rounds);
      for (let lock = 0; lock < 4; lock++) {
        const used = lock < 2 ? rounds[0].price : worst, [got, fair] = up ? [used, real] : [real, used], passed = checks[lock % 2], paid = passed && got * 9025n > fair * 10_000n;
        add(lies, `${lock} ${k} ${Number(f) / 10} ${up ? "collateral" : "debt"}`, [true, !passed, passed && got * 10_000n > fair * 10_001n, paid]);
        if (paid && k < 20) short[lock] = true;
      }
    }
    short.forEach((x, lock) => (pay[lock] += Number(x)));
  }
}

const LOCKS = ["present, refuses every jump", "present, second source decides", "worst-price, refuses every jump", "worst-price, second source decides"];
console.log(`${prices.reduce((n, p) => n + p.prices, 0)} real prices, ${prices.reduce((n, p) => n + p.refused, 0)} refused. ${lieMoments * 300} simulated lies at ${lieMoments} moments, ${loanMoments * 12} simulated honest loans at ${loanMoments} moments.`);
console.log(Object.fromEntries(LOCKS.map((l, i) => [`${l}: moments at which a lie of under 20 rounds pays`, pay[i]])));
if (!existsSync(saved)) console.log(`No saved result for every ${every}th mark, so nothing to compare with.`);
else {
  const want = json(`results/copy-every-${every}.json`), group = want.prices.map((g: any) => g.group);
  const same = {
    prices: isDeepStrictEqual(want.prices.map(({ group: _, ...rest }: any) => rest), prices),
    lies: want.lie_moments === lieMoments && want.lies.every((r: any[]) => isDeepStrictEqual(r.slice(4), lies.get(`${LOCKS.indexOf(r[0])} ${r[1]} ${r[2]} ${r[3]}`))),
    moments: LOCKS.every((l, i) => want.moments_at_which_a_lie_of_under_20_rounds_pays[l] === pay[i]),
    loans: want.loan_moments === loanMoments && want.loans.every((r: any[]) => isDeepStrictEqual(r.slice(3), loans.get(`${group.indexOf(r[0])} ${LOCKS.indexOf(r[1])} ${r[2]}`))),
  };
  console.log(Object.values(same).every(Boolean) ? "Every count is the same as in the Rust program." : `NOT the same as the Rust program: ${JSON.stringify(same)}`);
  if (!Object.values(same).every(Boolean)) process.exit(1);
}
