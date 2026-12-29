import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { judge } from "../lib/price";
import { type Checked, FEEDS, type Result } from "../lib/sources";
import { Body, Head, Price } from "./Price";

const NOW = 1_798_484_000,
  [feed, red] = ["CAFJZQ", "CBMGLK"].map((x) => [...FEEDS.values()].find((f) => f.address.startsWith(x))!),
  POOL = "CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO";
const prices = Array.from({ length: 20 }, (_, i) => ({
    price: i ? 11n * 10n ** 12n : 12n * 10n ** 12n,
    ts: NOW - 60 - i * 300,
  })),
  token = { symbol: "XLM", address: null, label: "XLM" };
const checked = (second: bigint | null): Checked => ({
  token,
  feed,
  unit: "USD",
  decimals: 14,
  resolution: 300,
  prices,
  now: NOW,
  ledger: 7,
  judged: judge({
    prices,
    now: NOW,
    resolution: 300,
    second: second === null ? null : { price: second, ts: NOW - 60 },
  }),
  second:
    second === null
      ? null
      : { feed: red, direct: true, unit: "USD", price: second, ts: NOW - 60, age_seconds: 60, apart_pct: 9.09 },
});
const show = (r: Result) =>
  renderToStaticMarkup(
    <>
      <Head r={r} />
      <Body r={r} again={() => {}} />
    </>,
  ).replace(/<!-- -->/g, "");
const contract = (over: object): Result =>
  ({
    kind: "contract",
    id: POOL,
    names: { kind: "names", direct: false, found: [{ feed, readable: true, tokens: [token] }] },
    rows: [{ feed, token, checked: checked(null) }],
    left: 0,
    ...over,
  }) as Result;

test("one price: the answer first, then both prices, their age and what to do next", () => {
  const h = show({ kind: "price", checked: checked(11n * 10n ** 12n) });
  expect(h).toContain("XLM: Our check would refuse it now: the price has just jumped");
  for (const x of [
    "0.12 USD",
    "0.11 USD",
    "60 seconds old",
    "None is missing",
    "9.09%",
    "RedStone",
    'href="#/app"',
    "not audited",
  ])
    expect(h).toContain(x);
  const one = checked(11n * 10n ** 12n);
  expect(h).not.toContain("small contract in between");
  expect(show({ kind: "price", checked: { ...one, second: { ...one.second!, direct: false } } })).toContain(
    "small contract in between",
  );
  expect(show({ kind: "price", checked: checked(null) })).toContain("We know of none with a price for this token");
});
test("a contract names a feed, which is no proof that it uses it, and nothing seen is not called safe", () => {
  const h = show(contract({}));
  for (const x of [
    "It names one price company: Reflector",
    "&quot;Names&quot; is all we can see",
    "No fresh second source",
    "The contract doesn&#x27;t use it",
  ])
    expect(h).toContain(x);
  const none = show(contract({ names: { kind: "names", direct: false, found: [] }, rows: [] }));
  expect(none).toContain("We couldn&#x27;t see a price feed");
  expect(none).toContain("That doesn&#x27;t mean that it reads none");
  expect(
    show(
      contract({
        names: { kind: "names", direct: true, found: [{ feed: red, readable: false, tokens: [] }] },
        rows: [],
      }),
    ),
  ).toContain("this page can&#x27;t read its prices");
});
test("the page starts with the counted headline and, before any live read, names only the saved tokens with two fresh prices, marked as saved", async () => {
  const h = renderToStaticMarkup(<Price arg="" />);
  expect(h).toContain("28 of 44 tokens in our saved market feed moved over 15% within 100 minutes at least once");
  const { twoFresh } = await import("../lib/board");
  const { keyOf } = await import("../lib/sources");
  const saved = (await import("../../../../eval/price-board/readings.json")).default as unknown as {
    rows: { token: Parameters<typeof keyOf>[0]; answer: Parameters<typeof twoFresh>[0] }[];
  };
  const named = [...h.matchAll(/href="#\/price\/([^"]+)"/g)].map((m) => decodeURIComponent(m[1]));
  expect(named).toEqual(saved.rows.filter((r) => twoFresh(r.answer)).map((r) => keyOf(r.token)));
  expect(h.match(/saved, \d+ \w+ \d+, \d\d:\d\d UTC/g)).toHaveLength(named.length);
});
