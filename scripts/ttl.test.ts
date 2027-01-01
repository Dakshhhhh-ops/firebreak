import assert from "node:assert/strict";
import test from "node:test";
import { batches, demoContracts } from "./ttl.ts";

test("extension batches stay under the per-transaction limits, and a big entry goes alone", () => {
  const b = batches(
    [{ bytes: 100 }, { bytes: 100 }, { bytes: 95_000 }, { bytes: 100 }, { bytes: 100 }, { bytes: 100 }],
    2,
    90_000,
  );
  assert.deepEqual(
    b.map((g) => g.length),
    [2, 1, 2, 1],
  );
});

test("the demo contracts include lock v3", () => {
  assert.equal(
    demoContracts().get("CCQLTOYU4SFDXSCOEI7EHPMBRAY5NZRIIERUHCLP2JEYQNFUTNCPUE3Z"),
    "testnet-lock-v3 new_lock",
  );
});
