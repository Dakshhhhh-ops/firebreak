// The public log of real loans: every new loan at the two pools that lend, judged by the lock's price rule in rounds about an hour apart. README.md explains it.
// It is not the live test on the branch live-log: that one counts false alarms of our older emergency stop, price by price. This one judges loans.
//   node eval/real-loans/log.ts count                    recounts the log on the branch mainnet-log
//   node eval/real-loans/log.ts count --logs <folder>    the same, with the .jsonl files in that folder and below instead
//   ... --json <file> --md <file> --svg <file>           also writes summary.json for the site, the page of the branch and its badge
//   node eval/real-loans/log.ts check                    judges the last 10 loans again from mainnet and looks for loans the log leaves out. check 100 takes 100
//   node eval/real-loans/log.ts round --logs <folder> --out <file>    one round, added to that file
// Reads mainnet, sends nothing, needs no key. Nothing to install, Node 22.18 or newer.
import { execFileSync } from "node:child_process";
import { appendFileSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { FEEDS, fetchEvents, HISTORY, LENDING, type NewLoan, newLoans, type RpcEvent, SERVERS } from "./live.ts";
import { type Answer, POOLS } from "./recompute.ts";

/** A loan judged at most this many seconds after it happened was judged live. Rounds are an hour apart, and one takes a few minutes at most. */
const LIVE = 4200;
/** Every round looks at the last two hours again, in case a server had left something out. */
const OVERLAP = 7200;
/** What the public servers keep. */
const KEPT = 7 * 86_400;
/** The feeds write a price every five minutes. A longer pause than this in one server's answer may be a hole in the answer. */
const PAUSE = 900;
const GITHUB = "https://github.com/Dakshhhhh-ops/firebreak/blob/main";
const names = LENDING.map((id) => POOLS[id].name);

export interface LoanLine {
  type: "loan"; id: string; at: string; pool: string; asset: string; kind: string; answer: Answer; reason: string; tx: string; ledger: number;
  /** Whether the debt was gone when the transaction ended. */
  repaid_at_once: boolean;
  judged: "live" | "read back"; judged_at: string;
}
/** `from` and `until`: every loan between these two ledgers was judged, now or in an earlier round. */
export interface RoundLine { type: "round"; at: string; by: string; from: string; until: string; from_ledger: number; until_ledger: number; servers: number; new_loans: number }
export interface FailedLine { type: "failed"; at: string; by: string; why: string }
export type Line = LoanLine | RoundLine | FailedLine;
export interface LogFile { name: string; text: string }

export function parse(files: LogFile[]): Line[] {
  return files.flatMap(({ name, text }) => text.slice(0, text.lastIndexOf("\n") + 1).split("\n").flatMap((raw, i) => { // without its newline the last line is half written
    if (!raw) return [];
    let l: Line;
    try { l = JSON.parse(raw); } catch { throw new Error(`${name} line ${i + 1} is damaged`); }
    if (l.type === "loan" ? l.judged !== when(Date.parse(l.at), Date.parse(l.judged_at)) : l.type !== "round" && l.type !== "failed") throw new Error(`${name} line ${i + 1} is wrong`);
    return [l];
  }));
}
const when = (at: number, judged: number) => (judged - at <= LIVE * 1000 ? "live" : "read back");
const iso = (s: number) => new Date(s * 1000).toISOString().replace(".000Z", "Z");
const byTime = (a: { at: string }, b: { at: string }) => a.at.localeCompare(b.at);

export interface Gap { from: string; until: string; from_ledger: number; until_ledger: number }
/** The stretches between the first and the last ledger that no round covered. */
export function gapsIn(lines: Line[]): Gap[] {
  const rounds = lines.filter((l) => l.type === "round").sort((a, b) => a.from_ledger - b.from_ledger), out: Gap[] = [];
  let end = rounds[0];
  for (const r of rounds) {
    if (r.from_ledger > end.until_ledger + 1) out.push({ from: end.until, until: r.from, from_ledger: end.until_ledger + 1, until_ledger: r.from_ledger - 1 });
    if (r.until_ledger > end.until_ledger) end = r;
  }
  return out;
}

// ---- One round ----
type Answered = Awaited<ReturnType<typeof fetchEvents>>;
/** Asks both servers and puts their answers together, so that what one leaves out comes from the other. Fails if one is silent and the other's prices have holes: loans may be missing too. */
export async function readBoth(back: number, ask: (back: number, server: string[]) => Promise<Answered> = fetchEvents): Promise<Answered & { servers: number }> {
  const all = await Promise.allSettled(SERVERS.map((s) => ask(back, [s]))), got = all.filter((x) => x.status === "fulfilled").map((x) => x.value);
  const silent = all.flatMap((x, i) => (x.status === "rejected" ? [`${new URL(SERVERS[i]).host}: ${x.reason?.message}`] : [])).join("; ");
  if (!got.length) throw new Error(silent);
  if (silent) console.warn(silent);
  const events = [...new Map(got.flatMap((g) => g.events).map((e) => [e.id, e])).values()].sort((a, b) => (a.id < b.id ? -1 : 1));
  const from = Math.min(...got.map((g) => g.from)), last = Math.max(...got.map((g) => g.last));
  if (got.length < SERVERS.length) for (const feed of Object.keys(FEEDS)) {
    const times = events.filter((e) => e.contractId === feed).map(closed);
    if ([...times, closed(events.at(-1)!)].some((t, i) => t - (times[i - 1] ?? from) > PAUSE)) throw new Error("only one server answered, and prices are missing in its answer");
  }
  return { events, from, last, servers: got.length };
}
const closed = (e: RpcEvent) => Date.parse(e.ledgerClosedAt) / 1000;

const lineOf = (l: NewLoan, now: number): LoanLine => ({
  type: "loan", id: l.id, at: iso(l.at), pool: l.pool, asset: l.asset, kind: l.kind, answer: l.answer, reason: l.why || "Ok", tx: l.tx, ledger: l.ledger, repaid_at_once: !l.open, judged: when(l.at * 1000, now), judged_at: new Date(now).toISOString(),
});

/** What a round adds to the log. It starts before the end of the last one, or at the first gap that the servers may still fill. */
export async function round(log: Line[], by: string, clock = Date.now, read: typeof readBoth = readBoth): Promise<Line[]> {
  const now = clock(), at = new Date(now).toISOString(), known = new Set(log.filter((l) => l.type === "loan").map((l) => l.id));
  const ends = [...gapsIn(log).filter((g) => Date.parse(g.until) > now - KEPT * 1000).map((g) => g.from), log.filter((l) => l.type === "round").map((l) => l.until).sort().at(-1)].filter((x) => x !== undefined);
  const start = ends.length ? Math.min(...ends.map((x) => Date.parse(x))) / 1000 - OVERLAP : 0;
  try {
    const { events, from, last, servers } = await read(Math.min(KEPT, now / 1000 - start) + HISTORY), whole = events.filter((e) => e.ledger <= last), first = whole.find((e) => closed(e) >= from + HISTORY);
    if (!first) throw new Error("the servers gave no two hours of prices before the loans");
    const fresh = newLoans(whole, closed(first)).filter((l) => !known.has(l.id)).map((l) => lineOf(l, clock()));
    return [...fresh, { type: "round", at, by, from: iso(closed(first)), until: iso(closed(whole.at(-1)!)), from_ledger: first.ledger, until_ledger: last, servers, new_loans: fresh.length }];
  } catch (e) {
    return [{ type: "failed", at, by, why: (e as Error).message.slice(0, 300) }];
  }
}

// ---- The count ----
export interface Tally { judged: number; allowed: number; refused: number; couldnt_judge: number }
export interface Part extends Tally { repaid_at_once: Tally; stayed_open: Tally }
type LastLoan = Pick<LoanLine, "at" | "pool" | "asset" | "answer" | "judged" | "tx">;
export interface LoanLog {
  made_at: string; first_round_at: string; last_round_at: string; rounds: number; one_server_rounds: number; failed_rounds: { at: string; why: string }[]; longest_pause_minutes: number;
  /** Loans of this time were judged, except in the gaps. */
  covered_from: string; covered_until: string; gaps: Gap[];
  /** There is no sum of the two on purpose. */
  live: Part; read_back: Part;
  pools: { pool: string; live: Part; read_back: Part }[];
  not_allowed: LoanLine[]; last_loan: LastLoan | null; notes: string[];
}
const NOTES = [
  "The pools don't use the lock. Each loan is judged after it happened, and nothing is sent.",
  "Only the price rule is asked. The lock's ceiling for each hour isn't counted here.",
  "While prices are normal, this shows only that the rule lets honest loans pass. It doesn't show that an attack is stopped.",
  "\"Couldn't be judged\" means that the lock would refuse the loan.",
  "Live: judged within 70 minutes of the loan. Read back: judged later, from the same public events. The two are never added up.",
];
const tally = (of: LoanLine[]): Tally => ({ judged: of.length, allowed: of.filter((l) => l.answer === "allowed").length, refused: of.filter((l) => l.answer === "refused").length, couldnt_judge: of.filter((l) => l.answer === "can't be judged").length });
const part = (of: LoanLine[]): Part => ({ ...tally(of), repaid_at_once: tally(of.filter((l) => l.repaid_at_once)), stayed_open: tally(of.filter((l) => !l.repaid_at_once)) });

export function count(lines: Line[], now = Date.now()): LoanLog | null {
  const rounds = lines.filter((l) => l.type === "round").sort(byTime), last = rounds.at(-1);
  if (!last) return null;
  // Should a loan ever be there twice, its first answer counts.
  const loans = [...new Map(lines.filter((l) => l.type === "loan").sort((a, b) => b.judged_at.localeCompare(a.judged_at)).map((l) => [l.id, l])).values()].sort((a, b) => (a.id < b.id ? -1 : 1));
  const both = (of: LoanLine[]) => ({ live: part(of.filter((l) => l.judged === "live")), read_back: part(of.filter((l) => l.judged === "read back")) });
  const times = rounds.map((r) => Date.parse(r.at)), newest = loans.at(-1);
  return {
    made_at: new Date(now).toISOString(), first_round_at: rounds[0].at, last_round_at: last.at, rounds: rounds.length, one_server_rounds: rounds.filter((r) => r.servers < SERVERS.length).length,
    failed_rounds: lines.filter((l) => l.type === "failed").sort(byTime).map(({ at, why }) => ({ at, why })), longest_pause_minutes: Math.round(Math.max(0, ...times.slice(1).map((t, i) => t - times[i])) / 60_000),
    covered_from: rounds.map((r) => r.from).sort()[0], covered_until: rounds.map((r) => r.until).sort().at(-1)!, gaps: gapsIn(lines),
    ...both(loans), pools: names.map((pool) => ({ pool, ...both(loans.filter((l) => l.pool === pool)) })),
    not_allowed: loans.filter((l) => l.answer !== "allowed"),
    last_loan: newest ? { at: newest.at, pool: newest.pool, asset: newest.asset, answer: newest.answer, judged: newest.judged, tx: newest.tx } : null, notes: NOTES,
  };
}

const n = (x: number) => x.toLocaleString("en-US"), minute = (at: string) => `${at.slice(0, 10)} ${at.slice(11, 16)}`, link = (tx: string) => `https://stellar.expert/explorer/public/tx/${tx}`;
/** What `count` prints, and the page of the branch. */
export function page(s: LoanLog): string {
  const row = (name: string, t: Tally) => `| ${name} | ${n(t.judged)} | ${n(t.allowed)} | ${n(t.refused)} | ${n(t.couldnt_judge)} |`;
  const table = (key: "live" | "read_back") => [
    "| | Judged | Allowed | Refused | Couldn't be judged |", "|---|---|---|---|---|",
    row("**All**", s[key]), row("Paid back in the same transaction", s[key].repaid_at_once), row("Stayed open", s[key].stayed_open), ...s.pools.map((p) => row(p.pool, p[key])), "",
  ];
  return [
    "# Real loans, judged by the lock's price rule", "",
    `Every new loan at ${names.join(" and ")} on Stellar's main network, judged after it happened. Neither pool uses the lock, and the teams behind them had no part in this. What it does not show, and how it works: [eval/real-loans](${GITHUB}/eval/real-loans/README.md#the-public-log-of-new-loans).`, "",
    `**${n(s.rounds)} rounds** from ${minute(s.first_round_at)} to ${minute(s.last_round_at)} UTC. In ${n(s.one_server_rounds)} of them only one of the two public servers answered. ${n(s.failed_rounds.length)} more failed. The longest pause between two rounds was ${n(s.longest_pause_minutes)} minutes. They cover the loans from ${minute(s.covered_from)} to ${minute(s.covered_until)} UTC, ${s.gaps.length ? "except in the gaps below" : "without a gap"}.`, "",
    "## Judged live, within 70 minutes of the loan", "", ...table("live"),
    "## Read back later", "", ...table("read_back"),
    "## Not allowed", "", ...(s.not_allowed.length ? s.not_allowed.map((l) => `- ${minute(l.at)}, ${l.pool}, ${l.asset}: ${l.answer === "refused" ? "refused" : "couldn't be judged"} (${l.reason}), ${l.judged}. [Transaction](${link(l.tx)})`) : ["None."]), "",
    "## Gaps", "", ...(s.gaps.length ? s.gaps.map((g) => `- ${minute(g.from)} to ${minute(g.until)} UTC: no round read this time, so loans may be missing`) : ["None."]), "",
    ...(s.failed_rounds.length ? ["## Rounds that failed", "", "The next one reads the same time again.", "", ...s.failed_rounds.map((f) => `- ${minute(f.at)}: ${f.why}`), ""] : []),
    ...s.notes.map((x) => `- ${x}`), "",
    "Every loan is a line in `logs/`, with its transaction. `summary.json` is this count for the site. On `main`, `node eval/real-loans/log.ts count` counts again, and `node eval/real-loans/log.ts check` judges the last loans again from mainnet. Both need no key and nothing to install.", "",
  ].join("\n");
}

const total = (s: LoanLog) => `${n(s.live.judged)}, ${n(s.live.refused)} refused${s.live.couldnt_judge ? `, ${n(s.live.couldnt_judge)} unclear` : ""}`;
export const badge = (s: LoanLog) => `<svg xmlns="http://www.w3.org/2000/svg" width="422" height="26" role="img" aria-label="Real mainnet loans judged live: ${total(s)}">
  <rect width="422" height="26" rx="4" fill="#4d5d6c"/>
  <path d="M226 0h192a4 4 0 0 1 4 4v18a4 4 0 0 1-4 4H226z" fill="#13212e"/>
  <g fill="#fff" font-family="Segoe UI,Helvetica Neue,Helvetica,Arial,sans-serif" font-size="14" text-anchor="middle"><text x="113" y="18">Real mainnet loans judged live</text><text x="324" y="18" font-weight="700">${total(s)}</text></g>
</svg>
`;

// ---- The second look ----
/** Where the log and mainnet differ. `seen`: every loan that mainnet shows from the first of `mine` on. A loan that the log leaves out counts, unless a gap says so. */
export function differences(mine: LoanLine[], seen: NewLoan[], until_ledger: number, gaps: Gap[]): string[] {
  const out: string[] = [], real = new Map(seen.map((l) => [l.id, lineOf(l, 0)]));
  for (const l of mine) {
    const r = real.get(l.id);
    if (!r) out.push(`${l.tx}: mainnet doesn't show this loan`);
    else for (const k of ["at", "pool", "asset", "kind", "answer", "reason", "tx", "ledger", "repaid_at_once"] as const) if (l[k] !== r[k]) out.push(`${l.tx}: the log says ${k} ${l[k]}, mainnet gives ${r[k]}`);
  }
  const logged = new Set(mine.map((l) => l.id));
  for (const l of real.values()) if (!logged.has(l.id) && l.id > mine[0].id && l.ledger <= until_ledger && !gaps.some((g) => l.ledger >= g.from_ledger && l.ledger <= g.until_ledger)) out.push(`${l.tx}: a loan at ${l.pool} that the log leaves out`);
  return out;
}

async function check(lines: Line[], many: number): Promise<void> {
  const last = [...new Map(lines.filter((l) => l.type === "loan").map((l) => [l.id, l])).values()].sort((a, b) => (a.id < b.id ? -1 : 1)).slice(-many);
  if (!last.length) throw new Error("no loan in the log yet");
  console.log("Reads mainnet's public events. Needs no key and sends nothing.\n");
  // The other server first: the log prefers none, but this way a reader doesn't lean on the same one every time.
  const { events, from, last: until } = await fetchEvents(Math.min(KEPT, Date.now() / 1000 - Date.parse(last[0].at) / 1000 + 600) + HISTORY, SERVERS.toReversed());
  const young = last.filter((l) => Date.parse(l.at) / 1000 >= from + HISTORY), covered = Math.max(...lines.filter((l) => l.type === "round").map((r) => r.until_ledger));
  if (young.length < last.length) console.log(`Too old to look up: ${last.length - young.length} of these ${last.length} loans. The public servers keep about 7 days.\n`);
  const found = young.length ? differences(young, newLoans(events, from + HISTORY), Math.min(until, covered), gapsIn(lines)) : [];
  for (const l of young) console.log(`${minute(l.at)} UTC  ${l.pool}  ${l.asset}  ${l.kind}  ${l.answer}  ${link(l.tx)}`);
  console.log(`\nJudged ${young.length} loans again from mainnet, and looked for loans since then that the log leaves out.`);
  console.log(found.length ? `DIFFERENCES: ${found.length}.\n  ${found.join("\n  ")}` : young.length ? "No difference." : "So nothing is shown.");
  if (found.length || !young.length) process.exitCode = 1;
}

/** The log on the branch, without touching the working copy. */
function fromBranch(branch: string): LogFile[] {
  const git = (...a: string[]) => execFileSync("git", a, { cwd: fileURLToPath(new URL("../..", import.meta.url)), encoding: "utf8", maxBuffer: 1 << 28 });
  git("fetch", "-q", "--depth", "1", "origin", branch);
  return git("ls-tree", "-r", "--name-only", "FETCH_HEAD").split("\n").filter((f) => f.endsWith(".jsonl")).map((f) => ({ name: f, text: git("show", `FETCH_HEAD:${f}`) }));
}

async function main(): Promise<void> {
  const text = { type: "string" } as const;
  const { values: o, positionals: [phase, many = "10"] } = parseArgs({ allowPositionals: true, options: { logs: text, branch: { ...text, default: "mainnet-log" }, out: text, by: { ...text, default: "by hand" }, json: text, md: text, svg: text } });
  if (phase !== "count" && !(phase === "round" && o.logs && o.out) && !(phase === "check" && Number(many) >= 1)) throw new Error("usage: log.ts count | check [loans] | round --logs <folder> --out <file>");
  const lines = parse(o.logs ? readdirSync(o.logs, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".jsonl")).map((f) => ({ name: f, text: readFileSync(join(o.logs!, f), "utf8") })) : fromBranch(o.branch));
  if (phase === "round") {
    const added = await round(lines, o.by), end = added.at(-1)!;
    appendFileSync(o.out!, added.map((l) => JSON.stringify(l) + "\n").join(""));
    return console.log(end.type === "round" ? `${end.at}  ${end.new_loans} new loans, read from ${end.from} to ${end.until}, ${end.servers} servers` : `${end.at}  FAILED: ${(end as FailedLine).why}`);
  }
  if (phase === "check") return check(lines, Number(many));
  const s = count(lines);
  if (!s) return console.log("no round in the log yet");
  if (o.json) writeFileSync(o.json, JSON.stringify(s, null, 1) + "\n");
  if (o.md) writeFileSync(o.md, page(s));
  if (o.svg) writeFileSync(o.svg, badge(s));
  console.log(page(s));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
