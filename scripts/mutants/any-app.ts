// Do the tests of the price check for any app find a mistake in it? L are mistakes in the library, V in the sample vault, S in the sample sale.
//   node scripts/mutants/any-app.ts          puts them into this checkout, one at a time, and puts them out again
//   node scripts/mutants/any-app.ts L07 V03  only these
//   node scripts/mutants/any-app.ts --check  only looks whether each still fits
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const lib = "contracts/firebreak-check/src/lib.rs",
  vault = "contracts/fixtures/sample-vault/src/lib.rs",
  sale = "contracts/fixtures/sample-sale/src/lib.rs";
const MISTAKES = [
  { id: "L01", file: lib, from: "if check.tripped {", to: "if false {", harm: "An abnormal price passes." },
  {
    id: "L02",
    file: lib,
    from: "if check.reason == NO_REFERENCE || (check.reason == NORMAL && check.refs_used == 0) {",
    to: "if check.reason == NO_REFERENCE {",
    harm: "A rule without a second source is accepted.",
  },
  {
    id: "L03",
    file: lib,
    from: "if check.reason == NO_REFERENCE || (check.reason == NORMAL && check.refs_used == 0) {",
    to: "if false {",
    harm: "A silent second source is no refusal.",
  },
  {
    id: "L04",
    file: lib,
    from: "if check.reason != NORMAL {",
    to: "if false {",
    harm: "Old prices and short histories pass.",
  },
  {
    id: "L05",
    file: lib,
    from: "&(rule.records + 1)",
    to: "&rule.records",
    harm: "The window is one round too short.",
  },
  {
    id: "L06",
    file: lib,
    from: "(low.min(price), high.max(price))",
    to: "(price, high.max(price))",
    harm: "The low is the oldest price.",
  },
  {
    id: "L07",
    file: lib,
    from: "(low.min(price), high.max(price))",
    to: "(low.min(price), price)",
    harm: "The high is the oldest price.",
  },
  {
    id: "L08",
    file: lib,
    from: "        low,\n        high,",
    to: "        low: high,\n        high: low,",
    harm: "Low and high are swapped.",
  },
  {
    id: "L09",
    file: lib,
    from: "        low,\n        high,",
    to: "        low: check.current,\n        high,",
    harm: "The low is the newest price, so two lying sources empty the vault at once.",
  },
  {
    id: "L10",
    file: lib,
    from: "e.deployer().extend_ttl(engine.clone(), TTL_MIN, TTL_BUMP);",
    to: "",
    harm: "The engine goes to the archive after a month, however often it is asked.",
  },
  {
    id: "L11",
    file: lib,
    from: "Err(Ok(engine::Error::NoPolicy)) => return Err(Refusal::NoRule),",
    to: "",
    harm: "An app without a rule is told that the engine failed.",
  },
  {
    id: "L12",
    file: lib,
    from: "min_history: 18,",
    to: "min_history: 9,",
    harm: "Ten false rounds fill the window if rounds were missing before.",
  },
  {
    id: "L13",
    file: lib,
    from: "require_ref: true,",
    to: "require_ref: false,",
    harm: "A real move that both sources show stops all loans.",
  },
  {
    id: "L14",
    file: lib,
    from: "        max_age: 600,\n        refs",
    to: "        max_age: 6_000,\n        refs",
    harm: "A feed may be silent for 100 minutes.",
  },
  {
    id: "L15",
    file: lib,
    from: "                source: second,\n                max_age: 600,",
    to: "                source: second,\n                max_age: 6_000,",
    harm: "The second source may be silent for 100 minutes.",
  },
  {
    id: "L16",
    file: lib,
    from: "ref_max_dev_bps: 690,",
    to: "ref_max_dev_bps: 600,",
    harm: "Honest differences between the sources stop loans.",
  },
  {
    id: "L17",
    file: lib,
    from: "if price > 0 {",
    to: "if price != 0 {",
    harm: "A price below zero counts as the lowest.",
  },
  {
    id: "L18",
    file: lib,
    from: "round.map_err(|_| Refusal::CannotJudge)?.price",
    to: "round.map_or(check.current, |r| r.price)",
    harm: "Rounds that nobody can read are passed over.",
  },
  {
    id: "L19",
    file: lib,
    from: "records: 19,",
    to: "records: 18,",
    harm: "The tested rule looks back one round less.",
  },
  {
    id: "V01",
    file: vault,
    from: "(price.low, price.decimals)",
    to: "(price.now, price.decimals)",
    harm: "The vault lends by the newest price.",
  },
  {
    id: "V02",
    file: vault,
    from: "(price.low, price.decimals)",
    to: "(price.high, price.decimals)",
    harm: "The vault lends by the highest price.",
  },
  { id: "V03", file: vault, from: "if worth < owed {", to: "if worth <= owed {", harm: "Exactly half is refused." },
  {
    id: "V04",
    file: vault,
    from: "p.debt.checked_mul(2 * 10i128",
    to: "p.debt.checked_mul(10i128",
    harm: "It lends all that the security is worth.",
  },
  {
    id: "V05",
    file: vault,
    from: "        p.debt += amount;\n        require_covered(&e, &s, &p);",
    to: "        require_covered(&e, &s, &p);\n        p.debt += amount;",
    harm: "The check looks at the debt before the loan.",
  },
  { id: "V06", file: vault, from: "if p.debt > 0 {", to: "if false {", harm: "Security leaves while the debt stays." },
  {
    id: "V07",
    file: vault,
    from: "if p.debt > 0 {",
    to: "if true {",
    harm: "Whoever owes nothing is stuck while a price is missing.",
  },
  {
    id: "V08",
    file: vault,
    from: "let paid = amount.min(p.debt);",
    to: "let paid = amount;",
    harm: "Whoever pays back too much loses it.",
  },
  {
    id: "V09",
    file: vault,
    from: "amount > 0 && amount <= p.collateral",
    to: "amount > 0",
    harm: "Somebody takes the security of others.",
  },
  {
    id: "V10",
    file: vault,
    from: "collateral >= 0 && amount > 0",
    to: "amount > 0",
    harm: "A loan with security below zero.",
  },
  {
    id: "V11",
    file: vault,
    from: "collateral >= 0 && amount > 0",
    to: "collateral >= 0",
    harm: "A loan of nothing, or of less.",
  },
  {
    id: "V12",
    file: vault,
    from: "pub fn borrow(e: Env, who: Address, collateral: i128, amount: i128) {\n        who.require_auth();",
    to: "pub fn borrow(e: Env, who: Address, collateral: i128, amount: i128) {",
    harm: "A stranger puts debt on somebody.",
  },
  {
    id: "V13",
    file: vault,
    from: "pub fn withdraw(e: Env, who: Address, amount: i128) {\n        who.require_auth();",
    to: "pub fn withdraw(e: Env, who: Address, amount: i128) {",
    harm: "A stranger moves somebody's security.",
  },
  {
    id: "S01",
    file: sale,
    from: "checked_mul(price.low)",
    to: "checked_mul(price.now)",
    harm: "Two lying sources buy tokens for nothing.",
  },
  {
    id: "S02",
    file: sale,
    from: "checked_mul(price.low)",
    to: "checked_mul(price.high)",
    harm: "The money counts at the highest price.",
  },
  { id: "S03", file: sale, from: "if amount <= 0 {", to: "if false {", harm: "Somebody pays nothing, or less." },
  {
    id: "S04",
    file: sale,
    from: "if bought < least.max(1) {",
    to: "if bought < 1 {",
    harm: "The buyer gets less than agreed.",
  },
  {
    id: "S05",
    file: sale,
    from: "if bought < least.max(1) {",
    to: "if bought < least {",
    harm: "The buyer pays and gets nothing.",
  },
  { id: "S06", file: sale, from: "        who.require_auth();\n", to: "", harm: "A stranger spends somebody's money." },
  {
    id: "S07",
    file: sale,
    from: ".transfer(&who, &s.seller, &amount)",
    to: ".transfer(&who, &s.seller, &bought)",
    harm: "The buyer pays the wrong amount.",
  },
  { id: "S08", file: sale, from: "if price <= 0 {", to: "if false {", harm: "A sale without a price." },
];

