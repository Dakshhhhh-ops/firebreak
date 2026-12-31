// What the worst-price rule costs honest people, and what it stops. The plan is RULES.md. Offline, nothing to install:
//   node eval/worst-price/worst-price.ts   writes results.json and cases.json
import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { cases, loansOf } from "../attacks-elsewhere/count.ts";
import { pricesOf } from "../attacks-elsewhere/quiet.ts";
import { asks, ceiling, judge, loadFeed, POOLS, rounds, together, type Request } from "../real-loans/recompute.ts";
import { decide, type DecideCfg, type Round } from "../../packages/web/src/lib/decide.ts";

const text = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8"), json = (f: string) => JSON.parse(text(f)), lines = (f: string) => text(f).trim().split("\n").map((l) => JSON.parse(l));
/** Rounds in a window, the newest one included. A round is five minutes. */
export const WINDOWS: Record<string, number> = { "15": 4, "30": 7, "60": 13, "95": 20 };
/** So many of the 19 earlier rounds must be there, or the lock can't judge and refuses. The first runs, on 28 December, counted with 9. */
export const MIN_HISTORY = 18;
const RATE = 10n ** 12n, FACTOR = 10n ** 7n, up = (a: bigint, b: bigint) => (a + b - 1n) / b;
const min = (xs: bigint[]) => xs.reduce((a, b) => (b < a ? b : a)), max = (xs: bigint[]) => xs.reduce((a, b) => (b > a ? b : a));
const round = (x: number, n = 3) => Number(x.toFixed(n));
export const quantile = (xs: number[], q: number) => { const s = [...xs].sort((a, b) => a - b); return s[Math.max(0, Math.ceil(q * s.length) - 1)]; };

// ---- The rule ----
type Shares = Record<string, string>;
export interface Position { debts: Shares; collateral: Shares }
export interface Asset { b_rate: bigint; d_rate: bigint; c_factor: bigint; l_factor: bigint; low: bigint; high: bigint }
/** Both sides of the rule's line, every rounding against the borrower. `first_form` doesn't net what somebody lends and owes in the same asset (RULES.md, the dated note). */
export function sides(p: Position, of: (asset: string) => Asset, first_form = false): { covers: bigint; owes: bigint } {
  let covers = 0n, owes = 0n;
  for (const a of new Set([...Object.keys(p.collateral), ...Object.keys(p.debts)])) {
    const x = of(a), plus = (((BigInt(p.collateral[a] ?? 0) * x.b_rate) / RATE) * x.c_factor) / FACTOR, minus = up(up(BigInt(p.debts[a] ?? 0) * x.d_rate, RATE) * FACTOR, x.l_factor), both = first_form ? 0n : min([plus, minus]);
    covers += (plus - both) * x.low;
    owes += (minus - both) * x.high;
  }
  return { covers, owes };
}
const holds = (p: Position, of: (asset: string) => Asset, first_form = false) => { const { covers, owes } = sides(p, of, first_form); return covers >= owes; };
/** The largest number up to `top` that passes, by halving. */
const largest = (top: number, passes: (x: number) => boolean) => { let lo = 0, hi = top; if (passes(top)) return top; for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (passes(mid)) lo = mid; else hi = mid; } return lo; };
const times = (s: Shares, k: number): Shares => Object.fromEntries(Object.entries(s).map(([a, n]) => [a, String((BigInt(n) * BigInt(Math.round(k * 1e12))) / RATE)]));
/** What the engine reads: `n` rounds with the newest, none older than `n` times five minutes. Newest first. */
export const windowOf = <T extends { ts: number }>(newestFirst: T[], n: number) => newestFirst.slice(0, n).filter((r) => r.ts >= newestFirst[0].ts - 300 * n);
/** `counted` in contracts/firebreak-door: a debt that grew, or collateral that left faster than the debt was paid back. */
export function counts(before: Position, after: Position): "loan" | "withdrawal" | null {
  const of = (s: Shares, a: string) => BigInt(s[a] ?? 0), debts = Object.keys(after.debts);
  if (debts.some((a) => of(after.debts, a) > of(before.debts, a))) return "loan";
  const owed = max(debts.map((a) => up(of(after.debts, a) * RATE, of(before.debts, a))));
  return Object.keys(before.collateral).some((a) => up(of(before.collateral, a) * owed, RATE) > of(after.collateral, a)) ? "withdrawal" : null;
}

