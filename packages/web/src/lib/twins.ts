import type { Tx } from "./data";

/** Two test pools on one price feed, only one of them with Firebreak. Written as `twins` in deployments/testnet.json by scripts/twins.ts, types in scripts/lib.ts. */
export type Pool = "control" | "protected";
export interface TwinStep {
  part: "attack" | "honest";
  pool: Pool | "both";
  step: string;
  observed: string;
  pool_status: string;
  tx: Tx;
  /** Which of `loans` this step asks for. */ loan?: number;
}
export interface RaceRound {
  price: Tx;
  borrow: Tx;
  trigger: Tx;
  winner: "firebreak" | "attacker";
  lent_usd: number;
  borrow_seconds: number;
  trigger_seconds: number;
}
export interface Twins {
  contracts: Record<"control_pool" | "protected_pool", { id: string }>;
  /** What was made smaller or simpler than in February. */
  scale: string;
  loans: { usd: number }[];
  steps: TwinStep[];
  summary: Record<Pool, { lent_usd: number; refused_usd: number }>;
  /** The bot against an attacker who doesn't wait for it. Absent until it has been run. */
  race?: { rules: string; rounds: RaceRound[] };
}

export const isTx = (t: Partial<Tx> | undefined) =>
  /^[0-9a-f]{64}$/.test(t?.hash ?? "") && typeof t?.ok === "boolean" && !Number.isNaN(Date.parse(t.closed_at ?? ""));
export const isId = (v: unknown) => typeof v === "string" && /^C[A-Z2-7]{55}$/.test(v);

/** The record if the story is complete, else null, and then the site shows nothing. A half-run race is left out. */
export function asTwins(x: unknown): Twins | null {
  const t = x as Partial<Twins> | null | undefined;
  const { control_pool: a, protected_pool: b } = t?.contracts ?? {};
  if (!t || !isId(a?.id) || !isId(b?.id) || a!.id === b!.id || typeof t.scale !== "string") return null;
  if (
    !Array.isArray(t.steps) ||
    !t.steps.length ||
    !t.steps.every(
      (s) =>
        ["attack", "honest"].includes(s?.part) &&
        ["control", "protected", "both"].includes(s.pool) &&
        typeof s.step === "string" &&
        isTx(s.tx),
    )
  )
    return null;
  if (
    !t.steps.some((s) => s.part === "attack" && s.pool === "both") ||
    !Array.isArray(t.loans) ||
    !t.loans.every((l) => Number.isFinite(l?.usd))
  )
    return null;
  if (
    ![t.summary?.control, t.summary?.protected].every(
      (s) => Number.isFinite(s?.lent_usd) && Number.isFinite(s?.refused_usd),
    )
  )
    return null;
  const rounds = t.race?.rounds;
  const raced =
    typeof t.race?.rules === "string" &&
    Array.isArray(rounds) &&
    rounds.length > 0 &&
    rounds.every(
      (r) =>
        ["firebreak", "attacker"].includes(r?.winner) &&
        Number.isFinite(r.lent_usd) &&
        [r.price, r.borrow, r.trigger].every(isTx),
    );
  return { ...(t as Twins), race: raced ? t.race : undefined };
}
