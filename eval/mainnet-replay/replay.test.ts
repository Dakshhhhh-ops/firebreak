// node --test eval/mainnet-replay/replay.test.ts   offline: the saved results come out again, and February's three loans are refused.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const file = new URL("results.json", import.meta.url), before = readFileSync(file, "utf8");
test("replay.ts gives the saved results", () => {
  execFileSync(process.execPath, [fileURLToPath(new URL("replay.ts", import.meta.url))], { stdio: "ignore" });
  assert.equal(readFileSync(file, "utf8"), before);
  const { february, every_day } = JSON.parse(before);
  assert.deepEqual(february.loans.map((l: { answer: string }) => l.answer), ["refused", "refused", "refused"]);
  assert.equal(february.first_refused_round.ledger, 61340315);
  assert.equal(every_day.from, "2026-02-21");
});
