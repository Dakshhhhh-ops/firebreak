import { strict as assert } from "node:assert";
import { test } from "node:test";
import { BLEND, collect, kindOf, verdict } from "./blend-hashes.ts";

const A = "C".padEnd(56, "A"),
  B = "C".padEnd(56, "B"),
  D = "C".padEnd(56, "D");

test("kindOf names Blend contracts by their key, never a lock", () => {
  assert.equal(kindOf("pool"), "pool");
  assert.equal(kindOf("open_pool"), "pool");
  assert.equal(kindOf("pool_2"), "pool");
  assert.equal(kindOf("pool_factory"), "pool_factory");
  assert.equal(kindOf("insurance_fund"), "backstop");
  assert.equal(kindOf("lock"), null);
  assert.equal(kindOf("door"), null);
  assert.equal(kindOf("pool_lock"), null);
});

test("collect finds entries by hash or key, skips copies and other code", () => {
  const rows = collect("r.json", {
    contracts: {
      pool: { id: A, wasm_sha256: BLEND.hashes.pool },
      lock: { id: B, wasm_sha256: "ff" },
      odd_name: { id: D, wasm_sha256: BLEND.hashes.backstop },
    },
    copies: { pool: B },
    openings: [{ pool: D }],
  });
  assert.deepEqual(
    rows.map((r) => [r.path, r.kind]),
    [
      ["contracts.pool", "pool"],
      ["contracts.odd_name", "backstop"],
      ["openings.0.pool", "pool"],
    ],
  );
});

test("verdict: same, mismatch, or not found", () => {
  assert.equal(verdict("pool", BLEND.hashes.pool), "same");
  assert.equal(verdict("pool", BLEND.hashes.backstop), "MISMATCH");
  assert.equal(verdict("pool", null), "not found");
});
