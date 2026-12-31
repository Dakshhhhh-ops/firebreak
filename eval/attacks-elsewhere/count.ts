// How often a wrong price cost a lending protocol money, and what our rule says to the 20 largest. Offline, nothing to install:
//   node eval/attacks-elsewhere/count.ts
import { readFileSync } from "node:fs";
import { decide, type DecideCfg, type Reason, type Round } from "../../packages/web/src/lib/decide.ts";
import { type Ask, ceiling, february } from "../real-loans/recompute.ts";

const text = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8"), json = (f: string) => JSON.parse(text(f));
const frozen: DecideCfg = json("../thresholds.json").policy, STEP = 300;
/** The ceiling of eval/real-loans: 5% an hour of what the lenders had. */
const LIMIT = 0.05;

export interface Entry { list_index: number; date: string; name: string; protocol?: string; amount_usd: number | null; returned_usd: number; group: string; own_coin?: true; chain?: string[]; why: string }
export interface Checked { list_index: number; id: string; protocol: string; loss_usd: number; returned_usd: number; prices: "real" | "report" | "none"; report?: { before: number; after: number; wrong_for_minutes_at_most: number }; one_transaction: boolean | null }
export type Answer = "refused by the jump rule" | "refused by the second source" | "only limited by the ceiling" | "gets through" | "not a case for us";
/** One loan: its size in any unit that is the same for the whole case, and what the rule says at that moment. */
interface Loan { at: number; tx: string; size: number; refused: boolean; reason: Reason; before: number; read: number }
export const cases: { list: Record<string, unknown>; checked: Checked[]; entries: Entry[] } = json("cases.json");
type Taken = { tx: string; pool: string; amount: string };
export const loansJson: Record<string, Taken[]> = json("loans.json");
/** prices/<case>.json, written by fetch-prices.ts. A feed with rounds has `rounds`; otherwise each loan carries the prices before it. */
export interface PriceFile {
  chain: string;
  rounds?: { price: string; ts: number }[];
  supply_before?: Record<string, { supply: string; price: string; decimals: number }>;
  loans: (Taken & { ts: number; marks: { ts: number; price: string }[]; prices_in_the_transaction?: { loan: string; price: string }[]; price_of_borrowed: string; before_block: string; after_block: string })[];
  /** What really left the pool, where it differs from the loans. */
  taken?: Taken[];
}
export const savedPrices = (id: string): PriceFile => json(`prices/${id}.json`);

const sum = <T>(xs: T[], f: (x: T) => number) => Math.round(xs.reduce((n, x) => n + f(x), 0));
const loss = new Map(cases.checked.map((c) => [c.list_index, c])), amount = (e: Entry) => loss.get(e.list_index)?.loss_usd ?? e.amount_usd ?? 0, back = (e: Entry) => loss.get(e.list_index)?.returned_usd ?? e.returned_usd;
const total = (xs: Entry[]) => ({ cases: xs.length, protocols: new Set(xs.map((e) => e.protocol)).size, usd: sum(xs, amount), returned_usd: sum(xs, back) });

export function count() {
  const of = (g: string) => cases.entries.filter((e) => e.group === g), main = of("counts"), years = [...new Set(main.map((e) => e.date.slice(0, 4)))].sort();
  return {
    main: total(main), with_stolen_rights: total([...main, ...of("stolen_rights")]),
    per_year: Object.fromEntries(years.map((y) => [y, total(main.filter((e) => e.date.startsWith(y)))])),
    own_coin: total(main.filter((e) => e.own_coin)), sum_as_listed_usd: sum(main, (e) => e.amount_usd ?? 0),
    apart: Object.fromEntries([...new Set(cases.entries.map((e) => e.group))].filter((g) => g !== "counts").sort().map((g) => [g, total(of(g))])),
  };
}

/** The frozen rule on the 19 five-minute marks before a loan and the price read for the loan. */
function ask(at: number, marks: (string | null)[], read: string | null, tx: string, size: number, rule = decide): Loan {
  const row: Round[] = [read, ...marks].map((p, k) => ({ price: BigInt(p ?? 0), ts: at - STEP * k })), v = rule(at, row, [], frozen);
  return { at, tx, size, refused: v.reason !== "Ok", reason: v.reason, before: Number(v.median), read: Number(v.current) };
}
const nearer = (a: string, b: string, m: string) => { const d = (x: string) => Math.abs(Number(x) / Number(m) - 1); return d(a) < d(b) ? a : b; };

