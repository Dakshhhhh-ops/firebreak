// The public log of real loans, on made-up events. Offline, needs nothing installed:  node --test eval/real-loans/log.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { FEEDS, LENDING, newLoans, type RpcEvent, SERVERS } from "./live.ts";
import { badge, count, differences, gapsIn, type Line, type LoanLine, page, parse, readBoth, round } from "./log.ts";
import { POOLS, SYMBOLS } from "./recompute.ts";
import { decode } from "./scval.ts";

// ---- Events the way the network writes them: the opposite of scval.ts ----
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; }, u64 = (n: bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64BE(n); return b; };
const text = (kind: number, s: string) => Buffer.concat([u32(kind), u32(s.length), Buffer.from(s), Buffer.alloc((4 - (s.length % 4)) % 4)]);
const sym = (s: string) => text(15, s), num = (n: bigint) => Buffer.concat([u32(10), u64(0n), u64(n)]), list = (...xs: Buffer[]) => Buffer.concat([u32(16), u32(1), u32(xs.length), ...xs]);
const contract = (id: string) => {
  const bits = [...id].map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0")).join("");
  return Buffer.concat([u32(18), u32(1), Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2))).subarray(1, 33)]);
};
const assets = Object.fromEntries(Object.entries(SYMBOLS).map(([id, s]) => [s, id])), [FIXED, BLNT] = LENDING;
const START = Date.parse("2026-12-28T00:00:00Z") / 1000, FIRST = 1_000_000, minutes = (m: number) => (START + m * 60) * 1000;
/** Twelve ledgers a minute. `nr` keeps the ids in order inside a ledger. */
const event = (minute: number, nr: number, contractId: string, txHash: string, topic: Buffer[], value: Buffer): RpcEvent => {
  const ledger = FIRST + minute * 12;
  return { id: `${ledger}-${nr}`, contractId, ledger, ledgerClosedAt: new Date(minutes(minute)).toISOString(), txHash, topic: topic.map((t) => t.toString("base64")), value: value.toString("base64") };
};
const NORMAL: Record<string, bigint> = { XLM: 25n * 10n ** 12n, USDC: 10n ** 14n, EURC: 11n * 10n ** 13n };
/** Both feeds, a price every five minutes. `change` edits the prices of one minute, null leaves one out. */
const prices = (until: number, change: (minute: number) => Record<string, bigint | null> = () => ({})) => Object.keys(FEEDS).flatMap((feed, f) => Array.from({ length: until / 5 + 1 }, (_, i) => {
  const given = Object.entries({ ...NORMAL, ...change(i * 5) }).filter((x): x is [string, bigint] => x[1] !== null).map(([a, p]) => list(contract(assets[a]), num(p)));
  return event(i * 5, f, feed, `price ${f} ${i}`, [sym("REFLECTOR"), sym("update"), Buffer.concat([u32(5), u64(BigInt(minutes(i * 5)))])], Buffer.concat([u32(17), u32(1), u32(1), sym("update_data"), list(...given)]));
}));
const move = (kind: string, minute: number, tx: string, { pool = FIXED, asset = assets.USDC, shares = 100n, nr = 5 } = {}) => event(minute, nr, pool, tx, [sym(kind), contract(asset), contract(FIXED)], list(num(shares + 1n), num(shares)));
const sorted = (events: RpcEvent[]) => events.toSorted((a, b) => (a.id < b.id ? -1 : 1));
/** A server that has read everything up to `until`, and answers with the last `back` seconds of it. */
const server = (events: RpcEvent[], until: number, starts = 0) => async (back: number) => {
  const got = sorted(events).filter((e) => e.ledger <= FIRST + until * 12 && Date.parse(e.ledgerClosedAt) >= Math.max(minutes(starts), minutes(until) - back * 1000));
  return { events: got, from: Date.parse(got[0].ledgerClosedAt) / 1000, last: FIRST + until * 12 };
};
const at = (events: RpcEvent[], minute: number, log: Line[] = [], starts = 0) => round(log, "test", () => minutes(minute), (back) => readBoth(back, server(events, minute, starts)));
const loans = (lines: Line[]) => lines.filter((l) => l.type === "loan") as LoanLine[], last = (lines: Line[]) => lines.at(-1)!;
const ids = (lines: Line[]) => loans(lines).map((l) => l.tx);

test("the made-up events read like real ones", () => {
  const e = move("borrow", 200, "a");
  assert.deepEqual([e.topic.map(decode), decode(e.value)], [["borrow", assets.USDC, FIXED], [101n, 100n]]);
  assert.deepEqual(newLoans(sorted([...prices(200), e]), START).map((l) => [l.pool, l.asset, l.kind, l.answer, l.open]), [["Fixed v2.1", "USDC", "borrow", "allowed", true]]);
});

