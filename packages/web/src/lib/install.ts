// What the census found out about a pool, in plain words. The logic is in packages/census/src/pool.ts; this file only words it.
import type { AccountInfo, Controller, Money, PoolRow } from "../../../census/src/pool";
import { NOT_LISTED } from "../../../census/src/fit";
import { signersNeeded } from "../../../census/src/signers";
import { count, short, usdShort } from "./format";

/** The party that has to agree: who runs the pool's admin, or who owns the contract that sets its status. */
export function controlOf(p: PoolRow): { id: string; who: Controller } | null {
  if (p.install_route === "status-admin-ownership") return { id: p.contract!.owner!, who: p.contract!.owner_control! };
  return p.admin && p.admin_type !== "unknown"
    ? { id: p.admin, who: { admin_type: p.admin_type, account: p.account, governor: p.governor } }
    : null;
}

const keys = (a: AccountInfo) => {
  const n = signersNeeded(a);
  if (!n) return "The keys listed for this account don't carry enough weight to sign.";
  return n.signers === 1
    ? "1 signature. Only one key can sign for this account."
    : `${n.needed} signatures, from the ${n.signers} keys that can sign for this account.`;
};
/** How many signatures it takes. Counted out only for the pool whose status admin is the example; for the others we say that we don't list them. */
export function whoSigns(p: PoolRow): string {
  if (p.install_route === "none") return "Nobody can. No key is left that could sign.";
  const c = controlOf(p);
  if (c?.who.account) return p.install_route === "status-admin-ownership" ? keys(c.who.account) : NOT_LISTED;
  if (c?.who.governor) return "Token holders, by vote.";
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
    case null:
      return "A Firebreak emergency stop can already set this pool's status.";
    case "none":
      return p.account?.locked
        ? "The admin key is locked. No key can sign for it, so the admin can never change."
        : "The admin contract has no owner who can sign any more, so nobody can set the pool's status.";
    case "governor-vote":
      return "By a vote of its token holders.";
    case "admin-key":
      return "With its admin keys, if someone still holds them.";
    case "status-admin-ownership": {
      const a = p.contract!.owner_control?.account,
        n = a && signersNeeded(a);
      return `The admin is a contract that can only set the pool's status. Its owner could pass that ownership to Firebreak${n ? `, with ${n.needed} of ${n.signers} signatures` : ", by a vote"}.`;
    }
    default:
      return p.admin_type === "contract"
        ? "The admin is a contract. We didn't check whether it can hand the pool over."
        : "The keys on the admin account don't carry enough weight to sign.";
  }
}

export interface Step {
  who: string;
  on: string;
  id: string | null;
  call: string;
  args: [string, string][];
  what: string;
  /** For a step that is not one call: its heading, and how many calls the owners sign in it. */
  title?: string;
  signs?: number;
  /** Something to run, shown under the step. */
  command?: string;
}
/** Tested with stellar-cli 30.0.1. `--network mainnet` alone fails: the CLI has no mainnet RPC of its own. */
export const entryCommand = (id: string) =>
  `stellar ledger entry fetch contract-data --contract ${id} --instance --output json-formatted \\\n  --rpc-url https://mainnet.sorobanrpc.com --network-passphrase "Public Global Stellar Network ; September 2015"`;
/** An address that exists only after the owners have deployed the contract. */
export const GUARDIAN = "<your emergency stop's address>",
  ENGINE = "<your policy engine's address>";
export const isPlaceholder = (v: string) => v.startsWith("<");