/** Every loan of a case at the prices we read from the chain, saved in prices/. eval/settings asks another `rule` than ours, and gives the prices before the 19 marks with `older`. */
export function loansOf(id: string, rule = decide, older: (at: number) => string[] = () => []): Loan[] {
  if (id === "yieldblox-2026-02") {
    // Stellar's feed keeps its own five-minute rounds, so nothing has to be rebuilt.
    const rounds = text("../../fixtures/recorded-ledgers/yieldblox-2026-02-22.jsonl").trim().split("\n").map((l) => JSON.parse(l)).filter((r) => r.kind === "price" && r.symbol === "USTRY"), feb = february();
    return feb.list.map((l) => {
      const v = rule(l.at, rounds.filter((r) => r.closed_at < l.at).map((r) => ({ price: BigInt(r.raw), ts: r.ts })).sort((a, b) => b.ts - a.ts), [], frozen), [p] = l.parts;
      return { at: l.at, tx: l.tx, size: (p.amount / 1e7) * (p.asset === "XLM" ? feb.xlm : 1), refused: v.reason !== "Ok", reason: v.reason, before: Number(v.median), read: Number(v.current) };
    });
  }
  const p = savedPrices(id), rounds = p.rounds;
  if (rounds) {
    const at = (t: number) => rounds.filter((r) => r.ts <= t).at(-1)?.price ?? null;
    // Hedera's two loans are in USDC and WHBAR; the report has $6.6 and $2.4 million.
    return p.loans.filter((l) => !own(id, l.pool)).map((l) => ask(l.ts, [...marksAt(l.ts).map(at), ...older(l.ts)], at(l.ts), l.tx, p.supply_before ? usd(p, l) : l.pool === "USDC" ? 6.6 : 2.4, rule));
  }
  return p.loans.flatMap((l) => {
    const marks = [...l.marks.map((m) => m.price), ...older(l.ts)];
    // In one transaction we don't weigh the loans against each other. CREAM's loans of the collateral itself, put back at once, are left out.
    if (l.prices_in_the_transaction) return l.prices_in_the_transaction.filter((x) => !own(id, x.loan)).map((x) => ask(l.ts, marks, x.price, l.tx, 1, rule));
    // A loan in a block: the source just before the block or just after it, whichever is nearer to the right price. In one transaction with the wrong price it is the one after.
    const read = id === "lodestar-2022-12" ? l.after_block : nearer(l.before_block, l.after_block, marks[9]);
    return [ask(l.ts, marks, read, l.tx, Number(l.amount) * Number(l.price_of_borrowed), rule)];
  });
}
const marksAt = (t: number) => Array.from({ length: 19 }, (_, k) => t - STEP * (k + 1));
/** Markets of the collateral itself: what is borrowed there is no loss. */
const own = (id: string, pool: string) => ({ "cream-2021-10": "0x4baa77013ccd6705ab0522853cb0e9d453579dd4", "venus-2022-05": "0xb91a659e88b51474767cd97ef3196a3e7cedd2c8" })[id] === pool;
const usd = (p: PriceFile, l: { pool: string; amount: string }) => { const s = p.supply_before![l.pool]; return (Number(l.amount) * Number(s.price)) / 10 ** (s.decimals + (p.chain === "eth" ? 8 : s.decimals === 36 ? 0 : 18)); };

/** What a ceiling of 5% an hour, as the door counts it, would have held back. Only where we could read what the lenders had. */
export function held(id: string) {
  const p = savedPrices(id);
  if (!p.supply_before) return null;
  const list: Ask[] = ((p.taken ?? p.loans) as (Taken & { ts?: number })[]).filter((l) => !own(id, l.pool)).map((l) => ({ at: l.ts ?? p.loans.find((x) => x.tx === l.tx)!.ts, ledger: 0, loan: true, repaying: false, pool: id, tx: l.tx, parts: [{ asset: l.pool, amount: Number(l.amount), supply: 0 }] }));
  const start = Object.fromEntries(Object.entries(p.supply_before).map(([a, s]) => [`${id} ${a}`, Number(s.supply)])), worth = (xs: Ask[]) => sum(xs, (x) => usd(p, { pool: x.parts[0].asset, amount: String(x.parts[0].amount) }));
  const no = ceiling(list, LIMIT, { clock: true, start }).refused.map((r) => r.ask);
  return { loans: list.length, usd: worth(list), refused_loans: no.length, refused_usd: worth(no), left_usd: worth(list) - worth(no) };
}

export function verdict(c: Checked) {
  if (c.prices === "none") return { answer: "gets through" as Answer, loans: null, held: null };
  if (c.prices === "report") {
    const { before, after, wrong_for_minutes_at_most } = c.report!, jump = Math.abs(after / before - 1) * 10_000 > frozen.max_dev_bps && wrong_for_minutes_at_most < 45;
    return { answer: (jump ? "refused by the jump rule" : "gets through") as Answer, loans: null, held: null };
  }
  const loans = loansOf(c.id), all = loans.reduce((n, l) => n + l.size, 0), refused = loans.reduce((n, l) => n + (l.refused ? l.size : 0), 0), share = refused / all;
  if (share > 0.5) return { answer: "refused by the jump rule" as Answer, loans, share, held: null };
  // No case of the 20 has a second price we could show for that moment (cases.json, second_source), so nothing is ever refused by one here.
  const h = held(c.id);
  return { answer: (h?.refused_usd ? "only limited by the ceiling" : "gets through") as Answer, loans, share, held: h };
}

export function compute() {
  const rows = cases.checked.map((c) => ({ c, v: verdict(c) })), sums = (xs: typeof rows) => ({ cases: xs.length, usd: sum(xs, (x) => x.c.loss_usd) }), refused = rows.filter((r) => r.v.answer.startsWith("refused"));
  const others = rows.filter((r) => r.c.id !== "yieldblox-2026-02");
  return {
    count: count(), rows,
    checked: {
      all: sums(rows), refused: sums(refused), not_refused: sums(rows.filter((r) => !refused.includes(r))),
      by_answer: Object.fromEntries([...new Set(rows.map((r) => r.v.answer))].map((a) => [a, sums(rows.filter((r) => r.v.answer === a))])),
      real_prices: { all: sums(rows.filter((r) => r.c.prices === "real")), refused: sums(refused.filter((r) => r.c.prices === "real")) },
      without_february: { all: sums(others), refused: sums(others.filter((r) => refused.includes(r))) },
    },
  };
}

if (import.meta.main) {
  const { count: n, rows, checked } = compute();
  console.log(JSON.stringify({ ...n, checked }, null, 1));
  console.table(rows.map(({ c, v }) => ({ case: c.id, usd: c.loss_usd, prices: c.prices, answer: v.answer, loans: v.loans?.length, "refused by the jump rule, % of the money": v.share === undefined ? "" : Math.round(v.share * 1000) / 10, before: v.loans?.at(-1)?.before, read: v.loans?.at(-1)?.read, "held back": v.held ? `${v.held.refused_usd} of ${v.held.usd}` : "" })));
}
