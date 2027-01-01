// The contracts and the transactions of the record against the files in this repository. Asks nobody.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { envelopeMatches, onChainError, sha256 } from "../../packages/sdk/src/index.ts";
import { DEPLOYMENTS, ROOT, callOf, creationOf } from "../lib.ts";
import { app, contracts, files, known, rec, returned, saved, switches, txs } from "./record.ts";
import { attempt } from "./report.ts";

/** The file each contract was deployed from, by the contract's name in its record: in `vendor`, or in `deployments/wasm`. */
const OURS: Record<string, string> = {
  test_feed: "thin_market_oracle.wasm",
  feed: "thin_market_oracle.wasm",
  feed_a: "thin_market_oracle.wasm",
  feed_b: "thin_market_oracle.wasm",
  guardian: "firebreak_guardian.wasm",
  foreign_guardian: "firebreak_guardian.wasm",
  protected_guardian: "firebreak_guardian.wasm",
  policy_engine: "firebreak_policy.wasm",
  protected_policy_engine: "firebreak_policy.wasm",
  engine: "firebreak_policy.wasm",
  door: "firebreak_door.wasm",
  switch: "firebreak_switch.wasm",
  flash_receiver: "flash_receiver.wasm",
  plain: "sample_vault.wasm",
  checked: "sample_vault.wasm",
  comet: "comet.wasm",
  emitter: "emitter.wasm",
  token_usd: "token.wasm",
  token_usdc: "token.wasm",
  token_xlm: "token.wasm",
};
const BLEND: Record<string, string> = {
  pool: "vendor/blend-v2/pool.wasm",
  control_pool: "vendor/blend-v2/pool.wasm",
  protected_pool: "vendor/blend-v2/pool.wasm",
  open_pool: "vendor/blend-v2/pool.wasm",
  door_pool: "vendor/blend-v2/pool.wasm",
  pool_factory: "vendor/blend-v2/pool_factory.wasm",
  backstop: "vendor/blend-v2/backstop.wasm",
  status_admin: "vendor/pool-status-admin/pool_status_admin.wasm",
  rehearsal: "vendor/pool-status-admin/pool_status_admin.wasm",
};
const BLNT: Record<string, string> = {
  pool: "vendor/blnt-v3/pool.wasm",
  pool_factory: "vendor/blnt-v3/pool_factory.wasm",
  backstop: "vendor/blnt-v3/backstop.wasm",
  status_admin: "vendor/blnt-v3/pool_status_admin.wasm",
  price_contract: "vendor/blnt-v3/oracle_aggregator.wasm",
  exchange_insurance_usdc: "vendor/blnt-v3/comet.wasm",
  exchange_token_xlm: "vendor/blnt-v3/comet.wasm",
};
/** Not deployed from a file: contracts that the network itself provides for an asset. By name, so that a missing hash elsewhere is noticed. */
const BY_THE_NETWORK = ["token_usdc", "sandbox.token_xlm", "app.token_xlm"];
const onBlnt = new Set(switches.filter((s) => s.blnt).map((s) => s.where));
function fileOf(name: string): string | undefined {
  if (BY_THE_NETWORK.includes(name)) return undefined;
  const v3 = (
    { "v3.present_lock": "firebreak_door.wasm", "v3.new_lock": "firebreak_door_v3.wasm" } as Record<string, string>
  )[name];
  if (v3) return v3;
  const [inner, where = ""] = name.split(".").reverse();
  return { ...OURS, ...BLEND, ...(onBlnt.has(where) && BLNT) }[inner];
}

export async function checkContracts(): Promise<void> {
  if (app)
    await attempt("app: both vaults got the same settings, but only one asks our check", async () => {
      const [plain, checked] = ["plain", "checked"].map(
        (n) => creationOf(saved(app!.contracts[n].tx).envelopeXdr)!.args,
      );
      return JSON.stringify([...plain.slice(0, 4), false, true]) ===
        JSON.stringify([...checked.slice(0, 4), plain[4], checked[4]])
        ? null
        : JSON.stringify([plain, checked]);
    });
  for (const [name, c] of contracts) {
    const f = fileOf(name);
    if (f)
      await attempt(`${name} is deployed from ${f}`, async () => {
        const h = sha256(readFileSync(f.startsWith("vendor/") ? join(ROOT, f) : join(DEPLOYMENTS, "wasm", f)));
        return h === c.wasm_sha256 ? null : `file is ${h}, record says ${c.wasm_sha256}`;
      });
  }
  for (const [name, c] of contracts)
    if (c.tx !== null)
      await attempt(`${name} was made by its recorded transaction`, async () => {
        const made = known.has(c.tx!) ? returned(c.tx) : "not in the record";
        return made === c.id ? null : `${c.tx} made ${made}`;
      });
  // A contract made from other code first and upgraded later could carry planted storage, and its code hash would still be right.
  const DAO_OF: Record<string, string> = { status_admin: rec.status_admin?.multisig.account ?? "" };
  for (const [name, c] of contracts) {
    const [where, inner] = name.includes(".") ? name.split(".") : ["", name];
    const role =
      /^(?:protected_)?(guardian|policy_engine)$/.exec(inner)?.[1] ?? (inner === "foreign_guardian" ? "foreign" : null);
    if (!role) continue;
    await attempt(`${name} was created from this code, with the right owner`, async () => {
      const made = creationOf(saved(c.tx).envelopeXdr);
      if (!made || made.id !== c.id) return `${c.tx} did not create it`;
      if (made.wasm !== c.wasm_sha256) return `it started as ${made.wasm}`;
      const dao = role === "foreign" ? rec.accounts.dao : DAO_OF[where] || rec.accounts.dao;
      const guardian = contracts.find(([n]) => n === name.replace("policy_engine", "guardian"))?.[1].id;
      const want = role === "policy_engine" ? [dao, guardian] : [dao, null];
      return JSON.stringify(made.args.map((a) => a ?? null)) === JSON.stringify(want)
        ? null
        : `its constructor got ${JSON.stringify(made.args)}`;
    });
  }
}

/** Every saved copy is the transaction of the record, with the same outcome. */
export async function checkEvidence(): Promise<void> {
  let unnamed = 0;
  for (const [name, t] of txs)
    await attempt(`evidence ${name}`, async () => {
      if (!files.has(t.hash)) return "no saved copy";
      const e = saved(t.hash);
      if (!envelopeMatches(e.envelopeXdr, t.hash)) return "the saved envelope has a different hash";
      if (e.ledger !== t.ledger || (e.status === "SUCCESS") !== t.ok)
        return "saved ledger or status differs from the record";
      if (Date.parse(t.closed_at) !== Number(e.createdAt) * 1000)
        return `it closed at ${new Date(Number(e.createdAt) * 1000).toISOString()}, the record says ${t.closed_at}`;
      // The hash covers the envelope, so what it calls is proven. Records from before 24 Dec 2026 don't name the call.
      const { call, on } = callOf(e.envelopeXdr);
      if (!t.call) unnamed++;
      else if (call !== t.call || on !== t.on) return `it calls ${call} on ${on}, the record says ${t.call} on ${t.on}`;
      const error = t.ok ? null : onChainError(e.diagnosticEventsXdr);
      return error === (t.error ?? null) ? null : `the saved events say ${error}, the record says ${t.error}`;
    });
  if (unnamed) console.log(`     ${unnamed} transactions don't say in the record what they call`);
}
