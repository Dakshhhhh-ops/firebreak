import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { type Recording, replayTransport } from "../../../census/src/transport";
import { claims, type Finding, liveCtx, type Recorded } from "./proof";

// One real run of every check, 24 Dec 2026, with the part of deployments/testnet.json it was about.
const { data, rec } = JSON.parse(readFileSync(new URL("../../test/proof-recorded.json", import.meta.url), "utf8")) as { data: Recorded; rec: Recording };
const copy = <T,>(x: T): T => structuredClone(x);
async function run(id: string, r: Recording = rec, d: Recorded = data): Promise<Finding | string> {
  const t = replayTransport(r);
  return claims(d).find((c) => c.id === id)!.check(liveCtx(t, t)).catch((e: Error) => e.message);
}
const passes = async (...a: Parameters<typeof run>) => { const r = await run(...a); return typeof r === "string" ? "unknown" : r.pass; };
const txKey = (hash: string) => Object.keys(rec).find((k) => k.endsWith(`/transactions/${hash}`))!;
const step = (re: RegExp) => data.deployment!.status_admin!.steps.find((s) => re.test(s.step))!.tx.hash;

test("every claim passes on what the networks answered", async () => {
  const all = claims(data);
  expect(all.map((c) => c.id)).toEqual(["size", "route", "byhand", "oracle", "february", "code", "same", "calm", "outsider", "loan", "exit", "signatures", "back"]);
  for (const c of all) expect([c.id, await run(c.id)]).toMatchObject([c.id, { pass: true }]);
});

test("a claim fails when the transaction ended the other way", async () => {
  for (const [id, re] of [["outsider", /^Trigger in Active/], ["loan", /^Borrow of 50,000/], ["exit", /^Supplier withdraws/], ["exit", /^Borrower repays/], ["signatures", /^Hand-over with three/], ["signatures", /^Multisig offers the status-admin/], ["back", /^Multisig accepts it$/]] as const) {
    const r = copy(rec) as Record<string, any>, tx = r[txKey(step(re))].body;
    tx.successful = !tx.successful;
    expect([id, await passes(id, r)]).toEqual([id, false]);
  }
});

test("signatures are really checked", async () => {
  const r = copy(rec) as Record<string, any>, tx = r[txKey(step(/^Multisig offers the status-admin/))].body;
  tx.signatures[0] = btoa(String.fromCharCode(...new Uint8Array(64)));
  expect(await run("signatures", r)).toMatchObject({ pass: false, detail: expect.stringContaining("3 valid signatures: accepted") });
});

test("numbers and hashes are compared, not repeated", async () => {
  const d = copy(data);
  d.census!.pools[0].money!.supplied_usd *= 2;
  expect(await passes("size", rec, d)).toBe(false);
  const e = copy(data);
  e.deployment!.status_admin!.contracts.guardian.wasm_sha256 = "00".repeat(32);
  expect(await passes("code", rec, e)).toBe(false);
  const f = copy(data);
  f.replay!.without_firebreak[2].detail.amount! += 1;
  expect(await passes("february", rec, f)).toBe(false);
  const g = copy(data);
  g.deployment!.status_admin!.multisig.account = "GBCAS7XIGDRZY4BMABJMGGW7J3YTITRRV5BTEMFQE5ZZSSVWHHX2ZSS4";
  expect(await passes("back", rec, g)).toBe(false);
});

test("a contract that was not created directly from the published code fails", async () => {
  const k = data.deployment!.status_admin!.contracts;
  // The engine's record names the guardian's creation, so it made another contract.
  const other = copy(data);
  other.deployment!.status_admin!.contracts.policy_engine.tx = k.guardian.tx;
  expect(await run("code", rec, other)).toMatchObject({ pass: false, detail: expect.stringContaining("not created directly") });
  // Right contract and code, but made for another owner.
  const owner = copy(data);
  owner.deployment!.accounts.dao = k.guardian.id;
  expect(await passes("code", rec, owner)).toBe(false);
  // A call to a contract is not a direct creation.
  const called = copy(data);
  called.deployment!.contracts.guardian.tx = step(/^Trigger in Active/);
  expect(await run("code", rec, called)).toContain("did not create a contract directly");
  const unnamed = copy(data);
  unnamed.deployment!.contracts.guardian.tx = null;
  expect(await passes("code", rec, unnamed)).toBe("unknown");
});

test("what can't be looked up is unknown, never passed", async () => {
  for (const c of claims(data)) expect([c.id, await passes(c.id, {})]).toEqual([c.id, "unknown"]);
  const gone = copy(rec) as Record<string, any>;
  gone[txKey(step(/^Borrow of 50,000/))] = { status: 404, body: null };
  expect(await run("loan", gone)).toContain("no longer has this transaction");
  const swapped = copy(rec) as Record<string, any>;
  swapped[txKey(step(/^Borrow of 50,000/))] = rec[txKey(step(/^Trigger in Active/))];
  expect(await run("loan", swapped)).toContain("another transaction");
  // After about a week only the error number is gone. The refusal itself can still be checked.
  const old = Object.fromEntries(Object.entries(rec).filter(([k]) => !k.includes(" getTransaction ")));
  expect(await run("loan", old)).toMatchObject({ pass: true, detail: expect.stringContaining("no longer on the network") });
});

test("a claim without its transactions in the record is left out", () => {
  const d = copy(data);
  d.deployment!.status_admin!.steps = d.deployment!.status_admin!.steps.filter((s) => !/^Hand-over with three/.test(s.step));
  expect(claims(d).map((c) => c.id)).not.toContain("signatures");
  expect(claims({ deployment: null, census: null, replay: null }).map((c) => c.id)).toEqual(["byhand", "oracle"]);
});
