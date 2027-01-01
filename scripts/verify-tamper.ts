// Makes false changes in copies of the record and checks that verify.ts notices each one. Offline, sends nothing.
//   node scripts/verify-tamper.ts     needs a record with every section
import { execFile } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { sha256, xdr } from "../packages/sdk/src/index.ts";
import { DEPLOYMENTS, RECORD, ROOT, loadRecord, type DeployRecord } from "./lib.ts";
import { DOOR_RECORD, type DoorRecord } from "./door-lib.ts";

type Evidence = { resultXdr: string; resultMetaXdr: string; createdAt: string };
type Edit = (hash: string, change: (e: Evidence) => void) => void;
const freezes = (r: DeployRecord) =>
  r.status_admin!.steps!.filter((s) => s.pool_status.startsWith("4 ") && s.tx.call === "trigger");
const bot = (r: DeployRecord) => r.scenario!.bot![0];
const round = (r: DeployRecord) => r.twins!.race!.rounds[0];
const entry = (r: DeployRecord, hash: string) => Object.values(r.transactions).find((t) => t.hash === hash)!;
const refusedExit = (d: DoorRecord) => d.story!.steps.find((s) => s.refused && s.loan === undefined)!;
/** Rewrites the status inside the saved return value, as a forger would. */
function lowerStatus(e: Evidence): void {
  const meta = Buffer.from(e.resultMetaXdr, "base64");
  const field = Buffer.from("new_status\0\0\0\0\0\x03\0\0\0\x04", "latin1");
  for (let at = meta.indexOf(field); at >= 0; at = meta.indexOf(field, at + 1)) meta[at + field.length - 1] = 2;
  e.resultMetaXdr = meta.toString("base64");
}
/** Puts the hash that fits the saved return value into the result. Only the network can tell then. */
function rehash(e: Evidence): void {
  const { operations, sorobanMeta } = (xdr.TransactionMeta.fromXDR(e.resultMetaXdr, "base64") as any).v4;
  const image = new xdr.InvokeHostFunctionSuccessPreImage({
    returnValue: sorobanMeta.returnValue,
    events: operations.flatMap((o: any) => o.events),
  });
  const result = Buffer.from(e.resultXdr, "base64");
  result.write(sha256(image.toXDR()), result.length - 36, "hex"); // the hash comes last, before four empty bytes
  e.resultXdr = result.toString("base64");
}

/** What is changed, the lines that must fail and how many of them. */
type Case = [
  what: string,
  line: RegExp,
  count: number,
  change: (r: DeployRecord, edit: Edit, door: DoorRecord) => void,
];
/** Changes in one run hit different lines. No other line may fail. */
const RUNS: Case[][] = [
  [
    [
      "a freeze only reached level 2, with a fitting result hash",
      /asks for level 4/,
      1,
      (r, edit) => {
        const s = freezes(r)[0];
        edit(s.tx.hash, (e) => {
          lowerStatus(e);
          rehash(e);
        });
        s.pool_status = "2 Admin_On_Ice";
      },
    ],
    [
      "the seconds of a race",
      /every race asked/,
      1,
      (r) => {
        round(r).trigger_seconds = 1;
      },
    ],
    [
      "the seconds of a bot run",
      /bot run 1:/,
      1,
      (r) => {
        bot(r).response_seconds = 1;
      },
    ],
    [
      "ten times the dollars, in the loan and in every total",
      /February's divided/,
      1,
      (r) => {
        const { loans, summary, race } = r.twins!;
        const extra = loans[2].usd * 9;
        loans[2].usd += extra;
        for (const row of [...Object.values(summary!), ...race!.rounds, race!] as unknown as Record<string, number>[])
          for (const k of ["lent_usd", "refused_usd"]) if (row[k]) row[k] = Math.round((row[k] + extra) * 100) / 100;
      },
    ],
    [
      "the transaction that made a contract",
      /^FAIL pool was made/,
      1,
      (r) => {
        r.contracts.pool.tx = r.contracts.comet.tx;
      },
    ],
  ],
  [
    [
      "the return value of a freeze edited alone",
      /asks for level 4|each trigger left/,
      2,
      (r, edit) => edit(freezes(r)[0].tx.hash, lowerStatus),
    ],
    [
      "the bad price of a race",
      /every race asked/,
      1,
      (r) => {
        round(r).price = r.twins!.setup!.find((t) => t.note === "fresh normal prices before a race")!;
      },
    ],
    [
      "February's amount",
      /February's divided/,
      1,
      (r) => {
        r.twins!.loans[1].february_amount = "2000196.7040837";
      },
    ],
    [
      "a total in the table",
      /control pool got/,
      1,
      (r) => {
        r.twins!.summary!.control.lent_usd += 1;
      },
    ],
    [
      "a closing time",
      /^FAIL evidence deploy_pool:/,
      1,
      (r) => {
        const t = entry(r, r.contracts.pool.tx!);
        t.closed_at = new Date(Date.parse(t.closed_at) + 5_000).toISOString();
      },
    ],
  ],
  [
    [
      "the recorded status after a trigger",
      /each trigger left/,
      1,
      (r) => {
        freezes(r)[1].pool_status = "2 Admin_On_Ice";
      },
    ],
    [
      "the dollars of one race",
      /every race asked/,
      1,
      (r) => {
        round(r).lent_usd += 1;
      },
    ],
    [
      "February's transaction",
      /February's divided/,
      1,
      (r) => {
        r.twins!.loans[0].february_tx = r.twins!.loans[1].february_tx;
      },
    ],
    [
      "a transaction listed in the table",
      /protected pool got/,
      1,
      (r) => {
        r.twins!.summary!.protected.refused.pop();
      },
    ],
    [
      "the bad price of a bot run",
      /bot run 1:|evidence hash of the main freeze/,
      2,
      (r) => {
        bot(r).price = r.scenario!.setup.find((t) => t.note === "normal price before a bot run")!;
      },
    ],
  ],
  [
    [
      "a loan that is not a thousandth",
      /February's divided|got the collateral|every race asked/,
      4,
      (r) => {
        r.twins!.loans[0].amount = "150000000";
      },
    ],
    [
      "every value read before and after the hand-over",
      /status-admin check/,
      18,
      (r) => {
        for (const c of r.status_admin!.checks!) c.value = "something else";
      },
    ],
  ],
  [
    [
      "the collateral",
      /February's divided|got the collateral/,
      3,
      (r) => {
        r.twins!.collateral = "1530032375";
      },
    ],
    [
      "the dollars the door lent when both sources were wrong",
      /door story: every answer/,
      1,
      (_r, _edit, d) => {
        d.story!.steps.find((s) => s.step.startsWith("A LOSS"))!.usd! -= 1;
      },
    ],
  ],
  [
    [
      "a refusal of the door, told as a loan",
      /door story: every answer/,
      1,
      (_r, _edit, d) => {
        refusedExit(d).answer = "Done";
      },
    ],
    [
      "one of February's loans left out",
      /door story: after one bad price/,
      1,
      (_r, _edit, d) => {
        d.story!.steps.splice(
          d.story!.steps.findIndex((s) => s.loan === 1 && s.refused),
          1,
        );
      },
    ],
    [
      "the loan refused at the price that was too low, left out",
      /door story: at a price that was too low/,
      1,
      (_r, _edit, d) => {
        d.story!.steps.splice(d.story!.steps.findIndex((s) => s.tx.call === "new_auction") + 2, 1);
      },
    ],
    [
      "the loss left out",
      /door story: it shows the limit/,
      1,
      (_r, _edit, d) => {
        d.story!.steps = d.story!.steps.filter((s) => !s.step.startsWith("A LOSS"));
      },
    ],
    [
      "a pool that was not Active after a step",
      /door story: no bot/,
      1,
      (_r, _edit, d) => {
        refusedExit(d).pool_status = "2 Admin_On_Ice";
      },
    ],
    [
      "the transaction that made the door",
      /door\.door was/,
      2,
      (_r, _edit, d) => {
        d.contracts.door.tx = d.contracts.engine.tx;
      },
    ],
  ],
];

