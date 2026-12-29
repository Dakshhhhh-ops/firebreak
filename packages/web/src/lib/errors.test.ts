import { xdr } from "@stellar/stellar-sdk";
import { expect, test } from "vitest";
import { loadEvidence } from "../../../../scripts/evidence";
import recorded from "../../test/errors-recorded.json";
import visitors from "../../../../deployments/testnet-worst-visitors.json";
import { know, Refused, reported } from "./errors";

const read = (events: string[]) => events.map((e) => xdr.DiagnosticEvent.fromXDR(e, "base64"));
const saved = [...loadEvidence("../../deployments/evidence").values()];
/** What a failed transaction of our record says: the number, and the start of the contract's address. */
const of = (start: string) => {
  const r = reported(read(saved.find((e) => e.hash.startsWith(start))!.diagnosticEventsXdr));
  return r && [r.code, r.by?.slice(0, 4)];
};
const c = visitors.contracts,
  asked = read(recorded["token error 10, asked by a pool"].events),
  passedOn = read(recorded["token error 13, passed on by the pool and the lock"].events);

test("the contract that began it is named, also if others passed the error on", () => {
  expect(reported(asked)).toEqual({ code: 10, by: c.token_xlm.id });
  expect(reported(passedOn)).toEqual({ code: 13, by: c.collateral.id });
  // The pool, the lock's ceiling, the engine, and a pool behind two other contracts.
  expect([of("1791bd7f"), of("284d03df"), of("46c95432"), of("4123411d")]).toEqual([
    [1206, "CBUB"],
    [2, "CCAN"],
    [3, "CBQF"],
    [1206, "CAGR"],
  ]);
});

test("an error that its caller dealt with is not the one that ended the call", () => {
  // The signatures were too weak: the account's own error 5 came first, but the call ended with one that has no contract's number.
  expect(of("a4fb5c78")).toBeNull();
  const caught = passedOn.findIndex((e) => JSON.stringify(e.toJson()).includes("contract try_call failed"));
  expect(caught).toBeGreaterThan(0);
  expect(reported(passedOn.slice(0, caught + 1))).toBeNull();
  // The lock then fails on its own, by chance with the same number.
  const own = passedOn[caught].toJson() as { event: { body: { v0: { data: unknown } } } };
  own.event.body.v0.data = { string: "escalating Ok(ScErrorType::Contract) frame-exit to Err" };
  expect(reported([...passedOn.slice(0, caught + 1), xdr.DiagnosticEvent.fromJson(own as never)])).toEqual({
    code: 13,
    by: c.new_lock.id,
  });
  expect(reported([])).toBeNull();
});

test("each contract's own words, and none for what we don't know", () => {
  know("engine", "CENGINE");
  know("token", "CTOKEN");
  know("lock", "CLOCK");
  know("pool", "CPOOL");
  const says = (code: number, by: string | null) => {
    const e = new Refused(code, by);
    return [e.message, e.label];
  };
  expect(says(10, "CENGINE")).toEqual([
    "This pool already has the most policies allowed.",
    "TooManyPolicies (error 10)",
  ]);
  expect(says(10, "CTOKEN")).toEqual([
    "The token refused: the balance is too low, or would leave the allowed range.",
    "BalanceError (error 10)",
  ]);
  expect(says(8, "CLOCK")[1]).toBe("NotCovered (error 8)");
  expect(says(8, "CPOOL")).toEqual(["Unknown reason: error 8 from the pool.", "Contract error (error 8)"]);
  expect(says(10, "CABCDEFGHIJ")).toEqual([
    "Unknown reason: error 10 from the contract CABC…GHIJ.",
    "Contract error (error 10)",
  ]);
  expect(says(10, null)[0]).toBe("Unknown reason: error 10 from a contract that the network didn't name.");
});
