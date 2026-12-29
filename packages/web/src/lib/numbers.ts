// The four numbers that the README, the judge guide and the start page share: eval/numbers.json, written by scripts/proof-table.ts.
import json from "../generated/numbers.json";
import type { Fact } from "../ui";

/** `number` is null for the one that is read live. `beside` is the side of it that doesn't flatter us. */
export interface Row {
  number: string | null;
  words: string;
  beside: string;
  proof: string;
}
export const REPO = "https://github.com/Dakshhhhh-ops/firebreak";
const text = (v: unknown) => typeof v === "string" && v.trim() !== "";

/** Empty if the file is missing or has another shape, so that no broken number shows. */
export function asRows(x: unknown): Row[] {
  const rows = x as Row[] | null;
  return Array.isArray(rows) &&
    rows.every(
      (r) =>
        r &&
        (r.number === null || (text(r.number) && /\d/.test(r.number))) &&
        text(r.words) &&
        text(r.beside) &&
        text(r.proof),
    ) &&
    rows.filter((r) => r.number === null).length === 1
    ? rows
    : [];
}
export const rows = asRows(json);
export const live: Row = rows.find((r) => r.number === null) ?? {
  number: null,
  words: "thefts our test pool paid",
  beside: "one source faked, at the earlier lock",
  proof: `${REPO}/tree/attack-log`,
};
export const fact = (r: Row, n = r.number!): Fact => ({
  n,
  words: r.words,
  beside: r.beside,
  href: /^https:/.test(r.proof) ? r.proof : `${REPO}/blob/main/${r.proof}`,
});
