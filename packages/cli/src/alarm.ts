// The lender alarm's logic, shared by `firebreak-check watch` and the site's #/alarm page. No node imports here.
// It reads an answer of /api/verdict (the frozen rule, as the lock runs it) and one address's own supply in one pool. It only warns.
import { Chain, MAINNET_RPC_BACKUP } from "../../census/src/chain";
import { holdingsOf, poolNow, positionKey, readPositions } from "../../census/src/account";
import type { Transport } from "../../census/src/transport";
import { codeOf, REFUSALS } from "./check";

type Body = Record<string, any>;

/** One reading of a pool: which prices the rule would refuse, and when the newest price round was made. */
export interface Round {
  pool: string;
  name: string | null;
  ledger: number;
  /** Unix seconds of the newest price round of the pool's feeds, null if no feed gave one. */
  round: number | null;
  age_seconds: number | null;
  refused: { symbol: string; code: number; name: string; why: string }[];
  checked: number;
}

/** From a 200 answer of /api/verdict. An asset the pool counts as exactly 1 has no price, so no lock checks it. */
export function roundOf(body: Body): Round {
  const checked = (body.assets as Body[]).filter((a) => a.reason !== "no_feed");
  const feeds = checked.filter((a) => a.feed?.time);
  const newest = feeds.length ? feeds.reduce((a, b) => (b.feed.time > a.feed.time ? b : a)) : null;
  return {
    pool: body.pool,
    name: body.name ?? null,
    ledger: body.ledger,
    round: newest?.feed.time ?? null,
    age_seconds: newest?.feed.age_seconds ?? null,
    refused: checked
      .filter((a) => a.verdict !== "ok")
      .map((a) => {
        const code = codeOf(a.reason);
        return { symbol: a.symbol, code, name: REFUSALS[code].name, why: a.explanation };
      }),
    checked: checked.length,
  };
}

const said = (r: Round | null) => (r ? r.refused.map((x) => `${x.symbol} ${x.code}`).join() : "");
/** Alert when the rule starts to refuse a price, or refuses another one. Not again while the same refusal goes on. */
export const isAlert = (before: Round | null, now: Round) => now.refused.length > 0 && said(before) !== said(now);

export const poolName = (r: Round) => (r.name ? `${r.name} (${r.pool})` : r.pool);
export const ist = (unix: number) =>
  `${new Date(unix * 1000).toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" })} IST`;

/** One line for a reading. */
const roundText = (r: Round) =>
  r.round === null ? "no price round read" : `round of ${ist(r.round)}, ${r.age_seconds} s old`;
export function verdictLine(r: Round): string {
  const round = roundText(r);
  const says = !r.checked
    ? "no price to check"
    : r.refused.length
      ? `the rule would refuse ${r.refused.map((x) => `${x.symbol} (${x.code} ${x.name})`).join(", ")}`
      : "the rule would let every price through";
  return `${round}, ledger ${r.ledger}: ${says}.`;
}

/** What one address has supplied to one pool now, interest included, at the pool's own price. Debt is not taken off. */
export interface Supply {
  address: string;
  tokens: { symbol: string; amount: number; usd: number | null }[];
  /** Leaves out what has no price. */
  usd: number;
  ledger: number;
}

/** Reads only: the address's entry in the pool, and the pool's reserves. */
export async function readSupply(t: Transport, pool: string, address: string): Promise<Supply> {
  const c = new Chain(t, MAINNET_RPC_BACKUP);
  const r = (await t.rpc(c.rpcUrl, "getLedgerEntries", { keys: [positionKey(pool, address)] })) as {
    entries?: { xdr: string }[];
    latestLedger: number;
  };
  const entry = r.entries?.[0]?.xdr;
  if (!entry) return { address, tokens: [], usd: 0, ledger: r.latestLedger };
  const now = await poolNow(c, pool);
  const tokens = holdingsOf(readPositions(entry), now.reserves)
    .filter((h) => h.lent > 0)
    .map((h) => ({ symbol: h.symbol ?? h.asset, amount: h.lent, usd: h.price === null ? null : h.lent * h.price }));
  return { address, tokens, usd: tokens.reduce((s, x) => s + (x.usd ?? 0), 0), ledger: r.latestLedger };
}

const money = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const amount = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 7 });
export function supplyLine(s: Supply): string {
  if (!s.tokens.length) return `${s.address} has supplied nothing to this pool (ledger ${s.ledger}).`;
  const [one] = s.tokens;
  if (s.tokens.length === 1)
    return `${s.address} has supplied ${amount(one.amount)} ${one.symbol} here, ${one.usd === null ? "with no price now" : `worth ${money(one.usd)} at the pool's own price`} (ledger ${s.ledger}).`;
  const each = s.tokens.map(
    (x) => `${amount(x.amount)} ${x.symbol} (${x.usd === null ? "no price now" : money(x.usd)})`,
  );
  return `${s.address} has supplied ${each.join(", ")} here, ${money(s.usd)} in all at the pool's own prices (ledger ${s.ledger}).`;
}

export const ALERT_NOTE = "A warning only: nothing was stopped, and the rule also gives false alarms. Not advice.";

/** The alert as text, and as the short JSON sent to the user's own webhook. */
export function alertOf(r: Round, s: Supply | null) {
  const text = `${poolName(r)}: the lock's rule would refuse ${r.refused.map((x) => `${x.symbol} (${x.code} ${x.name}: ${x.why})`).join("; ")} (${roundText(r)}, ledger ${r.ledger}). ${ALERT_NOTE}`;
  return {
    text,
    json: {
      text,
      pool: r.pool,
      name: r.name,
      ledger: r.ledger,
      round_time: r.round,
      refused: r.refused.map(({ symbol, code, name }) => ({ symbol, code, name })),
      ...(s && { address: s.address, supplied_usd: Math.round(s.usd * 100) / 100 }),
    },
  };
}
