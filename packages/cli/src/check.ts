// Would the lock refuse this price now, and why? One asset or one Blend pool on Stellar's main network. Reads only.
// The answers are those of the site's /api/price and /api/verdict, run on this computer: the same reads and the same frozen rule
// (packages/web/src/lib/decide.ts, imported unchanged). No key, no account, nothing is signed or sent.
import { Address, StrKey, xdr } from "@stellar/stellar-sdk";
// The site's own code, imported by relative path (there is no workspace link) and bundled into dist/cli.mjs.
// The site, this command and the MCP server run one copy of the rule and the reads, so their answers can't differ.
import { KNOWN_V2_POOLS } from "../../census/src/pool";
import { liveTransport, type Transport } from "../../census/src/transport";
import { answer as priceApi } from "../../web/src/api/price";
import { answer as verdictApi, type judgeAll } from "../../web/src/api/verdict";
import type { PriceAnswer } from "../../web/src/lib/price-answer";

export interface Opts {
  transport?: Transport;
  clock?: () => number;
}

/** The refusals of the price check in contracts/firebreak-check/src/lib.rs, as docs/ANY-APP.md lists them. */
export const REFUSALS: Record<number, { name: string; meaning: string; reasons: string[] }> = {
  7302: {
    name: "Abnormal",
    meaning: "The price has just jumped, or the second source shows another one.",
    reasons: ["jumped", "sources_differ", "Deviation", "RefDivergence"],
  },
  7303: {
    name: "CannotJudge",
    meaning: "The feed is silent, its price is too old, or earlier prices are missing.",
    reasons: [
      "too_old",
      "cannot_judge",
      "Stale",
      "ShortHistory",
      "NoPrice",
      "BadData",
      "feed_unreadable",
      "source_unknown",
      "pool_has_no_price",
    ],
  },
  7304: {
    name: "NoSecondSource",
    meaning: "No second source has a fresh price.",
    reasons: ["no_second_source", "second_source_missing"],
  },
};
export const codeOf = (reason: string) =>
  Number(Object.entries(REFUSALS).find(([, r]) => r.reasons.includes(reason))?.[0] ?? 7303);

/** A 200 answer of /api/verdict. */
export type PoolAnswer = Awaited<ReturnType<typeof judgeAll>>;
/** A failed answer of either API: why nothing was judged. */
type Failure = { error: string; message: string };

/** What the lock would do with one price now. `refuses` is null when nothing could be read, so nothing is known.
 * `answer` is the answer of /api/price or /api/verdict, unchanged. */
export type Result = { target: string; code: number | null; line: string } & (
  | { kind: "asset"; refuses: boolean; answer: PriceAnswer }
  | { kind: "pool"; refuses: boolean; answer: PoolAnswer }
  | { kind: "asset" | "pool"; refuses: null; answer: Failure }
);
const refusal = (reason: string) => {
  const code = codeOf(reason);
  return { code, text: `${code} ${REFUSALS[code].name}` };
};

/** Runs one API call and also returns the error line it logged. The site keeps that line out of its public answer (it can hold
 * a node's own error text); on the user's own computer it helps, so the command prints it as the cause. */
async function withCause<T>(work: () => Promise<T>): Promise<[T, string | null]> {
  const was = console.error;
  let cause: string | null = null;
  // shortcut: catches the API's own console.error line, enough while the API logs one cause per answer.
  console.error = (...a: unknown[]) => {
    cause = a.slice(1).map(String).join(" ") || String(a[0]);
  };
  try {
    return [await work(), cause];
  } finally {
    console.error = was;
  }
}

function failed(target: string, kind: Result["kind"], body: Failure, cause: string | null): Result {
  const why = `${body.message}${cause ? ` Cause: ${cause}.` : ""}`;
  return { target, kind, refuses: null, code: null, line: `${target}: CAN'T TELL. ${why}`, answer: body };
}

function assetResult(target: string, body: PriceAnswer): Result {
  const ok = body.verdict === "ok";
  const r = ok ? null : refusal(body.reason);
  const s = body.second_source;
  const second = s?.price ? ` Second source ${s.price} ${s.unit}, ${s.age_seconds} s old, ${s.name}.` : "";
  // Drop the explanation's first sentence: it repeats the headline that starts this line.
  const why = String(body.explanation).split(". ").slice(1).join(". ") || body.explanation;
  const line =
    `${body.asset}: ${ok ? "the lock would let it through now" : `the lock would refuse now (${r!.text})`}. ${why}` +
    (body.price === null
      ? `\n  ${body.feed.name}. Ledger ${body.ledger}, ${body.time}.`
      : `\n  Now ${body.price} ${body.unit}, ${body.age_seconds} s old; lowest ${body.low}, highest ${body.high} of the last ${body.feed.prices_read}. ${body.feed.name}.${second}\n  Ledger ${body.ledger}, ${body.time}.`);
  return { target, kind: "asset", refuses: !ok, code: r?.code ?? null, line, answer: body };
}

