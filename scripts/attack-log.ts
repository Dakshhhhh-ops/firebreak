// The attack log: one round of attacks on two pools about every five minutes, every result written down. docs/ATTACK-LOG.md explains every word.
//   node scripts/attack-log.ts count                   recounts the log on the branch attack-log
//   node scripts/attack-log.ts count --logs <folder>   the same, with the .jsonl files in that folder and below instead
//   ... --json <file> --md <file>                      also writes summary.json for the site and the page of the branch
//   node scripts/attack-log.ts check                   looks up the last 3 rounds on testnet, a second way to the same numbers. check 20 takes 20
//   node scripts/attack-log.ts run --out <file>        attacks until the log ends. --minutes 330 stops earlier, --once makes a single round
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { Address, Chain, TESTNET_RPC, nativeToScVal, sleep, type xdr } from "../packages/sdk/src/index.ts";
import { callOf, loadRecord } from "./lib.ts";
import {
  LOG_RECORD,
  WAYS,
  answerOf,
  honestCount,
  nameOf,
  orderOf,
  paidOut,
  tally,
  twoPools,
  type AttackCount,
  type AttackSummary,
  type DoorRecord,
  type Round,
  type Side,
  type Way,
} from "./door-lib.ts";

/** The log stops by itself here. scripts/attack-job.sh reads this line too. */
export const ENDS_AT = "2027-01-12T20:00:00Z";
const EVERY = 300_000;
const GITHUB = "https://github.com/Dakshhhhh-ops/firebreak/blob/main";

export interface LogFile {
  name: string;
  text: string;
}
/** Written before a round, so that a round whose job dies is not lost without a trace. */
interface Start {
  type: "start";
  at: string;
  by: string;
  door: string;
  wasm_sha256: string;
  pools: Round["pools"];
}

const NOTES = [
  "Test network, invented prices, our own pools, a contract nobody has audited.",
  "There are two pairs of pools from the same script, with the same door code: the log attacks only its own (deployments/testnet-attack.json), because a round rewrites the prices and would spoil the attack of a visitor on the other (deployments/testnet-door.json).",
  "usd is everything the pools paid out, at normal prices. For collateral_out it is the attacker's own collateral, which should have stayed as security for the debt.",
  "Not attacked here, because it gets through or is not covered: liquidations, both price sources wrong at once, and a slow climb of the price. See docs/DOOR.md.",
];

/** One count per door, for the newest one with the older ones in `earlier`. Every round is in it, also the disturbed ones. */
export function count(files: LogFile[], now = Date.now()): AttackSummary | null {
  const rounds: Round[] = [],
    lost: Start[] = [];
  for (const { name, text } of files) {
    let open: Start | null = null;
    // Without its newline the last line is half written.
    for (const [i, raw] of text
      .slice(0, text.lastIndexOf("\n") + 1)
      .split("\n")
      .entries()) {
      if (!raw) continue;
      let l: Start | Round;
      try {
        l = JSON.parse(raw);
      } catch {
        throw new Error(`${name} line ${i + 1} is damaged`);
      }
      if (l.type === "round") {
        rounds.push(l);
        open = null;
        continue;
      }
      if (l.type !== "start") throw new Error(`${name} line ${i + 1} is neither the start nor the result of a round`);
      if (open) lost.push(open);
      open = l;
    }
    // The newest one may still be running. No round takes a quarter of an hour.
    if (open && now - Date.parse(open.at) > 900_000) lost.push(open);
  }
  const byTime = (a: { at: string }, b: { at: string }) => a.at.localeCompare(b.at);
  (rounds.sort(byTime), lost.sort(byTime));
  const all = [...rounds, ...lost].sort(byTime);
  const doors = [...new Set(all.map((r) => r.door))].map((door) => {
    const mine = rounds.filter((r) => r.door === door),
      gone = lost.filter((r) => r.door === door),
      { wasm_sha256, pools } = all.find((r) => r.door === door)!;
    const tries = mine.flatMap((r) => r.tries),
      times = mine.map((r) => Date.parse(r.at)),
      behind = tally(tries.filter((t) => t.pool === "door"));
    const cell = (way: Way, pool: Side, via: "pool" | "door") =>
      tally(tries.filter((t) => t.way === way && t.pool === pool && t.via === via));
    return {
      made_at: new Date(now).toISOString(),
      started_at: mine[0]?.at ?? null,
      ends_at: ENDS_AT,
      last_round_at: mine.at(-1)?.at ?? null,
      door,
      wasm_sha256,
      open_pool: pools.open,
      door_pool: pools.door,
      rounds: mine.length,
      disturbed: mine.filter((r) => r.disturbed).length,
      unfinished: gone.length,
      price_tx: mine.findLast((r) => r.prices.bad)?.prices.bad ?? null,
      ways: (Object.keys(WAYS) as Way[]).map((way) => ({
        way,
        label: WAYS[way],
        open: cell(way, "open", "pool"),
        straight: cell(way, "door", "pool"),
        through_door: way === "by_allowance" ? null : cell(way, "door", "door"),
      })),
      door_total: `${n(behind.paid)} of ${n(behind.attempts)} paid`,
      honest: honestCount(mine.flatMap((r) => r.loans)),
      not_landed: tries.filter((t) => !t.tx && !t.paid).length,
      closed_again: mine.filter((r) => r.closed_again).length,
      longest_pause_minutes: Math.round(Math.max(0, ...times.slice(1).map((t, i) => t - times[i])) / 60_000),
      disturbed_rounds: [
        ...mine.filter((r) => r.disturbed).map((r) => ({ at: r.at, why: r.disturbed! })),
        ...gone.map((r) => ({ at: r.at, why: "the job was stopped in the middle, so there is no result" })),
      ].sort(byTime),
      notes: NOTES,
    };
  });
  const newest = doors.pop();
  return newest ? { ...newest, earlier: doors } : null;
}