// ---- The pools ----
const FILES: Record<string, string> = { "Fixed v2.1": "fixed-v2.1", "BLNT Fixed": "blnt-fixed" };
/** Reads one number after its name in a ledger entry's bytes: kind 3 is a 32-bit number, 5 a 64-bit one, 10 a 128-bit one. */
function field(b: Buffer, name: string): bigint {
  const at = b.indexOf(name) + Math.ceil(name.length / 4) * 4, kind = b.readUInt32BE(at);
  if (kind === 3) return BigInt(b.readUInt32BE(at + 4));
  if (kind === 5) return b.readBigUInt64BE(at + 4);
  if (kind === 10) return (b.readBigInt64BE(at + 4) << 64n) + b.readBigUInt64BE(at + 12);
  throw new Error(`${name}: kind ${kind}`);
}
interface Rates { at: number; b_rate: bigint; d_rate: bigint }
/** Entries above 2,000 bytes are code. Factors and deposits from the copies of 28 December, and every rate that a loan's own transaction wrote. The factors were last changed long before the first loan. */
function pools() {
  const factors: Record<string, { c_factor: bigint; l_factor: bigint }> = {}, rates: Record<string, Rates[]> = {}, deposits: Record<string, number> = {}, written: Record<string, Rates> = {};
  for (const [pool, file] of Object.entries(FILES)) {
    const reserves = Object.values(POOLS).find((p) => p.name === pool)!.reserves, copy = json(`../rehearsal/${file}.json`).entries.map((e: { xdr: string }) => Buffer.from(e.xdr, "base64")).filter((b: Buffer) => b.length < 2000), of = (kind: string): Buffer[] => copy.filter((b: Buffer) => b.includes(kind));
    const index = new Map<string, number>(), key = (b: Buffer) => b.subarray(b.indexOf("Res"), b.indexOf("Res") + 60).toString("latin1").replace(/^Res(Config|Data)\0*/, "").slice(0, 44);
    for (const b of of("ResConfig")) if (b.includes("c_factor")) { const i = Number(field(b, "index")); index.set(key(b), i); factors[`${pool} ${reserves[i]}`] = { c_factor: field(b, "c_factor"), l_factor: field(b, "l_factor") }; }
    for (const b of of("ResData")) if (b.includes("d_rate")) { const k = `${pool} ${reserves[index.get(key(b))!]}`, b_rate = field(b, "b_rate"); deposits[k] = Number((field(b, "b_supply") * b_rate) / RATE); rates[k] = [{ at: Number(field(b, "last_time")), b_rate, d_rate: field(b, "d_rate") }]; }
  }
  for (const l of lines("../rehearsal/loans.jsonl")) for (const side of ["before", "after"]) for (const [asset, r] of Object.entries<{ last_time: number; b_rate: string; d_rate: string }>(l[side].reserves)) {
    const pool = Object.keys(FILES).find((p) => FILES[p] === l.pool)!, x = { at: Number(r.last_time), b_rate: BigInt(r.b_rate), d_rate: BigInt(r.d_rate) };
    (rates[`${pool} ${asset}`] ??= []).push(x);
    if (side === "after") written[`${l.tx} ${asset}`] = x;
  }
  for (const list of Object.values(rates)) list.sort((a, b) => a.at - b.at);
  return { factors, rates, deposits, written };
}

