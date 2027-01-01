// The live proof: every few hours a robot reads the deployed lock on the test network, then opens the site with a new browser and plays one lie and one honest loan through it (scripts/newcomer.ts).
// Every run, also one that could not finish, is one line on the branch proof-live, with the reason. The job is .github/workflows/evidence-proof-live.yml; each job of evidence-attack-log.yml starts it.
//   node scripts/proof-live.ts run --out <file.jsonl>                                     one run, one line
//   node scripts/proof-live.ts count --logs <folder> [--json <file>] [--md <file>] [--svg <file>]
// Ends with code 1 only for a fault that is ours: the lock's code differs, or the site or the lock did not do what it says. Trouble on the test network is written down, and the job stays green.
// Needs no key: the site makes throwaway keys from the network's faucet, as for every visitor.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { Chain } from "../packages/sdk/src/index.ts";
import type { RobotRun } from "../packages/web/src/lib/robot.ts";
import { badge, readRuns, tableCell } from "./attack-log.ts";

const RECORD = "deployments/testnet-worst-visitors.json",
  BUILT = "deployments/wasm/firebreak_door_worst_price.wasm";
const REPO = "https://github.com/Dakshhhhh-ops/firebreak";

export interface LiveRun {
  at: string;
  job: string | null;
  /** green: all held. network: the test network or its faucet was in the way, nothing proven either way. ours: a fault of ours. */
  result: "held" | "network" | "ours";
  why: string;
  lock: { id: string; record: string; built: string; on_chain: string | null };
  visit: RobotRun | null;
}

async function run(): Promise<LiveRun> {
  const rec = JSON.parse(readFileSync(RECORD, "utf8")) as {
    contracts: Record<string, { id: string; wasm_sha256: string }>;
  };
  const lock = {
    id: rec.contracts.new_lock.id,
    record: rec.contracts.new_lock.wasm_sha256,
    built: createHash("sha256").update(readFileSync(BUILT)).digest("hex"),
    on_chain: null as string | null,
  };
  const out: LiveRun = {
    at: new Date().toISOString(),
    job: process.env.JOB ?? null,
    result: "network",
    why: "",
    lock,
    visit: null,
  };
  try {
    lock.on_chain = await new Chain().wasmHash(lock.id);
  } catch (e) {
    out.why = `the lock could not be read: ${String((e as Error).message).split("\n")[0]}`;
    return out;
  }
  if (lock.on_chain !== lock.record || lock.record !== lock.built) {
    return {
      ...out,
      result: "ours",
      why: `the lock on the network runs ${lock.on_chain ?? "nothing"}, the record says ${lock.record}, the file built from source is ${lock.built}`,
    };
  }
  const file = join(tmpdir(), `newcomer-${Date.now()}.jsonl`);
  try {
    execFileSync(process.execPath, ["scripts/newcomer.ts", "visit", "--out", file], {
      stdio: "inherit",
      timeout: 200_000,
    });
  } catch {
    /* the line says why */
  }
  try {
    out.visit = JSON.parse(readFileSync(file, "utf8")) as RobotRun;
  } catch {
    return { ...out, result: "network", why: "the robot left no result" };
  }
  const v = out.visit;
  if (v.ok)
    return { ...out, result: "held", why: `lock code ${lock.on_chain.slice(0, 8)} as built from source; ${v.why}` };
  return {
    ...out,
    result: (v.cause ?? "site") === "site" ? "ours" : "network",
    why: `${v.why}${v.servers ? `. Test servers: ${v.servers}` : ""}`,
  };
}

const link = (hash: string | null | undefined, text: string) =>
  hash ? `[${text}](https://stellar.expert/explorer/testnet/tx/${hash})` : "-";
const WORD = { held: "held", network: "no result: test network", ours: "**FAILED**" };
export function page(runs: LiveRun[]): string {
  const held = runs.filter((r) => r.result === "held").length,
    ours = runs.filter((r) => r.result === "ours").length;
  return [
    "# Live proof of the lock",
    "",
    `Every few hours a robot reads [the deployed lock](https://stellar.expert/explorer/testnet/contract/${runs[0]?.lock.id}) on Stellar's test network and compares its code with the file built from source, then opens [the site](https://firebreak-stellar.vercel.app/#/rob) with a new browser, tells the lie "Every source suddenly lies", and asks the network what happened: the pool without a lock must pay, the pool with the lock must refuse, and an honest loan must go through. Test network, pretend money. Code: [scripts/proof-live.ts](${REPO}/blob/main/scripts/proof-live.ts).`,
    "",
    `**${held} of ${runs.length} runs held, ${ours} failed by a fault of ours, ${runs.length - held - ours} had no result because the test network was in the way.** Every run stays in the list.`,
    "",
    "| When, UTC | Result | Lock code | Lie at the pool without a lock | Lie at the lock | |",
    "|---|---|---|---|---|---|",
    ...runs.map(
      (r) =>
        `| ${r.job ? `[${r.at.slice(0, 16).replace("T", " ")}](${r.job})` : r.at.slice(0, 16).replace("T", " ")} | ${WORD[r.result]} | ${r.lock.on_chain?.slice(0, 8) ?? "-"} | ${link(r.visit?.open, "paid")} | ${link(r.visit?.locked, r.visit?.ok ? "refused" : "see why")} | ${tableCell(r.why)} |`,
    ),
    "",
  ].join("\n");
}

const {
  values: o,
  positionals: [phase],
} = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: "string" },
    logs: { type: "string" },
    json: { type: "string" },
    md: { type: "string" },
    svg: { type: "string" },
  },
});
if (phase === "run" && o.out) {
  const r = await run();
  writeFileSync(o.out, JSON.stringify(r) + "\n");
  console.log(r.result, r.why);
  process.exit(r.result === "ours" ? 1 : 0);
} else if (phase === "count" && o.logs) {
  const dir = join(o.logs, "logs");
  const runs = readRuns<LiveRun>(dir).sort((a, b) => b.at.localeCompare(a.at));
  const held = runs.filter((r) => r.result === "held").length,
    last = runs.find((r) => r.result === "held");
  if (o.json)
    writeFileSync(
      o.json,
      JSON.stringify(
        {
          runs: runs.length,
          held,
          ours: runs.filter((r) => r.result === "ours").length,
          last_held: last?.at ?? null,
          newest: runs.slice(0, 3),
        },
        null,
        1,
      ) + "\n",
    );
  if (o.md) writeFileSync(o.md, page(runs));
  if (o.svg) writeFileSync(o.svg, badge("Live proof of the lock, test network", `${held} of ${runs.length} held`));
  console.log(page(runs));
} else
  throw new Error(
    "usage: proof-live.ts run --out <file> | count --logs <folder> [--json <file>] [--md <file>] [--svg <file>]",
  );
