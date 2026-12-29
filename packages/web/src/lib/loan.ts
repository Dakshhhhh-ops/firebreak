// One loan against one kind of collateral, judged as the contracts judge it. Whole numbers only, rounded the way they round.
// `covered` is a port of the lock's worst-price rule: `price_range` and `covered` in contracts/firebreak-door/src/lib.rs, feature worst-price.
// loan.test.ts compares all of this with what the test network answered.
import { decide, type DecideCfg } from "./decide";

const RATE = 10n ** 12n,
  FACTOR = 10n ** 7n;
/** Blend lends only if the collateral counts for a little more than the debt. */
const HEALTHY = 10_000_100n;
const up = (a: bigint, b: bigint) => (a + b - 1n) / b;

/** What somebody has and owes of one asset, as shares of the pool, and what the asset costs, in the feed's decimals. */
export interface Asset {
  has: bigint;
  owes: bigint;
  low: bigint;
  high: bigint;
  b_rate: bigint;
  d_rate: bigint;
  c_factor: bigint;
  l_factor: bigint;
  decimals: number;
  feed_decimals: number;
}

/** The lowest and the highest price of these rounds. A price that isn't above zero is no price. */
export function range(prices: bigint[]): { low: bigint; high: bigint } | null {
  const real = prices.filter((p) => p > 0n);
  return real.length
    ? { low: real.reduce((a, b) => (b < a ? b : a)), high: real.reduce((a, b) => (b > a ? b : a)) }
    : null;
}

/** Whether the collateral covers the debt at the worst mix of prices from these ranges. */
export function covered(assets: Asset[]): boolean {
  let sum = 0n;
  for (const a of assets) {
    let net = (((a.has * a.b_rate) / RATE) * a.c_factor) / FACTOR;
    if (a.owes > 0n) net -= up(up(a.owes * a.d_rate, RATE) * FACTOR, a.l_factor);
    sum += net * (net > 0n ? a.low : a.high) * 10n ** BigInt(36 - a.feed_decimals - a.decimals);
  }
  return sum >= 0n;
}

interface Reserve {
  c_factor: number;
  l_factor: number;
  decimals: number;
  feed_decimals: number;
}
/** deployments/testnet-pool-settings.json, read from the test network by scripts/pool-settings.ts. */
export interface Settings {
  reserves: { token_xlm: Reserve & { price: string }; collateral: Reserve };
  policy: Omit<DecideCfg, "resolution"> & { ref_max_age: number };
}

/** A new borrower's position. Amounts are in the smallest unit; `prices` are the collateral's, newest first. */
function position(
  { reserves: { token_xlm: x, collateral: c } }: Settings,
  collateral: bigint,
  loan: bigint,
  prices: bigint[],
): Asset[] | null {
  const r = range(prices),
    xlm = BigInt(x.price);
  // shortcut: a share counts as one token, right to a thousandth of a token in a pool as young as ours; read the pool's rates before using this for an old one
  const of = (k: Reserve) => ({
    b_rate: RATE,
    d_rate: RATE,
    c_factor: BigInt(k.c_factor),
    l_factor: BigInt(k.l_factor),
    decimals: k.decimals,
    feed_decimals: k.feed_decimals,
  });
  return (
    r && [
      { ...of(c), has: collateral, owes: 0n, ...r },
      { ...of(x), has: 0n, owes: loan, low: xlm, high: xlm },
    ]
  );
}

/** Blend's own check, the only one in a pool without a lock. It believes the newest price. */
export function poolLends(s: Settings, collateral: bigint, loan: bigint, prices: bigint[]): boolean {
  const p = position(s, collateral, loan, prices.slice(0, 1));
  return !!p && covered(p.map((a) => ({ ...a, has: a.has * FACTOR, owes: a.owes * HEALTHY })));
}

/** The seconds between two prices of the feed. */
const EVERY = 300;
/** The same request at the lock: both sources have to agree and the price has to pass, then the pool looks, then the loan has to be covered at the worst of the last 20 prices. */
export function lockLends(s: Settings, collateral: bigint, loan: bigint, first: bigint[], second = first): boolean {
  const rounds = first.map((price, i) => ({ price, ts: 1e9 - i * EVERY }));
  const v = decide(1e9, rounds, [{ price: second[0], ts: 1e9, max_age: s.policy.ref_max_age }], {
    ...s.policy,
    resolution: EVERY,
  });
  const p = position(s, collateral, loan, first.slice(0, s.policy.records + 1));
  return v.reason === "Ok" && v.refs_used > 0 && poolLends(s, collateral, loan, first) && !!p && covered(p);
}

/** The largest loan that passes, in the smallest unit. */
export function largest(passes: (loan: bigint) => boolean): bigint {
  let yes = 0n,
    no = 1n;
  while (passes(no)) no *= 2n;
  while (no - yes > 1n) {
    const mid = (yes + no) / 2n;
    if (passes(mid)) yes = mid;
    else no = mid;
  }
  return yes;
}
