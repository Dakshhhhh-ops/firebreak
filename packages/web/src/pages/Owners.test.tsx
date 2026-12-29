import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { Check } from "./Check";
import { Choose, SAMPLES } from "./Owners";
import { EXAMPLES, Plan } from "./Plan";

const plain = (x: React.ReactNode) =>
  renderToStaticMarkup(x)
    .replace(/<!-- -->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .replaceAll("&#x27;", "'");
const doc = readFileSync(new URL("../../../../docs/WHY-NOT-A-FEED.md", import.meta.url), "utf8");
const who = readFileSync(new URL("../../../../docs/WHO-READS-PRICES.md", import.meta.url), "utf8");
/** A cell of the two tables: [row, column of the plain pool or the lock], [row, column of the majority feed]. */
const cell = (table: string, row: string, column: number) =>
  doc
    .split(`<!-- ${table}:start`)[1]
    .split("\n")
    .find((l) => l.startsWith(`| ${row} |`))!
    .split("|")
    [column + 1].trim();

test("each choice shows the amount of the table in docs/WHY-NOT-A-FEED.md", () => {
  const one = ["February as it was: one source wrong for 10 minutes", "February as it was: A wrong for 10 minutes"],
    two = ["Both wrong for two hours", "A and B wrong for two hours"];
  for (const [lie, [first, second]] of [
    ["one", one],
    ["two", two],
  ] as const)
    for (const [way, says] of [
      ["plain", cell("table", first, 1)],
      ["three", cell("three", second, 2)],
      ["lock", cell("table", first, 3)],
    ] as const) {
      const shown = plain(<Choose way={way} lie={lie} />),
        [amount] = says.match(/^\$\d+(?:,\d{3})*(?:\.\d+)?/)!;
      expect(shown).toContain(`Lost in our simulation ${says.includes("M") ? `${amount} million` : amount} `);
      expect(shown.includes("No loan was paid.")).toBe(says.includes("no loan"));
      expect(shown.includes("$138,500 was lent, on enough collateral")).toBe(says.includes("enough collateral"));
    }
});

test("the page starts with the team that opens a pool and its test, says once that it is free, and keeps what limits the lock. The price check comes last. A pool's address skips all that", () => {
  const h = plain(<Check arg="" />);
  const [, all, used, company] = who.match(
      /we found (\d+) contracts.*? (\d+) were used in the last 7 days.*? (\d+) get their prices from one company only/,
    )!,
    [, others] = who.match(/(\d+) of the \d+ are something else/)!;
  for (const x of [
    `${all} awake contracts`,
    `${company} of them on one company's`,
    `${used} were used in the 7 days`,
    `${others} are no lending pools`,
    "None of them asked us, and none is a customer",
    "nobody has asked for the lock",
  ])
    expect(h).toContain(x);
  expect(
    [
      "For the team about to open a lending pool on Blend's code.",
      "Test your plan",
      "1. Test a pool",
      "2. Check a pool",
      "Address of a pool or an account",
      "3. Protect",
      "Also usable alone: the price check",
      "The same, for your own app",
    ]
      .map((x) => h.lastIndexOf(x))
      .every((at, i, all) => at > (all[i - 1] ?? 0)),
  ).toBe(true);
  expect(h.match(/no real money\./g)).toHaveLength(1);
  for (const x of [
    "Nobody outside has audited it, no pool uses it, and no real money has gone through it",
    "cost a pool something",
    "also where the lock is worse",
  ])
    expect(h).toContain(x);
  expect(h).toContain("Three free addresses");
  expect(plain(<Check arg="CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO" />)).not.toContain(
    "Test your plan",
  );
});

test("each invented plan opens the planner with its own way to read a price", () => {
  expect(SAMPLES.map(([kind]) => kind)).toEqual(EXAMPLES.map(([, x]) => x.kind));
  for (const [kind] of SAMPLES)
    expect(renderToStaticMarkup(<Plan arg={kind} />)).toContain(`<option value="${kind}" selected="">`);
  expect(renderToStaticMarkup(<Plan arg="nonsense" />)).toBe(renderToStaticMarkup(<Plan />));
});
