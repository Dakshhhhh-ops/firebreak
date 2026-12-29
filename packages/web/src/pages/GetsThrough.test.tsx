import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
// @ts-expect-error A build script without types.
import { getsThrough, simulated } from "../../scripts/gets-through.mjs";
import raceJson from "../generated/race.json";
import { answer, facts, rows, type Simulated, TRIED } from "../lib/lies";
import { WRONG } from "../lib/wrong";
import { GetsThrough, Lies } from "./GetsThrough";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const text = (p: string) => (existsSync(root + p) ? readFileSync(root + p, "utf8") : null);
const json = (p: string) => JSON.parse(text(p) ?? "null");
const html = renderToStaticMarkup(<GetsThrough />),
  plain = html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ");
const has = (...words: string[]) => words.forEach((w) => expect(plain).toContain(w));

test("the first sentence says what gets past the lock, and the main limit has its exact words", () => {
  expect(
    html.indexOf("A fake price gets past our lock if every price source it asks has shown it for 95 minutes"),
  ).toBeLessThan(html.indexOf("<h2"));
  has(
    "In our test, with a complete price history, the lock held until every price had been false for 95 minutes. It can give way sooner when a price has been missing for long, or right after a real, hard price move.",
  );
});

test("the lock's own setting and its tests tell the same story", () => {
  // The locks on the test network ask for 18 earlier prices, so the 19th false one pays at a new source.
  expect([facts.min_history, facts.test.new_feed, facts.test.silence.rounds]).toEqual([18, 19, 19]);
  has(
    "it paid after 90 minutes",
    "both locks lent $67. $33 would have been right",
    "1,050 rounds in 13 months, together 3.6 days",
  );
});

test("the five parts come in this order, and the sentence about liquidations is there", () => {
  const at = [
    "What gets through",
    "Every kind of lie we tried",
    "A liquidator who keeps the debt goes through in a real crash",
    "Honest people we refuse",
    "Where we were wrong",
    "Beat it yourself",
    'href="#/rob"',
    ">How to beat Firebreak<",
  ].map((x) => html.indexOf(x));
  expect(at[0]).toBeGreaterThan(0);
  expect(at).toEqual([...at].sort((a, b) => a - b));
});

test("the page's numbers are the ones in the files", () => {
  // Read again here, not from the generated copy, and not in the way the page's own script does it.
  const { real_loans: real } = json("eval/worst-price/results.json"),
    attacks = json("eval/attack-log/summary.json"),
    sudden = json("eval/worst-price-log/summary.json");
  const limit = real.stopped_by_todays_lock.loans,
    loans = real.windows["95"].loans,
    all = real.windows["95"].all;
  has(
    `Of ${limit + loans.asked} real loans, the current lock would have refused ${limit + loans.refused}`,
    `refused ${loans.refused} of the ${loans.asked} loans that it saw, or ${loans.pct}%`,
    `${all.refused} of ${all.asked}, or ${all.pct}%`,
    `$${loans.largest_refused_usd}`,
  );
  const paid = attacks.ways.reduce((n: number, w: { open: { paid: number } }) => n + w.open.paid, 0);
  has(
    `paid in ${paid} of ${attacks.ways.length * attacks.rounds} attacks`,
    `The earlier lock paid in 0 of ${attacks.door_total.match(/of (\d+)/)[1]}`,
  );
  has(
    `the earlier lock paid in ${sudden.attacks.present.paid} of ${sudden.attacks.present.attempts} attacks on the test network, the current one in ${sudden.attacks.new.paid} of ${sudden.attacks.new.attempts}`,
  );
  const steps = json("deployments/testnet-worst-price.json").story.steps as {
    step: string;
    tx: { hash: string; ok: boolean };
  }[];
  const step = (hash: string) => {
    expect(html).toContain(`/tx/${hash}`);
    return steps.find((s) => s.tx.hash === hash)!;
  };
  expect(step("434620f3166db46c70635432839d88005c714161e9f06f06ff9c461a9dff55d3").tx.ok).toBe(true);
  expect(step("cdccba06465bc77434c38d345cdb8fee49ad70efec9aca6395652b47176fd533").tx.ok).toBe(false);
  const [most, sudden_only] = [
    json("eval/big-tests/methods.json").moments,
    json("eval/big-tests/results/run-deployed-18.json").lie_moments,
  ].map((n: number) => n.toLocaleString("en-US"));
  has(`imulated at ${most} moments`, `a few more moments, ${sudden_only}:`);
  expect(getsThrough(text, json)).toEqual(facts);
});

