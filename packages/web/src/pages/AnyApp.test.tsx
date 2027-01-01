import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import type { Run, Vaults } from "../lib/vaults";
import { readFileSync } from "node:fs";
import { AnyApp, Duel, appLines, said, snippet } from "./AnyApp";

const id = (c: string) => ({ id: `C${c.repeat(55)}` }),
  h = (c: string) => c.repeat(64);
const d: Vaults = {
  contracts: {
    collateral: id("X"),
    token_xlm: id("U"),
    feed_a: id("A"),
    feed_b: id("B"),
    plain: id("P"),
    checked: id("Q"),
  },
  asset: { code: "sUSTRY", issuer: "G" },
  prices: { normal: 1, bad: 100 },
  collateral: 10,
  loan: 500,
  small_loan: 5,
};
const paid = (c: string, got: number) => ({ hash: h(c), got, code: null }),
  no = { hash: h("f"), got: 0, code: 2 };
const won: Run = {
  stage: "over",
  honest: { plain: paid("1", 5), checked: paid("2", 5) },
  lie: [h("3"), h("4")],
  loans: { plain: paid("e", 500), checked: no },
};
const at = (run: Run | null) => renderToStaticMarkup(<Duel d={d} run={run} />).replace(/<!-- -->/g, "");

const vault = readFileSync(new URL("../../../../contracts/fixtures/sample-vault/src/lib.rs", import.meta.url), "utf8");

test("the lines to copy are the sample vault's own, a whole block, at the line numbers the link names", () => {
  const s = snippet(vault)!;
  expect(s.text.split("\n")).toEqual(vault.split("\n").slice(s.first - 1, s.last));
  expect(s.text).toMatch(/^ +if let Some\(engine\) = &s\.engine \{\n.*firebreak_check::price\(.*\n.*\n +\}$/);
  expect(snippet("fn main() {}")).toBeNull();
});

const example = readFileSync(new URL("../../../../examples/borrow-through-the-door.ts", import.meta.url), "utf8");

test("the app's lines are the example's own, at the line numbers the link names: send, read the answer, Refused fails", () => {
  const s = appLines(example)!;
  expect(s.text.split("\n")).toEqual(example.split("\n").slice(s.first - 1, s.last));
  expect(s.text).toMatch(/await send\(submit\(door\.id[\s\S]*returnValue[\s\S]*if \(outcome === 'Refused'\) throw/);
  expect(appLines("const x = 1;")).toBeNull();
  expect(renderToStaticMarkup(<AnyApp />)).toContain(`lines ${s.first} to ${s.last}`);
});

test("the page: the pool check on real mainnet data with its example button, the lines with their copy button, the vaults' one button, and its limits", () => {
  const html = renderToStaticMarkup(<AnyApp />);
  expect(html.match(/<button/g)).toHaveLength(4);
  expect(html.match(/<h1/g)).toHaveLength(1);
  for (const x of [
    "Protect your app&#x27;s users",
    "On real mainnet data, read-only",
    "Copy the lines",
    "Fill in an example pool (FixedV2.1)",
    "deployments/testnet-any-app.json",
    snippet(vault)!.text.replace(/&/g, "&amp;"),
    "Unaudited, test network, used by nobody.",
    "Free to try: no wallet, no real money.",
    "None of them asked us.",
    "It can be beaten.",
    "must never be used for liquidations",
    "never lends again",
    "46 of the 116 contracts have both",
  ])
    expect(html).toContain(x);
});

test("before the press nothing looks like a result", () => expect(at(null)).not.toMatch(/\/tx\/|stolen|class="moves"/));

test("the result says what each vault paid, with every transaction", () => {
  expect(said(d, won)).toBe(
    "One vault paid you 500 XLM for a token worth 10 XLM. The one that asks our check refused.",
  );
  for (const c of "1234ef") expect(at(won)).toContain(`/testnet/tx/${h(c)}`);
  expect(at(won)).toContain("Refused. Failed on the ledger");
});

test("a check that failed is called one, and a run that went wrong claims nothing", () => {
  expect(said(d, { ...won, loans: { plain: paid("e", 500), checked: paid("f", 500) } })).toContain(
    "Our check did not help here",
  );
  const stuck = at({ stage: "over", trouble: "No network." });
  expect(stuck).toContain("No network. You can try again.");
  expect(stuck).not.toMatch(/stolen|class="done"|\/tx\//);
});