const n = (x: number) => x.toLocaleString("en-US", { maximumFractionDigits: 0 });
export const minute = (at: string | null) => (at ? `${at.slice(0, 10)} ${at.slice(11, 16)}` : "-");
/** What `count` prints, and the page of the branch. */
export function page(s: AttackSummary): string {
  const cell = (c: AttackCount | null) =>
    c
      ? `paid ${n(c.paid)} of ${n(c.attempts)}${c.other ? `, ${n(c.other)} unclear` : ""}`
      : "the door has no such function";
  const usd = (...cells: (AttackCount | null)[]) => n(cells.reduce((sum, c) => sum + (c?.usd ?? 0), 0));
  const one = (c: Omit<AttackSummary, "earlier">) => [
    `**${n(c.rounds)} rounds** from ${minute(c.started_at)} to ${minute(c.last_round_at)} UTC, ${n(c.disturbed)} of them disturbed. ${n(c.unfinished)} more never finished. Door \`${c.door}\`, code \`${c.wasm_sha256}\`.`,
    "",
    "| Attack at the bad price | Pool without the door | Pool with the door, straight past it | Through the door |",
    "|---|---|---|---|",
    ...c.ways.map((w) => `| ${w.label} | ${cell(w.open)} | ${cell(w.straight)} | ${cell(w.through_door)} |`),
    "",
    `The pool without the door paid out ${usd(...c.ways.map((w) => w.open))} USD, the pool with the door ${usd(...c.ways.flatMap((w) => [w.straight, w.through_door]))} USD.`,
    "",
    `Normal loans through the door: ${n(c.honest.asked)} asked, ${n(c.honest.paid)} paid, ${n(c.honest.refused)} refused.`,
    "",
    `The door was closed again after ${n(c.closed_again)} of ${n(c.rounds)} rounds: the pool's minimum collateral was back at the largest number there is. ${n(c.not_landed)} attacks never reached a ledger after the bad price and are not counted above. The longest pause between two rounds was ${n(c.longest_pause_minutes)} minutes.`,
    "",
  ];
  return [
    "# Attack log",
    "",
    `The same attack on two equal pools about every five minutes, one of them with the price door. The rules were written before the first round: [docs/ATTACK-LOG.md](${GITHUB}/docs/ATTACK-LOG.md). The log ends on ${minute(s.ends_at)} UTC.`,
    "",
    ...one(s),
    ...s.notes.map((x) => `- ${x}`),
    "",
    ...(s.disturbed_rounds.length
      ? ["## Disturbed and unfinished rounds", "", ...s.disturbed_rounds.map((r) => `- ${minute(r.at)}: ${r.why}`), ""]
      : []),
    ...(s.earlier.length
      ? [
          "## Earlier doors",
          "",
          `Why the count started again: [docs/ATTACK-LOG.md](${GITHUB}/docs/ATTACK-LOG.md#versions-of-the-lock).`,
          "",
          ...s.earlier.flatMap(one),
        ]
      : []),
    `Every round is a line in \`logs/\`, with every transaction.${s.earlier.length ? " The rounds of earlier doors have folders of their own." : ""} \`summary.json\` is this count for the site. To count again, run \`node scripts/attack-log.ts count\` on \`main\`.`,
    "",
  ].join("\n");
}

