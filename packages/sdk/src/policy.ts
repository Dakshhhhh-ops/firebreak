// A policy as JSON (the shape stellar-cli takes for `set_policy`) and the engine's own checks on it.
// Same rules as valid(), same_source() and refs_fit_band() in contracts/firebreak-policy/src/lib.rs.
export type AssetJson = { Stellar: string } | { Other: string };
export type RefSourceJson = { Sep40: [string, AssetJson] } | { Chainlink: [string, string] };
export interface PolicyJson {
  feed: string;
  feed_asset: AssetJson;
  records: number;
  min_history: number;
  max_dev_bps: number;
  max_age: number;
  refs: { source: RefSourceJson; max_age: number }[];
  ref_max_dev_bps: number;
  require_ref: boolean;
  level: number;
  min_hold_ledgers: number;
  normal_rounds: number;
  band_bps: number;
}

export const MAX_RECORDS = 19,
  MAX_REFS = 4,
  MAX_POLICIES = 8;

/** Highest `ref_max_dev_bps` the engine takes at this band once a policy has a second price: 697 at 750. */
export const maxRefDev = (band_bps: number) => Math.floor(((band_bps + 1) * 10_000) / (10_001 + band_bps)) - 1;
/** What we recommend: 1% below that limit, 690 at 750. */
export const recommendedRefDev = (band_bps: number) => Math.floor(maxRefDev(band_bps) * 0.99);

const sourceKey = (s: RefSourceJson) => ("Sep40" in s ? `sep40 ${s.Sep40[0]}` : `chainlink ${s.Chainlink.join(" ")}`);

/** Why the engine would refuse this policy, in plain words. Empty means it would accept it. */
export function policyProblems(p: PolicyJson): string[] {
  const out: string[] = [];
  const need = (ok: boolean, why: string) => {
    if (!ok) out.push(why);
  };
  const whole = (n: number, lo: number, hi = 2 ** 32 - 1) => Number.isInteger(n) && n >= lo && n <= hi;
  need(whole(p.records, 1, MAX_RECORDS), `records must be 1 to ${MAX_RECORDS}`);
  need(whole(p.min_history, 1, p.records), "min_history must be 1 to records");
  need(whole(p.max_dev_bps, 1), "max_dev_bps must be above 0");
  need(whole(p.max_age, 1, Number.MAX_SAFE_INTEGER), "max_age must be above 0");
  need(p.refs.length <= MAX_REFS, `at most ${MAX_REFS} second prices`);
  need(
    p.refs.every((r) => whole(r.max_age, 1, Number.MAX_SAFE_INTEGER)),
    "every second price needs a max_age above 0",
  );
  need(
    p.refs.every((r) => !("Sep40" in r.source) || r.source.Sep40[0] !== p.feed),
    "the feed cannot be its own second price",
  );
  need(
    new Set(p.refs.map((r) => sourceKey(r.source))).size === p.refs.length,
    "each second price must be a different source",
  );
  need(whole(p.ref_max_dev_bps, 1), "ref_max_dev_bps must be above 0");
  need(
    !p.refs.length || p.ref_max_dev_bps <= maxRefDev(p.band_bps),
    `with a second price, ref_max_dev_bps must be at most ${maxRefDev(p.band_bps)} at a band of ${p.band_bps}`,
  );
  need(!p.require_ref || p.refs.length > 0, "require_ref needs a second price");
  need(p.level === 2 || p.level === 4, "level must be 2 or 4");
  need(whole(p.min_hold_ledgers, 1), "min_hold_ledgers must be above 0");
  need(whole(p.normal_rounds, 1, MAX_RECORDS + 1), `normal_rounds must be 1 to ${MAX_RECORDS + 1}`);
  need(whole(p.band_bps, 1, p.max_dev_bps), "band_bps must be 1 to max_dev_bps");
  return out;
}
