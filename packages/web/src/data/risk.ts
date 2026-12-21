// Per-pool facts for the risk page, following SDF's "User transparency" list.
// Only what docs/SPEC.md and docs/SCOPE-V2.md state with a source. Anything else renders as "not recorded".

export interface RiskFacts {
  roles: string[];
  upgrade: string;
  dependencies: { name: string; id: string; ifItFails: string }[];
  backstop: string[];
  incidents: { date: string; text: string; source: string }[];
  knownRisks: string[];
  sources: string[];
}

const BLEND_ADMIN_FNS = "propose_admin, update_pool, queue_set_reserve, cancel_set_reserve, set_status, set_emissions_config";
const BACKSTOP = [
  "Backstop v2 reward_zone() returned [] (mainnet read, 16 Dec 2026).",
  "DefiLlama, 16 Dec 2026: Blend Pools V2 TVL $93.36M, Blend Backstop V2 $0.",
];

export const RISK_FACTS: Record<string, RiskFacts> = {
  CCCCIQSD: {
    roles: [
      "Pool admin: soroban-governor CANSYFVM…A6FQ (get_admin, mainnet).",
      `Admin-only functions on a Blend v2 pool: ${BLEND_ADMIN_FNS}.`,
      "Governor council can only cancel non-council proposals and propose upgrades; it has no emergency execute.",
    ],
    upgrade: "Admin changes go propose_admin → accept_admin through the governor: vote_delay 34,560 + vote_period 51,840 + timelock 34,560 = 120,960 ledgers. update_pool cannot change the oracle.",
    dependencies: [
      { name: "Oracle adapter", id: "CD74A3C54EKUVEGUC6WNTUPOTHB624WFKXN3IYTFJGX3EHXDXHCYMXXR", ifItFails: "A wrong price is accepted as collateral value; on 22 Feb 2026 a poisoned window passed because the wrapper compared each price only with the previous window (Blockaid)." },
      { name: "Reflector SDEX feed (Pulse)", id: "CALI2BYU2JE6WVRUFYTS6MSBNEHGJ35P4AVCZYF3B6QOE3QKOB2PLE6M", ifItFails: "Thin SDEX trades can move the VWAP; since Aug–Oct 2026 the connector also uses AMM reserves, which dilutes but does not remove this." },
    ],
    backstop: BACKSTOP,
    incidents: [
      { date: "2026-02-22", text: "Oracle-manipulation exploit, loss over $10M (Blockaid ~$10.2M, BlockSec >$10M, Rekt $10.97M). About 48M XLM later quarantined by Tier-1 validators, out of band.", source: "SCOPE-V2 §1.1" },
      { date: "2026-02-25 →", text: "Script3 remediation repo: 476 USDC, 127 XLM, 61 EURC loss rows; 156 backstop rows.", source: "github.com/script3/yieldblox-incident-remediation" },
    ],
    knownRisks: [
      "Status 3 (On_Ice) is backstop-driven: anyone can call update_status() and return the pool to Active once the backstop threshold is met.",
      "The only key that can pause needs about 120,960 ledgers (≈7 days) to act.",
      "Single price source for the permissionless check unless an independent SEP-40 reference is added: the check is blind to source compromise.",
    ],
    sources: ["docs/SPEC.md §2, §10.3", "docs/SCOPE-V2.md §1.1"],
  },
  CAJJZSGM: {
    roles: [
      "Pool admin: classic account GAX2VVWV…NJMPC with master weight 0, no other signers, thresholds 0 (Horizon).",
      "With no signer above weight 0 the account cannot authorize anything: the admin is locked.",
    ],
    upgrade: "None reachable: a locked admin cannot propose a new admin or set status.",
    dependencies: [{ name: "Oracle", id: "CCVTVW2C…POATS", ifItFails: "No admin can pause the pool in response." }],
    backstop: BACKSTOP,
    incidents: [],
    knownRisks: [
      "No emergency lane possible: Firebreak cannot be adopted by a pool whose admin cannot sign.",
      "Status 3 (On_Ice) can be flipped to Active by anyone via update_status() once the backstop threshold is met.",
    ],
    sources: ["docs/SPEC.md §2, §10.3"],
  },
};

export const factsFor = (id: string): RiskFacts | null => RISK_FACTS[id.slice(0, 8)] ?? null;
