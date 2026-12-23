// What the census found out about a pool, in plain words. The logic is in packages/census/src/pool.ts; this file only words it.
import type { AccountInfo, Controller, Money, PoolRow } from "../../../census/src/pool";
import { signersNeeded } from "../../../census/src/signers";
import { count, int, short, usdShort } from "./format";

/** The party that has to agree: who runs the pool's admin, or who owns the contract that sets its status. */
export function controlOf(p: PoolRow): { id: string; who: Controller } | null {
  if (p.install_route === "status-admin-ownership") return { id: p.contract!.owner!, who: p.contract!.owner_control! };
  return p.admin && p.admin_type !== "unknown" ? { id: p.admin, who: { admin_type: p.admin_type, account: p.account, governor: p.governor } } : null;
}

const quorum = (bps: number) => `${bps / 100}%`;
const keys = (a: AccountInfo) => {
  const n = signersNeeded(a);
  if (!n) return "The keys listed for this account don't carry enough weight to sign.";
  return n.signers === 1 ? "1 signature. Only one key can sign for this account." : `${n.needed} signatures, from the ${n.signers} keys that can sign for this account.`;
};
/** How many signatures or votes it takes. */
export function whoSigns(p: PoolRow): string {
  if (p.install_route === "none") return "Nobody can. No key is left that could sign.";
  const c = controlOf(p);
  if (c?.who.account) return keys(c.who.account);
  const g = c?.who.governor;
  if (g) return `Token holders, by vote. There is no fixed list of signers. A vote needs a turnout of ${quorum(g.quorum_bps)} and ${quorum(g.vote_threshold_bps)} in favour, and takes about ${int(g.approx_hours)} hours with its waiting periods.`;
  return "We can't tell. The admin is a contract, and we didn't check who can make it act.";
}

export const INSTALL = { yes: "Could", no: "Can't", unclear: "Unclear" };
export const ROUTE: Record<string, string> = {
  "admin-key": "The pool's admin account hands its role to Firebreak",
  "governor-vote": "The pool's voters hand the admin role to Firebreak",
  "status-admin-ownership": "The owner of the pool's admin contract hands that ownership to Firebreak",
  none: "None",
  unclear: "We can't tell",
};
/** One or two sentences for the table. */
export function why(p: PoolRow): string {
  switch (p.install_route) {
    case null: return "A Firebreak guardian can already set this pool's status.";
    case "none": return p.account?.locked ? "The admin key is locked. No key can sign for it, so the admin can never change." : "The admin contract has no owner who can sign any more, so nobody can set the pool's status.";
    case "governor-vote": return `By a vote. With its waiting periods that takes about ${int(p.governor!.approx_hours)} hours.`;
    case "admin-key": return "With its admin keys, if someone still holds them.";
    case "status-admin-ownership": {
      const a = p.contract!.owner_control?.account, n = a && signersNeeded(a);
      return `The admin is a contract that can only set the pool's status. Its owner could pass that ownership to Firebreak${n ? `, with ${n.needed} of ${n.signers} signatures` : ", by a vote"}.`;
    }
    default: return p.admin_type === "contract" ? "The admin is a contract. We didn't check whether it can hand the pool over." : "The keys on the admin account don't carry enough weight to sign.";
  }
}

export interface Step {
  who: string; on: string; id: string | null; call: string; args: [string, string][]; what: string;
  /** For a step that is not one call: its heading, and how many calls the owners sign in it. */
  title?: string; signs?: number;
}
/** An address that exists only after the owners have deployed the contract. */
export const GUARDIAN = "<your guardian's address>", ENGINE = "<your policy engine's address>";
export const isPlaceholder = (v: string) => v.startsWith("<");

