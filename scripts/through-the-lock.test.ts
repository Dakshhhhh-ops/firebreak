// docs/INTEGRATE.md quotes examples/through-the-lock.ts whole, and scripts/through-the-lock.ts runs that file on testnet, so the two can't drift.
//   node --test scripts/through-the-lock.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const ROOT = join(import.meta.dirname, "..");
const snippetInDoc = () =>
  readFileSync(join(ROOT, "docs/INTEGRATE.md"), "utf8")
    .replace(/\r\n/g, "\n")
    .includes(
      "```ts\n" + readFileSync(join(ROOT, "examples/through-the-lock.ts"), "utf8").replace(/\r\n/g, "\n") + "```\n",
    );

test("docs/INTEGRATE.md quotes examples/through-the-lock.ts as it is", () => assert.equal(snippetInDoc(), true));

// The liquidator's and the app's part: quoted whole as well, and its logic run against a stand-in chain,
// because a real fill needs a crash that only the feeds' owner can write. Fills that did run on testnet: scripts/liquidation-pair.ts.
const quoted = (file: string) =>
  readFileSync(join(ROOT, "docs/INTEGRATE.md"), "utf8")
    .replace(/\r\n/g, "\n")
    .includes("```ts\n" + readFileSync(join(ROOT, file), "utf8").replace(/\r\n/g, "\n") + "```\n");
test("docs/INTEGRATE.md quotes examples/liquidate-through-the-lock.ts as it is", () =>
  assert.equal(quoted("examples/liquidate-through-the-lock.ts"), true));

test("a fill the lock would refuse is never sent; one it lets through is sent with the same arguments", async () => {
  const { Keypair } = await import("../packages/sdk/src/index.ts");
  const { fillThroughTheLock, lockAnswer } = await import("../examples/liquidate-through-the-lock.ts");
  assert.deepEqual(lockAnswer(["Refused", "CUSTRY", 2]), { done: false, asset: "CUSTRY", why: "Abnormal" });
  assert.deepEqual(lockAnswer(["Done"]), { done: true });
  const me = Keypair.random(),
    sent: unknown[] = [];
  const chain = (answer: unknown) => ({
    view: async () => answer,
    invoke: async (_k: unknown, _id: string, _fn: string, args: unknown) => (sent.push(args), { ok: true }),
  });
  const refused = await fillThroughTheLock(chain(["Refused", "CUSTRY", 3]) as never, me, "LOCK", "BORROWER", 100n);
  assert.deepEqual([refused, sent.length], [{ done: false, asset: "CUSTRY", why: "CannotJudge" }, 0]);
  const done = await fillThroughTheLock(chain(["Done"]) as never, me, "LOCK", "BORROWER", 100n);
  assert.equal(done.done, true);
  assert.deepEqual(sent, [
    {
      from: me.publicKey(),
      spender: me.publicKey(),
      to: me.publicKey(),
      requests: [{ address: "BORROWER", amount: 100n, request_type: 6 }],
    },
  ]);
});
