import type { Replay } from "./data";

export type Start = "first_bad_round" | "accepted_round";
export interface Borrow {
  ts: number;
  asset: string;
  amount: number;
  usd: number;
  tx: string;
}

/** The attacker's borrows on 22 Feb, as they went through without Firebreak. */
export const borrowsOf = (r: Replay): Borrow[] =>
  r.without_firebreak
    .filter((s) => s.kind === "borrow" && s.ok)
    .map((s) => ({ ts: s.ts, asset: s.detail.asset!, amount: s.detail.amount!, usd: s.detail.usd!, tx: s.detail.tx! }));

/** Which borrows a stop landing at `stopTs` blocks. The same second counts as too late, as in crates/replay-lab. */
export function outcome(borrows: Borrow[], stopTs: number) {
  const blocked = borrows.map((b) => stopTs < b.ts);
  const sum = (want: boolean) => borrows.reduce((n, b, i) => (blocked[i] === want ? n + b.usd : n), 0);
  return { blocked, blockedUsd: sum(true), throughUsd: sum(false) };
}

export interface Segment {
  from: number;
  to: number;
  price: number | null;
}

/** Turns price changes into the stretches between `from` and `to`. Neighbours with the same price are merged. */
export function segments(points: { ts: number; price: number | null }[], from: number, to: number): Segment[] {
  const out: Segment[] = [];
  for (const [i, p] of points.entries()) {
    const a = Math.max(p.ts, from),
      b = Math.min(points[i + 1]?.ts ?? to, to);
    if (a >= b) continue;
    const last = out.at(-1);
    if (last && last.price === p.price) last.to = b;
    else out.push({ from: a, to: b, price: p.price });
  }
  return out;
}
