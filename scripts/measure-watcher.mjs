// Rebuild the lab's local evidence only after the entire test succeeds.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { platform, arch } from "node:os";
import { fileURLToPath } from "node:url";

const cwd = fileURLToPath(new URL("../", import.meta.url));
const output = execFileSync(
  "cargo",
  [
    "test",
    "--locked",
    "-p",
    "firebreak-watcher",
    "local::local_blend_failover_and_latency",
    "--",
    "--exact",
    "--nocapture",
  ],
  { cwd, encoding: "utf8" },
);
const sample = output
  .split(/\r?\n/)
  .filter((l) => l.startsWith("{"))
  .map((l) => JSON.parse(l))
  .find((o) => o.event === "local_failover");
if (!sample || sample.cycles !== 20 || !output.includes("1 passed; 0 failed")) throw Error("No valid local run");
const data = { ...sample, captured_at: new Date().toISOString(), host: platform() + "/" + arch() };
writeFileSync(new URL("../eval/watcher-benchmark.json", import.meta.url), JSON.stringify(data, null, 2) + "\n");
console.log(data);
