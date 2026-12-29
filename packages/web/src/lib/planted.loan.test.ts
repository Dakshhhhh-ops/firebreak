// The edges of the port that judges one loan like the contracts do.
// Tests for the mistakes that Stryker can plant there: eval/planted-bugs/README.md
import { expect, test } from "vitest";
import { type Asset, covered, largest, lockLends, poolLends, range, type Settings } from "./loan";

const RATE = 10n ** 12n;
/** A price of 1 and no decimals to move, so that every rounding shows. */
const one: Asset = {
  has: 0n,
  owes: 0n,
  low: 1n,
  high: 1n,
  b_rate: RATE,
  d_rate: RATE,
  c_factor: 10_000_000n,
  l_factor: 10_000_000n,
  decimals: 7,
  feed_decimals: 14,
};
const has = (n: bigint, more: Partial<Asset> = {}): Asset => ({ ...one, has: n, ...more }),
  owes = (n: bigint, more: Partial<Asset> = {}): Asset => ({ ...one, owes: n, ...more });

test("the range leaves out what is no price, and has none without any", () => {
  expect(range([5n, 0n, 9n, -3n, 2n, 7n])).toEqual({ low: 2n, high: 9n });
  expect([range([]), range([0n, -1n]), range([1n])]).toEqual([null, null, { low: 1n, high: 1n }]);
});

test("exactly covered is enough, and one unit less is not", () => {
  expect([covered([]), covered([has(10n), owes(10n)]), covered([has(10n), owes(11n)]), covered([owes(1n)])]).toEqual([
    true,
    true,
    false,
    false,
  ]);
});

test("collateral is rounded down and debt up, at each of its two steps", () => {
  const half = 5_000_000n,
    most = (security: Asset, debt: Partial<Asset> = {}) => {
      let n = 0n;
      while (covered([security, owes(n + 1n, debt)])) n++;
      return n;
    };
  expect(most(has(3n, { b_rate: RATE / 2n }))).toBe(1n);
  expect(most(has(5n, { c_factor: half }))).toBe(2n);
  expect(most(has(5n), { d_rate: (RATE * 3n) / 2n })).toBe(3n); // 4 shares are 6 tokens, 3 are 4.5, so 5
  expect(most(has(5n), { l_factor: 7_500_000n })).toBe(3n); // 3 / 0.75 = 4, 4 / 0.75 = 5.33, so 6
});

test("what somebody has counts at the lowest price, what they owe at the highest, and only the difference of one asset", () => {
  const wide = { low: 2n, high: 3n };
  expect([covered([has(10n, wide), owes(20n)]), covered([has(10n, wide), owes(21n)])]).toEqual([true, false]);
  expect([covered([has(30n), owes(10n, wide)]), covered([has(29n), owes(10n, wide)])]).toEqual([true, false]);
  expect([
    covered([{ ...has(10n, wide), owes: 10n }]),
    covered([{ ...has(10n, wide), owes: 11n }, has(3n)]),
    covered([{ ...has(10n, wide), owes: 11n }, has(2n)]),
  ]).toEqual([true, true, false]);
});

test("feeds and tokens may count in different decimals", () => {
  const debt = owes(10n);
  expect([
    covered([has(1n, { decimals: 6 }), debt]),
    covered([has(1n, { feed_decimals: 13 }), debt]),
    covered([has(99n, { decimals: 8 }), debt]),
    covered([has(100n, { feed_decimals: 15 }), debt]),
  ]).toEqual([true, true, false, true]);
});

const s: Settings = {
  reserves: {
    token_xlm: { c_factor: 0, l_factor: 10_000_000, decimals: 7, feed_decimals: 14, price: "1000" },
    collateral: { c_factor: 10_000_000, l_factor: 10_000_000, decimals: 7, feed_decimals: 14 },
  },
  policy: {
    records: 19,
    min_history: 18,
    max_dev_bps: 750,
    max_age: 600,
    ref_max_dev_bps: 690,
    require_ref: true,
    ref_max_age: 600,
  },
};
const flat = (n: number, price = 1000n) => Array.from({ length: n }, () => price);

test("a pool without a lock believes the newest price, and wants a hair more than the debt", () => {
  const most = (prices: bigint[]) => largest((n) => poolLends(s, 10_000_100n, n, prices));
  expect([most([1000n, 1n]), most([2000n, 1n]), most([0n, 1000n]), most([])]).toEqual([
    10_000_000n,
    20_000_000n,
    0n,
    0n,
  ]);
});

test("the lock asks for enough earlier prices, one source like the other, and cover at the worst of 20", () => {
  const lends = (first: bigint[], second?: bigint[], loan = 900n) => lockLends(s, 1000n, loan, first, second);
  expect([lends(flat(20)), lends(flat(19)), lends(flat(18)), lends([])]).toEqual([true, true, false, false]);
  expect([lends(flat(20), flat(1, 936n)), lends(flat(20), flat(1, 935n)), lends(flat(20), flat(1, 0n))]).toEqual([
    true,
    false,
    false,
  ]);
  const low = (at: number) => flat(21).map((p, i) => (i === at ? 800n : p));
  expect([lends(low(19)), lends(low(20)), lends(low(19), undefined, 800n), lends(low(19), undefined, 801n)]).toEqual([
    false,
    true,
    true,
    false,
  ]);
  // The pool looks as well: it wants a hair more than exactly covered.
  expect([lockLends(s, 1000n, 1000n, flat(20)), lockLends(s, 1000n, 999n, flat(20))]).toEqual([false, true]);
});

test("the largest loan is found exactly, also when there is none", () => {
  for (const most of [0n, 1n, 2n, 3n, 4n, 7n, 8n, 1_000_003n]) expect(largest((n) => n <= most)).toBe(most);
});
