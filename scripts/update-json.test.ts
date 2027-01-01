import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, unlinkSync, rmdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import { updateJson } from "./update-json.ts";

test("a competing writer or invalid record cannot replace a saved object", () => {
  const dir = mkdtempSync(join(tmpdir(), "firebreak-record-"));
  const path = join(dir, "state.json");
  try {
    updateJson<{ a?: number }>(path, (data) => {
      assert.throws(() => updateJson(path, () => true), { code: "EEXIST" });
      data.a = 1;
      return true;
    });
    assert.deepEqual(
      updateJson(path, () => false),
      { a: 1 },
    );
    assert.throws(
      () =>
        updateJson(path, () => {
          throw new Error("rollback");
        }),
      /rollback/,
    );
    assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), { a: 1 });
    writeFileSync(path, "{");
    assert.throws(() => updateJson(path, () => true), SyntaxError);
    assert.equal(readFileSync(path, "utf8"), "{");
  } finally {
    unlinkSync(path);
    rmdirSync(dir);
  }
});
