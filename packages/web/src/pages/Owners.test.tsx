import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { Check } from "./Check";
import { Choose } from "./Owners";

const plain = (x: React.ReactNode) => renderToStaticMarkup(x).replace(/<!-- -->/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").replaceAll("&#x27;", "'");
const doc = readFileSync(new URL("../../../../docs/WHY-NOT-A-FEED.md", import.meta.url), "utf8");
const who = readFileSync(new URL("../../../../docs/WHO-READS-PRICES.md", import.meta.url), "utf8");
/** A cell of the two tables: [row, column of the plain pool or the lock], [row, column of the majority feed]. */
const cell = (table: string, row: string, column: number) => doc.split(`<!-- ${table}:start`)[1].split("\n").find((l) => l.startsWith(`| ${row} |`))!.split("|")[column + 1].trim();

test("each choice shows the amount of the table in docs/WHY-NOT-A-FEED.md", () => {
  const one = ["February as it was: one source wrong for 10 minutes", "February as it was: A wrong for 10 minutes"], two = ["Both wrong for two hours", "A and B wrong for two hours"];
  for (const [lie, [first, second]] of [["one", one], ["two", two]] as const) for (const [way, says] of [["plain", cell("table", first, 1)], ["three", cell("three", second, 2)], ["lock", cell("table", first, 3)]] as const) {
    const shown = plain(<Choose way={way} lie={lie} />), [amount] = says.match(/^\$\d+(?:,\d{3})*(?:\.\d+)?/)!;
    expect(shown).toContain(`Lost in our simulation ${says.includes("M") ? `${amount} million` : amount} `);
    expect(shown.includes("No loan was paid.")).toBe(says.includes("no loan"));
    expect(shown.includes("$138,500 was lent, on enough collateral")).toBe(says.includes("enough collateral"));
  }
});

test("the page starts with who needs it and the test, says once that it is free, and keeps what limits the lock. A pool's address skips all that", () => {
  const h = plain(<Check arg="" />);
  expect(h.indexOf("Test my pool")).toBeLessThan(h.indexOf("Address of a pool or an account"));
  const [, all, used, company] = who.match(/we found (\d+) contracts.*? (\d+) were used in the last 7 days.*? (\d+) get their prices from one company only/)!, [, others] = who.match(/(\d+) of the \d+ are something else/)!;
  for (const x of [`${all} contracts on Stellar rely`, `${company} of the ${all} get theirs from one company only`, `${used} were used in the 7 days`, `${others} are no lending pools`, "None of them asked us, and none is a customer"]) expect(h).toContain(x);
  expect(["Check my price", "Test my pool", "1. Check the price", "2. Test", "3. Check", "4. Protect"].map((x) => h.indexOf(x)).every((at, i, all) => at > (all[i - 1] ?? 0))).toBe(true);
  expect(h.match(/no real money\./g)).toHaveLength(1);
  for (const x of ["Nobody outside has audited it, no pool uses it, and no real money has gone through it", "cost a pool something", "also where the lock is worse"]) expect(h).toContain(x);
  expect(h).toContain("Three free addresses");
  expect(plain(<Check arg="CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO" />)).not.toContain("Test my pool");
});
