import { type PriceSource, ROUNDS_NEEDED } from "../../../census/src/prices";
import { KNOWN_V2_POOLS, type PoolRow } from "../../../census/src/pool";
import { policyProblems, type PolicyJson, recommendedRefDev } from "../../../sdk/src/policy";
import type { PolicyCfg } from "./data";

type Numbers = Omit<PolicyJson, "feed" | "feed_asset">;
/** The numbers of a policy without second prices. `ref_max_dev_bps` is set so that one can be added later without the contract refusing. */
export const policyNumbers = (
  c: Pick<
    PolicyCfg,
    "records" | "min_history" | "max_dev_bps" | "max_age" | "min_hold_ledgers" | "normal_rounds" | "band_bps"
  >,
  level = 2,
): Numbers => ({
  records: c.records,
  min_history: c.min_history,
  max_dev_bps: c.max_dev_bps,
  max_age: c.max_age,
  refs: [],
  ref_max_dev_bps: recommendedRefDev(c.band_bps),
  require_ref: false,
  level,
  min_hold_ledgers: c.min_hold_ledgers,
  normal_rounds: c.normal_rounds,
  band_bps: c.band_bps,
});

/** Whether Firebreak's contract gets enough prices from the feed the pool uses. */
export const readable = (s: PriceSource) => s.kind === "feed" && (s.rounds ?? 0) >= ROUNDS_NEEDED;

export const reserveName = (symbol: string | null) => (symbol === "native" ? "XLM" : (symbol ?? "Unnamed token"));

/** Level 2 stops new borrowing, level 4 also new deposits and collateral. Only the admin can end level 4, while Blend's own rule
 * can end level 2. We recommend 4 for the one pool that is lending. */
export const levelFor = (pool: string): 2 | 4 => (pool === KNOWN_V2_POOLS["FixedV2.1"] ? 4 : 2);

/** `second` names a feed for assets that should only trip when that feed disagrees.
 * One policy for each asset whose feed the contract can read. Same shape as `policies` in eval/etherfuse-example.json. */
export function poolPolicies(p: PoolRow, sources: PriceSource[], c: PolicyCfg, second: Record<string, string> = {}) {
  const policies = sources.filter(readable).map((s) => ({
    reserve: reserveName(p.reserves.find((r) => r.asset === s.asset)?.symbol ?? null),
    asset: s.asset,
    policy: {
      feed: s.feed!,
      feed_asset: s.feed_asset![0] === "Stellar" ? { Stellar: s.feed_asset![1] } : { Other: s.feed_asset![1] },
      ...policyNumbers(c, levelFor(p.id)),
      ...(second[s.asset]
        ? {
            refs: [{ source: { Sep40: [second[s.asset], { Stellar: s.asset }] }, max_age: c.max_age }],
            require_ref: true,
          }
        : {}),
    } as PolicyJson,
  }));
  return { policies, problems: policies.flatMap((x) => policyProblems(x.policy).map((why) => `${x.reserve}: ${why}`)) };
}
