// One pool's live state, read from testnet without a wallet.
import { addr, simulate, stellarAsset, u32 } from "./chain";

interface PolicyOnChain { feed: string; feed_asset: [string, string]; records: number; min_history: number; max_dev_bps: number; max_age: bigint; refs: unknown[]; require_ref: boolean; level: number; min_hold_ledgers: number; normal_rounds: number; band_bps: number }
interface Verdict { tripped: boolean; reason: number; current: bigint; median: bigint; dev_bps: number }
export interface Incident { id: number; mode: number; price: bigint; baseline: bigint; dev_bps: number; opened_ledger: number; opened_ts: bigint; closed_ledger: number; outcome: number; prev_status: number; new_status: number }
export interface State { ledger: number; status: number; mode: number | null; policy: PolicyOnChain | null; verdict: Verdict | null; lastTs: number | null; decimals: number; open: Incident | null; incidents: Incident[]; count: number }

/** Incidents fetched, newest first. */
export const SHOWN = 5;

export async function readState(pool: string, engine: string, asset: string): Promise<State> {
  const key = [addr(pool), addr(asset)];
  const [cfg, mode, policy, n, open] = await Promise.all([
    simulate<{ status: number }>(pool, "get_config"),
    simulate<number | null>(engine, "mode", key),
    simulate<PolicyOnChain | null>(engine, "policy", key),
    simulate<number>(engine, "incident_count"),
    simulate<Incident | null>(engine, "open_incident", key),
  ]);
  const p = policy.value ?? null;
  const ids = Array.from({ length: Math.min(n.value, SHOWN) }, (_, i) => n.value - i);
  const [verdict, feed, incidents] = await Promise.all([
    p && simulate<Verdict>(engine, "check", key).then((r) => r.value),
    p && Promise.all([simulate<{ timestamp: bigint } | null>(p.feed, "lastprice", [stellarAsset(asset)]), simulate<number>(p.feed, "decimals")]),
    Promise.all(ids.map((id) => simulate<Incident>(engine, "incident", [u32(id)]).then((r) => r.value))),
  ]);
  return {
    ledger: cfg.ledger, status: cfg.value.status, mode: mode.value ?? null, policy: p, verdict, open: open.value ?? null, incidents, count: n.value,
    lastTs: feed?.[0].value ? Number(feed[0].value.timestamp) : null, decimals: feed?.[1].value ?? 14,
  };
}
