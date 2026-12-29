// The lock's price check on real mainnet prices: 22 February 2026 at YieldBlox, and every day since 21 February 2026 at Fixed v2.1 and BLNT Fixed.
//   node eval/mainnet-replay/replay.ts           offline, from the saved prices, about a minute. Writes results.json and days.csv
//   node eval/mainnet-replay/replay.ts --fetch   first reads newer rounds of the pools' feed and February's transactions from public servers. No key, sends nothing.
// The rule is packages/web/src/lib/decide.ts, the same code as the policy engine that the lock asks (tested against the Rust in packages/web/src/frozen.test.ts).
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { gunzipSync } from "node:zlib";
import { decide, type Round } from "../../packages/web/src/lib/decide.ts";
import { type Answer, judge as plainJudge, loadFeed } from "../real-loans/recompute.ts";
import { judge as lockJudge, longFeed, saved } from "../second-sources/recompute.ts";

const here = (f: string) => new URL(f, import.meta.url);
const frozen = { ...JSON.parse(readFileSync(here("../thresholds.json"), "utf8")).policy, resolution: 300 };
const day = (ts: number) => new Date(ts * 1000).toISOString().slice(0, 10);
const utc = (ts: number) => new Date(ts * 1000).toISOString().slice(0, 19).replace("T", " ");

// ---- Saved data, and how to refresh it ----
const RECENT = here("recent-exchanges.csv"), TXS = here("february-txs.json");
const FEB_ROUNDS = [61340315, 61340367]; // the two rounds that published 106.74 for USTRY (docs/DETAILS.md)
const BORROWS = [ // the attacker's three loans: eval/real-loans/february.json
  { ledger: 61340371, asset: "USDC", tx: "01c2ba7553c2e22d64adca8849a30f296c76fcd91f49a2eca383113d7d307b8b" },
  { ledger: 61340384, asset: "USDC", tx: "ae721cacee382bdecac8d2c47286ecd42cb4711f658bb2aec7cba60dc64a31ff" },
  { ledger: 61340408, asset: "XLM", tx: "3e81a3f7b6e17cc22d0a1f33e9dcf90e5664b125b9e61f108b8d2f082f2d4657" },
];
const DEX_FEED = "CALI2BYU2JE6WVRUFYTS6MSBNEHGJ35P4AVCZYF3B6QOE3QKOB2PLE6M";

async function fetchAll() {
  // February: which transaction wrote each round. Horizon keeps the full history.
  const txs: Record<string, { tx: string; at: string }> = {};
  const { Address } = createRequire(here("../../packages/sdk/package.json"))("@stellar/stellar-sdk");
  const feedXdr = Address.fromString(DEX_FEED).toScVal().toXDR("base64");
  for (const ledger of FEB_ROUNDS) {
    let url = `https://horizon.stellar.org/ledgers/${ledger}/operations?limit=200&join=transactions`;
    for (let page = 0; page < 30 && !txs[ledger]; page++) {
      const r = await (await fetch(url)).json(), recs = r._embedded.records;
      if (!recs.length) break;
      const o = recs.find((o: any) => o.type === "invoke_host_function" && o.parameters?.[0]?.value === feedXdr && o.transaction_successful);
      if (o) txs[ledger] = { tx: o.transaction_hash, at: o.created_at };
      url = r._links.next.href;
    }
    if (!txs[ledger]) throw new Error(`Horizon: no write to the feed in ledger ${ledger}`);
  }
  writeFileSync(TXS, JSON.stringify(txs, null, 1) + "\n");
  // The pools' feed after the saved file ends. Public servers keep about 7 days of events.
  const { fetchEvents, FEEDS } = await import("../real-loans/live.ts"), { decode } = await import("../real-loans/scval.ts"), { SYMBOLS } = await import("../real-loans/recompute.ts");
  const last = loadFeed("exchanges").at(-1)!.ts, { events } = await fetchEvents(Date.now() / 1000 - last + 600);
  const lines: string[] = [];
  for (const e of events) {
    if (FEEDS[e.contractId as keyof typeof FEEDS] !== "exchanges") continue;
    const [from, kind, time] = e.topic.map(decode);
    if (from !== "REFLECTOR" || kind !== "update") continue;
    const ts = Number(time) / 1000, prices = Object.fromEntries((decode(e.value) as { update_data: [string, bigint][] }).update_data.map(([a, p]) => [SYMBOLS[a] ?? a, p]));
    if (ts > last) lines.push([e.ledger, Date.parse(e.ledgerClosedAt) / 1000 - ts, ts, prices.XLM ?? "", prices.USDC ?? "", prices.EURC ?? ""].join(","));
  }
  writeFileSync(RECENT, lines.join("\n") + "\n");
  console.log(`saved ${lines.length} newer rounds and ${FEB_ROUNDS.length} February transactions`);
}