test("no loan is counted twice, and none is lost between two rounds", async () => {
  const events = [...prices(400), move("borrow", 200, "old"), move("borrow", 235, "a"), move("borrow", 239, "b", { pool: BLNT }), move("borrow", 241, "c"), move("borrow", 300, "at the edge")];
  const one = await at(events, 240), two = await at(events, 300, one), three = await at(events, 300, [...one, ...two]);
  assert.deepEqual([ids(one), ids(two), ids(three)], [["old", "a", "b"], ["c", "at the edge"], []]);
  const s = count([...one, ...two, ...three])!;
  assert.deepEqual([s.rounds, s.live.judged, s.read_back.judged, s.gaps, s.longest_pause_minutes, s.last_loan!.tx], [3, 5, 0, [], 60, "at the edge"]);
  // Should two jobs ever write the same loan, it still counts once, with its first answer.
  const again = loans(await at(events, 390));
  assert.equal(again.length, 5);
  const both = count([...again, ...one, ...two])!;
  assert.deepEqual([both.live.judged, both.read_back.judged], [5, 0]);
});

test("a loan that a server left out comes with the next round, which looks two hours back", async () => {
  const full = [...prices(300), move("borrow", 200, "late"), move("borrow", 238, "a")];
  const one = await at(full.filter((e) => e.txHash !== "late"), 240), two = await at(full, 300, one);
  assert.deepEqual([ids(one), ids(two), loans(two)[0].judged], [["a"], ["late"], "read back"]);
});

test("live and read back are two numbers, and a loan paid back at once stands apart from one that stayed open", async () => {
  const events = [...prices(400), move("borrow", 150, "old"), move("flash_loan", 329, "a"), move("flash_loan", 331, "b"), move("repay", 331, "b", { nr: 6 }), move("flash_loan", 332, "c"), move("repay", 332, "c", { nr: 6, shares: 99n }),
    // Paid back in another transaction, or another asset: the loan stayed open.
    move("borrow", 333, "d"), move("repay", 334, "e"), move("borrow", 335, "f"), move("repay", 335, "f", { nr: 6, asset: assets.XLM })];
  const s = count(await at(events, 400))!;
  assert.deepEqual([s.read_back.judged, s.live.judged, s.live.repaid_at_once.judged, s.live.stayed_open.judged], [2, 4, 1, 3]);
  assert.deepEqual(s.pools.map((p) => [p.pool, p.live.judged, p.read_back.judged]), [["Fixed v2.1", 4, 2], ["BLNT Fixed", 0, 0]]);
  assert(!JSON.stringify(s).includes(`"judged":6`) && !/\b6\b/.test(page(s).split("## Not allowed")[0].split("## Judged live")[1]), "nothing adds the two up");
});

test("a round that fails is written down, and the next one fills its time", async () => {
  const events = [...prices(500), move("borrow", 200, "a"), move("borrow", 290, "b"), move("borrow", 470, "c")], one = await at(events, 240);
  const failed = await round(one, "test", () => minutes(300), (back) => readBoth(back, async () => { throw new Error("HTTP 503"); }));
  assert.deepEqual(failed, [{ type: "failed", at: "2026-12-28T05:00:00.000Z", by: "test", why: SERVERS.map((s) => `${new URL(s).host}: HTTP 503`).join("; ") }]);
  const three = await at(events, 480, [...one, ...failed]), s = count([...one, ...failed, ...three])!;
  assert.deepEqual([ids(three), loans(three).map((l) => l.judged)], [["b", "c"], ["read back", "live"]]);
  assert.deepEqual([s.rounds, s.failed_rounds.length, s.gaps, s.longest_pause_minutes], [2, 1, [], 240]);
  assert.match(page(s), /2026-12-28 05:00: rpc\.lightsail\.network: HTTP 503/);
});

test("time that the servers no longer have stays a gap, until one of them has it after all", async () => {
  const events = [...prices(1000), move("borrow", 200, "a"), move("borrow", 300, "lost"), move("borrow", 990, "b")], one = await at(events, 240);
  // The servers only go back to minute 600, and the rule needs two hours of prices.
  const two = await at(events, 1000, one, 600), s = count([...one, ...two])!;
  assert.deepEqual([ids(two), s.gaps.map((g) => [g.from, g.until])], [["b"], [["2026-12-28T04:00:00Z", "2026-12-28T12:00:00Z"]]]);
  assert.match(page(s), /except in the gaps below/);
  assert.match(page(s), /2026-12-28 04:00 to 2026-12-28 12:00 UTC: no round read this time/);
  const three = await at(events, 1000, [...one, ...two]);
  assert.deepEqual([ids(three), gapsIn([...one, ...two, ...three])], [["lost"], []]);
});

