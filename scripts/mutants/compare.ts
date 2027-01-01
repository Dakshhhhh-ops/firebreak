// Does the comparison in contracts/firebreak-door/src/test/compare.rs find a mistake alone, without the other tests?
// It looks at the earlier lock.
//   node scripts/mutants/compare.ts 2/4       puts the second quarter of the door's and the rule library's mistakes
//                                             from list.ts, and of our own below, into this checkout, one at a time, and puts them out again
//   node scripts/mutants/compare.ts D07 C03   only these
// PROPTEST_CASES and MODEL_STEPS say how long it looks for each. Prints one line per mistake, then the count. Results: docs/MODEL.md
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { MUTANTS } from "./list.ts";

// The other way round: mistakes in the second program itself. The comparison must see these too.
const reference = "contracts/firebreak-door/src/test/reference.rs";
const itsDoor = "contracts/firebreak-door/src/test/reference/door.rs";
const IN_REFERENCE = [
  {
    id: "M1",
    file: reference,
    from: "let high = 9_500_000;",
    to: "let high = 9_400_000;",
    harm: "The steep interest starts at 94% instead of 95%.",
  },
  {
    id: "M2",
    file: itsDoor,
    from: "distance(price, other) <= REF_MAX_DEV_BPS",
    to: "distance(price, other) < REF_MAX_DEV_BPS",
    harm: "A second source that is exactly 6.90% off does not count as agreeing.",
  },
  {
    id: "M3",
    file: itsDoor,
    from: "|hour: u64| hour + 1 >= self.now",
    to: "|hour: u64| hour + 2 >= self.now",
    harm: "What left counts for an hour too long.",
  },
  {
    id: "M4",
    file: reference,
    from: "r.d_rate = up(growth, r.d_rate, ONE12)?;",
    to: "r.d_rate = down(growth, r.d_rate, ONE12)?;",
    harm: "Debts grow by a last digit too little.",
  },
  {
    id: "M5",
    file: itsDoor,
    from: "[SUPPLY, PLEDGE, REPAY, CANCEL];",
    to: "[SUPPLY, PLEDGE, REPAY, REPAY];",
    harm: "The end of a liquidation needs a price again, as in version 1.",
  },
];

const args = process.argv.slice(2);
const [share, of] = (args.find((a) => a.includes("/")) ?? "1/1").split("/").map(Number);
const ids = args.filter((a) => !a.includes("/"));
const all = [...MUTANTS.filter((m) => m.suite === "door" || m.suite === "core"), ...IN_REFERENCE];
const mine = ids.length ? all.filter((m) => ids.includes(m.id)) : all.filter((_, i) => i % of === share - 1);

/** What the comparison says to the code as it is now. */
function look(): { verdict: "agrees" | "differs" | "broken"; why: string } {
  const run = spawnSync(
    "cargo",
    [
      "test",
      "--locked",
      "-q",
      "-p",
      "firebreak-door",
      "--no-default-features",
      "contracts_and_reference_agree",
      "--",
      "--nocapture",
    ],
    {
      encoding: "utf8",
      env: { ...process.env, PROPTEST_MAX_SHRINK_ITERS: "0" },
      maxBuffer: 1 << 28,
    },
  );
  const out = run.stdout + run.stderr;
  if (run.status === 0 && /no difference/.test(out)) return { verdict: "agrees", why: "" };
  const failed = out.match(/seed \d+, \d+ cases: Test failed: ([\s\S]{0,400})/);
  if (failed) return { verdict: "differs", why: failed[1].trim().split("\n").slice(0, 3).join(" | ").slice(0, 220) };
  return { verdict: "broken", why: out.slice(-1500) };
}

// The unbroken code first: a comparison that always fails would find everything.
const clean = look();
if (clean.verdict !== "agrees") throw new Error(`the unbroken code: ${clean.verdict}. ${clean.why}`);
const count = { agrees: 0, differs: 0, broken: 0 };
for (const m of mine) {
  const code = readFileSync(m.file, "utf8");
  if (code.split(m.from).length !== 2) throw new Error(`${m.id} doesn't apply`);
  writeFileSync(
    m.file,
    code.replace(m.from, () => m.to),
  );
  const { verdict, why } = look();
  writeFileSync(m.file, code);
  count[verdict]++;
  const word = { agrees: "MISSED", differs: "FOUND", broken: "NOT TESTED" }[verdict];
  console.log(`${word} ${m.id}: ${m.harm}${why && ` <- ${why}`}`);
}
console.log(`${mine.length} mistakes: ${count.differs} found, ${count.agrees} missed, ${count.broken} not tested`);
if (count.broken) process.exitCode = 1;
