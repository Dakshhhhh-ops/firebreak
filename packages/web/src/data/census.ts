// Census snapshot: written by packages/census (`make census`).
// The parser is tolerant of snake_case / camelCase because the census shape is owned by another package.

export type Coverage = "Covered" | "NotCovered" | "AdminLocked" | "Unknown";

export interface CensusPool {
  id: string;
  name: string;
  kind: string; // "blend_pool" | "defindex_vault" | ...
  admin: string | null;
  adminType: string | null; // governor | classic_locked | multisig | contract | ...
  /** null = no emergency path exists or not measured; see delayNote */
  delayLedgers: number | null;
  delayNote: string | null;
  status: number | null;
  q4wPct: number | null;
  oracle: string | null;
  coverage: Coverage;
  evidence: string | null;
}

export interface CensusSnapshot {
  origin: "census" | "spec-sample";
  file: string | null;
  takenAt: string | null;
  ledger: number | null;
  network: string;
  pools: CensusPool[];
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

function pick(o: Obj, ...keys: string[]): unknown {
  for (const k of keys) if (o[k] !== undefined && o[k] !== null) return o[k];
  return null;
}
const str = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : null);
function num(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
}

function parseCoverage(v: unknown): Coverage {
  const s = str(v)?.toLowerCase().replace(/[^a-z]/g, "");
  if (s === "covered") return "Covered";
  if (s === "notcovered") return "NotCovered";
  if (s === "adminlocked") return "AdminLocked";
  return "Unknown";
}

function parseDelay(p: Obj): number | null {
  const direct = num(pick(p, "emergency_delay_ledgers", "emergencyDelayLedgers", "delay_ledgers", "delayLedgers"));
  if (direct !== null) return direct;
  const gov = pick(p, "governor", "governance", "settings");
  if (isObj(gov)) {
    const parts = ["vote_delay", "vote_period", "timelock"].map((k) => num(pick(gov, k, k.replace(/_(\w)/g, (_, c) => c.toUpperCase()))));
    if (parts.every((x) => x !== null)) return (parts as number[]).reduce((a, b) => a + b, 0);
  }
  const d = pick(p, "emergency_delay", "emergencyDelay");
  if (isObj(d)) return num(pick(d, "ledgers", "total_ledgers", "totalLedgers"));
  return num(d);
}

export function parseCensusPool(raw: unknown, i: number): CensusPool {
  if (!isObj(raw)) throw new Error(`census pool #${i} is not an object`);
  const id = str(pick(raw, "id", "contract", "address", "pool", "vault"));
  if (!id) throw new Error(`census pool #${i} has no id`);
  const q4w = num(pick(raw, "q4w_pct", "q4wPct", "q4w_percent", "q4w"));
  const delayRaw = pick(raw, "emergency_delay", "emergencyDelay");
  return {
    id,
    name: str(pick(raw, "name", "label")) ?? id,
    kind: str(pick(raw, "kind", "type", "target_type", "targetType")) ?? "blend_pool",
    admin: str(pick(raw, "admin", "emergency_manager", "emergencyManager")),
    adminType: str(pick(raw, "admin_type", "adminType", "admin_kind", "adminKind")),
    delayLedgers: parseDelay(raw),
    delayNote: str(pick(raw, "emergency_delay_note", "delay_note", "delayNote")) ?? (typeof delayRaw === "string" ? delayRaw : null),
    status: num(pick(raw, "status", "pool_status", "poolStatus")),
    // q4w may be given as a fraction (0.424) or a percent (42.4)
    q4wPct: q4w === null ? null : q4w <= 1 && !("q4w_pct" in raw || "q4wPct" in raw) ? q4w * 100 : q4w,
    oracle: str(pick(raw, "oracle")),
    coverage: parseCoverage(pick(raw, "coverage", "coverage_status", "coverageStatus")),
    evidence: str(pick(raw, "evidence", "evidence_hash", "evidenceHash")),
  };
}

export function parseCensus(raw: unknown, file: string | null): CensusSnapshot {
  const root = Array.isArray(raw) ? { pools: raw } : raw;
  if (!isObj(root)) throw new Error("census snapshot is not an object");
  const list = pick(root, "pools", "targets", "entries");
  if (!Array.isArray(list)) throw new Error("census snapshot has no pools array");
  const vaults = pick(root, "vaults");
  const all = Array.isArray(vaults) ? [...list, ...vaults.map((v) => (isObj(v) ? { kind: "defindex_vault", ...v } : v))] : list;
  return {
    origin: "census",
    file,
    takenAt: str(pick(root, "taken_at", "takenAt", "timestamp", "date")),
    ledger: num(pick(root, "ledger", "ledger_seq", "latest_ledger")),
    network: str(pick(root, "network")) ?? "mainnet",
    pools: all.map(parseCensusPool),
  };
}

