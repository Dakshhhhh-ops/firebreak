// Rebuilds rule/rule.wasm from contracts/firebreak-core. Only needed when the rule changes; the result is kept in the repo.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const rule = fileURLToPath(new URL("../rule", import.meta.url));
const target = mkdtempSync(join(tmpdir(), "firebreak-rule-"));
execFileSync("cargo", ["build", "--release", "--locked", "--target", "wasm32v1-none", "--target-dir", target], { cwd: rule, stdio: "inherit" });
copyFileSync(join(target, "wasm32v1-none/release/firebreak_web_rule.wasm"), join(rule, "rule.wasm"));
rmSync(target, { recursive: true });
