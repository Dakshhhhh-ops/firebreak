// A `Refused` from the lock comes in a successful transaction, so lockDone turns it into an error an app can't miss.
import { expect, test } from "vitest";
import { WHY } from "../../../scripts/door-lib.ts";
import { LOCK_WHY, RefusedError, lockDone, scValToNative, xdr } from "../src/index.ts";

const ASSET = "CCCCIQSDILITHMM7PBSLVDT5MISSY7R26MNZXCX4H7J5JQ5FPIYOGYFS";

test("Done returns, Refused throws with the asset and the reason, anything else throws", () => {
  expect(lockDone(["Done"])).toBeUndefined();
  // The answer as Chain.invoke gives it: the contract's ScVal through scValToNative.
  const refused = scValToNative(
    xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Refused"), xdr.ScVal.scvString(ASSET), xdr.ScVal.scvU32(2)]),
  );
  expect(() => lockDone(refused)).toThrow(RefusedError);
  expect(() => lockDone(refused)).toThrow(/Abnormal for CCCC/);
  try {
    lockDone(refused);
  } catch (e) {
    expect([(e as RefusedError).asset, (e as RefusedError).why]).toEqual([ASSET, 2]);
  }
  expect(() => lockDone(undefined)).toThrow(/not an answer/);
  expect(LOCK_WHY).toEqual(WHY);
});
