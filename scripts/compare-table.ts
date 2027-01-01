// Writes the two tables in docs/WHY-NOT-A-FEED.md from the saved runs in eval/compare, so the two can't drift apart.
//   node scripts/compare-table.ts           rewrites the tables
//   node scripts/compare-table.ts --check   fails if a table, or a number in the sentences around it, differs from the runs
import { readFileSync, writeFileSync } from "node:fs";

type Run = {
  story: string;
  design: string;
  minutes: number;
  left_at_a_false_price_usd: number;
  refused_minutes: Record<string, number>;
  loans_at_a_false_price: { usd: number };
  taken_in_a_false_liquidation_usd: number;
  liquidations: { begun: number; done: number };
  bad_debt_usd: { attacker: number; others: number };
};
type Months = { asset: string; minutes: number; designs: { design: string; refused_minutes: number }[] };
const PAGE = "docs/WHY-NOT-A-FEED.md";
const read = (path: string) => readFileSync(path, "utf8").replaceAll("\r\n", "\n");
const { runs: old, thirteen_months: months } = JSON.parse(read("eval/compare/results.json")) as {
  runs: Run[];
  thirteen_months: Months[];
};
const { runs: three, since_10_november: november } = JSON.parse(read("eval/compare/three.json")) as {
  runs: Run[];
  since_10_november: Months[];
};
const { runs: past } = JSON.parse(read("eval/compare/past.json")) as { runs: Run[] };
const runs = [...old, ...three, ...past];
const costs = JSON.parse(read("eval/compare/costs.json")) as { design: string; instructions: number }[];

const BOTH = "guarded feed and door",
  POOLS = ["plain", "guarded feed", "door", BOTH],
  STRICT = "door, second source decides";
const MAJORITY = "majority feed",
  DOOR2 = "door, two second sources",
  ALL3 = "majority feed and door",
  ON_FEED = "majority feed, and the door judges the feed",
  THREE = ["guarded feed", MAJORITY, "door", DOOR2, ALL3, ON_FEED];
function run(story: string, design: string): Run {
  const found = runs.filter((r) => r.story === story && r.design === design);
  if (found.length !== 1) throw new Error(`${found.length} runs of "${story}" with "${design}"`);
  return found[0];
}
const money = (usd: number) =>
  usd >= 1e6 ? `$${(usd / 1e6).toFixed(2)}M` : `$${(Math.round(usd / 100) * 100).toLocaleString("en-US")}`;
const left = (story: string) => (design: string) => {
  const r = run(story, design),
    all = money(r.left_at_a_false_price_usd);
  // A feed that outvotes the wrong source goes on lending at the right price. Nobody loses that money.
  if (r.loans_at_a_false_price.usd > 0 && r.bad_debt_usd.attacker + r.taken_in_a_false_liquidation_usd === 0)
    return `$0. ${all} lent on enough collateral`;
  return r.loans_at_a_false_price.usd === 0 && r.taken_in_a_false_liquidation_usd > 0 ? `${all}, no loan` : all;
};
/** Refused minutes. The questions in a row must have the same answer, or the row would hide one. */
const refused =
  (story: string, ...questions: string[]) =>
  (design: string) => {
    const all = [...new Set(questions.map((q) => run(story, design).refused_minutes[q]))];
    if (all.length !== 1 || all[0] === undefined)
      throw new Error(`"${story}", "${design}": ${questions.join(", ")}: ${all.join(", ")}`);
    return all[0] < 600 ? `${all[0]} min` : `${Math.round(all[0] / 60)} hours`;
  };
const share = (months: Months[], names: string[]) => (design: string) =>
  !names.includes(design)
    ? "not counted"
    : months
        .map(
          ({ asset, minutes, designs }) =>
            `${asset} ${((100 * designs.find((d) => d.design === design)!.refused_minutes) / minutes).toFixed(2)}%`,
        )
        .join(", ");