test("no number stands on the page that isn't in its files", () => {
  const known = new Set(
    [JSON.stringify(facts, null, 1), JSON.stringify(raceJson, null, 1), ...WRONG.map((w) => w.says)]
      .flatMap((x) => x.match(/\d[\d,]*(\.\d+)?/g) ?? [])
      .map((n) => Number(n.replace(/,/g, ""))),
  );
  const { records, round_minutes, one_source: one, test: ours, honest } = facts;
  // Sums, and roundings that the page makes itself.
  for (const n of [
    records + 1,
    records * round_minutes,
    (ours.new_feed - 1) * round_minutes,
    honest.after_ten[0] * round_minutes,
    ...[ours.silence.from, ours.silence.until].flatMap((n) => [
      Math.floor((n * round_minutes) / 60),
      (n * round_minutes) % 60,
    ]),
    honest.loans - honest.by_limit - honest.by_rule,
    honest.by_limit + honest.by_rule,
    honest.after_rise[0] - 100,
    Math.round(one.open.usd),
    Math.round(facts.story.old_lost.usd),
    Math.floor(parseFloat(facts.story.lost.got!) * 100) / 100,
    ...ours.tolerance,
  ])
    known.add(n);
  // "100% of its worth", the thousand dollars and the 1% of the examples, 13 months of saved prices, version 2, and the first count of the new rule.
  for (const n of [100, 1000, 1, 13, 2, 7, 158, 6, 2026]) known.add(n);
  for (const { all, old_stopped, new_stopped } of facts.simulated ?? [])
    for (const n of [old_stopped, new_stopped, all - old_stopped, all - new_stopped])
      known.add(Number(n / all < 0.1 ? ((100 * n) / all).toPrecision(2) : ((100 * n) / all).toFixed(1)));
  for (const n of [0.01, 99.9]) known.add(n); // "under 0.01%", "over 99.9%"
  const words = plain
    .replace(/\b[0-9A-Z]{4}…[0-9A-Z]{4}\b|\b[0-9a-f]{4}…[0-9a-f]{4}\b/g, "")
    .replace(/\d\d:\d\d/g, "")
    .replace(/\b\w+_\w+\b/g, "")
    .replace(/\d+ (Dec|December) 2026/g, "");
  const strange = (words.match(/\d[\d,]*(\.\d+)?/g) ?? [])
    .map((n) => Number(n.replace(/,$/, "").replace(/,/g, "")))
    .filter((n) => !known.has(n));
  expect(strange).toEqual([]);
  expect(plain).not.toMatch(/\de[+-]\d|NaN|undefined|Infinity/);
});

test("every mistake on the list stands in the file that it links to", () => {
  for (const w of WRONG) expect(text(w.file) ?? text("docs/TEN-VISITORS.md"), `${w.file}: ${w.says}`).toContain(w.says);
  expect(WRONG.map((w) => w.date)).toEqual(
    WRONG.map((w) => w.date)
      .sort()
      .reverse(),
  );
});