// ---- 1. Real loans ----
/** `own` = 1 also counts a round written in the request's own ledger. It may have come after the request. */
export function realLoans(own = 0) {
  const { factors, rates, deposits, written } = pools(), feeds = { dex: loadFeed("dex"), exchanges: loadFeed("exchanges") };
  const all: Request[] = lines("../real-loans/requests.jsonl"), requests = all.filter((r) => r.pool in FILES), byTx = new Map(requests.map((r) => [`${r.tx} ${r.pool}`, r]));
  const rehearsed = json("../rehearsal/results.json"), stopped = new Set<string>(Object.values(FILES).flatMap((f) => rehearsed[f].closed_status_2.refused.map((x: { tx: string }) => x.tx)));
  const capped = new Set(ceiling(asks(requests, "door"), 0.05, { clock: true, start: deposits }).refused.map((x) => x.ask.tx));
  const judged = lines("positions.jsonl").map((p) => {
    const r = byTx.get(`${p.tx} ${p.pool}`)!;
    if (p.missing) return { p, r, kind: "missing" as const };
    const kind = counts(p.before, p.after), assets = [...new Set([p.before, p.after].flatMap((s) => [...Object.keys(s.debts), ...Object.keys(s.collateral)]))];
    const prices = Object.fromEntries(assets.map((a) => [a, rounds(feeds.exchanges, a, p.ledger + own)]));
    // `kind_to_them`: which end of the rate's range, when the transaction didn't write it. Rates only rise.
    const at = (n: number, kind_to_them: boolean) => (a: string): Asset => {
      const k = `${p.pool} ${a}`, w = written[`${p.tx} ${a}`], list = rates[k], next = list.findIndex((x) => x.at >= p.at), lo = w ?? list[Math.max(0, next - 1)], hi = w ?? list[next], row = windowOf(prices[a], n).map((x) => x.price);
      return { ...factors[k], b_rate: (kind_to_them ? hi : lo).b_rate, d_rate: (kind_to_them ? lo : hi).d_rate, low: min(row), high: max(row) };
    };
    const earlier_rounds = Math.min(...assets.map((a) => windowOf(prices[a], 20).length)) - 1;
    const answer = (n: number, first_form: boolean) => (earlier_rounds < MIN_HISTORY ? "refused" : holds(p.after, at(n, false), first_form) ? "passes" : holds(p.after, at(n, true), first_form) ? "can't tell" : "refused");
    // The same request with only a part of the new debt, or of the collateral taken out.
    const made = (part: number): Position => {
      const back = (now: Shares, was: Shares, sign: bigint) => Object.fromEntries([...new Set([...Object.keys(now), ...Object.keys(was)])].map((a) => { const n = BigInt(now[a] ?? 0), w = BigInt(was[a] ?? 0), moved = (n - w) * sign; return [a, String(moved > 0n ? n - sign * BigInt(times({ x: String(moved) }, 1 - part).x) : n)]; }));
      return kind === "loan" ? { debts: back(p.after.debts, p.before.debts, 1n), collateral: p.after.collateral } : { debts: p.after.debts, collateral: back(p.after.collateral, p.before.collateral, -1n) };
    };
    const most = (n: number) => largest(1e5, (k) => holds({ collateral: p.after.collateral, debts: times(p.after.debts, k) }, at(n, false)));
    const today = most(1), look = (n: number) => ({ answer: answer(n, false), first_form: answer(n, true), part_that_passes: largest(1, (part) => holds(made(part), at(n, false))), less: today === 1e5 ? 0 : 1 - most(n) / today });
    const now = sides(p.after, at(1, true), true), loan = r.loans.length > 0;
    const price = loan ? !stopped.has(p.tx) : together(assets.map((a) => judge(feeds, p.pool, a, p.ledger, p.at))) === "allowed" && !capped.has(p.tx);
    const usd = r.loans.reduce((n, l) => n + (l.amount / 1e7) * (Number(prices[l.asset][0].price) / 1e14), 0);
    return { p, r, kind, loan, usd, prices, of: at(20, false), today: price, assets, earlier_rounds, health: Number(now.covers) / Number(now.owes), by: Object.fromEntries(Object.entries(WINDOWS).map(([w, n]) => [w, look(n)])) };
  });
  const missing = judged.filter((x) => x.kind === "missing").length, rows = judged.filter((x): x is Exclude<typeof x, { kind: "missing" }> => x.kind !== "missing");
  return { requests, rows, missing, stopped, capped, feeds };
}
type Row = ReturnType<typeof realLoans>["rows"][number];