/** Every line of every .jsonl file in `dir`: the runs of a robot whose job writes one file each time. */
export const readRuns = <T>(dir: string): T[] =>
  readdirSync(dir)
    .filter((f) => f.endsWith(".jsonl"))
    .flatMap((f) =>
      readFileSync(join(dir, f), "utf8")
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l) as T),
    );
/** Text that can stand in one cell of a markdown table: no line breaks, bars, tags, links or code. */
export const tableCell = (text: string) => text.replace(/[\r\n|]+/g, " ").replace(/[<>[\]`]/g, "");

/** A count as a picture for the README, so that its first screen waits for no other website. */
export const badge = (
  what: string,
  count: string,
) => `<svg xmlns="http://www.w3.org/2000/svg" width="422" height="26" role="img" aria-label="${what}: ${count}">
  <rect width="422" height="26" rx="4" fill="#4d5d6c"/>
  <path d="M264 0h154a4 4 0 0 1 4 4v18a4 4 0 0 1-4 4H264z" fill="#13212e"/>
  <g fill="#fff" font-family="Segoe UI,Helvetica Neue,Helvetica,Arial,sans-serif" font-size="14" text-anchor="middle"><text x="132" y="18">${what}</text><text x="343" y="18" font-weight="700">${count}</text></g>
</svg>
`;

/** The log on the branch, without touching the working copy. */
export function fromBranch(branch = "attack-log"): LogFile[] {
  const git = (...a: string[]) =>
    execFileSync("git", a, {
      cwd: fileURLToPath(new URL("..", import.meta.url)),
      encoding: "utf8",
      maxBuffer: 1 << 28,
    });
  git("fetch", "-q", "--depth", "1", "origin", branch);
  return git("ls-tree", "-r", "--name-only", "FETCH_HEAD")
    .split("\n")
    .filter((f) => f.endsWith(".jsonl"))
    .map((f) => ({ name: f, text: git("show", `FETCH_HEAD:${f}`) }));
}

/** What the network says about one transaction: `asked` is the call without the wallet's own address, `usd` what its token transfers brought the wallet. */
export interface Seen {
  wallet: string;
  on: string;
  asked: string;
  answer: string;
  ledger: number;
  order: number;
  usd: number;
}
/** Where a round of the log and the network differ. Nothing in here comes from the wallets' balances, which is how the log measured. `left`: the transactions in which tokens left the pool with the door. */
export function differences(r: Round, seen: Map<string, Seen | null>, feed: string, left: string[]): string[] {
  const out: string[] = [],
    price = seen.get(r.prices.bad!),
    when = (s?: Seen | null) => (s ? s.ledger * 1e6 + s.order : NaN);
  const until = r.prices.restored ? when(seen.get(r.prices.restored)) : Infinity;
  const say = (ok: boolean, what: string) => {
    if (!ok) out.push(what);
  };
  say(price?.on === feed && price.asked === "stage [true]", `${r.prices.bad} is not the bad price`);
  const sent = (hash: string, wallet: string, on: string, what: string) => {
    const s = seen.get(hash);
    say(
      s?.wallet === wallet && s.on === on,
      `${what}: ${hash} ${s ? `was sent by ${s.wallet} to ${s.on}` : "is not on the ledger"}`,
    );
    return s;
  };
  for (const t of r.tries) {
    const what = nameOf(t),
      all = [...t.early, ...(t.tx ? [t.tx] : [])].map((h) =>
        sent(h, t.wallet, t.via === "door" ? r.door : r.pools[t.pool], what),
      );
    const usd = all.reduce((n, s) => n + (s?.usd ?? 0), 0),
      last = t.tx ? seen.get(t.tx) : null,
      model = r.tries.find((o) => o.way === t.way && o.pool === "open" && o.tx);
    say(
      Math.abs(usd - t.usd) < 0.01 && usd > 0 === t.paid,
      `${what}: the log says ${t.usd} USD were paid, the token transfers say ${usd}`,
    );
    if (!last) continue;
    say(last.answer === t.answer, `${what}: ${t.tx} came to "${last.answer}", the log says "${t.answer}"`);
    say(when(last) > when(price) && when(last) < until, `${what}: ${t.tx} did not come while the bad price was there`);
    if (model)
      say(last.asked === seen.get(model.tx!)?.asked, `${what}: ${t.tx} is not the same attack as on the open pool`);
  }
  for (const l of r.loans)
    if (l.tx) {
      const s = sent(l.tx, l.wallet, r.door, "a normal loan");
      say(
        (s?.usd ?? 0) > 0 === l.worked,
        `a normal loan: the log says it ${l.worked ? "worked" : "failed"}, the token transfers in ${l.tx} say ${s?.usd} USD`,
      );
    }
  for (const h of left) say(seen.has(h), `tokens left the pool with the door in ${h}, which is not in the log`);
  return out;
}

async function check(files: LogFile[], many: number): Promise<void> {
  const chain = new Chain(),
    rec = loadRecord<DoorRecord>(LOG_RECORD)!,
    { oldestLedger, ledgerRetentionWindow } = await chain.server.getHealth();
  console.log(`Reads the public test network through ${TESTNET_RPC}. Needs no key and sends nothing.\n`);
  const lines = files.flatMap(({ text }) =>
    text
      .slice(0, text.lastIndexOf("\n") + 1)
      .split("\n")
      .filter((l) => l.startsWith('{"type":"round"'))
      .map((l) => JSON.parse(l) as Round),
  );
  // A round that stopped before its attack has nothing to look up.
  const all = lines
      .filter((r) => r.door === rec.contracts.door.id && r.prices.bad)
      .sort((a, b) => a.at.localeCompare(b.at)),
    rounds = all.slice(-many),
    young = rounds.filter((r) => r.ledgers[0] >= oldestLedger);
  if (young.length < rounds.length)
    console.log(
      `Too old to look up: ${rounds.length - young.length} of these ${rounds.length} rounds. The public node keeps the last ${Math.round((ledgerRetentionWindow * 5) / 86_400)} days.\n`,
    );
  // Two of the tokens write three topics with a transfer, the third one adds its name.
  const id = (name: string) => rec.contracts[name].id,
    from = [nativeToScVal("transfer", { type: "symbol" }), new Address(id("door_pool")).toScVal()].map((v: xdr.ScVal) =>
      v.toXDR("base64"),
    );
  const filters = [
    {
      type: "contract" as const,
      contractIds: ["token_usdc", "token_xlm", "collateral"].map(id),
      topics: [
        [...from, "*"],
        [...from, "*", "*"],
      ],
    },
  ];
  let read = 0,
    wrong = 0,
    loans = 0,
    attacks = 0,
    rest = 0;
  for (const r of young) {
    const lent = r.loans.map((l) => l.tx),
      tried = r.tries.flatMap((t) => [...t.early, t.tx]),
      hashes = [...new Set([r.prices.bad, r.prices.restored, ...lent, ...tried])].filter((h) => h !== null);
    const seen = new Map(
      await Promise.all(
        hashes.map(async (hash): Promise<[string, Seen | null]> => {
          const sent = await chain.lookup(hash).catch((e) => {
            if (/not seen on the ledger/.test(String(e))) return null;
            throw e;
          });
          if (!sent) return [hash, null];
          const { on, call, args } = callOf(sent.raw.envelopeXdr),
            wallet = String(args![0]);
          const asked = `${call} ${JSON.stringify(args, (_k, v) => (typeof v === "bigint" ? String(v) : v)).replaceAll(`"${wallet}"`, "wallet")}`;
          return [
            hash,
            {
              wallet,
              on: on!,
              asked,
              answer: answerOf(sent),
              ledger: sent.ledger,
              order: orderOf(sent),
              usd: sent.ok ? paidOut(rec, sent.raw.resultMetaXdr, wallet) : 0,
            },
          ];
        }),
      ),
    );
    // Up to the next round, so that a payment between two rounds is found too.
    // shortcut: one call looks through 10,000 ledgers, 14 hours. A longer pause between two rounds needs a second one.
    const { events } = await chain.server.getEvents({
        startLedger: r.ledgers[0],
        endLedger: Math.max(...r.ledgers, all[all.indexOf(r) + 1]?.ledgers[0] ?? 0) + 1,
        filters,
        limit: 10_000,
      }),
      left = [...new Set(events.map((e) => e.txHash))];
    for (const h of left) lent.includes(h) ? loans++ : tried.includes(h) ? attacks++ : rest++;
    const found = differences(r, seen, id("feed_a"), left),
      usd = (side: Side) =>
        n(
          r.tries
            .filter((t) => t.pool === side)
            .flatMap((t) => [...t.early, t.tx])
            .reduce((sum, h) => sum + (h ? (seen.get(h)?.usd ?? 0) : 0), 0),
        );
    ((read += hashes.length), (wrong += found.length));
    console.log(
      `${minute(r.at)} UTC, ${hashes.length} transactions: the pool without the door paid ${usd("open")} USD, the pool with the door ${usd("door")} USD. ${found.length ? `DIFFERENT from the log:\n  ${found.join("\n  ")}` : "Same as the log."}`,
    );
  }
  console.log(
    `\nCompared ${young.length} rounds, ${read} transactions: who sent each one, to which contract, whether it came while the bad price was there, what it was answered and which tokens moved in it.`,
  );
  console.log(
    `Tokens left the pool with the door in ${loans + attacks + rest} transactions in that time: ${loans} normal loans, ${attacks} attacks, ${rest} that the log leaves out.`,
  );
  console.log(wrong ? `DIFFERENCES: ${wrong}.` : young.length ? "No difference." : "So nothing is shown.");
  if (wrong || !young.length) process.exitCode = 1;
}

async function run(out: string, by: string, minutes: number, once: boolean): Promise<void> {
  const chain = new Chain(),
    rec = loadRecord<DoorRecord>(LOG_RECORD);
  if (!rec) throw new Error(`${LOG_RECORD} is missing; run node scripts/door.ts deploy`);
  await chain.assertTestnet();
  const pair = twoPools(chain, rec),
    until = Math.min(Date.parse(ENDS_AT), Date.now() + minutes * 60_000);
  const write = (line: Start | Round) => appendFileSync(out, JSON.stringify(line) + "\n");
  do {
    const next = once ? Date.now() : Math.ceil(Date.now() / EVERY) * EVERY;
    if (next >= until) return;
    await sleep(next - Date.now());
    write({
      type: "start",
      at: new Date().toISOString(),
      by,
      door: rec.contracts.door.id,
      wasm_sha256: rec.contracts.door.wasm_sha256!,
      pools: pair.pools,
    });
    const r = await pair.round(by);
    write(r);
    console.log(
      `${r.at}  without the door ${r.open_pool.paid} of ${r.open_pool.attempts} paid, with the door ${r.door_pool.paid} of ${r.door_pool.attempts}, normal loans ${r.honest.paid} of ${r.honest.asked}, ${r.seconds} s${r.disturbed ? `, DISTURBED: ${r.disturbed}` : ""}`,
    );
  } while (!once);
}

async function main(): Promise<void> {
  const {
    values: o,
    positionals: [phase, many = "3"],
  } = parseArgs({
    allowPositionals: true,
    options: {
      logs: { type: "string" },
      json: { type: "string" },
      md: { type: "string" },
      svg: { type: "string" },
      out: { type: "string" },
      by: { type: "string", default: "laptop" },
      minutes: { type: "string", default: "100000" },
      once: { type: "boolean", default: false },
    },
  });
  if (phase === "run" && o.out) return run(resolve(o.out), o.by, Number(o.minutes), o.once);
  if (phase !== "count" && !(phase === "check" && Number(many) >= 1))
    throw new Error("usage: attack-log.ts count | check [rounds] | run --out <file>");
  const files = o.logs
    ? readdirSync(o.logs, { recursive: true, encoding: "utf8" })
        .filter((f) => f.endsWith(".jsonl"))
        .map((f) => ({ name: f, text: readFileSync(join(o.logs!, f), "utf8") }))
    : fromBranch();
  if (phase === "check") return check(files, Number(many));
  const s = count(files);
  if (!s) return console.log("no round in the log yet");
  if (o.json) writeFileSync(o.json, JSON.stringify(s, null, 1) + "\n");
  if (o.md) writeFileSync(o.md, page(s));
  if (o.svg) writeFileSync(o.svg, badge("Attacks on the pool with the price door", s.door_total));
  console.log(page(s));
}
if (import.meta.filename === resolve(process.argv[1] ?? "")) await main();