const tmp = mkdtempSync(join(tmpdir(), "verify-tamper-"));
let bad = 0;
await Promise.all(
  RUNS.map(async (cases, i) => {
    const [file, copy] = [join(tmp, `${i}.json`), join(tmp, String(i))];
    let dir = DEPLOYMENTS;
    const rec: DeployRecord = JSON.parse(readFileSync(RECORD, "utf8")),
      door = loadRecord<DoorRecord>(DOOR_RECORD)!,
      untouched = JSON.stringify(door);
    const ownCopy = () => {
      if (dir !== copy)
        for (const part of ["evidence", "wasm"]) cpSync(join(DEPLOYMENTS, part), join(copy, part), { recursive: true });
      dir = copy;
    };
    for (const [, , , change] of cases)
      change(
        rec,
        (hash, edit) => {
          ownCopy();
          const f = join(dir, "evidence", `${hash[0]}.jsonl`);
          writeFileSync(
            f,
            readFileSync(f, "utf8")
              .split("\n")
              .map((line) => {
                if (!line.startsWith(`{"hash":"${hash}"`)) return line;
                const e = JSON.parse(line);
                edit(e);
                return JSON.stringify(e);
              })
              .join("\n"),
          );
        },
        door,
      );
    if (JSON.stringify(door) !== untouched) {
      ownCopy();
      writeFileSync(join(copy, basename(DOOR_RECORD)), JSON.stringify(door));
    }
    writeFileSync(file, JSON.stringify(rec));
    const out = await new Promise<string>((done) =>
      execFile(
        process.execPath,
        [join(ROOT, "scripts", "verify.ts"), file, "--offline"],
        { env: { ...process.env, FIREBREAK_DEPLOYMENTS: dir }, maxBuffer: 1e8 },
        (_e, stdout, stderr) => done(stdout + stderr),
      ),
    );
    const failed = out.split("\n").filter((l) => l.startsWith("FAIL"));
    for (const [what, line, count] of cases) {
      const hits = failed.filter((l) => line.test(l));
      if (hits.length !== count) bad++;
      console.log(
        `${hits.length === count ? "ok  " : "FAIL"} changed: ${what}. ${hits.length} of ${count} expected lines failed${hits[0] ? `, first: ${hits[0].slice(5, 240)}` : ""}`,
      );
    }
    const others = failed.filter((l) => !cases.some(([, line]) => line.test(l)));
    if (others.length || !out.includes(`${failed.length} failed`)) {
      bad++;
      console.log(`FAIL run ${i + 1} also said: ${others.join("\n") || out.slice(-500)}`);
    }
  }),
);
rmSync(tmp, { recursive: true });
console.log(bad ? `\n${bad} FAILED` : `\nall ${RUNS.flat().length} changes were noticed, and nothing else failed`);
process.exitCode = bad ? 1 : 0;
