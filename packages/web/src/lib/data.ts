// Shapes of the files scripts/build-data.mjs writes. Any of them can be null when the repo doesn't have it yet.
import type { BackstopInfo, PoolRow } from "../../../census/src/pool";

export interface Replay {
  notes: { real: string; reconstructed: string; assumed: string };
  starts: Record<
    "first_bad_round" | "accepted_round",
    { ts: number; ledger: number; seconds_to_each_borrow: number[] }
  >;
  borrowed_usd_without_firebreak: number;
  without_firebreak: Step[];
  response_times: {
    start: "first_bad_round" | "accepted_round";
    delay_s: number;
    froze: boolean;
    borrows_blocked: boolean[];
    blocked_usd: number;
  }[];
}
export interface Step {
  ts: number;
  ledger: number;
  kind: string;
  ok: boolean;
  detail: {
    asset?: string;
    amount?: number;
    usd?: number | null;
    tx?: string;
    ustry_feed?: number | null;
    ustry_pool?: number | null;
  };
}

export interface Incident {
  ts: number;
  cost_usdc: number;
  price: number;
  price_before: number;
  stopped_ts: number;
}

export interface PolicyCfg {
  records: number;
  min_history: number;
  max_dev_bps: number;
  max_age: number;
  resolution: number;
  ref_max_dev_bps: number;
  require_ref: boolean;
  min_hold_ledgers: number;
  normal_rounds: number;
  band_bps: number;
}
export interface Thresholds {
  calibration: {
    days: number;
    rounds: number;
    first_ts: number;
    last_ts: number;
    unresolved_after_ledgers: number;
    pool_assets: string[];
    freezes_pool_assets: number;
  };
  known_bias: string;
  policy: PolicyCfg;
  rule: string[];
}

export interface FreezeRow {
  asset: string;
  pool_asset: boolean;
  known_incident: boolean;
  ts: number;
  ledger: number;
  price: number;
  median: number;
  dev_bps: number;
  /** null when only the DAO can end the freeze. */
  open_secs: number | null;
  outcome: string;
  label: string;
  blend_rule_on_this_round: string;
}
export interface Group {
  assets: number;
  asset_months: number;
  freezes: number;
  freezes_without_known_incident: number;
  freezes_per_asset_month_without_known_incident: number;
  reverted: number;
  moved: number;
  open: number;
  blend_accepted_abnormal_prices: number;
  blend_rounds_refused_for_deviation: number;
}
export interface AttackRow {
  shape: string;
  multiple: number;
  runs: number;
  tripped_before_harmful: number;
  tripped_in_first_harmful_round: number;
  tripped_later: number;
  missed: number;
  blend_rule_let_through: number;
  blend_rule_plus_firebreak_let_through: number;
}
/** The hand check in eval/README.md ("1 known incident, 3 other bad prints, 5 false alarms") covers exactly these stops. If the evaluation changes, the split no longer holds. */
export const handChecked = (own: Group) => own.freezes === 9 && own.freezes_without_known_incident === 8;
export const HAND_CHECK = "the known attack, 3 other wrong prices on the feed, and 5 false alarms (4 of them XLM)";

/** eval/etherfuse-example.json */
interface ExampleRun {
  freezes: number;
  bad_prints_caught: number;
  false_alarms: number;
  frozen_hours: number;
  largest_distance_from_median: { bps: number };
  feeds_more_than_max_dev_bps_apart: { list: { rounds: number; largest_gap_bps: number }[] };
}
export interface PoolExample {
  label: string[];
  feeds_the_pool_reads: {
    reserve: string;
    results: {
      holdout: {
        first_ts: number;
        last_ts: number;
        policy: ExampleRun;
        same_policy_without_the_reference?: ExampleRun;
      };
    };
  }[];
}

/** eval/fixed-v2.1-example.json, reduced by scripts/build-data.mjs. */
interface FixedRun {
  freezes: number;
  false_alarms: number;
  needs_the_dao: number;
  bad_prints_caught: number;
}
export interface FixedExample {
  label: string[];
  pool: string;
  reserves: {
    reserve: string;
    asset: string;
    max_dev_pct: number;
    first_ts: number;
    later_from_ts: number;
    last_ts: number;
    without: FixedRun;
    required: FixedRun | null;
    second_price: string | null;
  }[];
}

/** eval/live-shadow-fixed-v2.1.jsonl, reduced by scripts/pool-log.mjs. */
export interface PoolLog {
  pool: string | null;
  first_live_ts: number | null;
  live: number;
  live_stops: number;
  backfilled: number;
  backfilled_stops: number;
  missing_rounds: number;
}

