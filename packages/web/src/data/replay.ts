// Replay report: written by crates/replay-lab to target/replay/yieldblox-2026-02.json (SCOPE-V2 §5.4).
// This file defines the shape the dashboard expects; docs/handoff/web.md mirrors it for the replay owner.

export interface ReplayTx {
  ledger: number;
  hash: string | null;
  label: string;
  ok: boolean;
  error: string | null;
  /** native units drained by this tx, e.g. { USDC: 1000196.7 } */
  drained: Record<string, number>;
  drainedUsd: number | null;
}

export interface ReplayRun {
  id: string; // "baseline" | "guarded_ab" | "guarded_b367" | "guarded_d" | ...
  label: string;
  guarded: boolean;
  tripLedger: number | null;
  freezeLedger: number | null;
  level: number | null;
  txs: ReplayTx[];
  drained: Record<string, number>;
  drainedUsd: number | null;
  savedUsd: number | null;
  headroom: { fromPoison: number | null; fromExploitability: number | null };
  note: string | null;
}

export interface ReplayReport {
  file: string;
  case: string;
  generatedAt: string | null;
  fidelity: { status: string; diff: string[] };
  priceSource: string | null;
  fixtures: { name: string; sha256: string }[];
  runs: ReplayRun[];
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const pick = (o: Obj, ...k: string[]) => { for (const x of k) if (o[x] !== undefined && o[x] !== null) return o[x]; return null; };
const str = (v: unknown) => (typeof v === "string" ? v : null);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);

function amounts(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (isObj(v)) for (const [k, x] of Object.entries(v)) { const n = num(x); if (n !== null) out[k] = n; }
  return out;
}

function parseTx(raw: unknown, i: number): ReplayTx {
  if (!isObj(raw)) throw new Error(`tx #${i} is not an object`);
  const ledger = num(pick(raw, "ledger", "ledger_seq"));
  if (ledger === null) throw new Error(`tx #${i} has no ledger`);
  const result = pick(raw, "ok", "success", "result");
  return {
    ledger,
    hash: str(pick(raw, "hash", "tx_hash", "txHash")),
    label: str(pick(raw, "label", "name", "kind")) ?? `tx ${i + 1}`,
    ok: result === true || result === "ok" || result === "success",
    error: str(pick(raw, "error", "error_code", "errorCode")) ?? (typeof result === "string" && result !== "ok" && result !== "success" ? result : null),
    drained: amounts(pick(raw, "drained", "drained_native", "amounts")),
    drainedUsd: num(pick(raw, "drained_usd", "drainedUsd", "usd")),
  };
}

function parseRun(raw: unknown, i: number): ReplayRun {
  if (!isObj(raw)) throw new Error(`run #${i} is not an object`);
  const id = str(pick(raw, "id", "name", "tier")) ?? `run-${i}`;
  const txs = pick(raw, "txs", "transactions");
  if (!Array.isArray(txs)) throw new Error(`run ${id} has no txs array`);
  const head = pick(raw, "headroom", "headroom_ledgers");
  const g = pick(raw, "guarded");
  return {
    id,
    label: str(pick(raw, "label", "title")) ?? id,
    guarded: typeof g === "boolean" ? g : id !== "baseline",
    tripLedger: num(pick(raw, "trip_ledger", "tripLedger", "fires_at")),
    freezeLedger: num(pick(raw, "freeze_ledger", "freezeLedger", "freeze_lands")),
    level: num(pick(raw, "level")),
    txs: txs.map(parseTx).sort((a, b) => a.ledger - b.ledger),
    drained: amounts(pick(raw, "drained", "drained_native")),
    drainedUsd: num(pick(raw, "drained_usd", "drainedUsd")),
    savedUsd: num(pick(raw, "saved_usd", "savedUsd")),
    headroom: {
      fromPoison: isObj(head) ? num(pick(head, "from_poison", "fromPoison")) : null,
      fromExploitability: isObj(head) ? num(pick(head, "from_exploitability", "fromExploitability")) : null,
    },
    note: str(pick(raw, "note", "label_note")),
  };
}

