import type { PriceSource } from "../../../census/src/prices";

/** Prices further apart than this are flagged. Two honest feeds differ by less, and the reads are seconds apart. */
export const GAP_PCT = 2;
const apart = (a: number, b: number | null | undefined) => (b ? 100 * Math.abs(a / b - 1) : null);

/** What the pool's price contract gives now, next to the feed and a second source. `flag` marks what an owner should look at. */
export function compare(pool: number | null, s: PriceSource): { flag: boolean; text: string } {
  if (pool === null)
    return {
      flag: true,
      text:
        s.price === null
          ? "The pool gets no usable price now, and we couldn't read one from the feed"
          : "The pool gets no usable price now, although the feed has one. It may be refusing it",
    };
  const feed = apart(pool, s.price),
    second = apart(pool, s.second?.price);
  const far = [
    feed !== null && feed > GAP_PCT && `${feed.toFixed(1)}% from the feed`,
    second !== null && second > GAP_PCT && `${second.toFixed(1)}% from the second source`,
  ].filter(Boolean);
  if (far.length) return { flag: true, text: `The pool's price is ${far.join(" and ")}` };
  if (feed === null && second === null) return { flag: false, text: "Nothing to compare with" };
  return {
    flag: false,
    text: `Within ${GAP_PCT}%${second === null ? ", feed only" : feed === null ? ", second source only" : ""}`,
  };
}
