import { expect, test } from "vitest";
import { xdr } from "@stellar/stellar-sdk";
import { readFileSync } from "node:fs";
import { fileOf, insidePicture, refusedLoan } from "../../../../scripts/inside-picture";
import { loadEvidence } from "../../../../scripts/evidence";
import worst from "../../../../deployments/testnet-worst-price.json";
import insideJson from "../generated/inside.json";
import { inside, type Inside } from "./inside";

const c = worst.contracts,
  places = { lock: c.new_lock.id, pool: c.new_pool.id, collateral: c.collateral.id, token: c.token_xlm.id };
const saved = [...loadEvidence("../../deployments/evidence").values()];
const events = (start: string) =>
  saved.find((e) => e.hash.startsWith(start))!.diagnosticEventsXdr.map((e) => xdr.DiagnosticEvent.fromXDR(e, "base64"));
const sudden = events("9fd322c7"),
  topic = (e: xdr.DiagnosticEvent) => JSON.stringify(e.toJson());
/** Where the pool says that its minimum was changed: first down, then up. */
const [down, up] = sudden.flatMap((e, i) =>
  e.event.type.name === "contract" && topic(e).includes('"update_pool"') ? [i] : [],
);

test("four saved loans: an honest one, the sudden lie, the lie that beats the lock, and one that never asked the lock", () => {
  const usual = [
      [1.057, 19],
      [106.74, 1],
    ],
    lie = { newest: 106.74, second: 106.74 };
  expect(inside(events("5d84e6ed"), places)).toEqual({ prices: usual, ...lie, sent: 5, end: "paid" });
  expect(inside(sudden, places)).toEqual({ prices: usual, ...lie, sent: 612.492783, end: "undone" });
  expect(inside(events("434620f3"), places)).toEqual({ prices: [[106.74, 20]], ...lie, sent: 612.492783, end: "paid" });
  expect(inside(events("1791bd7f"), places)).toBeNull();
});

test("a step in the wrong order, a missing one or one too many: nothing is told", () => {
  const swapped = [...sudden];
  [swapped[down], swapped[up]] = [sudden[up], sudden[down]];
  const sent = sudden.findIndex((e) => e.event.type.name === "contract" && topic(e).includes('"transfer"'));
  const early = sudden.toSpliced(sent, 1).toSpliced(down, 0, sudden[sent]);
  expect(inside([...sudden], places)).not.toBeNull();
  for (const wrong of [
    swapped,
    early,
    sudden.toSpliced(sent, 0, sudden[sent]),
    ...[down, sent, up].map((i) => sudden.toSpliced(i, 1)),
    sudden.slice(0, up + 1),
    [],
  ])
    expect(inside(wrong, places)).toBeNull();
  // Without the two sources' answers there is no first line.
  expect(
    inside(
      sudden.filter((e) => !topic(e).includes('"lastprice"')),
      places,
    ),
  ).toBeNull();
});

test("another lock's loan is not told as ours", () =>
  expect(inside(sudden, { ...places, lock: c.present_lock.id })).toBeNull());

test("the README's picture is drawn from the record. If not: node scripts/inside-picture.ts", () => {
  const loan = refusedLoan(insideJson as unknown as Record<string, Inside>);
  expect(loan).toEqual(inside(sudden, places));
  for (const theme of ["light", "dark"] as const)
    expect(readFileSync(`../../${fileOf(theme)}`, "utf8").replaceAll("\r\n", "\n")).toBe(insidePicture(loan, theme));
});