export function costs({ requests, rows, missing, stopped, capped }: ReturnType<typeof realLoans>) {
  const looked = rows.filter((x) => x.kind), passing = looked.filter((x) => x.today), people = (xs: Row[]) => new Set(xs.map((x) => `${x.p.who}`)).size, of = (kind: string) => passing.filter((x) => x.kind === kind);
  const line = (xs: Row[], w: string) => {
    const no = xs.filter((x) => x.by[w].answer === "refused"), parts = no.map((x) => x.by[w].part_that_passes);
    return { asked: xs.length, refused: no.length, refused_by_the_first_form: xs.filter((x) => x.by[w].first_form === "refused").length, cannot_tell: xs.filter((x) => x.by[w].answer === "can't tell").length, pct: xs.length ? round((100 * no.length) / xs.length, 1) : 0, people: people(xs), people_refused: people(no),
      largest_refused_usd: Math.ceil(Math.max(0, ...no.map((x) => x.usd))), closest_to_the_limit_of_those_that_pass: round(Math.min(...xs.filter((x) => x.by[w].answer === "passes").map((x) => x.health)), 5), furthest_from_the_limit_of_the_refused: no.length ? round(Math.max(...no.map((x) => x.health)), 5) : null,
      would_pass_if_smaller_by_pct: { "at most 1": parts.filter((x) => x >= 0.99).length, "at most 5": parts.filter((x) => x >= 0.95).length, "at most 20": parts.filter((x) => x >= 0.8).length, "nothing would pass": parts.filter((x) => x === 0).length } };
  };
  return {
    never_touched: { repaid_in_the_same_transaction_no_debt_left: requests.filter((r) => r.loans.length && !r.owed_after).length, debt_left_but_nothing_counts: rows.length - looked.length },
    looked_at: looked.length, position_missing: missing, stopped_by_todays_lock: { loans: looked.filter((x) => !x.today && x.kind === "loan").length, withdrawals: looked.filter((x) => !x.today && x.kind === "withdrawal").length, ceiling_agrees_with_the_rehearsal: [...stopped].every((t) => capped.has(t)) },
    [`fewer_than_${MIN_HISTORY}_earlier_rounds`]: looked.filter((x) => x.earlier_rounds < MIN_HISTORY).length, fewer_than_19_earlier_rounds: looked.filter((x) => x.earlier_rounds < 19).length, fail_blends_own_test_at_the_newest_price: looked.filter((x) => x.health < 1).length,
    windows: Object.fromEntries(Object.keys(WINDOWS).map((w) => [w, { all: line(passing, w), loans: line(of("loan"), w), withdrawals: line(of("withdrawal"), w), by_pool: Object.fromEntries(Object.keys(FILES).map((n) => [n, line(passing.filter((x) => x.p.pool === n), w)])),
      could_owe_less_pct: Object.fromEntries([["median", 0.5], ["p95", 0.95], ["largest", 1]].map(([n, q]) => [n, round(100 * quantile(passing.map((x) => x.by[w].less), q as number))])) }])),
  };
}