/** The calls in order, as in docs/handoff/contracts.md. Shadow comes first, so nothing is handed over until the owners have watched it. */
export function installSteps(p: PoolRow, assets: string[]): Step[] {
  const c = controlOf(p);
  if (p.can_install !== "yes" || !p.install_route || !c) return [];
  const dao = c.id, owners = c.who.governor ? "The voters" : "The owners";
  const guardian = { on: "Firebreak guardian", id: null }, engine = { on: "Firebreak policy engine", id: null };
  const each = assets.length > 1 ? `Once for each of the ${assets.length} assets in the policy file.` : "";
  const policyAsset: [string, string] = ["asset", assets.length === 1 ? assets[0] : "<each asset in the policy file>"];
  const status = p.install_route === "status-admin-ownership", ledger = "live_until_ledger";
  const check: Step = {
    who: "Anyone", ...guardian, call: "check", title: "Check everything before anyone signs a hand-over", what: "All of this has to match. These are reads and cost nothing.",
    args: [
      ["guardian.dao()", dao], ["engine.dao()", dao], ["guardian.policy_engine()", ENGINE], ["engine.guardian()", GUARDIAN],
      ...(status ? [["guardian.status_admin(pool)", p.admin!], ["admin contract's code", p.contract!.wasm!]] as [string, string][] : []),
      ["guardian's code", "<the published hash>"], ["engine's code", "<the published hash>"],
    ],
  };
  const rehearsal: Step = {
    who: owners, ...guardian, call: "rehearse", signs: 4, title: "Rehearse with a throwaway contract",
    what: "Hand over a copy that runs no pool, to this same guardian, and take it back. Nothing is at stake. It proves that the owners really command this guardian and that the way back works. If any part fails, stop here.",
    args: [
      ["anyone", `deploy a copy of the admin contract from the same code, with owner ${dao}`],
      ["owners", `copy.transfer_ownership(guardian, ${ledger})`], ["owners", "guardian.accept_status_admin(copy)"],
      ["owners", `guardian.return_status_admin(copy, owner, ${ledger})`], ["owners", "copy.accept_ownership()"], ["anyone", "copy.get_owner() must be the owner again"],
    ],
  };
  const handOver: Step[] = status
    ? [
      { who: owners, ...guardian, call: "set_status_admin", args: [["pool", p.id], ["status_admin", p.admin!]], what: "Tells the guardian to set this pool's status through the pool's admin contract. It refuses a contract whose code it doesn't know (error 7, UnknownStatusAdmin), because it might not be able to give that one back. If that contract runs other pools too, do the same for each of them." },
      { who: owners, ...guardian, call: "set_target", args: [["pool", p.id], ["enabled", "true"]], what: "Lets the engine stop this pool, once the guardian is in charge of it." },
      check, rehearsal,
      { who: owners, on: "pool's admin contract", id: p.admin, call: "transfer_ownership", args: [["new_owner", GUARDIAN], ["live_until_ledger", "<last ledger the offer is open>"]], what: "Offers the ownership to the guardian. A wrong address here can't be undone once the offer is accepted: a guardian with the same code but another DAO can accept at once, and then only that DAO rules the pool's status. So read guardian.dao() and the guardian's code hash again right before signing, and copy the exact address you checked and rehearsed with. The offer covers every pool that contract runs. About a week, 120,960 ledgers, is a sensible time limit. Until someone accepts, the owners can withdraw it by making the same call with ledger 0." },
      { who: owners, ...guardian, call: "accept_status_admin", args: [["status_admin", p.admin!]], what: "The guardian takes the ownership. From here on, only the guardian can set the pool's status." },
    ]
    : [
      check,
      { who: owners, on: "Blend pool", id: p.id, call: "propose_admin", args: [["new_admin", GUARDIAN]], what: "Offers the admin role to the guardian. A wrong address, or a guardian with another DAO, can't be undone once the offer is accepted. So read guardian.dao() and the code hash again right before signing, and copy the exact address you checked." },
      { who: owners, ...guardian, call: "accept_pool_admin", args: [["pool", p.id]], what: "The guardian becomes the pool's admin." },
      { who: owners, ...guardian, call: "set_target", args: [["pool", p.id], ["enabled", "true"]], what: "Lets the engine stop this pool." },
    ];
  return [
    { who: "Anyone", ...guardian, call: "deploy", args: [["dao", dao], ["policy_engine", "none"]], what: "Creates the guardian. Only the pool's current owners can command it, and that can never be changed." },
    { who: "Anyone", ...engine, call: "deploy", args: [["dao", dao], ["guardian", GUARDIAN]], what: "Creates the contract that reads prices and decides." },
    { who: owners, ...engine, call: "set_policy", args: [["pool", p.id], policyAsset, ["policy", "<from the policy file below>"]], what: `Writes the rule. It starts in Shadow: it keeps a record and can't touch the pool. ${each} Watch it for some weeks before you go on.` },
    { who: owners, ...guardian, call: "set_policy_engine", args: [["engine", ENGINE]], what: "Tells the guardian which engine to listen to." },
    ...handOver,
    { who: "Anyone", ...guardian, call: "is_ready", args: [["pool", p.id], ["engine", ENGINE]], what: "A read. It has to answer true before you go on." },
    { who: owners, ...engine, call: "set_mode", args: [["pool", p.id], policyAsset, ["mode", "1 (Active)"]], what: `Switches the brake on. ${each}` },
  ];
}