export function parseReplay(raw: unknown, file: string): ReplayReport {
  if (!isObj(raw)) throw new Error("replay report is not an object");
  const runs = pick(raw, "runs");
  if (!Array.isArray(runs) || runs.length === 0) throw new Error("replay report has no runs");
  const fid = pick(raw, "fidelity");
  const fixtures = pick(raw, "fixtures", "fixture_sha256");
  return {
    file,
    case: str(pick(raw, "case", "id")) ?? "yieldblox-2026-02",
    generatedAt: str(pick(raw, "generated_at", "generatedAt")),
    fidelity: {
      status: (isObj(fid) ? str(pick(fid, "status")) : str(fid)) ?? "UNKNOWN",
      diff: isObj(fid) && Array.isArray(fid.diff) ? fid.diff.map(String) : [],
    },
    priceSource: str(pick(raw, "price_source", "priceSource")),
    fixtures: Array.isArray(fixtures)
      ? fixtures.filter(isObj).map((f) => ({ name: String(f.name ?? f.file ?? ""), sha256: String(f.sha256 ?? "") }))
      : isObj(fixtures) ? Object.entries(fixtures).map(([name, sha256]) => ({ name, sha256: String(sha256) })) : [],
    runs: runs.map(parseRun),
  };
}

/** Cumulative USD drained at each ledger where a tx drained something. Null when the run carries no USD values. */
export function cumulativeUsd(run: ReplayRun): { ledger: number; total: number }[] | null {
  if (!run.txs.some((t) => t.drainedUsd !== null)) return null;
  let total = 0;
  const pts: { ledger: number; total: number }[] = [];
  for (const t of run.txs) {
    if (t.drainedUsd === null || !t.ok) continue;
    total += t.drainedUsd;
    pts.push({ ledger: t.ledger, total });
  }
  return pts;
}

const files = import.meta.glob("../../../../target/replay/*.json", { eager: true, import: "default" });

export function loadReplay(found: Record<string, unknown> = files): { report: ReplayReport | null; error: string | null } {
  const key = Object.keys(found).find((k) => k.endsWith("yieldblox-2026-02.json"));
  if (!key) return { report: null, error: null };
  try {
    return { report: parseReplay(found[key], "target/replay/yieldblox-2026-02.json"), error: null };
  } catch (e) {
    return { report: null, error: (e as Error).message };
  }
}

/** The real 22 Feb 2026 on-chain sequence, as listed in docs/SCOPE-V2.md §1.1 (each row is a mainnet tx). */
export const ONCHAIN_TIMELINE = [
  { ledger: 61339940, utc: "2026-02-21 23:38:51", step: "Sell offer 1.2185 USTRY @107 USDC", hash: "09e1a9d1197c9bf0af4e87da328c4f2d5eb49b487630aa61991fb5c1c4637cdb", kind: "setup" },
  { ledger: 61340263, utc: "2026-02-22 00:10:21", step: "Price-setting buy: 0.0501003 USTRY for 5.3475699 USDC", hash: "60fe039e96e88402d175c8de68e80651874ab125880dd384a1636914ba95bef1", kind: "poison" },
  { ledger: 61340315, utc: "2026-02-22 00:15:22", step: "Reflector set_price #1 (poisoned 00:15 window)", hash: "56466ad66cd5c49a251b9f1c7c0cf6b1b2f62d121b58ff856e2b43673b22be51", kind: "oracle" },
  { ledger: 61340367, utc: "2026-02-22 00:20:27", step: "Reflector set_price #2 (exploit becomes possible)", hash: "a37492555ca2d6c9803718665dba28b2f72a4236277c8dfcb36bf508880d96b3", kind: "oracle" },
  { ledger: 61340381, utc: "2026-02-22 00:21:51", step: "Supply 1 (USTRY collateral)", hash: "b810ba4a8d7547bb024f17b58c32cc644533176206d0f8178d4ba0a545cb7597", kind: "attack" },
  { ledger: 61340384, utc: "2026-02-22 00:22:09", step: "Borrow 1: 1,000,196.70 USDC", hash: "ae721cacee382bdecac8d2c47286ecd42cb4711f658bb2aec7cba60dc64a31ff", kind: "borrow" },
  { ledger: 61340405, utc: "2026-02-22 00:24:10", step: "Supply 2", hash: "81f304ae627ba294df0f9c0708a58a2fe770b39d65f8cd0efe1d7d6d6cc885a6", kind: "attack" },
  { ledger: 61340408, utc: "2026-02-22 00:24:27", step: "Borrow 2: 61,249,278.31 XLM", hash: "3e81a3f7b6e17cc22d0a1f33e9dcf90e5664b125b9e61f108b8d2f082f2d4657", kind: "borrow" },
] as const;
