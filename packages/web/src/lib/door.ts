// The price door next to an equal pool without it: the recorded run, and the count of the attack log.
import type { Tx } from "./data";
import { isId, isTx } from "./twins";

/** `usd`: what the wallet got out of the pool in this step, at normal prices, read from the ledger. */
export interface Step { answer: string; usd: number; tx: Tx }
interface RawStep extends Step { pool: "open" | "door" | "both"; loan?: number; tx: Tx & { on?: string } }
const CONTRACTS = ["collateral", "token_usdc", "feed_a", "feed_b", "open_pool", "door_pool", "door"] as const;
/** deployments/testnet-door.json, written by scripts/door.ts. The types there are in scripts/door-lib.ts. */
export interface Door {
  contracts: Record<(typeof CONTRACTS)[number], { id: string }>;
  /** February's loans divided by 1,000. Amounts are in the smallest unit, also the security behind each request and the honest loan. */
  loans: { symbol: string; amount: string; usd: number }[];
  collateral: string;
  small_loan: string;
  prices: { normal: number; bad: number };
  policy: { records: number; max_dev_bps: number };
  /** Absent until the whole run is recorded. */
  run?: Recorded;
}
export interface Recorded {
  /** The wrong price, and a loan through the door before it. */
  jump: Step; honest: Step;
  /** February's loans: at the pool without the door, straight at the pool with it, and through the door. */
  loans: Record<"open" | "straight" | "door", Step>[];
  /** A loan the door paid at a wrong price, because both price sources were wrong. */
  loss?: Step;
}

const isAmount = (v: unknown) => typeof v === "string" && /^[1-9]\d*$/.test(v);

/** The record, or null if a visitor couldn't use the pools with it. */
export function asDoor(x: unknown): Door | null {
  const d = x as (Door & { story?: unknown }) | null | undefined;
  if (!d || !CONTRACTS.every((n) => isId(d.contracts?.[n]?.id)) || !isAmount(d.collateral) || !isAmount(d.small_loan)) return null;
  if (!Array.isArray(d.loans) || d.loans.length < 2 || !d.loans.every((l) => isAmount(l?.amount) && Number.isFinite(l.usd))) return null;
  if (!(d.prices?.normal > 0 && d.prices.bad > d.prices.normal) || !Number.isFinite(d.policy?.records) || !Number.isFinite(d.policy.max_dev_bps)) return null;
  return { ...d, run: recorded(d, d.story) };
}

function recorded(d: Door, story: unknown): Recorded | undefined {
  const { steps, finished_at } = (story ?? {}) as { steps?: RawStep[]; finished_at?: string };
  if (!finished_at || !Array.isArray(steps) || !steps.every((s) => typeof s?.answer === "string" && isTx(s.tx))) return;
  const first = (on: "open_pool" | "door_pool" | "door", which: (s: RawStep) => boolean): Step | undefined => steps.find((s) => s.tx.on === d.contracts[on].id && Number.isFinite(s.usd) && which(s));
  const jump = steps.find((s) => s.pool === "both"), honest = first("door", (s) => s.usd > 0);
  const loans = d.loans.map((_, i) => ({ open: first("open_pool", (s) => s.loan === i), straight: first("door_pool", (s) => s.loan === i), door: first("door", (s) => s.loan === i) }));
  if (!jump || !honest || !loans.every((l): l is Recorded["loans"][number] => !!l.open && !!l.straight && !!l.door)) return;
  return { jump, honest, loans, loss: first("door", (s) => s.loan === undefined && s.usd > honest.usd) };
}

/** deployments/testnet-switch.json: February's second loan at one pool, paid before its owners let the door in and refused at the same price after. */
export function openPool(story: unknown): { paid: Step; refused: Step } | null {
  const { steps, finished_at } = (story ?? {}) as { steps?: RawStep[]; finished_at?: string };
  if (!finished_at || !Array.isArray(steps)) return null;
  const loan = (answer: string, got: (usd: number) => boolean) => steps.find((s) => s.loan === 1 && s.answer === answer && got(s.usd) && isTx(s.tx));
  const paid = loan("Done", (usd) => usd > 0), refused = loan("Refused: Abnormal", (usd) => usd === 0);
  return paid && refused ? { paid, refused } : null;
}

const WHY = ["", "NoRule", "Abnormal", "CannotJudge", "NoSecondSource", "PoolPriceDiffers", "EngineFailed"];
/** What a call came to: `Done`, `Refused: <reason>` by the door, or the error of a failed transaction. As in scripts/door-lib.ts. */
export function answerOf({ ok, code, value }: { ok: boolean; code: number | null; value?: unknown }): string {
  if (!ok) return code === null ? "failed" : `contract #${code}`;
  const [outcome, , why] = Array.isArray(value) ? value as [string, string?, number?] : [];
  return outcome === "Refused" ? `Refused: ${WHY[why!]}` : "Done";
}

/** `unclear`: no money, but not because of the wrong price either, so it says nothing about the door. */
export type Verdict = "lent" | "refused" | "unclear";
/** Money counts as lent whatever the answer was. Only two answers are refusals: the door's, and Blend's 1224 for whoever goes past the door. Both exist only at a wrong price. */
export const verdict = (answer: string, got: number): Verdict => got > 0 ? "lent" : answer === "Refused: Abnormal" || answer === "contract #1224" ? "refused" : "unclear";

/** Attacks that met the wrong price. attempts = paid + refused + other. */
export interface Count { attempts: number; paid: number; refused: number; other: number; usd: number; last_tx: string | null }
/** summary.json on the branch attack-log, written by scripts/attack-log.ts. Only what the page shows. */
export interface AttackLog {
  made_at: string; started_at: string; last_round_at: string;
  door: string; open_pool: string; door_pool: string;
  rounds: number; disturbed: number; unfinished: number; not_landed: number;
  ways: { way: string; label: string; open: Count; straight: Count; through_door: Count | null }[];
  honest: { asked: number; paid: number; refused: number; last_tx: string | null };
  earlier: AttackLog[];
}

const isCount = (c: Count | null) => !!c && [c.attempts, c.paid, c.refused, c.other, c.usd].every(Number.isFinite) && c.attempts === c.paid + c.refused + c.other;
/** The count, or null if there is nothing to count or the file has another shape. */
export function asLog(x: unknown): AttackLog | null {
  const s = x as AttackLog | null | undefined;
  if (!s || ![s.made_at, s.started_at, s.last_round_at].every((t) => !Number.isNaN(Date.parse(t))) || ![s.door, s.open_pool, s.door_pool].every(isId)) return null;
  if (![s.rounds, s.disturbed, s.unfinished, s.not_landed, s.honest?.asked, s.honest?.paid, s.honest?.refused].every(Number.isFinite)) return null;
  if (!Array.isArray(s.ways) || !s.ways.every((w) => typeof w?.label === "string" && isCount(w.open) && isCount(w.straight) && (w.through_door === null || isCount(w.through_door)))) return null;
  if (!sum(s.ways.map((w) => w.open)).attempts) return null;
  return { ...s, earlier: (Array.isArray(s.earlier) ? s.earlier : []).map(asLog).filter((e) => e !== null) };
}

export function sum(counts: (Count | null)[]): Omit<Count, "last_tx"> {
  const of = (k: "attempts" | "paid" | "refused" | "other" | "usd") => counts.reduce((n, c) => n + (c?.[k] ?? 0), 0);
  return { attempts: of("attempts"), paid: of("paid"), refused: of("refused"), other: of("other"), usd: of("usd") };
}