test("a server that answers half: the other one fills it in, and alone it isn't believed", async () => {
  const events = [...prices(240), move("borrow", 200, "a"), move("borrow", 238, "b")], half = events.filter((e) => e.ledger < FIRST + 130 * 12 || e.ledger > FIRST + 210 * 12);
  const ask = (first: RpcEvent[], second: RpcEvent[] | null) => round([], "test", () => minutes(240), (back) => readBoth(back, async (b, [s]) => {
    if (s === SERVERS[0]) return server(first, 240)(b);
    if (!second) throw new Error("no answer");
    return server(second, 240)(b);
  }));
  const both = await ask(half, events), alone = await ask(half, null), whole = await ask(events, null);
  assert.deepEqual([ids(both), last(both).type === "round" && (last(both) as { servers: number }).servers], [["a", "b"], 2]);
  assert.deepEqual([alone.length, last(alone).type], [1, "failed"]);
  assert.match((last(alone) as { why: string }).why, /prices are missing/);
  assert.deepEqual([ids(whole), last(whole).type, count(whole)!.one_server_rounds, count(both)!.one_server_rounds], [["a", "b"], "round", 1, 0]);
  // One that stops early doesn't end the other's round either, and a ledger nobody has read whole waits for the next round.
  const early = await round([], "test", () => minutes(240), (back) => readBoth(back, (b, [s]) => server(events, s === SERVERS[0] ? 210 : 240)(b)));
  assert.deepEqual(ids(early), ["a", "b"]);
  const cut = await round([], "test", () => minutes(240), async (back) => ({ ...(await server(events, 240)(back)), last: FIRST + 237 * 12, servers: 2 }));
  assert.deepEqual([ids(cut), (last(cut) as { until_ledger: number }).until_ledger], [["a"], FIRST + 237 * 12]);
});

test("a refused loan is published like any other", async () => {
  const events = [...prices(240, (m): Record<string, bigint> => (m >= 230 ? { USDC: NORMAL.USDC * 2n } : {})), move("borrow", 229, "before"), move("borrow", 238, "bad"), move("borrow", 239, "also", { asset: assets.EURC })];
  const lines = await at(events, 240), s = count(lines)!;
  assert.deepEqual(loans(lines).map((l) => [l.tx, l.answer, l.reason]), [["before", "allowed", "Ok"], ["bad", "refused", "USDC Deviation"], ["also", "refused", "USDC Deviation"]]);
  assert.deepEqual([s.live.judged, s.live.allowed, s.live.refused, s.live.couldnt_judge, s.not_allowed.map((l) => l.tx)], [3, 1, 2, 0, ["bad", "also"]]);
  assert.match(page(s), /2026-12-28 03:58, Fixed v2\.1, USDC: refused \(USDC Deviation\), live\. \[Transaction\]\(https:\/\/stellar\.expert\/explorer\/public\/tx\/bad\)/);
  assert.match(badge(s), /3, 2 refused/);
});

test("an asset without a price can't be judged, and is never called allowed", async () => {
  const missing = await at([...prices(240, () => ({ EURC: null })), move("borrow", 238, "a", { asset: assets.EURC, pool: BLNT })], 240), s = count(missing)!;
  assert.deepEqual([loans(missing)[0].answer, loans(missing)[0].reason.split(" ")[0]], ["can't be judged", "EURC"]);
  assert.deepEqual([s.live.judged, s.live.allowed, s.live.refused, s.live.couldnt_judge, s.not_allowed.length], [1, 0, 0, 1, 1]);
  // One the pool took in after we wrote down its list.
  const added = await at([...prices(240), move("borrow", 238, "a", { asset: assets.AQUA })], 240);
  assert.deepEqual(loans(added).map((l) => [l.asset, l.answer, l.reason]), [["AQUA", "can't be judged", "AQUA no_feed"]]);
  assert(!POOLS[FIXED].reserves.includes("AQUA"));
});

test("the second look finds a changed line, an invented loan and one that is left out", async () => {
  const events = [...prices(240), move("borrow", 200, "a"), move("borrow", 230, "b"), move("borrow", 238, "c")], mine = loans(await at(events, 240)), seen = newLoans(sorted(events), START + 7200), end = FIRST + 240 * 12;
  assert.deepEqual(differences(mine, seen, end, []), []);
  assert.deepEqual(differences([mine[0], { ...mine[1], answer: "refused" }, mine[2]], seen, end, []), ["b: the log says answer refused, mainnet gives allowed"]);
  assert.deepEqual(differences([...mine, { ...mine[0], id: "x", tx: "x" }], seen, end, []), ["x: mainnet doesn't show this loan"]);
  assert.deepEqual(differences([mine[0], mine[2]], seen, end, []), ["b: a loan at Fixed v2.1 that the log leaves out"]);
  assert.deepEqual(differences([mine[0], mine[2]], seen, end, [{ from: "", until: "", from_ledger: mine[1].ledger, until_ledger: mine[1].ledger }]), []);
});

test("a half-written last line is left out, a damaged or false one stops the count, and an empty log is no zero", async () => {
  const lines = await at([...prices(240), move("borrow", 238, "a")], 240), text = lines.map((l) => JSON.stringify(l) + "\n").join("");
  assert.deepEqual(parse([{ name: "f", text: text + '{"type":"lo' }]), lines);
  assert.throws(() => parse([{ name: "f", text: '{"type":"lo\n' }]), /f line 1 is damaged/);
  assert.throws(() => parse([{ name: "f", text: '{"type":"note"}\n' }]), /f line 1 is wrong/);
  assert.throws(() => parse([{ name: "f", text: text.replace('"judged":"live"', '"judged":"read back"') }]), /f line 1 is wrong/);
  assert.equal(count([]), null);
});