// ---- 2. February ----
/** The prices in front of each loan of a case, newest first: the one read for the loan, then a mark every five minutes. */
function pricesBefore(id: string) {
  const rows: Round[][] = [], loans = loansOf(id, (at, row, refs, cfg) => { rows.push(row); return decide(at, row, refs, cfg); });
  return loans.map((l, i) => ({ ...l, row: rows[i] }));
}
/** What the rule would have lent at each of the three loans, if every source had lied and each earlier loan had taken the most it could. In per cent of what was borrowed. */
export function february() {
  const ONE = 10n ** 14n, steps: { tx: string; kind: string; ledger: number; asset: string; amount: string }[] = json("../../fixtures/yieldblox-2026-02/requests.json"), loans = pricesBefore("yieldblox-2026-02");
  const xlm = lines("../../fixtures/recorded-ledgers/yieldblox-2026-02-22.jsonl").filter((r) => r.kind === "price" && r.symbol === "XLM").sort((a, b) => b.ts - a.ts);
  const run = (n: number, factors: Record<string, bigint>) => {
    const debts: Record<string, bigint> = {};
    let lent = 0, real = 0;
    const each = loans.map((l) => {
      const step = steps.find((s) => s.tx === l.tx)!, row = windowOf<{ ts: number; raw: string }>(xlm.filter((r) => r.closed_at < l.at), n).map((r) => BigInt(r.raw)), high: Record<string, bigint> = { USDC: ONE, XLM: max(row) };
      const collateral = steps.filter((s) => s.kind === "supply_collateral" && s.ledger < step.ledger).reduce((sum, s) => sum + BigInt(s.amount), 0n);
      const { covers, owes } = sides({ collateral: { USTRY: String(collateral) }, debts: Object.fromEntries(Object.entries(debts).map(([a, d]) => [a, String(d)])) }, (a) => ({ b_rate: RATE, d_rate: RATE, c_factor: factors[a], l_factor: factors[a], low: min(windowOf(l.row, n).map((r) => r.price)), high: high[a] ?? 0n }));
      const enough = [l.row, xlm.filter((r) => r.closed_at < l.at)].every((rounds) => windowOf<{ ts: number }>(rounds, 20).length > MIN_HISTORY);
      const most = !enough ? 0n : ((covers - owes) * factors[step.asset]) / FACTOR / high[step.asset], usd = step.asset === "XLM" ? Number(row[0]) / 1e14 : 1;
      debts[step.asset] = (debts[step.asset] ?? 0n) + most;
      lent += Number(most) * usd;
      real += Number(step.amount) * usd;
      return { tx: l.tx, asset: step.asset, pct_of_the_real_loan: round((100 * Number(most)) / Number(step.amount)) };
    });
    return { each, all_pct: round((100 * lent) / real) };
  };
  // USTRY's factor of 0.90 is worked out and not read, see eval/README.md. So also with every factor at 1, more than any pool can set.
  const theirs = { USTRY: 9_000_000n, USDC: 9_500_000n, XLM: 7_500_000n }, all_one = { USTRY: FACTOR, USDC: FACTOR, XLM: FACTOR };
  return Object.fromEntries(Object.entries(WINDOWS).map(([w, n]) => [w, { ...run(n, theirs), all_pct_if_every_factor_were_1: run(n, all_one).all_pct }]));
}