/** The calls in order, as in docs/handoff/contracts.md. Shadow comes first, so nothing is handed over until the owners have watched it. */
export function installSteps(p: PoolRow, assets: string[]): Step[] {
  const c = controlOf(p);
  if (p.can_install !== "yes" || !p.install_route || !c) return [];
  const dao = c.id,
    owners = c.who.governor ? "The voters" : "The owners";
  const guardian = { on: "emergency stop's contract", id: null },
    engine = { on: "Firebreak policy engine", id: null };
  const each = assets.length > 1 ? `Once for each of the ${assets.length} assets in the policy file.` : "";
  const policyAsset: [string, string] = ["asset", assets.length === 1 ? assets[0] : "<each asset in the policy file>"];
  // A governor votes on calls to contracts that exist, so someone has to deploy for it.
  const deployer = c.who.governor ? "Someone the voters trust" : owners;
  const byOwners = c.who.governor
    ? "The voters then need its creation transaction checked, see below."
    : "Someone else may do it, but then the owners have to check how it was created, see below.";
  const status = p.install_route === "status-admin-ownership",
    ledger = "live_until_ledger";
  const check: Step = {
    who: "Anyone",
    ...guardian,
    call: "check",
    title: "Check everything before anyone signs a hand-over",
    what: 'All of this has to match. These are reads and cost nothing. Read each contract\'s ledger entry with the commands below. It has to say "wasm" with the right hash. If it says "external_ref", the contract runs code that someone else can swap: don\'t use it, even if the hash matches today. The right hash says nothing about the past, though. Whoever deployed a contract could have run other code first and left something hidden in it, which no other check here shows. So unless the owners deployed the emergency stop and the engine themselves, someone they trust also has to check the transaction that created each one. The five points are under "Planted storage" in docs/handoff/contracts.md.',
    command: [...(status ? [p.admin!] : []), GUARDIAN, ENGINE].map(entryCommand).join("\n"),
    args: [
      ["guardian.dao()", dao],
      ["engine.dao()", dao],
      ["guardian.policy_engine()", ENGINE],
      ["engine.guardian()", GUARDIAN],
      ...(status
        ? ([
            ["guardian.status_admin(pool)", p.admin!],
            ["admin contract's entry", `wasm ${p.contract!.wasm!}`],
          ] as [string, string][])
        : []),
      ["emergency stop's entry", "<wasm and the published hash>"],
      ["engine's entry", "<wasm and the published hash>"],
      ["both created by", "the owners themselves, or else checked: directly from the published hash"],
    ],
  };
  const rehearsal: Step = {
    who: owners,
    ...guardian,
    call: "rehearse",
    signs: 4,
    title: "Rehearse with a throwaway contract",
    what: "Hand over a copy that runs no pool, to this same emergency stop, and take it back. Nothing is at stake. It proves that the owners really command it and that the way back works. If any part fails, stop here.",
    args: [
      ["anyone", `deploy a copy of the admin contract from the same code, with owner ${dao}`],
      ["owners", `copy.transfer_ownership(guardian, ${ledger})`],
      ["owners", "guardian.accept_status_admin(copy)"],
      ["owners", `guardian.return_status_admin(copy, owner, ${ledger})`],
      ["owners", "copy.accept_ownership()"],
      ["anyone", "copy.get_owner() must be the owner again"],
    ],
  };
  const handOver: Step[] = status
    ? [
        {
          who: owners,
          ...guardian,
          call: "set_status_admin",
          args: [
            ["pool", p.id],
            ["status_admin", p.admin!],
          ],
          what: "Tells the emergency stop to set this pool's status through the pool's admin contract. It refuses a contract whose code it doesn't know (error 7, UnknownStatusAdmin), because it might not be able to give that one back. If that contract runs other pools too, do the same for each of them.",
        },
        {
          who: owners,
          ...guardian,
          call: "set_target",
          args: [
            ["pool", p.id],
            ["enabled", "true"],
          ],
          what: "Lets the engine stop this pool, once the emergency stop is in charge of it.",
        },
        check,
        rehearsal,
        {
          who: owners,
          on: "pool's admin contract",
          id: p.admin,
          call: "transfer_ownership",
          args: [
            ["new_owner", GUARDIAN],
            ["live_until_ledger", "<last ledger the offer is open>"],
          ],
          what: "Offers the ownership to the emergency stop. A genuine one made for another owner refuses it (error 8, WrongOwner). But a wrong address can still be final: an account, or a contract with other code, doesn't check and can accept at once. So right before signing, read guardian.dao() and the emergency stop's ledger entry again, and copy the exact address whose creation you checked and that you rehearsed with. The rehearsal alone doesn't show hidden data. The account that signs has to be the admin contract's owner at that moment. The offer covers every pool that contract runs. About a week, 120,960 ledgers, is a sensible time limit. Until someone accepts, the owners can withdraw it by making the same call with ledger 0.",
        },
        {
          who: owners,
          ...guardian,
          call: "accept_status_admin",
          args: [["status_admin", p.admin!]],
          what: "The emergency stop takes the ownership. From here on, only it can set the pool's status.",
        },
      ]
    : [
        check,
        {
          who: owners,
          on: "Blend pool",
          id: p.id,
          call: "propose_admin",
          args: [["new_admin", GUARDIAN]],
          what: "Offers the admin role to the emergency stop. A wrong address, or one made for another owner, can't be undone once the offer is accepted. Nothing in the contracts stops that on this route. So right before signing, read guardian.dao() and the emergency stop's ledger entry again, and copy the exact address you checked.",
        },
        {
          who: owners,
          ...guardian,
          call: "accept_pool_admin",
          args: [["pool", p.id]],
          what: "The emergency stop becomes the pool's admin.",
        },
        {
          who: owners,
          ...guardian,
          call: "set_target",
          args: [
            ["pool", p.id],
            ["enabled", "true"],
          ],
          what: "Lets the engine stop this pool.",
        },
      ];
  return [
    {
      who: deployer,
      ...guardian,
      call: "deploy",
      args: [
        ["dao", dao],
        ["policy_engine", "none"],
      ],
      what: `Creates the emergency stop's contract, called guardian in these calls, from the published code. ${byOwners} Only the pool's current owners can command it, and that can never be changed.`,
    },
    {
      who: deployer,
      ...engine,
      call: "deploy",
      args: [
        ["dao", dao],
        ["guardian", GUARDIAN],
      ],
      what: "Creates the contract that reads prices and decides, in the same way.",
    },
    {
      who: owners,
      ...engine,
      call: "set_policy",
      args: [["pool", p.id], policyAsset, ["policy", "<from the policy file below>"]],
      what: `Writes the rule. It starts in Shadow: it keeps a record and can't touch the pool. ${each} Watch it for some weeks before you go on.`,
    },
    {
      who: owners,
      ...guardian,
      call: "set_policy_engine",
      args: [["engine", ENGINE]],
      what: "Tells the emergency stop which engine to listen to. Do the check of both contracts, described below, before this call too.",
    },
    ...handOver,
    {
      who: "Anyone",
      ...guardian,
      call: "is_ready",
      args: [
        ["pool", p.id],
        ["engine", ENGINE],
      ],
      what: "A read. It has to answer true before you go on.",
    },
    {
      who: owners,
      ...engine,
      call: "set_mode",
      args: [["pool", p.id], policyAsset, ["mode", "1 (Active)"]],
      what: `Switches the emergency stop from Shadow to Active. From now on it can stop this pool. ${each}`,
    },
  ];
}

