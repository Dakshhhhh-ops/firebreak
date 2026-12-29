import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import type { Run, Vaults } from "../lib/vaults";
import { AnyApp, Duel, LINE, said } from "./AnyApp";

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

test("the page has one button, the line, and its limits", () => {
  const html = renderToStaticMarkup(<AnyApp />);
  expect(html.match(/<button/g)?.length ?? 0).toBeLessThanOrEqual(1);
  expect(html.match(/<h1/g)).toHaveLength(1);
  for (const x of [
    LINE.replace(/&/g, "&amp;"),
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
