// Turns the lab's rounds into eval/race.json and the tables in docs/RACE.md, and checks every winner against the ledger itself. Only reads the chain.
//   node scripts/race-report.ts write      from race-lab.json of the trial deployment (FIREBREAK_DEPLOYMENTS)
//   node scripts/race-report.ts            checks eval/race.json on Horizon: counts, winners and their order
//   node scripts/race-report.ts --february  also looks up every transaction of February's case
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TESTNET_HORIZON, busy, sleep, xdr } from "../packages/sdk/src/index.ts";
import { DEPLOYMENTS, ROOT } from "./lib.ts";

interface Tx {
  hash: string;
  ok: boolean;
  error: string | null;
  ledger: number;
  place: number;
  closed_at: number;
  fee_xlm: number;
}
interface Result {
  winner: "attacker" | "firebreak";
  loans_paid: number;
  lent_usd: number;
  attacks: Tx[];
  triggers: Tx[];
  ms?: { simulated: number; signed: number; accepted: number };
}
interface Round {
  pilot: boolean;
  at: string;
  price: Tx;
  results: Record<string, Result>;
}
interface February {
  pilot: boolean;
  at: string;
  first: Tx;
  second: Tx;
  trigger: Tx | null;
  winner: string;
  open: Tx[];
  guarded: Tx[];
}
interface Report {
  contracts: Record<string, string>;
  race: Round[];
  february: February[];
  void: { phase: string; pilot: boolean; at: string; why: string }[];
}

const OUT = join(ROOT, "eval", "race.json");
const SETUPS = ["today", "fast1", "fast4", "duel4"];
if (process.argv[2] === "write") {
  const {
    contracts,
    race,
    february,
    void: voids,
  } = JSON.parse(readFileSync(join(DEPLOYMENTS, "race-lab.json"), "utf8")) as Report; // never the seeds
  writeFileSync(OUT, JSON.stringify({ contracts, race, february, void: voids }, null, 1) + "\n");
}
const all: Report = JSON.parse(readFileSync(OUT, "utf8"));
const race = all.race.filter((r) => !r.pilot);
const feb = all.february.filter((r) => !r.pilot);