export interface Results {
  thresholds: string;
  holdout: { file: string; rounds: number; first_ts: number; last_ts: number };
  pool_assets: Group;
  other_assets: Group;
  assets: {
    asset: string;
    pool_asset: boolean;
    asset_months: number;
    freezes: number;
    reverted: number;
    frozen_hours: number;
    blind_pct: number;
    suitability: string;
  }[];
  freezes: FreezeRow[];
  attacks: { harmful_multiple: number; matrix: AttackRow[] };
}

export interface Tx {
  hash: string;
  ledger: number;
  closed_at: string;
  ok: boolean;
  error?: string;
}
export interface Deployment {
  accounts: Record<string, string>;
  contracts: Record<string, { id: string; wasm_sha256: string | null; tx?: string | null; note?: string }>;
  /** Shape asked for in docs/handoff/chain-tools.md. */
  sandbox?: Sandbox;
  status_admin?: StatusAdminRun;
  /** Two pools, one attack. Checked by asTwins in lib/twins.ts before anything is shown. */
  twins?: unknown;
  scenario?: {
    bot?: { response_seconds: number; bot_reported_seconds: number | null }[];
    started_at: string;
    steps: { step: string; expected: string; observed: string; pool_status: string; tx: Tx }[];
  };
}

/** A pool controlled like FixedV2.1, and what its 4-of-7 owners did with it on testnet. Written by scripts/scenario.ts. */
export interface StatusAdminRun {
  copies: { pool: string; status_admin: string; owner: string };
  contracts: Record<
    "pool" | "status_admin" | "guardian" | "policy_engine",
    { id: string; wasm_sha256: string | null; tx?: string | null }
  >;
  multisig: { account: string; signers: string[]; threshold: number };
  steps: { step: string; tx: Tx }[];
}

/** eval/results-with-reference.json, the second experiment. */
type Setting = "no_reference" | "reference_added" | "require_ref";
type Holdout = ({ asset: string; rounds_with_a_fresh_reference_pct: number; bad_prints_in_holdout: number } & Record<
  Setting,
  {
    freezes: number;
    bad_prints_caught: number;
    other_freezes: number;
    list: { ledger: number; known_bad_print: boolean }[];
    tripping_rounds_that_need_the_dao?: number[];
  }
>)[];
export interface Reference {
  ref_max_dev_bps: number;
  at_ref_max_dev_bps_750: { holdout: Holdout };
  holdout: Holdout;
  ustry_incident_with_redstone: { freezes: { ts: number; ref_dev_bps: number }[] };
  attacks: {
    assets: string[];
    matrix: ({ shape: string; multiple: number; runs: number } & Record<
      Setting,
      { on_time: number; late: number; missed: number }
    >)[];
  };
}

export interface Sandbox {
  contracts: Record<"pool" | "guardian" | "policy_engine" | "feed" | "token_usd" | "token_xlm", { id: string }>;
  attack: { collateral: string; borrow: string };
}

/** What each Blend pool status means, and Blend's name for it. */
export const STATUS: Record<number, [string, string]> = {
  0: ["Borrowing is open", "Admin Active"],
  1: ["Borrowing is open", "Active"],
  2: ["New borrowing is stopped", "Admin On Ice"],
  3: ["New borrowing is stopped", "On Ice"],
  4: ["Borrowing and deposits are stopped", "Admin Frozen"],
  5: ["Borrowing and deposits are stopped", "Frozen"],
  6: ["The pool is being set up", "Setup"],
};

export interface Census {
  file: string;
  generated_at: string;
  latest_ledger: number;
  list_complete: boolean;
  guardians_known: string[];
  pools: CensusPool[];
}
/** A census row whose pool and backstop could be read. */
export type CensusPool = PoolRow & {
  status: number;
  backstop: string;
  backstop_q4w_pct: number;
  backstop_data: BackstopInfo;
  status_allowed_now: string[];
};

export interface Shadow {
  first_ts: number;
  last_ts: number;
  first_live_ts: number | null;
  rounds: number;
  backfilled: number;
  live: number;
  judged_live: number;
  judgements: number;
  could_not_judge: number;
  other_thresholds: number;
  missing_rounds: number;
  trips: { asset: string; ts: number; ledger: number; dev_bps?: number }[];
}

export interface History {
  split_ts: number;
  assets: { name: string; pool: boolean; file: string; rounds: number; bytes: number }[];
}