test("every test and file that the page links to exists, with that name", () => {
  const links = [...html.matchAll(/blob\/main\/([^"#]+)(?:#[^"]*)?"(?: title="(\w+)")?/g)];
  expect(links.length).toBeGreaterThan(20);
  expect(links.filter((l) => l[2]).length).toBeGreaterThan(8);
  for (const [, file, name] of links) {
    if (file === "scripts/ten-visitors/README.md" && text("docs/TEN-VISITORS.md")) continue; // It moves there when this page comes onto main.
    expect(text(file), file).not.toBeNull();
    if (name) expect(text(file), `${name} in ${file}`).toContain(`fn ${name}(`);
  }
});

test("what we don't say: how to lift a status, a named pool, whose loans were refused", () => {
  expect(plain).not.toMatch(
    /status 2|queue|backstop|insurance|Fixed|YieldBl|BLNT|Venus|only one|stops every|\bsafe\b|—/i,
  );
});

const kinds = (paid: (kind: string) => [old: number, fresh: number]): Simulated[] =>
  TRIED.flatMap((l) => l.kinds).map((kind) => ({
    kind,
    honest: false,
    all: 1_000_000,
    old_stopped: 1_000_000 - paid(kind)[0],
    new_stopped: 1_000_000 - paid(kind)[1],
  }));
const order = (list: ReturnType<typeof rows>) => list.map((r) => r.new);

test("where the lock pays the thief comes first, today and with the big count", () => {
  expect(rows(null).filter((r) => r.new === "paid").length).toBeGreaterThan(5);
  const rank = (r: ReturnType<typeof rows>) => order(r).map((a) => ["paid", "some", "not run", "refused"].indexOf(a));
  for (const list of [
    rows(null),
    rows(kinds(() => [0, 0])),
    rows(kinds((k) => (k === "all lie, 19 rounds" ? [1_000_000, 12] : [1_000_000, 0]))),
  ])
    expect(rank(list)).toEqual([...rank(list)].sort());
});

test("the count can turn a win into a loss, and never a loss into a win", () => {
  expect([
    answer("refused", 0, 10),
    answer("refused", 1, 10),
    answer("paid", 0, 10),
    answer("not run", 10, 10),
    answer("not run", 0, 10),
    answer("not run", 0, 0),
  ]).toEqual(["refused", "some", "paid", "paid", "refused", "not run"]);
  const list = rows(kinds((k) => (k === "all lie, 19 rounds" ? [1_000_000, 12] : [1_000_000, 0]))),
    short = list.find((r) => r.id === "all-short")!;
  expect(short.new).toBe("some");
  const shown = renderToStaticMarkup(<Lies list={list} />);
  expect(shown).toContain(
    "Simulated, all lie, 19 rounds: 1,000,000 lies. The earlier lock paid in 100%, the current one in under 0.01%.",
  );
  expect(shown).toContain(">At times<");
});

test.skipIf(!facts.simulated)(
  "the one row in which the earlier lock looks better: it refused one of four lies, and paid the others nearly always",
  () => {
    const odd = rows(facts.simulated).filter((r) => r.old === "some" && r.new === "paid");
    expect(odd).toHaveLength(1);
    const share = odd[0].counts.map((s) => s.old_stopped / s.all).sort();
    expect([share.length, share[2] < 0.001, share[3]]).toEqual([4, true, 1]);
    expect(odd[0].counts.every((s) => s.old_stopped < s.all || s.new_stopped === s.all)).toBe(true);
    has(
      "It refused one of the four lies that we simulated there, as the current one did, and paid the three others at nearly every moment",
    );
  },
);

test("the big count: no file shows nothing, one with another shape stops the build", () => {
  const file = {
    methods: ["no check", "old lock, second source decides", "new lock, second source decides"],
    rows: [
      { kind: "simulated honest loans at 80% of what Blend allows", honest: true, cases: 10, stopped: [0, 0, 1] },
      { kind: "simulated: all lie, 1 round", honest: false, cases: 10, stopped: [0, 0, 9] },
    ],
  };
  expect(simulated(file)).toEqual([
    { kind: "honest loans at 80% of what Blend allows", honest: true, all: 10, old_stopped: 0, new_stopped: 1 },
    { kind: "all lie, 1 round", honest: false, all: 10, old_stopped: 0, new_stopped: 9 },
  ]);
  expect(simulated(null)).toBeNull();
  for (const other of [{}, { ...file, methods: ["no check"] }, { ...file, rows: [{ ...file.rows[0], stopped: [1] }] }])
    expect(() => simulated(other)).toThrow();
});

test("once the big count is there, each of its kinds of lies has a row", () => {
  const known = TRIED.flatMap((l) => l.kinds),
    here = facts.simulated?.filter((s) => !s.honest).map((s) => s.kind);
  expect(here ? [...here].sort() : null).toEqual(here ? [...known].sort() : null);
  if (!here) expect(plain).toContain("Not here yet: the big count");
});
