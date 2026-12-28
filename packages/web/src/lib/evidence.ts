// Rebuilds the hash an engine stored when it froze a pool, from what the feed and the engine still show in public.
import { nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { addr, type Chain } from "../../../census/src/chain";
import { type EvidenceInput, evidenceBytes } from "../../../sdk/src/evidence";
import type { Incident } from "../../../sdk/src/firebreak";
import { hex } from "./helpers";

export interface EvidenceResult {
  result: "match" | "differs" | "gone";
  why?: string;
  rounds?: EvidenceInput["rounds"];
}
type Policy = EvidenceInput["policy"] & { feed: string; feed_asset: ["Stellar" | "Other", string]; refs: unknown[] };

const symbol = (s: string) => xdr.ScVal.scvSymbol(s);
const assetVal = ([kind, id]: Policy["feed_asset"]) =>
  xdr.ScVal.scvVec([symbol(kind), kind === "Stellar" ? addr(id) : symbol(id)]);
/** The rule reads at most this many rounds. */
const MAX_ROUNDS = 20;
const gone = (why: string): EvidenceResult => ({ result: "gone", why });

/**
 * "differs" only when nothing the hash covers has been written since the freeze, so the numbers read now are the ones the engine had.
 * Anything less certain is "gone".
 */
export async function checkEvidence(c: Chain, engine: string, i: Incident): Promise<EvidenceResult> {
  if (!i.evidence_hash) throw new Error("This incident has no evidence hash.");
  const want = hex(i.evidence_hash);
  const kept = await c.dataAt(engine, xdr.ScVal.scvVec([symbol("Policy"), addr(i.pool), addr(i.asset)]));
  if (!kept || kept.written > i.opened_ledger) return gone("The policy was changed after this freeze.");
  const policy = kept.value as Policy;
  // shortcut: second prices are not rebuilt, because a feed only shows their latest. Needs ledger history once a policy uses them.
  if (policy.refs.length)
    return gone("This policy also uses second prices, and their old values are not public any more.");

  const asset = assetVal(policy.feed_asset),
    size = Math.min(MAX_ROUNDS, Math.max(policy.normal_rounds, policy.records + 1));
  // Our test feed keeps 64 rounds in one entry, more than it hands out in one call. Other feeds are asked the standard question.
  const [stored, resolution] = await Promise.all([
    c.dataAt(policy.feed, xdr.ScVal.scvVec([symbol("Hist"), asset])),
    c.call(policy.feed, "resolution"),
  ]);
  const answer = stored ? null : await c.call(policy.feed, "prices", asset, nativeToScVal(MAX_ROUNDS, { type: "u32" }));
  const list = (stored ? stored.value : answer?.ok ? answer.value : null) as EvidenceInput["rounds"] | null;
  if (!list || !resolution.ok) return gone("The feed doesn't show its rounds any more.");

  for (let from = 0; from < list.length; from++) {
    // The round that caused the freeze came first in the list at that time.
    if (list[from].price !== i.price) continue;
    // A feed may give one round more or fewer than asked.
    for (const n of new Set([size, size + 1, size - 1].map((x) => Math.min(x, MAX_ROUNDS, list.length - from)))) {
      const rounds = list.slice(from, from + n).map(({ price, timestamp }) => ({ price, timestamp }));
      const bytes = evidenceBytes({
        opened_ts: i.opened_ts,
        resolution: BigInt(resolution.value as number),
        policy,
        rounds,
      });
      if (hex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))) === want)
        return { result: "match", rounds };
    }
  }
  if (stored && stored.written < i.opened_ledger && kept.written < i.opened_ledger)
    return {
      result: "differs",
      why: "Neither the feed's rounds nor the policy were written since the freeze, and they don't give the stored hash.",
    };
  return gone("The feed has published new rounds since, and no longer shows the ones behind this freeze.");
}
