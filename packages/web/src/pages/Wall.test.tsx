import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import type { Attempt, Count, Side, Wall } from "../../../census/src/wall";
import { Thieves } from "./Wall";

const none: Count = { attempts: 0, refused: 0, paid: 0, failed: 0, incomplete: 0, taken_open: 0, taken_locked: 0 },
  LOAN = 612.4927831;
const side = (n: string, result: Side["result"]): Side => ({
  who: "GAAA…AAAA",
  tx: n.repeat(64),
  at: "2026-12-28T14:03:56Z",
  result,
  error: null,
  taken: result === "paid" ? LOAN : 0,
  tries: 1,
});
const stole: Attempt = {
  at: "2026-12-28T14:03:56Z",
  lie: "all",
  by_us: false,
  complete: true,
  open: side("a", "paid"),
  locked: side("b", "refused"),
};
const ours: Attempt = { ...stole, by_us: true, open: side("c", "paid"), locked: side("d", "paid"), lie: "always" };
const us: Count = {
  ...none,
  attempts: 21,
  refused: 14,
  paid: 7,
  incomplete: 6,
  taken_open: 58643.6,
  taken_locked: 9 * LOAN,
};
/** Our own runs as the network has them on 28 Dec 2026, 14:04 UTC. */
const half = (pool: "open" | "locked", taken: number): Attempt => ({
  ...ours,
  complete: false,
  open: null,
  locked: null,
  [pool]: { ...side("f", "paid"), taken },
});
const all: Attempt[] = [
  ...Array<Attempt>(7).fill(ours),
  ...Array<Attempt>(14).fill({ ...stole, by_us: true }),
  ...[40_000, 5000, 625, 156.25].map((x) => half("open", x)),
  half("locked", LOAN),
  half("locked", LOAN),
];
const show = (w: Partial<Wall>) =>
  renderToStaticMarkup(
    <Thieves again={() => {}} w={{ made_at: "2026-12-28T14:04:14Z", visitors: none, us, newest: all, ...w }} />,
  ).replace(/<!-- -->/g, "");
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .replaceAll("&#x27;", "'");

test("without a visitor the wall says so, and our own runs are called ours", () => {
  const t = text(show({}));
  expect(t).toContain("No visitor has tried yet. Be the first.");
  expect(t).toContain("Until then, our own test runs");
  expect(t).toContain(
    "Our own test runs are counted apart. 21 attempts took $2,070.00 from the pool without a lock and $690.00 from ours (at our lock: 14 refused, 7 paid). Not counted above: 6 attempts that stopped halfway. They took $7,367.80 from the pool without a lock, which one test emptied with large loans. Our lock paid in 2 of them, $197.14.",
  );
  expect(t).toContain("28 Dec 2026, 14:04 UTC");
  expect(t).not.toMatch(/by visitors/);
});

test("a visitor's attempts stand alone in the numbers and in the list, with their transactions", () => {
  const html = show({
      visitors: { ...none, attempts: 3, refused: 2, paid: 1, incomplete: 1, taken_open: 3 * LOAN, taken_locked: LOAN },
      newest: [ours, stole, stole, { ...stole, locked: side("b", "paid") }, { ...half("open", 5000), by_us: false }],
    }),
    t = text(html);
  for (const x of [
    "3 attempts by visitors",
    "At the pool with our lock: 2 refused, 1 paid.",
    "Not counted above: 1 attempt that stopped halfway. It took $804.67 from the pool without a lock. Our lock paid nothing.",
    "$295.71 taken from the pool without a lock",
    "$98.57 taken from the pool with our lock",
  ])
    expect(t).toContain(x);
  expect(html).toContain(`/testnet/tx/${"a".repeat(64)}`);
  expect(html).toContain(`/testnet/tx/${"b".repeat(64)}`);
  expect(html).not.toContain("c".repeat(64));
  // Money left our pool, so its number is not shown as a good one.
  expect(html.match(/<strong class="bad">/g)).toHaveLength(2);
  expect(t).not.toContain("Be the first");
});

test("what is not known is not called a refusal", () => {
  const odd: Attempt = { ...stole, lie: null, complete: false, open: null, locked: side("e", "failed") },
    t = text(show({ visitors: { ...none, incomplete: 1 }, newest: [odd] }));
  for (const x of [
    "0 attempts by visitors",
    "none finished.",
    "Not counted above: 1 attempt that stopped halfway.",
    "Not known",
    "Not asked",
    "Failed for another reason",
  ])
    expect(t).toContain(x);
  expect(t).not.toMatch(/Refused/);
});

test("the dollars are the number of counted attempts times what each took", () => {
  for (const [n, paid] of [
    [1, 0],
    [21, 7],
    [22, 7],
  ]) {
    const newest = [
      ...Array<Attempt>(paid).fill({ ...ours, by_us: false }),
      ...Array<Attempt>(n - paid).fill(stole),
      { ...half("locked", LOAN), by_us: false },
      ...all,
    ];
    const html = show({
        visitors: {
          ...none,
          attempts: n,
          paid,
          refused: n - paid,
          incomplete: 1,
          taken_open: n * LOAN,
          taken_locked: (paid + 1) * LOAN,
        },
        newest,
      }),
      t = text(html);
    const sum = (words: string) =>
        Number(t.match(new RegExp(`\\$([\\d.,]+) taken from the pool ${words}`))![1].replaceAll(",", "")),
      each = sum("without a lock") / n;
    expect(each).toBeCloseTo(98.57, 1);
    expect(sum("with our lock")).toBeCloseTo(paid * each, 1);
    // Paid halfway: outside the sum, but said, and the zero beside it is not shown as a good one.
    expect(t).toContain("Our lock paid in 1 of them, $98.57.");
    expect(html).not.toMatch(/<strong class="good">/);
  }
});
