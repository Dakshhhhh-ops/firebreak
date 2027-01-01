// npm run proposal -- --guardian <C...> [--out <file>] : writes example calldata for the YieldBlox v2 governor. Sends nothing.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { handOverSteps } from "./proposal.ts";
import { sha256 } from "./chain.ts";

const root = join(import.meta.dirname, "..", "..", "..");
const testnet = JSON.parse(readFileSync(join(root, "deployments", "testnet.json"), "utf8"));
const { values: a } = parseArgs({
  options: {
    guardian: { type: "string" },
    out: { type: "string", default: join(root, "docs", "proposals", "example-yieldblox-guardian.json") },
  },
});

const wasm = (p: string) => readFileSync(join(root, p));
const governorWasm = wasm("vendor/soroban-governor/governor.wasm");
// Read from mainnet on 21 Dec 2026: the pool's get_admin() is this governor, and it runs the vendored WASM.
const pool = "CCCCIQSDILITHMM7PBSLVDT5MISSY7R26MNZXCX4H7J5JQ5FPIYOGYFS";
const governor = "CANSYFVMIP7JVYEZQ463Y2I2VLEVNLDJJ4QNZTDBGLOOGKURPTW4A6FQ";
const guardian = a.guardian ?? testnet.contracts.guardian.id;

const out = {
  example: true,
  warning:
    "EXAMPLE ONLY. Never submitted. No Firebreak guardian exists on mainnet" +
    (a.guardian ? "." : ", so the guardian below is the testnet one and stands in for a future address."),
  network: "mainnet",
  pool,
  governor,
  governor_wasm_sha256: sha256(governorWasm),
  guardian,
  guardian_is_testnet_stand_in: !a.guardian,
  how_to_read:
    "Each step is one governor vote: propose(creator, title, description, action). action_xdr is the base64 ScVal of `action`.",
  steps: handOverSteps({
    governorWasm,
    poolWasm: wasm("vendor/blend-v2/pool.wasm"),
    guardianWasm: wasm("deployments/wasm/firebreak_guardian.wasm"),
    pool,
    guardian,
  }),
};
writeFileSync(a.out!, JSON.stringify(out, null, 2) + "\n");
console.log(`wrote ${a.out}`);
