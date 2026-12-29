import { Keypair } from "@stellar/stellar-sdk";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import type { Entry, Own as Mine } from "../lib/own";
import openings from "../../../../deployments/testnet-own-openings.json";
import { DO, linkTo, OUR_TESTS, Own, summary, tell } from "./Own";
import { LIES } from "./Rob";

const POOL = `C${"A".repeat(55)}`,
  h = (c: string) => c.repeat(64);
const e = (kind: Entry["kind"], answer: string, got = 0, more: Partial<Entry> = {}): Entry => ({
  kind,
  at: "2026-12-28T13:00:00Z",
  hash: h("a"),
  answer,
  asked: 5_000,
  got,
  prices: [],
  ...more,
});
const says = (...x: Parameters<typeof tell>) => tell(...x).says;

test("the three lies have the same names as on the page of the thief", () => {
  expect([DO.one[0], DO.every[0], DO.always[0]]).toEqual([LIES.one[0], LIES.all[0], LIES.always[0]]);
});

test("error 8 is the lock's rule only if the request went to the lock with a real amount", () => {
  const rule = "At the worst price of the last rounds, the collateral doesn't cover the loan";
  expect(says(e("every", "contract #8"), 5_000)).toContain(rule);
  for (const other of [
    e("around", "contract #8"),
    e("every", "contract #8", 0, { out: true }),
    e("every", "contract #8", 0, { asked: 0 }),
    e("every", "contract #1205"),
    e("every", "Refused: CannotJudge"),
  ]) {
    expect(says(other, 5_000)).not.toContain(rule);
    expect(says(other, 5_000)).toContain("not refused by our rule");
    expect(tell(other, 5_000).tone).toBeUndefined();
  }
  expect(says(e("around", "contract #1205"), 5_000)).toContain("error 1205");
});

test("a lie that is paid is shown as a loss, with the amount, with and without the lock", () => {
  for (const x of [e("always", "Done", 2_400), e("one", "Done", 8_000, { out: true }), e("one", "Done", 100)])
    expect(tell(x, 2_500)).toMatchObject({ big: `$${x.got.toLocaleString("en-US")} stolen`, tone: "lost" });
  expect(says(e("always", "Done", 2_400), 2_500)).toContain("The lock paid.");
  expect(tell(e("honest", "contract #2", 0, { asked: 100 }), 100)).toMatchObject({ big: "$0 lent", tone: "lost" });
});

test("the summary names the pool, the lock and every result, and has no key in it", () => {
  const keys = Object.fromEntries(["owner", "lender"].map((r) => [r, Keypair.random().secret()]));
  const own: Mine = {
    v: 1,
    at: "2026-12-28T13:00:00Z",
    salt: "ab".repeat(32),
    set: { ceiling: 5_000, band: 750 },
    keys,
    pool: POOL,
    book: {},
    spent: 38_000,
    parts: [],
    opened: true,
    log: [e("every", "contract #8"), e("always", "Done", 5_000, { hash: h("b") })],
    prices: { kind: "true", at: 0 },
    thefts: 1,
    owes: 0,
  };
  const text = summary(own);
  for (const x of [
    POOL,
    "Opened in 38 seconds",
    "Every source suddenly lies: $0 stolen",
    "Every source has lied all along: $5,000 stolen",
    h("a"),
    h("b"),
    "Pretend money, unaudited",
  ])
    expect(text).toContain(x);
  expect(text).not.toMatch(/\bS[A-Z2-7]{55}\b/);
});

test("the first look says what it is, and a broken link opens nothing", () => {
  const html = renderToStaticMarkup(<Own />);
  for (const x of [
    "Your pool, your lock. Pretend money, on Stellar&#x27;s test network.",
    "No wallet, nothing to install.",
    "Unaudited.",
    "the lock pays too",
    "Open my pool",
    "never sent anywhere",
  ])
    expect(html).toContain(x);
  for (const bad of ["nonsense", `${POOL}.`, `${POOL}.<b>`])
    expect(renderToStaticMarkup(<Own arg={bad} />)).toContain("This link is not complete.");
  expect(renderToStaticMarkup(<Own arg={linkTo(POOL, POOL).split("#/open/")[1]} />)).toContain(
    "Reading it from the network.",
  );
});

test("the seconds on the page are the measured ones", () => {
  const counted = openings.openings
    .filter((o) => !o.note?.includes("middle"))
    .map((o) => o.seconds)
    .sort((a, b) => a - b);
  expect(OUR_TESTS).toEqual({
    counted: counted.length,
    usual: Math.round(counted[counted.length >> 1]),
    slowest: Math.round(counted.at(-1)!),
  });
});