// ---- 22 February 2026, YieldBlox ----
/** Reflector's Stellar-DEX feed, the one YieldBlox read, as crates/backfill/data/holdout.csv.gz stores it: "=" repeats the round before. */
function dexRounds(column: number): (Round & { ledger: number })[] {
  let last = "";
  return gunzipSync(readFileSync(here("../../crates/backfill/data/holdout.csv.gz"))).toString().trim().split("\n").flatMap((line) => {
    const cells = line.split(","), cell = cells[3 + column];
    if (cell !== "=") last = cell;
    return last ? [{ ledger: Number(cells[0]), ts: Number(cells[2]), price: BigInt(last) }] : [];
  });
}
function february() {
  const txs = existsSync(TXS) ? JSON.parse(readFileSync(TXS, "utf8")) : {};
  const feeds = { USTRY: dexRounds(13), XLM: dexRounds(7) };
  // The lock judges with the rounds written in a ledger before the request's own.
  const at = (asset: keyof typeof feeds, ledger: number, now: number) => decide(now, feeds[asset].filter((r) => r.ledger < ledger).slice(-20).reverse(), [], frozen);
  const closes: Record<number, number> = { 61340371: 1771719650, 61340384: 1771719729, 61340408: 1771719867 }; // ledger close times (docs/DETAILS.md)
  const loans = BORROWS.map((b) => {
    const ustry = at("USTRY", b.ledger, closes[b.ledger]), round = feeds.USTRY.filter((r) => r.ledger < b.ledger).at(-1)!;
    return { ...b, closed: utc(closes[b.ledger]), round_ledger: round.ledger, round_tx: txs[round.ledger]?.tx ?? null, ustry: { price: Number(ustry.current) / 1e14, median: Number(ustry.median) / 1e14, off_pct: ustry.dev_bps / 100, tripped: ustry.tripped }, answer: ustry.tripped ? "refused" : "allowed" };
  });
  // From which round on the lock refuses, and when it would let USTRY through again.
  const first = feeds.USTRY.find((r) => r.ledger >= 61340000 && at("USTRY", r.ledger + 1, r.ts + 30).tripped)!;
  const again = feeds.USTRY.find((r) => r.ledger > first.ledger && !at("USTRY", r.ledger + 1, r.ts + 30).tripped)!;
  const replay = JSON.parse(readFileSync(here("../replay-yieldblox.json"), "utf8"));
  return { first_refused_round: { ledger: first.ledger, published: utc(first.ts), tx: txs[first.ledger]?.tx ?? null }, open_again_round: { ledger: again.ledger, published: utc(again.ts) }, loans, borrowed_usd: Math.round(replay.borrowed_usd_without_firebreak) };
}

// ---- Every day since 21 February 2026, Fixed v2.1 and BLNT Fixed ----
const ASSETS = ["XLM", "USDC", "EURC"], START = Date.UTC(2026, 1, 21) / 1000, SECOND_SOURCES = Date.UTC(2026, 8, 22) / 1000;
type Tally = { rounds: number; refused: number; unjudged: number };
const zero = (): Tally => ({ rounds: 0, refused: 0, unjudged: 0 });
function add(t: Tally, a: Answer) { t.rounds++; if (a === "refused") t.refused++; else if (a !== "allowed") t.unjudged++; }

