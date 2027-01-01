// Do the tests of the current lock find a mistake in it? W01 to W33 are mistakes in the worst-price rule.
// The others are those that list.ts has for the door. run.ts puts them into the earlier lock, which has no such rule.
//   node scripts/mutants/worst-price.ts 2/4       puts the second quarter of them into this checkout,
//                                                 one at a time, and puts them out again
//   node scripts/mutants/worst-price.ts W07 W12   only these
// First the rule's own tests, then all tests of the door. Prints one line per mistake, then the count.
// W26 to W33 come from a reviewer who hadn't written the rule.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { MUTANTS } from "./list.ts";

const file = "contracts/firebreak-door/src/lib.rs";
const RULE = [
  {
    id: "W01",
    from: "&& !covered(e, &c, &reserves, &after, &ranges)",
    to: "&& !covered(e, &c, &reserves, &after, &ranges) && false",
    harm: "The rule never refuses anything.",
  },
  {
    id: "W02",
    from: "counted(&before, &after, owed, i) != (0, 0)",
    to: "counted(&before, &after, owed, i).0 != 0",
    harm: "Collateral that leaves is not checked.",
  },
  {
    id: "W03",
    from: "counted(&before, &after, owed, i) != (0, 0)",
    to: "counted(&before, &after, owed, i).1 != 0",
    harm: "New debt is not checked.",
  },
  {
    id: "W04",
    from: "if (0..reserves.len()).any(|i| counted",
    to: "if (1..reserves.len()).any(|i| counted",
    harm: "A loan of the pool's first asset is not checked.",
  },
  {
    id: "W05",
    from: "if (0..reserves.len()).any(|i| counted(&before, &after, owed, i) != (0, 0))",
    to: "if true",
    harm: "People who only pay back or add collateral are stopped after a move.",
  },
  {
    id: "W06",
    from: "&& !covered(e, &c, &reserves, &after, &ranges)",
    to: "&& !covered(e, &c, &reserves, &before, &ranges)",
    harm: "The rule looks at the position before the call.",
  },
  {
    id: "W07",
    from: "(low.min(price), high.max(price))",
    to: "(price, high.max(price))",
    harm: "Collateral counts at the oldest price, whatever came later.",
  },
  {
    id: "W08",
    from: "(low.min(price), high.max(price))",
    to: "(low.min(price), price)",
    harm: "Debt counts at the oldest price, whatever came later.",
  },
  {
    id: "W09",
    from: "(low.min(price), high.max(price))",
    to: "(low.max(price).min(price), high.max(price))",
    harm: "The lowest price is forgotten at the next round.",
  },
  {
    id: "W10",
    from: "if net > 0 { low } else { high }",
    to: "if net > 0 { high } else { low }",
    harm: "Every asset counts at its best price.",
  },
  { id: "W11", from: "if net > 0 { low } else { high }", to: "low", harm: "A debt counts at the lowest price." },
  { id: "W12", from: "if net > 0 { low } else { high }", to: "high", harm: "Collateral counts at the highest price." },
  {
    id: "W13",
    from: "&(policy.records + 1)",
    to: "&policy.records",
    harm: "The window is one round shorter than the engine's.",
  },
  {
    id: "W14",
    from: "        if price > 0 {\n            (low",
    to: "        if price >= 0 {\n            (low",
    harm: "One price of zero stops everybody with that collateral for 95 minutes.",
  },
  {
    id: "W15",
    from: "        if price > 0 {\n            (low",
    to: "        if price != 0 {\n            (low",
    harm: "A price below zero counts.",
  },
  {
    id: "W16",
    from: "r.config.c_factor as i128 / FACTOR",
    to: "FACTOR / FACTOR",
    harm: "Collateral counts in full, not with the pool's factor.",
  },
  {
    id: "W17",
    from: "net -= mul_div_up(tokens, FACTOR, r.config.l_factor as i128);",
    to: "net -= tokens;",
    harm: "Debt counts without the pool's factor.",
  },
  {
    id: "W18",
    from: "let mut net = has * r.data.b_rate / RATE",
    to: "let mut net = has",
    harm: "Interest on the collateral is forgotten.",
  },
  {
    id: "W19",
    from: "let tokens = mul_div_up(owes, r.data.d_rate, RATE);",
    to: "let tokens = owes;",
    harm: "Interest on the debt is forgotten.",
  },
  {
    id: "W20",
    from: "if owes == 0 && has == 0 {",
    to: "if has == 0 {",
    harm: "A debt without collateral of the same asset is forgotten.",
  },
  {
    id: "W21",
    from: "if owes == 0 && has == 0 {",
    to: "if owes == 0 {",
    harm: "Collateral is forgotten, so nobody gets a loan.",
  },
  {
    id: "W22",
    from: "DECIMALS - feed_decimals - r.config.decimals",
    to: "DECIMALS - feed_decimals",
    harm: "Tokens with different decimals are added as if they were the same.",
  },
  {
    id: "W23",
    from: "DECIMALS - feed_decimals - r.config.decimals",
    to: "DECIMALS - r.config.decimals",
    harm: "Prices with different decimals are added as if they were the same.",
  },
  {
    id: "W24",
    from: "sum = sum.add(&value.mul(&unit));",
    to: "sum = value.mul(&unit);",
    harm: "Only the last asset counts.",
  },
  {
    id: "W25",
    from: "let mut net = has * r.data.b_rate / RATE * r.config.c_factor as i128 / FACTOR;\n        if owes > 0 {",
    to: "let mut net = has * r.data.b_rate / RATE * r.config.c_factor as i128 / FACTOR;\n        if owes > 0 && has == 0 {",
    harm: "Who has and owes the same asset owes nothing.",
  },
  {
    id: "W26",
    from: "let mut net = has * r.data.b_rate / RATE *",
    to: "let mut net = mul_div_up(has, r.data.b_rate, RATE) *",
    harm: "Collateral is rounded for the borrower.",
  },
  {
    id: "W27",
    from: "let tokens = mul_div_up(owes, r.data.d_rate, RATE);",
    to: "let tokens = owes * r.data.d_rate / RATE;",
    harm: "Debt is rounded for the borrower.",
  },
  {
    id: "W28",
    from: "sum >= I256::from_i32(e, 0)",
    to: "sum >= I256::from_i128(e, -10i128.pow(35))",
    harm: "Ten cents may be missing.",
  },
  {
    id: "W29",
    from: "price_range(e, &c.address, &asset).ok_or(Why::CannotJudge)?",
    to: "price_range(e, &c.address, &asset).unwrap_or((100_000_000_000_000, 100_000_000_000_000))",
    harm: "Rounds that cannot be read count as one dollar.",
  },
  {
    id: "W30",
    from: "if (0..reserves.len()).any(|i| counted",
    to: "if !has(&[FILL_BAD_DEBT]) && (0..reserves.len()).any(|i| counted",
    harm: "Bad debt bought from the insurance fund is not checked.",
  },
  {
    id: "W31",
    from: "mul_div_up(tokens, FACTOR, r.config.l_factor as i128)",
    to: "mul_div_up(tokens, r.config.l_factor as i128, FACTOR)",
    harm: "The factor of the debt works the wrong way round.",
  },
  {
    id: "W32",
    from: "RoundsClient::new(e, &policy.feed)",
    to: "RoundsClient::new(e, &pool_client(e).get_config().oracle)",
    harm: "The rounds come from the pool's own source, not from the judged feed.",
  },
  {
    id: "W33",
    from: "if (0..reserves.len()).any(|i| counted",
    to: "if loan.is_none() && (0..reserves.len()).any(|i| counted",
    harm: "Flash loans are not checked.",
  },
];

