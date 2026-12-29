// The built package exports exactly what packages/sdk/src/index.ts exports, and each export is the same kind of thing.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("dist has the same exports as the source, nothing more and nothing less", async () => {
  const built = await import("../dist/index.js"),
    source = await import("../../sdk/src/index.ts");
  assert.deepEqual(Object.keys(built).sort(), Object.keys(source).sort());
  for (const k of Object.keys(source)) assert.equal(typeof built[k], typeof source[k], k);
  assert.ok(Object.keys(built).length > 30);
});

test("the package points at dist, with type files", () => {
  const p = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.deepEqual(p.exports, { ".": { types: "./dist/index.d.ts", import: "./dist/index.js" } });
  assert.match(
    readFileSync(new URL("../dist/index.d.ts", import.meta.url), "utf8"),
    /export \* from ['"]\.\/chain\.js['"]/,
  );
});

test("plain values are the same as in the source", async () => {
  const built = await import("../dist/index.js");
  assert.equal(built.PASSPHRASE, "Test SDF Network ; September 2015");
  assert.equal(built.policyErrorName(built.POLICY_ERROR.NoPolicy), "NoPolicy (1)");
  assert.equal(built.maxRefDev(500), Math.floor((501 * 10_000) / 10_501) - 1);
});
