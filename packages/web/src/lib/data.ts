// Shapes of the files scripts/build-data.mjs writes. Any of them can be null when the repo doesn't have it yet.
export interface Replay {
  notes: { real: string; reconstructed: string; assumed: string };
  starts: Record<"first_bad_round" | "accepted_round", { ts: number; ledger: number; seconds_to_each_borrow: number[] }>;
  borrowed_usd_without_firebreak: number;
  without_firebreak: Step[];
  response_times: { start: "first_bad_round" | "accepted_round"; delay_s: number; froze: boolean; borrows_blocked: boolean[]; blocked_usd: number }[];
}
export interface Step {
  ts: number;
  ledger: number;
  kind: string;
  ok: boolean;
  detail: { asset?: string; amount?: number; usd?: number | null; tx?: string; ustry_feed?: number | null; ustry_pool?: number | null };
}

export interface Incident { ts: number; cost_usdc: number; price: number; price_before: number; stopped_ts: number }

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
  calibration: { days: number; rounds: number; first_ts: number; last_ts: number; unresolved_after_ledgers: number; pool_assets: string[]; freezes_pool_assets: number };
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
export interface Results {
  thresholds: string;
  holdout: { file: string; rounds: number; first_ts: number; last_ts: number };
  pool_assets: Group;
  other_assets: Group;
  assets: { asset: string; pool_asset: boolean; asset_months: number; freezes: number; reverted: number; frozen_hours: number; blind_pct: number; suitability: string }[];
  freezes: FreezeRow[];
  attacks: { harmful_multiple: number; matrix: AttackRow[] };
}

export interface Tx { hash: string; ledger: number; closed_at: string; ok: boolean; error?: string }
export interface Deployment {
  accounts: Record<string, string>;
  contracts: Record<string, { id: string; wasm_sha256: string | null; note?: string }>;
  /** Shape asked for in docs/handoff/chain-tools.md. */
  sandbox?: Sandbox;
  scenario?: { started_at: string; steps: { step: string; expected: string; observed: string; pool_status: string; tx: Tx }[] };
}

/** eval/results-with-reference.json, the second experiment. */
type Setting = "no_reference" | "reference_added" | "require_ref";
type Holdout = ({ asset: string; rounds_with_a_fresh_reference_pct: number; bad_prints_in_holdout: number } & Record<Setting, {
  freezes: number; bad_prints_caught: number; other_freezes: number; list: { ledger: number; known_bad_print: boolean }[]; tripping_rounds_that_need_the_dao?: number[];
}>)[];
export interface Reference {
  ref_max_dev_bps: number;
  at_ref_max_dev_bps_750: { holdout: Holdout };
  holdout: Holdout;
  ustry_incident_with_redstone: { freezes: { ts: number; ref_dev_bps: number }[] };
  attacks: { assets: string[]; matrix: ({ shape: string; multiple: number; runs: number } & Record<Setting, { on_time: number; late: number; missed: number }>)[] };
}

export interface Sandbox { contracts: Record<"pool" | "guardian" | "policy_engine" | "feed" | "token_usd" | "token_xlm", { id: string }>; attack: { collateral: string; borrow: string } }

export interface Census {
  file: string;
  generated_at: string;
  latest_ledger: number;
  notes: string[];
  pools: {
    name: string; id: string; admin: string; admin_type: string; status: number; status_name: string; backstop_q4w_pct: number;
    account?: { locked: boolean };
    governor?: { vote_delay: number; vote_period: number; timelock: number; emergency_delay_ledgers: number; approx_hours: number };
  }[];
}

export interface Shadow {
  first_ts: number; last_ts: number; first_live_ts: number | null;
  rounds: number; backfilled: number; live: number; judged_live: number; judgements: number;
  could_not_judge: number; other_thresholds: number; missing_rounds: number;
  trips: { asset: string; ts: number; ledger: number; dev_bps?: number }[];
}

export interface History {
  split_ts: number;
  assets: { name: string; pool: boolean; file: string; rounds: number; bytes: number }[];
}