const instructions = (design: string) => {
  const cost = costs.find((c) => c.design === design);
  return cost ? `${(cost.instructions / 1e6).toFixed(1)} million` : "not measured";
};

const SAVE = ["save a loan by adding as much again", "save a loan by paying half"],
  LOANS = ["borrow", "take collateral out"];
const OWN = "The pool's own source is silent",
  SECOND = "The second source is silent",
  DEEP = "The deepest fall, B on time",
  FAST = "The fastest fall, B 30 minutes late";
const row = (name: string, cell: (design: string) => string, pools = POOLS) =>
  `| ${[name, ...pools.map(cell)].join(" | ")} |`;
const words = (...cells: string[]) => `| ${cells.join(" | ")} |`;
const table = [
  words("", "Plain pool", "Guarded feed", "Our lock", "Feed and lock"),
  "|---|---|---|---|---|",
  words("**Money that left at a false price**", "", "", "", ""),
  row("February as it was: one source wrong for 10 minutes", left("February, one source")),
  row("Both sources wrong for 10 minutes", left("February, both sources")),
  row("Both wrong for two hours", left("February, both sources, two hours")),
  row("One source climbs 10% a round, then stays up", left("Climb, one source")),
  row("Both climb like that", left("Climb, both sources")),
  words("**The pool's own source is silent for an hour**", "", "", "", ""),
  row("No new liquidation can start", refused(OWN, "liquidate")),
  row("A loan in liquidation can only be saved by paying everything", refused(OWN, ...SAVE)),
  row("No borrowing, no taking collateral out while in debt", refused(OWN, ...LOANS)),
  words("**The second source is silent for an hour**", "", "", "", ""),
  row("No new liquidation can start", refused(SECOND, "liquidate")),
  row("A loan in liquidation can only be saved by paying everything", refused(SECOND, ...SAVE)),
  row("No borrowing, no taking collateral out while in debt", refused(SECOND, ...LOANS)),
  words("**Real prices**", "", "", "", ""),
  row("XLM loses 24.9% in 21 hours: no new liquidation", refused(DEEP, "liquidate")),
  row("The same fall: no borrowing", refused(DEEP, ...LOANS)),
  row("XLM loses 9.6% in 20 minutes, second source 30 minutes late: no new liquidation", refused(FAST, "liquidate")),
  row("The same fall: no borrowing", refused(FAST, ...LOANS)),
  row("A quiet week: no borrowing against USTRY", refused("Quiet week", "borrow against another asset")),
  row("13 months: part of the time in which the price is refused", share(months, ["guarded feed", "door"])),
  words("**What it takes**", "", "", "", ""),
  row("Instructions for one loan", instructions),
  words(
    "Who has to change something",
    "Nobody",
    "Nobody. Whoever opens the pool names the feed",
    "The pool gives the lock its admin role. Every app that borrows there has to change: [120 added lines in Blend's own web app](DOOR.md#blends-own-web-app), or 8 with our library of 201 lines",
    "As with the lock",
  ),
  words(
    "A pool that is already open",
    "",
    "Never. A Blend pool keeps its feed",
    "Yes, whole if its admin has the full role. We found [no large open pool](DOOR.md#limits) where that is so. If the owners can only set the status, [for new loans only](DOOR.md#what-the-switch-leaves-open)",
    "Never, because of the feed",
  ),
  words(
    "What the owners must trust",
    "One source",
    "Two sources, and the code of the feed",
    "Two sources, the code of the lock and its engine (not audited), and their own key",
    "All of that",
  ),
];

const row3 = (name: string, cell: (design: string) => string) => row(name, cell, THREE),
  NOVEMBER = "The deepest fall since 10 November";
const ENDS_A = "The pool's own source ends for good",
  ENDS_B = "The second source ends for good";
