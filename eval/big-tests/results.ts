// The shapes of results/run-*.json and results/methods-*.json, which big_tests (crates/backfill) writes. count.ts and try.ts read them.
/** results/run-*.json, tests 1 to 3. The tuples follow the file's own *_columns. */
export type Run = {
  complete: boolean; every: number; feeds_hand_out: string; least_earlier_prices: number; lie_moments: number; loan_moments: number;
  prices: (Record<string, number> & { group: string })[];
  settings: [earlier: number, limit_bps: number, decisions: number, refused: number, lies_passed: number][];
  lies: [lock: string, rounds: string, n: number, _: number, __: number, pays: number][];
  began_less_than_95_minutes_before: [lock: string, n: number, paid: number, silent: number, moments: number, silent_moments: number, moved: number, middle: string, high: string, most: string][];
  loans: [group: string, lock: string, size: number, n: number, by_check: number, by_rule: number][];
  moments_at_which_a_lie_of_under_20_rounds_pays: Record<string, number>;
};
/** results/methods-*.json, test 6: for each kind, how many cases and how many each method stopped. */
export type Methods = { complete: boolean; every: number; moments: number; columns: string[]; stopped: [string, number[]][] };
