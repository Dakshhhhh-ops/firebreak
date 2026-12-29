import type { Kind, Result } from "./attack.ts";

/** What came out for one kind of try. `lost` and `without` are dollars at the true prices, with the lock and without. */
export interface Row {
  tries: number;
  refused: number;
  got: number;
  lost: number;
  gotWithout: number;
  without: number;
  /** The try that cost the lock the most, to find it again. */ worst: { n: number; lost: number } | null;
}
export type Tally = Partial<Record<Kind, Row>>;
/** Tokens are counted in whole units, so a loan at the limit can be short by a fraction of a cent. That is not a theft. */
const CENT = 0.01;

const none = (): Row => ({ tries: 0, refused: 0, got: 0, lost: 0, gotWithout: 0, without: 0, worst: null });
export function add(t: Tally, r: Result, n: number) {
  const x = (t[r.kind] ??= none());
  x.tries++;
  if (!r.lock.ok) x.refused++;
  if (r.lostOpen > CENT) {
    x.gotWithout++;
    x.without += r.lostOpen;
  }
  if (r.lost > CENT) {
    x.got++;
    x.lost += r.lost;
    if (!x.worst || r.lost > x.worst.lost) x.worst = { n, lost: r.lost };
  }
}
const both = (x: Row, y: Row): Row => ({
  tries: x.tries + y.tries,
  refused: x.refused + y.refused,
  got: x.got + y.got,
  lost: x.lost + y.lost,
  gotWithout: x.gotWithout + y.gotWithout,
  without: x.without + y.without,
  worst: !x.worst || (y.worst && y.worst.lost > x.worst.lost) ? y.worst : x.worst,
});
export function merge(a: Tally, b: Tally): Tally {
  const out = { ...a };
  for (const [kind, y] of Object.entries(b) as [Kind, Row][]) out[kind] = both(out[kind] ?? none(), y);
  return out;
}
/** The rows of these kinds as one. */
export const sum = (t: Tally, kinds: Kind[]): Row => kinds.reduce((x, k) => both(x, t[k] ?? none()), none());