function poolResult(target: string, body: PoolAnswer): Result {
  // An asset the pool values at a fixed 1 has no price feed, so there is nothing for the lock to check.
  const checked = body.assets.filter((a) => a.reason !== "no_feed");
  const refused = checked.filter((a) => a.verdict !== "ok");
  const each = body.assets.map((a) => {
    if (a.reason === "no_feed") return `  ${a.symbol}: not checked. ${a.explanation}`;
    if (a.verdict === "ok")
      return `  ${a.symbol}: passes. ${a.explanation}${a.distance_from_median_pct === null ? "" : ` ${a.distance_from_median_pct}% from the median.`}`;
    return `  ${a.symbol}: refused, ${refusal(a.reason).text}. ${a.explanation}`;
  });
  const name = body.name ? `${body.name} (${body.pool})` : body.pool;
  const head = !checked.length
    ? `${name}: no price to check. The lock has nothing to refuse.`
    : refused.length
      ? `${name}: the lock would refuse ${refused.map((a) => a.symbol).join(", ")} now.`
      : `${name}: the lock would let every price through now.`;
  const status = `  Pool status ${body.pool_status.code} (${body.pool_status.name ?? "unknown"}), borrowing ${body.pool_status.borrowing_on ? "on" : "off"}. Ledger ${body.ledger}, ${body.time}.`;
  return {
    target,
    kind: "pool",
    refuses: refused.length > 0,
    code: refused.length ? codeOf(refused[0].reason) : null,
    line: [head, ...each, status].join("\n"),
    answer: body,
  };
}

/** A pool's name (FixedV2.1), a pool's address, a token's address or an asset's name (XLM). */
export async function check(target: string, o: Opts = {}): Promise<Result> {
  const named = Object.entries(KNOWN_V2_POOLS).find(([k]) => k.toLowerCase() === target.toLowerCase())?.[1];
  const id = named ?? target;
  if (named || StrKey.isValidContract(id)) {
    const [a, cause] = await withCause(() => verdictApi("GET", `/?pool=${id}`, o));
    if (a.status === 200) return poolResult(target, a.body as PoolAnswer);
    if (a.body.error !== "not_a_pool") return failed(target, "pool", a.body as Failure, cause);
  }
  // Not a pool, so it is an asset: a token's address or a name. `allowed: () => true` turns off the site's per-minute limit,
  // which protects the shared server; here each user reads the network from their own computer.
  const [a, cause] = await withCause(() =>
    priceApi("GET", `/?asset=${encodeURIComponent(target)}`, { ...o, allowed: () => true }),
  );
  return a.status === 200
    ? assetResult(target, a.body as PriceAnswer)
    : failed(target, "asset", a.body as Failure, cause);
}

/** Offline: what a refusal code, or a reason word from an answer, means. Null if it is neither. */
export function explain(codeOrReason: string | number): string | null {
  const n = Number(codeOrReason),
    code = REFUSALS[n] ? n : Object.entries(REFUSALS).find(([, r]) => r.reasons.includes(String(codeOrReason)))?.[0];
  if (code === undefined) return null;
  const r = REFUSALS[Number(code)];
  return `${code} ${r.name}: ${r.meaning} The answers that lead to it: ${r.reasons.join(", ")}.`;
}

export const NOTICE =
  "Read-only, nothing signed. It warns only and stops nothing; the price can change between this answer and a payment. The rule misses some attacks and gives false alarms. Unaudited, not advice.";

/** Lock v3 of the demos, deployments/testnet-lock-v3.json new_lock. */
export const LOCK_V3 = "CCQLTOYU4SFDXSCOEI7EHPMBRAY5NZRIIERUHCLP2JEYQNFUTNCPUE3Z";
const TESTNET_RPC = "https://soroban-testnet.stellar.org";
/** One entry of an RPC getLedgerEntries answer. */
interface Entry {
  xdr: string;
  liveUntilLedgerSeq: number;
}

/** Until when the test network keeps lock v3 (its instance or its code, whichever ends first), as one line. Null if it can't be read. */
export async function lockTtl(o: Opts = {}): Promise<string | null> {
  const t = o.transport ?? liveTransport({}, 3);
  try {
    const get = async (k: xdr.LedgerKey) =>
      ((await t.rpc(TESTNET_RPC, "getLedgerEntries", { keys: [k.toXDR("base64")] })) as { entries: Entry[] })
        .entries[0];
    const inst = await get(
      xdr.LedgerKey.contractData(
        new xdr.LedgerKeyContractData({
          contract: new Address(LOCK_V3).toScAddress(),
          key: xdr.ScVal.scvLedgerKeyContractInstance(),
          durability: xdr.ContractDataDurability.persistent,
        }),
      ),
    );
    const { val } = xdr.expectUnionVariant(
      xdr.LedgerEntryData.fromXDR(inst.xdr, "base64"),
      "contractData",
    ).contractData;
    const { executable } = xdr.expectUnionVariant(val, "scvContractInstance").instance;
    const hash = xdr.expectUnionVariant(executable, "contractExecutableWasm").wasmHash;
    const code = await get(xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash })));
    const now = (await t.rpc(TESTNET_RPC, "getLatestLedger", {})) as { sequence: number; closeTime: string };
    const last = Math.min(inst.liveUntilLedgerSeq, code.liveUntilLedgerSeq);
    // An estimate: the test network closes a ledger about every 5 s. scripts/ttl.ts lists every demo contract.
    const day = new Date((Number(now.closeTime) + (last - now.sequence) * 5) * 1000).toLocaleDateString("en-CA", {
      timeZone: "Asia/Kolkata",
    });
    return `lock v3 stays on the test network until about ${day} (ledger ${last}, at about 5 s a ledger).`;
  } catch {
    return null;
  }
}
