// An app builds a loan for the price door with Blend's own toolkit (examples/borrow-through-the-door.ts). That works as long as the door takes exactly what Blend's pool takes.
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { WHY } from "../../../scripts/door-lib.ts";
import { contract } from "../src/index.ts";

const spec = (wasm: string) => contract.Spec.fromWasm(readFileSync(new URL(`../../../${wasm}`, import.meta.url)));
const pool = spec("vendor/blend-v2/pool.wasm"),
  door = spec("deployments/wasm/firebreak_door.wasm");
/** Names and types as the contract file gives them, without the comments. */
const plain = (entry: unknown) =>
  JSON.parse(JSON.stringify(entry, (key, value) => (key === "doc" ? undefined : value)));

test.each(["submit", "flash_loan"])("%s takes the same arguments at the door as at Blend's pool", (fn) => {
  expect(plain(door.getFunc(fn).inputs)).toEqual(plain(pool.getFunc(fn).inputs));
  expect(pool.getFunc(fn).inputs.length).toBeGreaterThan(2);
});
test.each(["Request", "FlashLoan"])("%s has the same fields", (type) => {
  expect(plain(door.findEntry(type))).toEqual(plain(pool.findEntry(type)));
});
test("the door answers Done, or Refused with the asset and one of the reasons in door-lib.ts", () => {
  expect(plain(door.findEntry("Outcome")).udt_union_v0.cases).toEqual([
    { void_v0: { name: "Done" } },
    { tuple_v0: { name: "Refused", type: ["address", { udt: { name: "Why" } }] } },
  ]);
  expect(plain(door.findEntry("Why")).udt_enum_v0.cases).toEqual(WHY.map((name, value) => ({ name, value })).slice(1));
});
