// Real thefts caused by a wrong price, put to our price rule afterwards. The prices are those of eval/attacks-elsewhere, packed by scripts/famous.mjs. famous.test.ts holds every answer against count.ts there.
import data from "../generated/famous.json";
import { decide, type DecideCfg } from "./decide.ts";

/** One question to the rule: a loan, or one look at the price inside a transaction. Prices newest first, the one that the lender believed at the front. `times` only where they aren't five minutes apart. */
export interface Ask {
  at: number;
  tx?: string;
  /** The same unit within a case. */ size: number;
  prices: string[];
  times?: number[];
}
export interface Case {
  id: string;
  protocol: string;
  chain: string;
  asset: string;
  unit: string | null;
  decimals: number;
  date: string;
  loss_usd: number;
  returned_usd: number;
  price_source: string;
  moved_by: string;
  note: string | null;
  url: string;
  prices: "real" | "report" | "none";
  reads: boolean;
  asks: Ask[];
}
export interface Answer {
  refused: boolean;
  /** Distance from the middle of the earlier prices, in hundredths of a percent. */ dev_bps: number;
}
/** The frozen numbers of eval/thresholds.json. */
export type Policy = DecideCfg & { band_bps: number; normal_rounds: number; min_hold_ledgers: number };
export interface Data {
  policy: Policy;
  cases: Case[];
  crash: { from: number; prices: (string | null)[] };
  real_loans: { id: string; protocol: string; judged: number; refused: string[] }[];
}

export const DATA = data as unknown as Data | null;
const STEP = 300,
  ROUNDS = 20;
export const roundsOf = (a: Ask) => a.prices.map((p, k) => ({ price: BigInt(p), ts: a.times?.[k] ?? a.at - STEP * k }));

/** LUNA's crash as a case of its own: at every five-minute mark somebody asks for an honest loan. */
export const crashOf = ({ crash, cases }: Data): Case => {
  const venus = cases.find((c) => c.id === "venus-2022-05")!,
    p = crash.prices.map((x) => x ?? "0");
  return {
    ...venus,
    id: "crash",
    loss_usd: 0,
    returned_usd: 0,
    date: "2022-05-09",
    reads: false,
    asks: p
      .slice(ROUNDS - 1)
      .map((_, i) => ({ at: crash.from + (i + ROUNDS - 1) * STEP, size: 1, prices: p.slice(i, i + ROUNDS).reverse() })),
  };
};

/** The page's own copy of the arithmetic. */
export const calculated = (asks: Ask[], policy: DecideCfg): Answer[] =>
  asks.map((a) => {
    const v = decide(a.at, roundsOf(a), [], policy);
    return { refused: v.reason !== "Ok", dev_bps: v.dev_bps };
  });

export type Verdict = "refused" | "paid" | "none";
/** By RULES.md: a case counts as refused if more than half of the borrowed money was. */
export function sumUp(asks: Ask[], answers: Answer[]) {
  const n = asks.length,
    refused = answers.filter((a) => a.refused).length,
    all = asks.reduce((s, a) => s + a.size, 0),
    share = asks.reduce((s, a, i) => s + (answers[i].refused ? a.size : 0), 0) / all;
  return {
    verdict: (!n ? "none" : share > 0.5 ? "refused" : "paid") as Verdict,
    n,
    refused,
    share: n ? share : 0,
    most: Math.max(0, ...answers.map((a) => a.dev_bps)),
  };
}

/** What the rule saw, oldest first: every five-minute price before a loan, and the price of each loan. */
export function lineOf(asks: Ask[]): { ts: number; price: number }[] {
  const seen = new Map<number, string>(),
    loans = new Set(asks.map((a) => a.at));
  for (const a of asks)
    roundsOf(a)
      .slice(1)
      .forEach((r) => {
        if (r.price > 0n && !loans.has(r.ts)) seen.set(r.ts, String(r.price));
      });
  const points = [...seen]
    .map(([ts, p]) => ({ ts, price: Number(p) }))
    .concat(asks.filter((a) => a.prices[0] !== "0").map((a) => ({ ts: a.at, price: Number(a.prices[0]) })));
  return points.sort((a, b) => a.ts - b.ts);
}