export function keepAndGive(p: PoolRow): { keep: string[]; give: string[] } {
  const keep = [
    "They can still stop or reopen the pool, within Blend's rules. But while the price evidence still trips, anyone can freeze it again right after they reopen it. To overrule Firebreak they first shut it out, as shown below.",
    "They can change the rule, switch it back to Shadow or replace the engine.",
    "They can take control back and remove Firebreak.",
  ];
  const give = [
    "The emergency stop obeys the owner address it was created with, and that can never be changed. For another owner they would take control back and use a new one.",
    "Their calls go through the emergency stop's contract from then on, not straight to the pool.",
    "The engine may stop new borrowing by their rule without asking them first. It may lift only a stop it made.",
    "They rely on Firebreak's code. It is unaudited, and a bug in the emergency stop would be a bug in the pool's control.",
  ];
  if (p.install_route === "status-admin-ownership") {
    return {
      keep: [
        ...keep,
        "Loan rules, interest and emissions stay as fixed as they are today. The admin contract can't change them, and neither could Firebreak.",
      ],
      give: [
        `Account ${short(p.contract!.owner!)} is no longer the direct owner of the pool's admin contract. The emergency stop is, and that account commands the emergency stop. Tools that call the admin contract directly have to change.`,
        "The hand-over covers every pool that admin contract runs, not only this one.",
        "They can't give up the ownership for good while the emergency stop holds it. They would take it back first.",
        "They can't move it straight from one emergency stop to another. It goes back to them first, then they offer it again. In between they set the status directly.",
        ...give,
      ],
    };
  }
  return {
    keep: ["They keep every power Blend gives an admin, such as loan rules and emissions.", ...keep],
    give: ["The pool's admin is the emergency stop's contract, no longer them directly.", ...give],
  };
}

/** The owners' two ways to act against Firebreak, in order, as in docs/handoff/contracts.md. */
export function exits(p: PoolRow): { overrule: string[]; takeBack: string[] } {
  return {
    overrule: [
      "guardian.set_target(pool, false), or guardian.set_policy_engine(none) for every pool of this emergency stop",
      "guardian.set_status(pool, status)",
      "When the price is normal again: guardian.set_target(pool, true), or set the engine again",
    ],
    takeBack: [
      "guardian.set_policy_engine(none), so the engine can't make a new freeze",
      ...(p.install_route === "status-admin-ownership"
        ? [
            "guardian.return_status_admin(admin contract, owner, live_until_ledger)",
            "admin contract.accept_ownership(), signed by the owner",
            "admin contract.set_status(pool, status), if the pool is still frozen",
          ]
        : [
            "guardian.return_admin(pool, new admin)",
            "pool.accept_admin(), signed by the new admin",
            "pool.set_status(status), if the pool is still frozen",
          ]),
    ],
  };
}

/** How many separate votes or signed calls the owners need. */
export const ownerCalls = (steps: Step[], assets: number) =>
  count(
    steps.reduce(
      (n, s) =>
        n +
        (!s.who.startsWith("The ")
          ? 0
          : s.signs
            ? s.signs
            : s.call === "set_policy" || s.call === "set_mode"
              ? assets
              : 1),
      0,
    ),
    "call",
  );

/** An asset without a price is named, never counted as 0. */
export const moneyLine = (m: Money, live = true) =>
  `People ${live ? "have" : "had"} supplied ${usdShort(m.supplied_usd)} to this pool and borrowed ${usdShort(m.borrowed_usd)}. It ${live ? "holds" : "held"} ${usdShort(m.held_usd)}${live ? " right now" : ""}.${m.not_priced.length ? ` Not counted, because the pool's price source gives no usable price: ${m.not_priced.join(", ")}.` : ""}`;