/**
 * Readings quoted in docs/SPEC.md section 2 (mainnet RPC + Horizon, ledger 66015084, 16 Dec 2026).
 * Shown only until the census snapshot file exists, and always labelled as such.
 * Truncated IDs stay truncated: the spec does not carry the full value.
 */
export const SPEC_SAMPLE: CensusSnapshot = {
  origin: "spec-sample",
  file: "docs/SPEC.md §2",
  takenAt: "2026-12-16",
  ledger: 66015084,
  network: "mainnet",
  pools: [
    {
      id: "CCCCIQSDILITHMM7PBSLVDT5MISSY7R26MNZXCX4H7J5JQ5FPIYOGYFS",
      name: "YieldBlox v2",
      kind: "blend_pool",
      admin: "CANSYFVMIP7JVYEZQ463Y2I2VLEVNLDJJ4QNZTDBGLOOGKURPTW4A6FQ",
      adminType: "soroban-governor",
      delayLedgers: 120960,
      delayNote: "vote_delay 34,560 + vote_period 51,840 + timelock 34,560",
      status: 3,
      q4wPct: 42.4,
      oracle: "CD74A3C54EKUVEGUC6WNTUPOTHB624WFKXN3IYTFJGX3EHXDXHCYMXXR",
      coverage: "NotCovered",
      evidence: null,
    },
    {
      id: "CAJJZSGM…YBXBD",
      name: "Fixed v2",
      kind: "blend_pool",
      admin: "GAX2VVWVHU5YQY5J3NJBXKHI3FFKZN54BE6GRJCWSIKSBZTQWJJNJMPC",
      adminType: "classic account, master weight 0, no other signers",
      delayLedgers: null,
      delayNote: "none: admin cannot sign (locked)",
      status: 3,
      q4wPct: 6.9,
      oracle: "CCVTVW2C…POATS",
      coverage: "AdminLocked",
      evidence: null,
    },
  ],
};

const files = import.meta.glob("../../../census/snapshots/*.json", { eager: true, import: "default" });

/** Newest snapshot by file name (census-YYYY-MM-DD.json sorts by date), else the labelled spec sample. */
export function loadCensus(found: Record<string, unknown> = files): { snapshot: CensusSnapshot; error: string | null } {
  const names = Object.keys(found).sort();
  const latest = names[names.length - 1];
  if (!latest) return { snapshot: SPEC_SAMPLE, error: null };
  const file = "packages/census/snapshots/" + latest.split("/").pop();
  try {
    return { snapshot: parseCensus(found[latest], file), error: null };
  } catch (e) {
    return { snapshot: SPEC_SAMPLE, error: `${file}: ${(e as Error).message}` };
  }
}

// Blend v2 pool status (pool/src/pool/status.rs) and the severity map from SPEC F2.
export const STATUS: Record<number, { name: string; severity: "active" | "on-ice" | "frozen" | "setup"; meaning: string }> = {
  0: { name: "Admin_Active", severity: "active", meaning: "All actions open (set by admin)." },
  1: { name: "Active", severity: "active", meaning: "All actions open." },
  2: { name: "Admin_On_Ice", severity: "on-ice", meaning: "No new borrows. Withdraw, repay, liquidations continue. Sticky: update_status cannot lower it." },
  3: { name: "On_Ice", severity: "on-ice", meaning: "No new borrows. Backstop-driven: anyone can flip it back to Active with update_status() once the backstop threshold is met." },
  4: { name: "Admin_Frozen", severity: "frozen", meaning: "No supply or borrow. Withdraw and repay stay open." },
  5: { name: "Frozen", severity: "frozen", meaning: "No supply or borrow (backstop q4w ≥ 75%)." },
  6: { name: "Setup", severity: "setup", meaning: "Pool not yet activated." },
};

/** Stellar ledgers close roughly every 5 s; used only to turn a ledger count into a readable duration. */
export const SECONDS_PER_LEDGER = 5;

export function ledgersToHuman(ledgers: number): string {
  const s = ledgers * SECONDS_PER_LEDGER;
  if (s < 120) return `${s} s`;
  if (s < 7200) return `${Math.round(s / 60)} min`;
  if (s < 172800) return `${(s / 3600).toFixed(1)} h`;
  return `${(s / 86400).toFixed(1)} days`;
}
