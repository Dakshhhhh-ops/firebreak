// node --test scripts/mainnet-dryrun.test.ts
// The dry run may only ask. It fails if the script, or the page that shows it, ever names a way to send, sign or hold a key.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { keysText, PLACEHOLDER_LOCK, pools, WASMS } from "./mainnet-dryrun.ts";

const SEND = /sendTransaction|submitTransaction|\.sign\(|Keypair|secret|signTransaction|fromSecret/i;

test("the dry run has no code that sends or signs", () => {
  for (const f of ["scripts/mainnet-dryrun.ts", "packages/web/src/pages/DryRun.tsx"]) {
    const code = readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
    assert.equal(code.match(SEND)?.[0], undefined, `${f} names a way to send or sign`);
    // Only these RPC methods: the ones that read or simulate.
    for (const [, m] of code.matchAll(/rpc\('(\w+)'/g))
      assert.ok(["simulateTransaction", "getLedgerEntries"].includes(m), `${f} calls ${m}`);
  }
});

test("the lock address is a plain stand-in and the files are the ones named", () => {
  assert.match(PLACEHOLDER_LOCK, /^CA{40}/);
  assert.equal(WASMS[0].file, "deployments/wasm/firebreak_door_v3.wasm");
  assert.ok(WASMS[0].sha256.startsWith("5b65c0b3"));
});

test("signatures are counts only", () => {
  assert.equal(keysText(7, 4, 4), "4 of 7 keys");
  assert.equal(keysText(1, 1, 0), "1 of 1 key");
  assert.equal(keysText(0, null, 0), "nobody: no key can sign");
  assert.equal(keysText(2, null, 5), "nobody: 2 keys never reach the threshold of 5");
});

test("by default only the two pools that lend today, the rest only on request", () => {
  assert.deepEqual(
    pools([])
      .map((p) => p.name)
      .sort(),
    ["BLNT Fixed", "FixedV2.1"],
  );
  assert.ok(pools([], true).length > 2);
  assert.deepEqual(pools(["BLNT Fixed"]), [
    { name: "BLNT Fixed", id: "CACSQWCMKG45TUHCQ3LXHOB7YEEJH4W376ZHQPXH2IZ3TE4NJHFZMCY7" },
  ]);
  assert.throws(() => pools(["no such pool"]));
});