const table3 = [
  words(
    "",
    "Feed of two",
    "Majority feed of three",
    "Lock",
    "Lock, two second sources",
    "Majority feed and that lock",
    "The same, and the lock judges the feed (added later, only a simulation)",
  ),
  "|---|---|---|---|---|---|---|",
  words("**Money that left at a false price**", "", "", "", "", "", ""),
  row3("February as it was: A wrong for 10 minutes", left("February, one source")),
  row3("A and B wrong for 10 minutes", left("February, both sources")),
  row3("A and B wrong for two hours", left("February, both sources, two hours")),
  row3("B and C wrong for 10 minutes", left("February, the two other sources")),
  row3("A climbs 10% a round, then stays up", left("Climb, one source")),
  row3("A and B climb like that", left("Climb, both sources")),
  words("**No borrowing, no taking collateral out while in debt**", "", "", "", "", "", ""),
  row3("February as it was: A wrong for 10 minutes", refused("February, one source", ...LOANS)),
  row3("A silent for an hour", refused(OWN, ...LOANS)),
  row3("B silent for an hour", refused(SECOND, ...LOANS)),
  words("**A ends for good. The first 48 hours, and nobody reacts**", "", "", "", "", "", ""),
  row3("No borrowing, no taking collateral out while in debt", refused(ENDS_A, ...LOANS)),
  row3("No new liquidation can start", refused(ENDS_A, "liquidate")),
  words("**B ends for good, the same**", "", "", "", "", "", ""),
  row3("No borrowing, no taking collateral out while in debt", refused(ENDS_B, ...LOANS)),
  row3("No new liquidation can start", refused(ENDS_B, "liquidate")),
  words("**Honest days**", "", "", "", "", "", ""),
  row3("XLM loses 15.7% in 22 hours: no borrowing", refused(NOVEMBER, ...LOANS)),
  row3("The same fall: no new liquidation", refused(NOVEMBER, "liquidate")),
  row3("A quiet week: no borrowing against USTRY", refused("Quiet week", "borrow against another asset")),
  row3(
    "10 November to 21 December: part of the time in which the price is refused",
    share(november, THREE.slice(0, 4)),
  ),
  words("**What it takes**", "", "", "", "", "", ""),
  row3("Instructions for one loan", instructions),
];

