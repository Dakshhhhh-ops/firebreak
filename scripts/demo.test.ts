// The sums of demo.ts on the three transactions of its recorded run (deployments/evidence, their results as the network returned them). Offline.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { dollarsOf, refusedForPrice, resultLine, taken } from "./demo-lib.ts";
import { EVIDENCE, ROOT } from "./lib.ts";
import { loadEvidence } from "./evidence.ts";

const run = JSON.parse(readFileSync(join(ROOT, "deployments", "testnet-demo-run.json"), "utf8"));
const pair = JSON.parse(readFileSync(join(ROOT, "deployments", "testnet-worst-visitors.json"), "utf8"));
const XLM = pair.contracts.token_xlm.id,
  { without_lock, with_lock_v3, lock_v3 } = run.pools;
const saved = loadEvidence(EVIDENCE),
  meta = (_: string, hash: string) => saved.get(hash)!.resultMetaXdr;

test("the theft paid the whole loan, the same request to lock v3 paid nothing, the honest loan paid what it asked", () => {
  const stolen = taken(meta("theft", run.theft_without_lock.hash), [without_lock], XLM, run.wallets.thief);
  assert.equal(stolen, BigInt(pair.loans[0].amount));
  assert.equal(
    taken(meta("refused", run.same_request_to_lock_v3.hash), [with_lock_v3, lock_v3], XLM, run.wallets.thief),
    0n,
  );
  assert.equal(
    taken(meta("honest", run.honest_loan_through_lock_v3.hash), [with_lock_v3, lock_v3], XLM, run.wallets.honest),
    BigInt(pair.small_loan),
  );
  // Transfers to anybody else don't count.
  assert.equal(taken(meta("theft", run.theft_without_lock.hash), [without_lock], XLM, run.wallets.honest), 0n);
});

test("dollars and the result line", () => {
  assert.equal(dollarsOf(BigInt(pair.loans[0].amount), pair.loans[0]), pair.loans[0].usd);
  assert.equal(dollarsOf(0n, pair.loans[0]), 0);
  assert.equal(resultLine(98.571, 0), "$98.57 taken without the lock, $0 with it");
  assert.equal(resultLine(dollarsOf(BigInt(pair.loans[0].amount), pair.loans[0]), 0), run.result);
});

test("which answers of lock v3 count as refused for the price", () => {
  assert.ok(refusedForPrice("contract #8"));
  assert.ok(refusedForPrice("Refused: Abnormal"));
  assert.ok(!refusedForPrice("contract #1205")); // the pool saw the true price: the lie had been set back
  assert.ok(!refusedForPrice("Done"));
  assert.equal(run.same_request_to_lock_v3.answer, "contract #8");
});