// ---- 3. Large cases elsewhere ----
/** The feed stood still while the market fell, so the right price was in no stored round (eval/attacks-elsewhere/README.md). */
const RIGHT_PRICE_NOWHERE = ["venus-2022-05", "blizz-2022-05"], DAY = 288;
const favour = (price: number, read: number, usual: number) => (read > usual ? price / usual : usual / price) - 1;
/** The count as planned in RULES.md: whether a window reaches back to a mark that is nearer to the usual price than to the price read for the loan. `row`: that price, then the marks before it, newest first. */
export function planned(row: number[], usual: number, n: number): boolean {
  const far = (a: number, b: number) => Math.abs(Math.log(a / b)), first = row.findIndex((m, i) => i > 0 && m > 0 && far(m, row[0]) >= far(m, usual));
  return first > 0 && first < n && favour(row[first], row[0], usual) <= 0.075;
}
/** The second count: how far the price that the rule would have used is from the usual one, in the borrower's favour. */
export const left = (row: number[], usual: number, n: number) => { const w = row.slice(0, n).filter((p) => p > 0); return favour(row[0] > usual ? Math.min(...w) : Math.max(...w), row[0], usual); };
export function elsewhere() {
  const each = <T>(f: (n: number) => T) => Object.fromEntries(Object.entries(WINDOWS).map(([w, n]) => [w, f(n)]));
  const rows = cases.checked.filter((c) => c.prices === "real").map((c) => {
    const loans = pricesBefore(c.id).map((l) => ({ size: l.size, row: l.row.slice(0, 20).map((r) => Number(r.price)) })), day = pricesOf(c.id)?.slice(-DAY).flatMap((p) => (p ? [Number(p)] : [])) ?? [];
    const usual = quantile(day.length ? day : loans[0].row.slice(1).filter((p) => p > 0), 0.5), all = loans.reduce((n, l) => n + l.size, 0), nowhere = RIGHT_PRICE_NOWHERE.includes(c.id);
    const furthest = loans.map((l) => l.row[0] / usual).reduce((a, b) => (Math.abs(Math.log(b)) > Math.abs(Math.log(a)) ? b : a));
    // Marks in a row before a loan that were already more than 7.5% away.
    const held = loans.map((l) => { const i = l.row.findIndex((p, k) => k > 0 && favour(p, l.row[0], usual) <= 0.075); return i < 0 ? l.row.length - 1 : i - 1; });
    return {
      case: c.id, loans: loans.length, usual_price_from_the_day_before: day.length > 0, read_price_as_a_multiple_of_the_usual: Number(furthest.toPrecision(4)), right_price_in_no_round: nowhere,
      false_marks_before_a_loan_at_most: nowhere ? null : Math.max(...held),
      gains_nothing: each((n) => !nowhere && loans.every((l) => left(l.row, usual, n) <= 0.075)), left_pct_at_most: nowhere ? null : each((n) => round(100 * Math.max(...loans.map((l) => left(l.row, usual, n))), 1)),
      pct_of_the_money_that_gains_nothing: each((n) => (nowhere ? 0 : round((100 * loans.reduce((s, l) => s + (left(l.row, usual, n) <= 0.075 ? l.size : 0), 0)) / all, 1))),
      gains_nothing_as_planned: each((n) => !nowhere && loans.every((l) => planned(l.row, usual, n))),
    };
  });
  const tally = (key: "gains_nothing" | "gains_nothing_as_planned") => Object.fromEntries(Object.keys(WINDOWS).map((w) => [w, rows.filter((r) => r[key][w]).length]));
  return { cases: rows.length, gains_nothing: tally("gains_nothing"), gains_nothing_as_planned: tally("gains_nothing_as_planned"), rows };
}