/** The numbers in the sentences. Each is worked out here, and the page must say it in these words. */
function facts(): string[] {
  const all = (story: string, design: string) => money(run(story, design).left_at_a_false_price_usd);
  const loans = (story: string, design: string) => money(run(story, design).loans_at_a_false_price.usd);
  const LONG = "February, both sources, two hours",
    CLIMB = "Climb, both sources",
    ONE = "February, one source";
  const falls = runs.filter((r) => r.story.includes("fall"));
  if (falls.some((r) => r.bad_debt_usd.others + r.bad_debt_usd.attacker > 0)) throw new Error("a fall left bad debt");
  const deep = new Set(
    falls
      .filter((r) => r.story.startsWith("The deepest fall, "))
      .map((r) => `${r.liquidations.done} of ${r.liquidations.begun}`),
  );
  if (deep.size !== 1) throw new Error("the pools finished different numbers of liquidations");
  const free = (design: string) =>
    run("Climb, one source", design).minutes -
    run("Climb, one source", design).refused_minutes["end a right liquidation for free"];
  if (free("plain") !== free("door") || free("guarded feed") !== 0)
    throw new Error("ending a liquidation for free differs");
  if (run(ONE, BOTH).left_at_a_false_price_usd + run("Climb, one source", BOTH).left_at_a_false_price_usd > 0)
    throw new Error("both together lost money with one wrong source");
  const always = [
    "add collateral",
    "pay back",
    "take a deposit back",
    "leave with everything",
    "save a loan by paying everything",
  ];
  if (runs.some((r) => always.some((question) => r.refused_minutes[question] !== 0)))
    throw new Error("something that always worked was refused");
  const victim = run(ONE, "door");
  const same = (story: string, ...designs: string[]) => {
    if (new Set(designs.map((d) => all(story, d))).size !== 1)
      throw new Error(`"${story}" differs between ${designs.join(", ")}`);
  };
  same(LONG, "guarded feed", MAJORITY);
  same(LONG, "door", DOOR2, ALL3);
  for (const story of ["February, both sources", LONG, CLIMB, "February, the two other sources"])
    same(story, ALL3, ON_FEED);
  if ([ONE, ENDS_A, ENDS_B].some((s) => LOANS.some((q) => run(s, ON_FEED).refused_minutes[q] > 0)))
    throw new Error("the door that judges the feed refused an honest loan");
  const TWO = "February, the two other sources";
  const none = [
    ...[ONE, "Climb, one source"].map((s) => run(s, ALL3)),
    ...["guarded feed", "door", DOOR2].map((d) => run(TWO, d)),
  ];
  if (none.some((r) => r.left_at_a_false_price_usd > 0))
    throw new Error("money left where the page says that nothing did");
  for (const { story, refused_minutes } of three.filter(
    (r) => r.design === MAJORITY && ![TWO, "February, both sources", LONG, CLIMB].includes(r.story),
  ))
    for (const [question, n] of Object.entries(refused_minutes))
      if (n > 0 && !question.startsWith("end a right"))
        throw new Error(`the majority feed refused "${question}" in "${story}"`);
  if (november.some((m) => m.designs.find((d) => d.design === MAJORITY)!.refused_minutes > 0))
    throw new Error("the majority feed refused a price since 10 November");
  if (run(ENDS_A, "door").refused_minutes.borrow < 2875)
    throw new Error("the door lent after its first source had ended");
  return [
    `lost ${all(LONG, "guarded feed")} with either kind of feed and ${all(LONG, "door")} with the lock`,
    `the pool lost ${all(LONG, MAJORITY)}, as much as with the feed of two. The lock's limits held at ${all(LONG, DOOR2)}`,
    `then lost ${all(TWO, MAJORITY)} in ten minutes`,
    `With B and C wrong they lost ${all(TWO, ALL3)} through a false liquidation`,
    `it refused them for ${run(OWN, ON_FEED).refused_minutes.borrow} minutes instead of ${run(OWN, ALL3).refused_minutes.borrow}, and in A's climb for ${run("Climb, one source", ON_FEED).refused_minutes.borrow} instead of ${run("Climb, one source", ALL3).refused_minutes.borrow}`,
    `the ${loans(ONE, ON_FEED)} lent on enough collateral. That is a normal loan, so the pool did not lose it`,
    `The victim loses ${money(victim.taken_in_a_false_liquidation_usd)}, and the pool is left with ${money(victim.bad_debt_usd.others)} of bad debt`,
    `for ${free("door")} of ${run("Climb, one source", "door").minutes} minutes`,
    `${loans(LONG, STRICT)} of loans in the two hours and ${loans(CLIMB, STRICT)} in the climb`,
    `${all(LONG, BOTH)} in the two hours and ${all(CLIMB, BOTH)} in the climb`,
    `finished ${[...deep][0]} liquidations`,
    `${instructions(BOTH)} instructions`,
  ];
}

const page = read(PAGE);
let wanted = page;
for (const [name, rows] of [
  ["table", table],
  ["three", table3],
] as const) {
  const start = `<!-- ${name}:start (scripts/compare-table.ts) -->`,
    end = `<!-- ${name}:end -->`,
    from = wanted.indexOf(start),
    to = wanted.indexOf(end);
  if (from < 0 || to < from) throw new Error(`${PAGE} has no place for "${name}"`);
  wanted = wanted.slice(0, from) + [start, ...rows, end].join("\n") + wanted.slice(to + end.length);
}
if (wanted !== page && process.argv.includes("--check"))
  throw new Error(`${PAGE} is out of date. Run node scripts/compare-table.ts`);
if (wanted !== page) writeFileSync(PAGE, wanted);
const missing = facts().filter((fact) => !page.includes(fact));
if (missing.length) throw new Error(`${PAGE} doesn't say:\n${missing.join("\n")}`);
console.log(`${PAGE} says what the saved runs say`);
