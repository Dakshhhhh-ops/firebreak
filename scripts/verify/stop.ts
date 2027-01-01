// The emergency stop, from the signed transactions and their results alone.
import { Mode, evidenceHash, type EvidenceInput, type Incident } from "../../packages/sdk/src/index.ts";
import { creationOf } from "../lib.ts";
import { calls, rec, returned, saved, seconds, signed } from "./record.ts";
import { attempt, recorded } from "./report.ts";

/** What the triggers did, from their own return values. */
export async function checkTriggers(): Promise<void> {
  const triggers = [
    ...(rec.scenario?.steps ?? []),
    ...(rec.sandbox?.walkthrough ?? []),
    ...(rec.status_admin?.steps ?? []),
    ...(rec.twins?.steps ?? []),
  ].filter((s) => s.tx.ok && s.tx.call === "trigger");
  if (triggers.length)
    await attempt("each trigger left the pool in the status that the record gives", async () => {
      for (const s of triggers) {
        const i = returned(s.tx.hash) as Incident;
        const status = i.mode === Mode.Active ? i.new_status : i.prev_status; // in Shadow, new_status is what it would have set
        if (!s.pool_status.startsWith(`${status} `))
          return `${s.tx.hash} left status ${status}, the record says ${s.pool_status}`;
      }
      return null;
    });
  for (const [i, b] of (rec.scenario?.bot ?? []).entries())
    await attempt(
      `bot run ${i + 1}: the trigger froze the pool on this bad price, ${b.response_seconds} s after it`,
      async () => {
        const [price, trigger] = [b.price, b.trigger].map(signed);
        const incident = returned(b.trigger.hash) as Incident;
        if (
          price.on !== rec.contracts.test_feed.id ||
          price.call !== "set_price" ||
          trigger.on !== rec.contracts.policy_engine.id ||
          incident.mode !== Mode.Active ||
          incident.price !== price.args![1]
        )
          return "the two transactions are not a bad price and its freeze";
        const took = seconds(b.price, b.trigger);
        return took === b.response_seconds ? null : `the ledgers closed ${took} s apart`;
      },
    );
}

/** The numbers behind the main pool's freeze, from the signed price transactions alone. Returns the hash, to ask the engine for it. */
export async function checkMainFreeze(): Promise<{ id: number; hash: string } | undefined> {
  const frozen = rec.scenario?.steps.find((s) => s.tx.ok && /^Trigger in Active mode/.test(s.step))?.tx;
  if (!frozen) return undefined;
  const incident = returned(frozen.hash) as Incident;
  if (!incident.evidence_hash) {
    console.log("     this engine is from before 24 Dec 2026 and stores no evidence hash");
    return undefined;
  }
  const stored = Buffer.from(incident.evidence_hash).toString("hex");
  let hash = "";
  await attempt("the evidence hash of the main freeze follows from the recorded prices and policy", async () => {
    const before = calls().filter((c) => c.t.ledger <= frozen.ledger);
    const asset = rec.contracts.token_ustry.id;
    const rounds = before
      .filter(
        (c) => c.on === rec.contracts.test_feed.id && c.call === "set_price" && (c.args![0] as string[])[1] === asset,
      )
      .map((c) => ({ price: c.args![1] as bigint, timestamp: c.args![2] as bigint }))
      .sort((a, b) => Number(b.timestamp - a.timestamp));
    const written = before.find((c) => c.on === rec.contracts.policy_engine.id && c.call === "set_policy")!;
    const policy = written.args![2] as EvidenceInput["policy"];
    hash = evidenceHash({
      opened_ts: incident.opened_ts,
      resolution: 300n,
      policy,
      rounds: rounds.slice(0, Math.max(policy.normal_rounds, policy.records + 1)),
    });
    return hash === stored ? null : `recomputed ${hash}, the engine stored ${stored}`;
  });
  return hash ? { id: incident.id, hash } : undefined;
}

/** The pool that copies Fixed v2.1 runs at level 4. */
export async function checkLevelFour(): Promise<void> {
  const steps4 = rec.status_admin?.steps ?? [];
  if (steps4.some((s) => /at level 4/.test(s.step)))
    await attempt(
      "status_admin: the policy asks for level 4, each freeze reached it, and Firebreak alone set it",
      async () => {
        const written = steps4.find((s) => s.tx.call === "set_policy")!.tx;
        const { level } = signed(written).args![2] as { level: number };
        const freezes = steps4
          .filter((s) => s.tx.ok && s.tx.call === "trigger")
          .map((s) => returned(s.tx.hash) as Incident)
          .filter((i) => i.mode === Mode.Active && i.pool === rec.status_admin!.contracts.pool.id);
        return level === 4 && freezes.length === 3 && freezes.every((i) => i.new_status === 4)
          ? null
          : `level ${level}, freezes to ${freezes.map((i) => i.new_status)}`;
      },
    );
}

/** What was read before the multisig gave anything away, worked out again from the signed transactions. */
export async function checkHandOver(): Promise<void> {
  for (const c of rec.status_admin?.checks ?? []) {
    const what = `status-admin check ${c.when}: ${c.read}`;
    const set = rec.status_admin!.contracts;
    const born = (n: string) => creationOf(saved(set[n].tx).envelopeXdr);
    const last = (n: string, call: string) =>
      calls().find((o) => o.t.ledger <= c.ledger && o.on === set[n].id && o.call === call)?.args;
    // The code of guardian and engine can't replace itself or its DAO, so what they were created with still holds.
    const want: Record<string, () => unknown> = {
      "guardian.dao()": () => born("guardian")?.args[0],
      "guardian code hash": () => born("guardian")?.wasm,
      "guardian code at creation": () => born("guardian")?.wasm,
      "engine.dao()": () => born("policy_engine")?.args[0],
      "engine code hash": () => born("policy_engine")?.wasm,
      "engine code at creation": () => born("policy_engine")?.wasm,
      "engine.guardian()": () => born("policy_engine")?.args[1],
      "guardian.policy_engine()": () => last("guardian", "set_policy_engine")?.[0],
      "guardian.status_admin(pool)": () => last("guardian", "set_status_admin")?.[1],
      "pool.get_admin()": () => last("status_admin", "accept_admin")?.[0] === set.pool.id && set.status_admin.id,
      "status-admin code hash": () => born("status_admin")?.wasm,
      "rehearsal code hash": () => born("rehearsal")?.wasm,
      "rehearsal.get_owner()": () =>
        last("rehearsal", "accept_ownership") && last("guardian", "return_status_admin")?.[1],
      "status_admin.get_owner()": () =>
        last("guardian", "accept_status_admin")?.[0] === set.status_admin.id && set.guardian.id,
    };
    if (!want[c.read]) recorded(`${what} = ${c.value}`);
    else
      await attempt(what, async () => {
        const value = want[c.read]();
        return c.ok && value === c.value ? null : `the transactions say ${value}, the record says ${c.value}`;
      });
  }
}