let bad = 0;
const check = (ok: boolean, what: string) => {
  if (!ok) {
    bad++;
    console.log(`FAIL ${what}`);
  }
};
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
/** 95% range for a share, Wilson. */
function range(k: number, n: number): string {
  const [z, p] = [1.96, k / n];
  const [mid, half] = [
    (p + (z * z) / (2 * n)) / (1 + (z * z) / n),
    (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / (1 + (z * z) / n),
  ];
  return `${Math.round((mid - half) * 100)}% to ${Math.round((mid + half) * 100)}%`;
}

console.log(`\n| Setup | Rounds | Attacker won | 95% range | Loans paid | Firebreak won |\n|---|---|---|---|---|---|`);
for (const n of SETUPS) {
  const rs = race.map((r) => r.results[n]);
  const lost = rs.filter((r) => r.winner === "attacker").length;
  console.log(
    `| ${n} | ${rs.length} | **${lost}** | ${range(lost, rs.length)} | ${rs.reduce((k, r) => k + r.loans_paid, 0)} | ${rs.length - lost} |`,
  );
}
const late = race.flatMap((r) =>
  SETUPS.flatMap((n) =>
    [...r.results[n].attacks, ...r.results[n].triggers].filter((t) => t.ledger !== r.price.ledger + 1),
  ),
);
const sent = race.flatMap((r) => SETUPS.flatMap((n) => [...r.results[n].attacks, ...r.results[n].triggers]));
console.log(
  `\n${sent.length - late.length} of ${sent.length} attacks and triggers landed in the first ledger after the price`,
);
const ms = race.flatMap((r) => SETUPS.flatMap((n) => r.results[n].ms ?? []));
if (ms.length)
  console.log(
    `new bot, mean ms: simulate ${Math.round(mean(ms.map((m) => m.simulated)))}, sign ${Math.round(mean(ms.map((m) => m.signed - m.simulated)))}, send ${Math.round(mean(ms.map((m) => m.accepted - m.signed)))}`,
  );
const fee = (ts: Tx[]) => (ts.length ? mean(ts.map((t) => t.fee_xlm)).toFixed(4) : "-");
const triggers = race.flatMap((r) => SETUPS.flatMap((n) => r.results[n].triggers));
const attacks = race.flatMap((r) => SETUPS.flatMap((n) => r.results[n].attacks));
console.log(
  `fees in XLM: trigger that froze ${fee(triggers.filter((t) => t.ok))}, duplicate trigger ${fee(triggers.filter((t) => !t.ok))}, attack paid ${fee(attacks.filter((t) => t.ok))}, attack refused ${fee(attacks.filter((t) => !t.ok))}`,
);
if (feb.length) {
  const paid = (ts: Tx[]) => ts.find((t) => t.ok);
  const lead = feb.filter((r) => r.trigger).map((r) => r.second.closed_at - r.trigger!.closed_at);
  console.log(
    `\nFebruary: ${feb.length} rounds. Pool with only its own check paid out in ${feb.filter((r) => paid(r.open)).length}, pool with Firebreak in ${feb.filter((r) => paid(r.guarded)).length}.`,
  );
  console.log(
    `trigger landed ${[...new Set(feb.map((r) => (r.trigger ? r.trigger.ledger - r.first.ledger : "never")))].join(", ")} ledger(s) after the first bad round, ${Math.min(...lead)} to ${Math.max(...lead)} s before the second`,
  );
  console.log(
    `first loan paid ${[...new Set(feb.map((r) => (paid(r.open) ? paid(r.open)!.ledger - r.second.ledger : "never")))].join(", ")} ledger(s) after the second bad round; attempts refused while guarded: ${feb.reduce((k, r) => k + r.guarded.filter((t) => !t.ok).length, 0)}`,
  );
}
console.log(
  `void rounds: ${all.void.filter((v) => !v.pilot).length}, pilots: ${all.race.length - race.length} race, ${all.february.length - feb.length} February`,
);

// ---- the same winners, from the results alone and from the ledger's own order. From Horizon, which keeps testnet's history until the next reset
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest();
async function horizon(path: string): Promise<any> {
  for (;;) {
    const res = await busy(() => fetch(`${TESTNET_HORIZON}${path}`));
    if (res.ok) return res.json();
    if (res.status !== 429) throw new Error(`Horizon answered ${res.status} for ${path}`);
    await sleep(60_000);
  }
}
async function onHorizon(t: Tx): Promise<Buffer> {
  const b = await horizon(`/transactions/${t.hash}`);
  check(b.successful === t.ok && b.ledger === t.ledger, `${t.hash} differs on Horizon`);
  return sha(Buffer.from(b.envelope_xdr, "base64"));
}
let ordered = 0;
for (const [i, r] of race.entries()) {
  const header = xdr.LedgerHeader.fromXDR(
    (await horizon(`/ledgers/${r.price.ledger + 1}`)).header_xdr,
    "base64",
  ) as any;
  const set = Buffer.from(header.scpValue.txSetHash.value);
  await Promise.all(
    SETUPS.map(async (n) => {
      const { attacks: a, triggers: t, winner, loans_paid } = r.results[n];
      check(
        (winner === "attacker") === a.some((x) => x.ok) && loans_paid === a.filter((x) => x.ok).length,
        `round ${i + 1} ${n}: the winner is wrong`,
      );
      const keys = await Promise.all(
        [...a, ...t].map(async (x) => ({
          attack: a.includes(x),
          key: Buffer.from((await onHorizon(x)).map((v, k) => v ^ set[k])).toString("hex"),
        })),
      );
      const first = keys.sort((x, y) => (x.key < y.key ? -1 : 1))[0];
      check(first.attack === (winner === "attacker"), `round ${i + 1} ${n}: the sort key names another winner`);
      ordered++;
    }),
  );
}
console.log(`\n${ordered} races decided by sha256(envelope) XOR sha256(set), as computed here from Horizon`);
if (process.argv.includes("--february"))
  for (const r of feb)
    await Promise.all([r.first, r.second, ...(r.trigger ? [r.trigger] : []), ...r.open, ...r.guarded].map(onHorizon));
console.log(bad ? `${bad} FAILED` : "all checks passed");
process.exitCode = bad ? 1 : 0;
