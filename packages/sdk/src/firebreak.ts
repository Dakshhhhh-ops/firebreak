// Names, types and readers for the policy engine and the guardian. Same as contracts/firebreak-policy/src/types.rs.
import type { Args, Chain } from "./chain.ts";

export const POLICY_ERROR = {
  NoPolicy: 1,
  InvalidPolicy: 2,
  NotTripped: 3,
  AlreadyOpen: 4,
  NoOpenIncident: 5,
  HoldNotElapsed: 6,
  NotRecovered: 7,
  GuardianRejected: 8,
  GuardianNotReady: 9,
  TooManyPolicies: 10,
  AlreadyFrozen: 11,
  EvidenceUnusable: 12,
  DaoOnly: 13,
  OtherAssetTripping: 14,
} as const;
export const GUARDIAN_ERROR = {
  UnknownTarget: 1,
  LevelNotAllowed: 2,
  UnstableLevel: 3,
  PolicyLaneDisabled: 4,
  StatusReadbackMismatch: 5,
  PoolRejected: 6,
  UnknownStatusAdmin: 7,
  WrongOwner: 8,
} as const;
export const Mode = { Shadow: 0, Active: 1 } as const;
export const Outcome = { Open: 0, Recovered: 1, Resolved: 2, Superseded: 3 } as const;

export interface Incident {
  id: number;
  pool: string;
  asset: string;
  mode: number;
  reason: number;
  price: bigint;
  baseline: bigint;
  dev_bps: number;
  refs: number;
  /** `recover` never closes it. */
  dao_only: boolean;
  /** The guardian's hold behind the freeze, 0 in Shadow. */
  hold: number;
  opened_ledger: number;
  opened_ts: bigint;
  prev_status: number;
  new_status: number;
  closed_ledger: number;
  outcome: number;
  /** See evidenceHash(). Missing on engines from before 24 Dec 2026. */
  evidence_hash?: Uint8Array;
}
/** `reason` of check() when a policy needs a reference and none is fresh. 0 to 6 are the reasons of an incident. */
export const NO_REFERENCE = 7;

/** What check() answers. Only reason 0 means the price is normal; from 3 on it could not be judged. */
export interface Check {
  tripped: boolean;
  reason: number;
  current: bigint;
  median: bigint;
  baseline: bigint;
  dev_bps: number;
  history: number;
  refs_used: number;
  ref_dev_bps: number;
}

/** A freeze the engine may still lift. */
export interface Hold {
  id: number;
  prev_status: number;
  set_status: number;
}
export type Target = Args & { pool: string; asset: string };

/** "DaoOnly (13)" for a policy engine error code. */
export const policyErrorName = (code: number) => {
  const name = Object.entries(POLICY_ERROR).find(([, c]) => c === code)?.[0];
  return name ? `${name} (${code})` : `error ${code}`;
};

export const readIncident = (c: Chain, engine: string, id: number) =>
  c.view<Incident | undefined>(engine, "incident", { id });
export const readOpenIncident = (c: Chain, engine: string, t: Target) =>
  c.view<Incident | undefined>(engine, "open_incident", t);
/** Assets with a policy on the pool. */
export const readAssets = (c: Chain, engine: string, pool: string) => c.view<string[]>(engine, "assets", { pool });
export const readHold = (c: Chain, guardian: string, pool: string) =>
  c.view<Hold | undefined>(guardian, "hold", { pool });
/** 0 if the engine holds no freeze on the pool. */
export const readHoldId = (c: Chain, guardian: string, pool: string) => c.view<number>(guardian, "hold_id", { pool });

/** Why the lock refuses, by the number in its answer. Same order as `Why` in contracts/firebreak-door/src/lib.rs. */
export const LOCK_WHY = [
  "",
  "NoRule",
  "Abnormal",
  "CannotJudge",
  "NoSecondSource",
  "PoolPriceDiffers",
  "EngineFailed",
] as const;
/** The lock said `Refused`: its transaction succeeded, and nothing was lent. */
export class RefusedError extends Error {
  readonly asset: string;
  readonly why: number;
  constructor(asset: string, why: number) {
    super(`Refused by the lock, nothing was lent: ${LOCK_WHY[why] ?? `reason ${why}`} for ${asset}`);
    this.asset = asset;
    this.why = why;
  }
}
/**
 * Reads the lock's answer to `submit` or `flash_loan`, the `value` of `Chain.invoke`. The network counts a refusal as a success,
 * so an app that sends a request through the lock must call this: it throws `RefusedError` on `Refused`, and returns on `Done`.
 */
export function lockDone(value: unknown): void {
  const [outcome, asset, why] = Array.isArray(value) ? value : [];
  if (outcome === "Refused") throw new RefusedError(String(asset), Number(why));
  if (outcome !== "Done")
    throw new Error(
      `not an answer of the lock: ${JSON.stringify(value, (_, v) => (typeof v === "bigint" ? String(v) : v))}`,
    );
}