export function keepAndGive(p: PoolRow): { keep: string[]; give: string[] } {
  const keep = ["They can still stop or reopen the pool, within Blend's rules. But while the price evidence still trips, anyone can freeze it again right after they reopen it. To overrule Firebreak they first shut it out, as shown below.", "They can change the rule, switch it back to Shadow or replace the engine.", "They can take control back and remove Firebreak."];
  const give = ["The guardian obeys the owner address it was created with, and that can never be changed. For another owner they would take control back and use a new guardian.", "Their calls go through the guardian contract from then on, not straight to the pool.", "The engine may stop new borrowing by their rule without asking them first. It may lift only a stop it made.", "They rely on Firebreak's code. It is unaudited, and a bug in the guardian would be a bug in the pool's control."];
  if (p.install_route === "status-admin-ownership") {
    return {
      keep: [...keep, "Loan rules, interest and emissions stay as fixed as they are today. The admin contract can't change them, and neither could Firebreak."],
      give: [`Account ${short(p.contract!.owner!)} is no longer the direct owner of the pool's admin contract. The guardian is, and that account commands the guardian. Tools that call the admin contract directly have to change.`, "The hand-over covers every pool that admin contract runs, not only this one.", "They can't give up the ownership for good while the guardian holds it. They would take it back first.", ...give],
    };
  }
  return { keep: ["They keep every power Blend gives an admin, such as loan rules and emissions.", ...keep], give: ["The pool's admin is the guardian contract, no longer them directly.", ...give] };
}

/** The owners' two ways to act against Firebreak, in order, as in docs/handoff/contracts.md. */
export function exits(p: PoolRow): { overrule: string[]; takeBack: string[] } {
  return {
    overrule: ["guardian.set_target(pool, false), or guardian.set_policy_engine(none) for every pool of this guardian", "guardian.set_status(pool, status)", "When the price is normal again: guardian.set_target(pool, true), or set the engine again"],
    takeBack: ["guardian.set_policy_engine(none), so the engine can't make a new freeze", ...(p.install_route === "status-admin-ownership"
      ? ["guardian.return_status_admin(admin contract, owner, live_until_ledger)", "admin contract.accept_ownership(), signed by the owner", "admin contract.set_status(pool, status), if the pool is still frozen"]
      : ["guardian.return_admin(pool, new admin)", "pool.accept_admin(), signed by the new admin", "pool.set_status(status), if the pool is still frozen"])],
  };
}

/** How many separate votes or signed calls the owners need. */
export const ownerCalls = (steps: Step[], assets: number) =>
  count(steps.reduce((n, s) => n + (s.who === "Anyone" ? 0 : s.signs ? s.signs : s.call === "set_policy" || s.call === "set_mode" ? assets : 1), 0), "call");

/** An asset without a price is named, never counted as 0. */
export const moneyLine = (m: Money, live = true) =>
  `People ${live ? "have" : "had"} supplied ${usdShort(m.supplied_usd)} to this pool and borrowed ${usdShort(m.borrowed_usd)}. It ${live ? "holds" : "held"} ${usdShort(m.held_usd)}${live ? " right now" : ""}.${m.not_priced.length ? ` Not counted, because the pool's price source gives no usable price: ${m.not_priced.join(", ")}.` : ""}`;