// ---- 4. Quiet days and odd rounds ----
/** For each round, oldest first: how far the lowest price of the window is below the newest one, and the highest above it. */
export function moves(prices: Round[], n: number) {
  return prices.slice(n - 1).map((now, i) => { const w = windowOf(prices.slice(i, i + n).reverse(), n).map((r) => Number(r.price)), p = Number(now.price); return { ts: now.ts, below: 1 - Math.min(...w) / p, above: Math.max(...w) / p - 1 }; });
}
const frozen: DecideCfg = json("../thresholds.json").policy;
/** Rounds more than 7.5% from the median of those before, and those with fewer than 19 before them, judged by the lock's own rule. */
export function odd(prices: Round[]) {
  const said = prices.map((r, i) => decide(r.ts, prices.slice(Math.max(0, i - 19), i + 1).reverse(), [], frozen)), out = said.map((v) => v.dev_bps > frozen.max_dev_bps);
  return { rounds: prices.length, outside: out.filter(Boolean).length, alone: out.filter((x, i) => x && !out[i - 1] && !out[i + 1]).length, fewer_than_19_before: said.filter((v, i) => i >= 19 && v.history < 19).length, [`fewer_than_${MIN_HISTORY}_before`]: said.filter((v, i) => i >= 19 && v.history < MIN_HISTORY).length, fewer_than_9_before: said.filter((v, i) => i >= 19 && v.history < 9).length };
}
const spread = (xs: number[]) => ({ median: round(100 * quantile(xs, 0.5)), p95: round(100 * quantile(xs, 0.95)), "p99.9": round(100 * quantile(xs, 0.999)), largest: round(100 * xs.reduce((a, b) => Math.max(a, b))) });
const zipped = (f: string) => gunzipSync(readFileSync(new URL(`../../crates/backfill/data/${f}.csv.gz`, import.meta.url))).toString().trim().split("\n").map((l) => l.split(","));
/** 13 months of both feeds, oldest first. The files overlap by two rounds. In the second one "=" stands for the price of the round before. */
function months() {
  const pools: Record<string, Round[]> = { XLM: [], USDC: [], EURC: [] }, stellar: Record<string, Round[]> = {}, add = (a: string, ts: string, p?: string) => { if (p && Number(ts) > (pools[a].at(-1)?.ts ?? 0)) pools[a].push({ ts: Number(ts), price: BigInt(p) }); };
  for (const [, , ts, x, u, e] of zipped("fixed-external-early")) { add("XLM", ts, x); add("USDC", ts, u); add("EURC", ts, e); }
  for (const [, , ts, x, u] of zipped("etherfuse-reflector-external")) { add("XLM", ts, x); add("USDC", ts, u); }
  for (const [ts, , , e] of zipped("reference-cex")) add("EURC", ts, e);
  const assets: ({ name: string; index: number } | null)[] = json("../../crates/backfill/data/assets.json"), rows = [...zipped("calibration"), ...zipped("holdout")];
  for (const symbol of Object.values(POOLS).find((p) => p.name === "YieldBlent")!.reserves) {
    const found = assets.find((a) => a?.name && (a.name === "native" ? "XLM" : a.name.replace(" ", "").split(":")[0]) === symbol);
    if (!found) continue;
    let last = "";
    stellar[symbol] = rows.flatMap((c) => { const p = c[3 + found.index]; if (!p) return []; last = p === "=" ? last : p; return [{ ts: Number(c[2]), price: BigInt(last) }]; });
  }
  for (const list of [...Object.values(pools), ...Object.values(stellar)]) list.forEach((r, i) => { if (i && r.ts <= list[i - 1].ts) throw new Error("the rounds are not in order"); });
  return { pools, stellar };
}
/** Only the range, without names: a list could point to the asset whose price is easiest to move. */
const range = (xs: ReturnType<typeof odd>[]) => ({ assets: xs.length, ...Object.fromEntries((["outside", "alone"] as const).map((k) => [k, { fewest: Math.min(...xs.map((x) => x[k])), most: Math.max(...xs.map((x) => x[k])) }])) });
export function quiet({ requests, feeds }: ReturnType<typeof realLoans>) {
  const feed = feeds.exchanges.filter((r) => r.ledger >= requests[0].ledger), ten = Object.fromEntries(["XLM", "USDC", "EURC"].map((a) => [a, feed.map((r): Round => ({ ts: r.ts, price: r.prices[a] }))])), { pools, stellar } = months();
  const each = <T>(f: (n: number) => T) => Object.fromEntries(Object.entries(WINDOWS).map(([w, n]) => [w, f(n)]));
  const table = (all: Record<string, Round[]>) => Object.fromEntries(Object.entries(all).map(([a, list]) => [a, each((n) => { const m = moves(list, n); return { lowest_below_newest_pct: spread(m.map((x) => x.below)), highest_above_newest_pct: spread(m.map((x) => x.above)) }; })]));
  const pair = (all: Record<string, Round[]>) => each((n) => { const debt = new Map(moves(all.USDC, n).map((m) => [m.ts, m.above])); return spread(moves(all.XLM, n).flatMap((m) => { const up = debt.get(m.ts); return up === undefined ? [] : [1 - (1 - m.below) / (1 + up)]; })); });
  return {
    ten_days: table(ten), thirteen_months: table(pools), borrow_less_pct_with_XLM_as_collateral_and_USDC_as_debt: { ten_days: pair(ten), thirteen_months: pair(pools) },
    odd_rounds: { the_pools_feed_ten_days: Object.fromEntries(Object.entries(ten).map(([a, l]) => [a, odd(l)])), the_pools_feed_thirteen_months: Object.fromEntries(Object.entries(pools).map(([a, l]) => [a, odd(l)])), stellars_own_exchange_thirteen_months: range(Object.values(stellar).map(odd)) },
  };
}