function everyDay() {
  const recent = existsSync(RECENT) ? readFileSync(RECENT, "utf8").trim().split("\n").filter(Boolean).map((line) => {
    const [ledger, lag, ts, ...cells] = line.split(",");
    return { ledger: Number(ledger), ts: Number(ts), closed: Number(ts) + Number(lag), prices: Object.fromEntries(ASSETS.flatMap((a, i) => (cells[i] ? [[a, BigInt(cells[i])]] : []))) };
  }) : [];
  const feed = [...longFeed(), ...recent].sort((a, b) => a.ledger - b.ledger);
  // The saved RedStone and Chainlink prices end with the saved rounds of the feed, on 27 December.
  const lockUntil = saved.pools.at(-1)!.ts, plainFeeds = { exchanges: feed, dex: [] }, lockFeeds = { ...saved, pools: feed };
  const days = new Map<string, Record<string, { rule: Tally; lock: Tally }>>(), alarms: { at: string; asset: string; off_pct: number; median: number; price: number }[] = [];
  for (const r of feed) {
    if (r.ts < START) continue;
    // A request one minute after the round, with that round as the newest.
    const ledger = r.ledger + 1, now = r.closed + 60, d = day(r.ts);
    const row = days.get(d) ?? Object.fromEntries(ASSETS.map((a) => [a, { rule: zero(), lock: zero() }]));
    days.set(d, row);
    for (const a of ASSETS) {
      const p = plainJudge(plainFeeds, "BLNT Fixed", a, ledger, now); // the frozen numbers in eval/thresholds.json, no second source
      add(row[a].rule, p.answer);
      if (p.answer === "refused") alarms.push({ at: utc(r.ts), asset: a, off_pct: p.verdict!.dev_bps / 100, median: Number(p.verdict!.median) / 1e14, price: Number(p.verdict!.current) / 1e14 });
      if (r.ts >= SECOND_SOURCES && r.ts <= lockUntil) add(row[a].lock, lockJudge(lockFeeds, a, ledger, now).answer); // eval/second-sources/policies.json with RedStone and Chainlink
    }
  }
  // Between rounds nobody samples: the time in which the newest round was older than the rule's 10 minutes, so the lock refused every request with a price.
  let staleSecs = 0, longest = { secs: 0, from: "" };
  for (let i = 1; i < feed.length; i++) {
    const [r, next] = [feed[i - 1], feed[i]], secs = next.closed - (r.ts + frozen.max_age);
    if (r.ts < START || secs <= 0) continue;
    staleSecs += secs;
    if (secs > longest.secs) longest = { secs, from: utc(r.ts + frozen.max_age) };
  }
  const sum = (pick: (x: { rule: Tally; lock: Tally }) => Tally) => Object.fromEntries(ASSETS.map((a) => [a, [...days.values()].reduce((t, row) => { const x = pick(row[a]); return { rounds: t.rounds + x.rounds, refused: t.refused + x.refused, unjudged: t.unjudged + x.unjudged }; }, zero())]));
  const daysWith = (pick: (x: { rule: Tally; lock: Tally }) => Tally, what: "refused" | "unjudged") => [...days.entries()].filter(([, row]) => ASSETS.some((a) => pick(row[a])[what] > 0)).map(([d]) => d);
  const csv = ["day," + ASSETS.flatMap((a) => [`${a}_rounds`, `${a}_rule_refused`, `${a}_rule_unjudged`, `${a}_lock_rounds`, `${a}_lock_refused`, `${a}_lock_unjudged`]).join(",")];
  for (const [d, row] of days) csv.push([d, ...ASSETS.flatMap((a) => [row[a].rule.rounds, row[a].rule.refused, row[a].rule.unjudged, row[a].lock.rounds, row[a].lock.refused, row[a].lock.unjudged])].join(","));
  writeFileSync(here("days.csv"), csv.join("\n") + "\n");
  const first = [...days.keys()][0], last = [...days.keys()].at(-1)!;
  return {
    from: first, until: last, days: days.size, until_round: utc(feed.at(-1)!.ts),
    no_fresh_price: { hours: +(staleSecs / 3600).toFixed(2), share_pct: +((100 * staleSecs) / (feed.at(-1)!.ts - START)).toFixed(3), longest_minutes: +(longest.secs / 60).toFixed(1), longest_from: longest.from },
    rule: { by_asset: sum((x) => x.rule), days_with_a_refusal: daysWith((x) => x.rule, "refused"), days_with_unjudged: daysWith((x) => x.rule, "unjudged").length, refusals: alarms },
    lock: { from: day(SECOND_SOURCES), until_round: utc(lockUntil), by_asset: sum((x) => x.lock), days_with_a_refusal: daysWith((x) => x.lock, "refused"), days_with_unjudged: daysWith((x) => x.lock, "unjudged").length },
  };
}

if (process.argv.includes("--fetch")) await fetchAll();
const results = { february: february(), every_day: everyDay() };
writeFileSync(here("results.json"), JSON.stringify(results, null, 1) + "\n");

const f = results.february, e = results.every_day, pct = (n: number, of: number) => `${((100 * n) / of).toFixed(3)}%`;
console.log(`22 Feb 2026, YieldBlox: the lock refuses USTRY from the round of ${f.first_refused_round.published} UTC (ledger ${f.first_refused_round.ledger}) until ${f.open_again_round.published}.`);
for (const l of f.loans) console.log(`  ${l.closed}  ${l.asset} loan, ledger ${l.ledger}: ${l.answer}. USTRY ${l.ustry.price.toFixed(2)} against a median of ${l.ustry.median.toFixed(4)} (${l.ustry.off_pct}% off), round ${l.round_ledger}`);
console.log(`  The three loans borrowed $${f.borrowed_usd.toLocaleString("en-US")}.`);
console.log(`Every round from ${e.from} to ${e.until_round} UTC, ${e.days} days, the feed Fixed v2.1 and BLNT Fixed read:`);
for (const a of ASSETS) {
  const r = e.rule.by_asset[a], l = e.lock.by_asset[a];
  console.log(`  ${a}: price rule refused ${r.refused} of ${r.rounds} rounds (${pct(r.refused, r.rounds)}), couldn't judge ${r.unjudged} (${pct(r.unjudged, r.rounds)}). Whole lock check ${e.lock.from} to ${e.lock.until_round.slice(0, 10)}: refused ${l.refused} of ${l.rounds} (${pct(l.refused, l.rounds)}), couldn't judge ${l.unjudged} (${pct(l.unjudged, l.rounds)})`);
}
console.log(`  No fresh round (older than 10 minutes, so every request with a price refused): ${e.no_fresh_price.hours} hours, ${e.no_fresh_price.share_pct}% of the time, longest ${e.no_fresh_price.longest_minutes} minutes from ${e.no_fresh_price.longest_from} UTC.`);
console.log(`  Days with a refusal by the price rule: ${e.rule.days_with_a_refusal.length} of ${e.days} (${e.rule.days_with_a_refusal.join(", ")}). By the whole lock check: ${e.lock.days_with_a_refusal.length}.`);
