// install-lock.ts refuses an owner without protection unless the test-only flag asks for it by name.
//   node --test scripts/install-lock.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import { ownerProtection } from "./lib.ts";

test("an install needs --owner-delay or the test-only flag", () => {
  assert.throws(() => ownerProtection({}), /refused/);
  assert.equal(ownerProtection({ delay: 60 }), undefined);
  assert.match(ownerProtection({ testOnly: true })!, /WARNING.*test network only/);
  assert.match(ownerProtection({ dryRun: true })!, /WARNING.*real run is refused/);
  assert.equal(ownerProtection({ delay: 60, dryRun: true }), undefined);
  assert.throws(() => ownerProtection({ delay: 60, testOnly: true }), /not both/);
});
