// The loan of scripts/borrower-crash.ts is healthy at the true price and can be liquidated at the false one, and the record shows what docs/MORE.md says.
//   node --test scripts/borrower-crash.test.ts
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { NORMAL } from "./door-lib.ts";
import { LOAN, LOW, OWN, PLEDGE, RECORD, health, story, type CrashRecord } from "./borrower-crash.ts";

test("the loan is healthy at 1.057 and below 1 at the false price; the liquidators stay healthy", () => {
  assert.ok(health(PLEDGE, NORMAL, LOAN) > 1.05);
  assert.ok(health(PLEDGE, LOW, LOAN) < 1);
  assert.ok(health(OWN, LOW, LOAN) > 1.5); // taking over the whole debt with none of the lot
});

const ok = { tx: { ok: true }, answer: "Done" },
  no = { tx: { ok: true }, answer: "Refused: Abnormal" };
const rec = (steps: object[], plain: [string, string], locked: [string, string, string]) =>
  ({
    steps,
    borrower_collateral: {
      plain: { before: plain[0], after_fill: plain[1], after_price_back: plain[1] },
      locked: { before: locked[0], after_fill: locked[1], after_price_back: locked[2] },
    },
  }) as unknown as CrashRecord;

test("story: taken without the lock, kept with it", () => {
  assert.deepEqual(story(rec([ok, no], ["100", "60"], ["100", "100", "100"])), []);
  assert.equal(story(rec([ok, ok], ["100", "60"], ["100", "100", "100"])).length, 1);
  assert.equal(story(rec([ok, no], ["100", "100"], ["100", "100", "100"])).length, 1);
  assert.equal(story(rec([ok, no], ["100", "60"], ["100", "100", "90"])).length, 1);
});

test("the recorded run", { skip: !existsSync(RECORD) && "not run yet" }, () => {
  assert.deepEqual(story(JSON.parse(readFileSync(RECORD, "utf8"))), []);
});
