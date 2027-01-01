// Writes down every round of the feeds in $FORWARD_DIR/rule.json (default eval/forward) as it appears on mainnet, and what the frozen rule says about it.
// Read-only: it needs no key. Each run has a log of its own that is only added to.
// Lines are those of crates/watcher/src/shadow.rs with the feed's address added, plus `start`, `error`, `ok` and `stop`, which tell a scorer why a round was late.
//   node scripts/forward-record.ts --out <new file> [--minutes 330] [--name github-1]
//   node scripts/forward-record.ts --out <new file> --once [--since 2026-12-27T15:00:00Z]     what the network still has (7 days), then stop
import { appendFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { fetchRetry } from "../packages/census/src/transport.ts";
import { sleep } from "../packages/sdk/src/index.ts";
import {
  DIR,
  WINDOW,
  endOf,
  loadPolicy,
  loadRule,
  parseUpdate,
  read,
  sha,
  verdictOf,
  type FeedRound,
  type RpcEvent,
} from "./forward-lib.ts";

const { values: arg } = parseArgs({
  options: {
    out: { type: "string" },
    minutes: { type: "string", default: "330" },
    name: { type: "string", default: "recorder" },
    since: { type: "string" },
    once: { type: "boolean", default: false },
  },
});
if (!arg.out) throw new Error("--out <new file> is missing");
const POLL_MS = 15_000;
const RPCS = (
  process.env.FORWARD_RPCS ?? "https://rpc.lightsail.network https://soroban-rpc.mainnet.stellar.gateway.fm"
).split(" ");

const rule = loadRule(),
  cfg = loadPolicy(rule),
  feeds = rule.feeds.map((f) => f.contract),
  thresholds = sha(read(rule.thresholds.file));
const now = () => Math.floor(Date.now() / 1000);
/** The longest look back the rule takes, and one round more. */
const HISTORY = rule.round_seconds * (cfg.records + 2);
// Half an hour past the end, because the count leaves out the newest 20 minutes: so the last one that is pushed covers the whole test.
const until = Math.min(now() + Number(arg.minutes) * 60, endOf(rule) + 1800);

const append = (line: object) => appendFileSync(arg.out!, JSON.stringify(line) + "\n");
const utc = (s: number) => new Date(s * 1000).toISOString().slice(0, 19) + "Z";

let turn = 0;
/** Another node first after a bad answer, so one node that is broken or behind can't stop us. */
async function rpc<T>(method: string, params: object): Promise<T> {
  const urls = RPCS.map((_, i) => RPCS[(turn + i) % RPCS.length]);
  try {
    const res = await fetchRetry(
      urls,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      },
      4,
    );
    const body = (await res.json()) as { result?: T; error?: { message?: string } };
    if (!body.result) throw new Error(`${method}: ${body.error?.message ?? `HTTP ${res.status}`}`);
    return body.result;
  } catch (e) {
    turn++;
    throw e;
  }
}

/** Newest first, by feed. */
const rounds: Record<string, FeedRound[]> = Object.fromEntries(feeds.map((f) => [f, []]));
const seen = new Set<string>();

function add(r: FeedRound): void {
  if (seen.has(`${r.feed} ${r.ts}`)) return;
  seen.add(`${r.feed} ${r.ts}`);
  const recorded_at = now(),
    known = rounds[r.feed],
    last = known[0];
  const missing = last ? Math.floor((r.ts - last.ts) / rule.round_seconds) - 1 : 0;
  if (missing > 0)
    append({
      type: "gap",
      feed: r.feed,
      after_ts: last.ts,
      before_ts: r.ts,
      missing_rounds: missing,
      cause: "feed_published_nothing",
      recorded_at,
    });
  known.unshift(r);
  known.length = Math.min(known.length, WINDOW);
  // Judged only once the log reaches back as far as the rule looks. Before that a verdict would be about our log, not about the price.
  const verdict =
    known.at(-1)!.ts <= r.ts - rule.round_seconds * (cfg.records + 1) || known.length === WINDOW
      ? verdictOf(known, cfg, thresholds)
      : undefined;
  append({
    type: "round",
    recorded_at,
    backfilled: recorded_at > r.closed_at + rule.live_within_seconds,
    ...r,
    verdict,
  });
  // On GitHub this goes to the public run log, where GitHub adds its own time.
  console.log(
    `${r.feed.slice(0, 8)} round ${utc(r.ts)} ledger ${r.ledger}, written ${recorded_at - r.closed_at} s after it closed, ${verdict ? `${verdict.judged} judged, ${verdict.tripped} tripped` : "history"}`,
  );
}

/** Everything after the last known round, on every feed. */
async function poll(from: number): Promise<void> {
  const filters = [{ type: "contract", contractIds: feeds }];
  let page: object = { startLedger: from, filters, pagination: { limit: 200 } },
    before = "";
  for (;;) {
    const r = await rpc<{ events: RpcEvent[]; cursor: string; latestLedger: number }>("getEvents", page);
    for (const e of r.events) {
      const round = parseUpdate(e);
      if (round) add(round);
    }
    // The top 32 bits of a cursor are its ledger.
    if (Number(BigInt(r.cursor.split("-")[0]) >> 32n) + 1 >= r.latestLedger) return;
    if (r.cursor === before) throw new Error("getEvents: the node does not move on");
    before = r.cursor;
    page = { filters, pagination: { limit: 200, cursor: before } };
  }
}

writeFileSync(arg.out, "", { flag: "wx" }); // never into a log that exists
const run =
  process.env.GITHUB_RUN_ID &&
  `https://github.com/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`;
append({
  type: "start",
  at: now(),
  name: arg.name,
  run,
  commit: process.env.GITHUB_SHA,
  rule_sha256: sha(read(`${DIR}/rule.json`)),
  thresholds_sha256: thresholds,
  rpc: RPCS.map((u) => new URL(u).host),
});
const stop = (why: string) => append({ type: "stop", at: now(), why });
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => {
    stop(`stopped from outside, ${signal}`);
    process.exit(1);
  });

let first = 0,
  failing = false;
for (;;) {
  try {
    if (!first) {
      const h = await rpc<{ latestLedger: number; oldestLedger: number }>("getHealth", {});
      const back = arg.since ? now() - Date.parse(arg.since) / 1000 + HISTORY : HISTORY;
      if (!Number.isFinite(back)) throw new Error(`--since ${arg.since} is not a time`);
      // A ledger takes 5 s or a little more, so this reaches back far enough. The margin keeps clear of the oldest ledger, which moves.
      first = Math.max(h.oldestLedger + 50, h.latestLedger - Math.ceil(back / 5));
    }
    await poll(Math.min(...feeds.map((f) => rounds[f][0]?.ledger ?? first)));
    if (failing) append({ type: "ok", at: now() });
    failing = false;
  } catch (e) {
    if (arg.once) throw e;
    const message = e instanceof Error ? e.message.slice(0, 200) : String(e);
    if (!failing) append({ type: "error", at: now(), message });
    failing = true;
    console.error(`${utc(now())} ${message}; trying again`);
  }
  if (arg.once || now() >= until) break;
  await sleep(POLL_MS);
}
stop(arg.once ? "asked for one look only" : now() >= endOf(rule) ? "the test is over" : "time is up");