// ---- A table for the contract's own test ----
/** One case for `covered` in contracts/firebreak-door, 95 minutes. Shares, rates and factors as Blend keeps them, prices newest first with 14 decimals. No transaction and no person. */
export interface Case { real: boolean; counts: "loan" | "withdrawal" | null; answer: "passes" | "refused" | "not looked at"; assets: { before: { collateral: string; debt: string }; after: { collateral: string; debt: string }; b_rate: string; d_rate: string; c_factor: number; l_factor: number; prices: string[] }[] }
/** Every rebuilt request, and for each refused one the largest debt that passes and the same with one share more. Where a rate lies between two known ones, the one worse for the borrower. */
export function table(): Case[] {
  const { rows } = realLoans(), one = (x: Row, after: Position, real: boolean): Case => ({
    real, counts: x.kind, answer: !x.kind ? "not looked at" : holds(after, x.of) ? "passes" : "refused",
    assets: x.assets.map((a) => { const o = x.of(a), side = (p: Position) => ({ collateral: p.collateral[a] ?? "0", debt: p.debts[a] ?? "0" }); return { before: side(x.p.before), after: side(after), b_rate: String(o.b_rate), d_rate: String(o.d_rate), c_factor: Number(o.c_factor), l_factor: Number(o.l_factor), prices: windowOf(x.prices[a], 20).map((r) => String(r.price)) }; }),
  });
  const edges = rows.filter((x) => x.today && x.by["95"].answer === "refused").flatMap((x) => {
    const asset = Object.keys(x.p.after.debts).find((a) => BigInt(x.p.after.debts[a]) > BigInt(x.p.before.debts[a] ?? 0))!, owing = (n: bigint): Position => ({ ...x.p.after, debts: { ...x.p.after.debts, [asset]: String(n) } });
    let lo = 0n, hi = BigInt(x.p.after.debts[asset]);
    while (hi - lo > 1n) { const mid = (lo + hi) / 2n; if (holds(owing(mid), x.of)) lo = mid; else hi = mid; }
    // A smaller debt than before would not count for the lock, so nothing before it.
    return [lo, hi].map((n) => one({ ...x, p: { ...x.p, before: { debts: {}, collateral: x.p.after.collateral } } }, owing(n), false));
  });
  return [...rows.map((x) => one(x, x.p.after, true)), ...edges];
}

export function compute() {
  const real = realLoans();
  return { min_history: MIN_HISTORY, real_loans: { ...costs(real), refused_with_a_round_from_the_requests_own_ledger: Object.fromEntries(Object.entries(costs(realLoans(1)).windows).map(([w, x]) => [w, x.all.refused])) }, february: february(), elsewhere: elsewhere(), quiet_days: quiet(real) };
}
if (import.meta.main) {
  const r = compute();
  writeFileSync(new URL("results.json", import.meta.url), JSON.stringify(r, null, 1) + "\n");
  console.table(Object.entries(r.real_loans.windows).flatMap(([w, x]) => (["all", "loans", "withdrawals"] as const).map((k) => ({ minutes: w, requests: k, asked: x[k].asked, refused: x[k].refused, "first form": x[k].refused_by_the_first_form, pct: x[k].pct, "people refused": x[k].people_refused }))));
  console.table(Object.entries(r.february).map(([w, x]) => ({ minutes: w, "of what was borrowed in February, %": x.all_pct })));
  console.table(r.elsewhere.rows.map((x) => ({ case: x.case, "price read": x.read_price_as_a_multiple_of_the_usual, "false marks": x.false_marks_before_a_loan_at_most, ...x.gains_nothing, "as planned, 95": x.gains_nothing_as_planned["95"] })));
  console.table(r.quiet_days.borrow_less_pct_with_XLM_as_collateral_and_USDC_as_debt.thirteen_months);
  const { stellars_own_exchange_thirteen_months: other, ...ours } = r.quiet_days.odd_rounds;
  for (const x of Object.values(ours)) console.table(x);
  console.log("Odd rounds per asset on Stellar's own exchange:", JSON.stringify(other));
  const list = table();
  writeFileSync(new URL("cases.json", import.meta.url), `[\n${list.map((c) => JSON.stringify(c)).join(",\n")}\n]\n`);
  console.log(`cases.json: ${list.length} cases, ${list.filter((c) => c.answer === "refused").length} refused`);
}
