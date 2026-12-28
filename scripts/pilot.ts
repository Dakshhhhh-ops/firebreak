// Private rehearsal only. No RPC, account, signing key or deployment.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const run = (command: string, args: string[], env = process.env) =>
  execFileSync(command, args, { cwd: root, env, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();
const revision = run("git", ["rev-parse", "HEAD"]);
const dirty = Boolean(run("git", ["status", "--porcelain", "--", "contracts", "Cargo.lock", "Cargo.toml", "vendor", "scripts/pilot.ts"]));
const out = join(root, "target", "pilot");
mkdirSync(out, { recursive: true });
const dir = join(out, "wasm");
run("stellar", ["contract", "build", "--locked", "--out-dir", dir]);
const stable = readFileSync(join(dir, "firebreak_door.wasm"));
const matchesDeployment = stable.equals(readFileSync(join(root, "deployments", "wasm", "firebreak_door.wasm")));
if (process.platform === "win32" && !matchesDeployment) {
  throw Error("The default lock build differs from the recorded Windows build. Check the target and toolchain.");
}
run("stellar", ["contract", "build", "--locked", "--package", "firebreak-door", "--features", "candidate", "--out-dir", dir]);
if (stable.equals(readFileSync(join(dir, "firebreak_door.wasm")))) throw Error("Candidate feature missing");
const cases = [
  ["firebreak-door", "test::guard::guard_requires_owner_and_separate_sources"],
  ["firebreak-door", "test::guard::pacing_preserves_capacity_and_rolls_back_excess"],
  ["firebreak-door", "test::guard::mandatory_witness_checks_correlated_prices_and_staleness"],
  ["firebreak-door", "test::guard::independent_history_makes_a_flat_pool_quote_judgeable"],
  ["firebreak-switch", "test::limits::collateral_still_leaves_at_a_false_price"],
];
const evidence = cases.map(([pkg, name]) => {
  const output = run("cargo", ["test", "--locked", "-p", pkg!, "--features", "candidate", name!, "--", "--exact"], {
    ...process.env, FIREBREAK_WASM_DIR: dir, FIREBREAK_POOL: undefined,
  });
  if (!output.includes("test " + name + " ... ok")) throw Error("No passing result for " + name);
  console.log("PASS", name);
  return { pkg, name, result: "pass" };
});
const digest = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");
const wasm = Object.fromEntries(["firebreak_door", "firebreak_switch", "firebreak_policy", "thin_market_oracle", "flash_receiver"]
  .map(name => [name, digest(join(dir, name + ".wasm"))]));
const report = {
  revision, dirty, matchesDeployment, observedAt: new Date().toISOString(), mode: "local WASM with simulated users",
  toolchain: { rust: run("rustc", ["--version"]), stellar: run("stellar", ["--version"]) },
  wasm, pool: digest(join(root, "vendor", "blend-v2", "pool.wasm")), evidence,
  productionApproved: false, independentAudit: "pending", operatorParticipation: "pending",
  limits: ["Direct exits on status-only pools remain possible", "Shared upstream data can invalidate all quotes", "Pacing does not guarantee availability"],
};
const path = join(out, "report.json");
writeFileSync(path, JSON.stringify(report, null, 2) + "\n");
console.log("Rehearsal complete. Evidence written to", path);