const code = Object.fromEntries([lib, vault, sale].map((f) => [f, readFileSync(f, "utf8").replaceAll("\r\n", "\n")]));
for (const m of MISTAKES)
  if (code[m.file].split(m.from).length !== 2 || m.from === m.to) throw new Error(`${m.id} doesn't fit`);
const args = process.argv.slice(2);
if (args.includes("--check")) process.exit();

/** The first test that fails, an empty text if all pass, or null if it doesn't compile. */
function look(app: string): string | null {
  const test = ["test", "--locked", "-p", app, "--lib"],
    options = {
      encoding: "utf8",
      maxBuffer: 1 << 28,
      env: { ...process.env, PROPTEST_MAX_SHRINK_ITERS: "0" },
    } as const;
  const built = spawnSync("cargo", [...test, "--no-run"], options);
  if (built.status !== 0) {
    console.log(built.stderr.slice(-1_500));
    return null;
  }
  const run = spawnSync("cargo", test, options);
  return run.status === 0
    ? ""
    : (/^test test::(\S+).* \.\.\. FAILED$/m.exec(run.stdout)?.[1] ?? "(the test program crashes)");
}

// The unbroken code first: tests that always fail would find everything.
for (const app of ["sample-vault", "sample-sale"]) {
  const clean = look(app);
  if (clean !== "") throw new Error(`the unbroken code of ${app} fails: ${clean}`);
}
const count = { FOUND: 0, MISSED: 0, "NOT TESTED": 0 };
for (const m of MISTAKES.filter((m) => !args.length || args.includes(m.id))) {
  writeFileSync(
    m.file,
    code[m.file].replace(m.from, () => m.to),
  );
  const by = look(m.file === sale ? "sample-sale" : "sample-vault");
  writeFileSync(m.file, code[m.file]);
  const word = by === null ? "NOT TESTED" : by ? "FOUND" : "MISSED";
  count[word]++;
  console.log(`${word} ${m.id}: ${m.harm}${by ? ` <- ${by}` : ""}`);
}
console.log(`${count.FOUND} found, ${count.MISSED} missed, ${count["NOT TESTED"]} not tested`);
if (count.MISSED || count["NOT TESTED"]) process.exitCode = 1;
