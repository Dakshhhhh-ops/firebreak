import assert from "node:assert/strict";
import { test } from "node:test";
import { summary } from "./claims-summary.ts";

test("a skip leaves the count whole and exits 0; a fail exits 1", () => {
  const pass = { ok: true, text: "a" },
    skip = { ok: false, skip: "GitHub's hourly limit", text: "b" };
  assert.deepEqual(summary([pass, pass], 1, "x."), { line: "2/2 PASS, 1.0 s. x.", code: 0 });
  assert.deepEqual(summary([pass, skip], 1, "x."), {
    line: "1/1 PASS, 1 skipped (GitHub's hourly limit), 1.0 s. x.",
    code: 0,
  });
  assert.equal(summary([pass, { ok: false, text: "c" }, skip], 1, "x.").code, 1);
});