const args = process.argv.slice(2);
const code = readFileSync(file, "utf8").replaceAll("\r\n", "\n");
const applies = (m: { from: string; to: string }) => code.split(m.from).length === 2 && m.from !== m.to;
for (const m of RULE) if (!applies(m)) throw new Error(`${m.id} doesn't apply`);
const door = MUTANTS.filter((m) => m.file === file);
for (const m of door) if (!applies(m)) console.log(`NOT COUNTED ${m.id}: doesn't apply with the rule. ${m.harm}`);
const MISTAKES = [...RULE, ...door.filter(applies)];
const [share, of] = (args.find((a) => a.includes("/")) ?? "1/1").split("/").map(Number);
const ids = args.filter((a) => !a.includes("/"));
const mine = ids.length ? MISTAKES.filter((m) => ids.includes(m.id)) : MISTAKES.filter((_, i) => i % of === share - 1);
if (args.includes("--check")) process.exit();

/** The first test that fails, an empty text if all pass, or null if it doesn't compile. */
function look(only: string[]): string | null {
  const test = ["test", "--locked", "-p", "firebreak-door", "--features", "worst-price", "--lib"];
  const built = spawnSync("cargo", [...test, "--no-run"], { encoding: "utf8", maxBuffer: 1 << 28 });
  if (built.status !== 0) {
    console.log(built.stderr.slice(-1_500));
    return null;
  }
  const run = spawnSync("cargo", [...test, ...only], {
    encoding: "utf8",
    maxBuffer: 1 << 28,
    env: { ...process.env, PROPTEST_MAX_SHRINK_ITERS: "0" },
  });
  if (run.status === 0) return "";
  return /^test test::(\S+).* \.\.\. FAILED$/m.exec(run.stdout)?.[1] ?? "(the test program crashes)";
}

// The unbroken code first: tests that always fail would find everything.
const clean = look([]);
if (clean !== "") throw new Error(`the unbroken code fails: ${clean}`);
const count = { FOUND: 0, MISSED: 0, "NOT TESTED": 0 };
for (const m of mine) {
  writeFileSync(
    file,
    code.replace(m.from, () => m.to),
  );
  const by = (m.id.startsWith("W") && look(["worst"])) || look([]);
  writeFileSync(file, code);
  const word = by === null ? "NOT TESTED" : by ? "FOUND" : "MISSED";
  count[word]++;
  console.log(`${word} ${m.id}: ${m.harm}${by ? ` <- ${by}` : ""}`);
}
console.log(`${mine.length} mistakes: ${count.FOUND} found, ${count.MISSED} missed, ${count["NOT TESTED"]} not tested`);
if (count.MISSED || count["NOT TESTED"]) process.exitCode = 1;
