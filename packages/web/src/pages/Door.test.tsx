import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, test, vi } from "vitest";
import doorJson from "../generated/door.json";
import visitorsJson from "../generated/visitors.json";
import worstJson from "../generated/worst.json";
import { answerOf, asDoor, asLog, asPair, sum, verdict, worstStory } from "../lib/door";
import type { Run } from "../lib/rob";
import { February, LogTable, OpenPools, Scene } from "./Door";

// Made up, in the shape scripts/door.ts and scripts/attack-log.ts write. The real files are deployments/testnet-door.json and summary.json on the branch attack-log.
const id = (c: string) => `C${c.repeat(55)}`;
const C = { collateral: id("X"), token_usdc: id("U"), feed_a: id("A"), feed_b: id("B"), open_pool: id("E"), door_pool: id("F"), door: id("D") };
const step = (h: string, on: string | null, answer: string, usd: number, loan?: number) => ({
  pool: on === null ? "both" : on === C.open_pool ? "open" : "door", answer, usd, loan, tx: { hash: h.repeat(64), ledger: 1, closed_at: "2026-12-28T00:00:00.000Z", ok: !answer.startsWith("contract"), on },
});
const usd = [14, 1000.2, 9857.14];
const record = {
  contracts: Object.fromEntries(Object.entries(C).map(([k, v]) => [k, { id: v }])),
  loans: usd.map((u, i) => ({ symbol: i === 2 ? "sXLM" : "sUSDC", amount: String(Math.round(u * 1e7)), usd: u })), collateral: "1530032374", small_loan: "100000000",
  prices: { normal: 1.057, bad: 106.74 }, policy: { records: 19, max_dev_bps: 750 },
  story: { finished_at: "2026-12-28T00:10:00.000Z", steps: [
    step("0", C.door, "Done", 10), step("1", null, "Done", 0),
    ...usd.map((u, i) => step("234"[i], C.open_pool, "Done", u, i)), ...usd.map((_, i) => step("567"[i], C.door_pool, "contract #1224", 0, i)), ...usd.map((_, i) => step("89a"[i], C.door, "Refused: Abnormal", 0, i)),
    step("b", C.door, "Done", 9857.14),
  ] },
};
const without = (loan: number, on: string) => ({ ...record, story: { ...record.story, steps: record.story.steps.filter((s) => !(s.loan === loan && s.tx.on === on)) } });
const february = (x: unknown) => { const d = asDoor(x)!; return renderToStaticMarkup(<February d={d} run={d.run!} />); };

const words = (h: string, ...w: string[]) => w.map((x) => h.split(`<strong>${x}</strong>`).length - 1);

const n = (attempts: number, paid = 0, other = 0, usd = paid * 1000) => ({ attempts, paid, refused: attempts - paid - other, other, usd, last_tx: "c".repeat(64) });
const log = {
  made_at: "2026-12-28T06:00:00Z", started_at: "2026-12-27T20:00:00Z", last_round_at: "2026-12-28T05:55:00Z", door: C.door, open_pool: C.open_pool, door_pool: C.door_pool,
  rounds: 100, disturbed: 4, unfinished: 1, not_landed: 7,
  ways: [{ way: "one_loan", label: "one loan of 1,000 sUSDC", open: n(100, 98, 2), straight: n(100), through_door: n(99) }, { way: "by_allowance", label: "the loan again", open: n(100, 100), straight: n(100), through_door: null }],
  honest: { asked: 200, paid: 200, refused: 0, last_tx: "d".repeat(64) }, earlier: [],
};
const shown = (x: unknown, offline = false, now = "2026-12-28T06:10:00Z") => renderToStaticMarkup(<LogTable s={asLog(x)!} offline={offline} now={Date.parse(now)} />);
afterEach(() => { vi.doUnmock("../generated/door.json"); vi.doUnmock("../generated/attacklog.json"); vi.doUnmock("../generated/switch.json"); vi.doUnmock("../generated/visitors.json"); vi.doUnmock("../generated/worst.json"); vi.resetModules(); });

test("a refusal counts only if the wrong price was the reason, and money counts as lent whatever the answer was", () => {
  expect(answerOf({ ok: true, code: null, value: ["Done"] })).toBe("Done");
  expect([1, 2, 3, 4, 5, 6].map((why) => answerOf({ ok: true, code: null, value: ["Refused", C.collateral, why] }))).toEqual(["NoRule", "Abnormal", "CannotJudge", "NoSecondSource", "PoolPriceDiffers", "EngineFailed"].map((w) => `Refused: ${w}`));
  expect([answerOf({ ok: false, code: 1224 }), answerOf({ ok: false, code: null })]).toEqual(["contract #1224", "failed"]);
  expect(["Refused: Abnormal", "contract #1224"].map((a) => verdict(a, 0))).toEqual(["refused", "refused"]);
  expect(["Refused: CannotJudge", "Refused: NoSecondSource", "Refused: EngineFailed", "contract #1205", "contract #2", "failed", "Done"].map((a) => verdict(a, 0))).toEqual(Array(7).fill("unclear"));
  expect(["Done", "Refused: Abnormal", "contract #1224"].map((a) => verdict(a, 1))).toEqual(Array(3).fill("lent"));
});

test("shows what each pool did with February's loans, with every transaction", () => {
  const h = february(record);
  expect(h).toContain("<p>Without Firebreak</p><h3>Lent $10,871</h3><p>3 of 3 loans went through</p>");
  expect(h).toContain("<p>With Firebreak</p><h3>Lent nothing</h3><p>0 of 3 loans went through</p>");
  expect(words(h, "Lent", "Refused")).toEqual([3, 3]);
  for (const c of "123456789a") expect(h).toContain(`/testnet/tx/${c.repeat(64)}`);
});

test("says so when the door paid one of February's loans", () => {
  const paid = structuredClone(record), s = paid.story.steps.find((x) => x.tx.on === C.door && x.loan === 1)!;
  s.usd = 1000.2;
  const h = february(paid);
  expect(h).toContain("<p>With Firebreak</p><h3>Lent $1,000</h3><p>1 of 3 loans went through</p>");
  expect(words(h, "Lent", "Refused")).toEqual([4, 2]);
  expect(h).not.toContain("answer-box held");
});

test("a record that visitors can't use gives nothing, and one with a gap in its story gives no story", () => {
  const bad: unknown[] = [undefined, null, {}, { ...record, contracts: { ...record.contracts, door: undefined } }, { ...record, contracts: { ...record.contracts, feed_a: { id: "GAAA" } } },
    { ...record, loans: record.loans.slice(1, 2) }, { ...record, collateral: 1530032374 }, { ...record, small_loan: "0" }, { ...record, prices: { normal: 1.057 } }, { ...record, policy: undefined }];
  for (const x of bad) expect(asDoor(x)).toBeNull();
  expect(asDoor(record)!.run!.loss!.usd).toBe(9857.14);
  const gaps: unknown[] = [{ ...record, story: undefined }, { ...record, story: { ...record.story, finished_at: undefined } }, without(1, C.open_pool), without(2, C.door), without(0, C.door_pool),
    { ...record, story: { ...record.story, steps: record.story.steps.filter((s) => s.tx.on !== null) } }];
  for (const x of gaps) expect([asDoor(x)!.contracts.door.id, asDoor(x)!.run]).toEqual([C.door, undefined]);
});

test("the attack log adds up what it was given", () => {
  const h = shown(log);
  expect(sum([n(3, 1, 1), null, n(2)])).toEqual({ attempts: 5, paid: 1, refused: 3, other: 1, usd: 1000 });
  expect(h).toContain("We attacked the pool with Firebreak 299 times, in 2 different ways, with no bot running. It paid out nothing.");
  expect(h).toContain('<tr><th scope="row">One loan</th><td><strong class="bad">98 of 100</strong><small> 2 unclear</small></td><td><strong class="good">0 of 199</strong></td></tr>');
  expect(h).toContain('The pool paid out</th><td class="bad">$198,000</td><td class="good">$0</td>');
  expect(h).toContain('<strong class="good">200 of 200</strong> lent</td>');
  expect(h).toContain("not possible");
  expect(h).toContain("100 rounds since 27 Dec 2026, 20:00 UTC, the last one on 28 Dec 2026, 05:55 UTC. In 4 of them something got in the way, and they still count. 1 more never finished, and 7 attacks never reached the network in time.");
});

test("the attack log shows a loss, a refused honest loan and an old count as clearly", () => {
  const lost = shown({ ...log, ways: [{ ...log.ways[0], through_door: n(99, 2) }, log.ways[1]], honest: { ...log.honest, paid: 196, refused: 3 } });
  expect(lost).toContain("It paid out $2,000, in 2 attacks.");
  expect(lost).not.toContain("nothing");
  expect(lost).toContain('<strong class="bad">2 of 199</strong>');
  expect(lost).toContain('The pool paid out</th><td class="bad">$198,000</td><td class="bad">$2,000</td>');
  expect(lost).toContain('<strong class="bad">196 of 200</strong> lent<small> 3 refused</small><small> 1 without an answer from the network</small></td>');
  expect(shown(log)).not.toContain("behind");
  expect(shown(log, false, "2026-12-28T09:00:00Z")).toContain("more than an hour ago, so it is behind");
  expect(shown(log, true)).toContain("The newest count can&#x27;t be read right now. This one was made on 28 Dec 2026, 06:00 UTC");
});

test("the count for an earlier door stays on the page", () => {
  const lost = { ...log, ways: [{ ...log.ways[0], through_door: n(99, 3) }] };
  const h = shown({ ...log, earlier: [lost, {}] });
  expect(h.split("earlier version of the lock").length - 1).toBe(1);
  expect(h).toContain("an earlier version of the lock 199 times, until 28 Dec 2026, 05:55 UTC. It paid out $3,000, in 3 attacks.");
});

test("a log without attacks, or one that doesn't add up, is not shown", () => {
  const w = log.ways[0], none = { ...w, open: n(0), straight: n(0), through_door: n(0) };
  const bad: unknown[] = [undefined, null, {}, [], { ...log, ways: [] }, { ...log, ways: [none] }, { ...log, started_at: null }, { ...log, honest: undefined }, { ...log, rounds: "100" }, { ...log, door: "x" },
    { ...log, ways: [{ ...w, open: { ...w.open, paid: 97 } }] }, { ...log, ways: [{ ...w, straight: null }] }];
  for (const x of bad) expect(asLog(x)).toBeNull();
});

test("without data the page explains the door and shows no result", async () => {
  vi.doMock("../generated/door.json", () => ({ default: null }));
  vi.doMock("../generated/attacklog.json", () => ({ default: null }));
  vi.doMock("../generated/switch.json", () => ({ default: null }));
  vi.doMock("../generated/visitors.json", () => ({ default: null }));
  vi.doMock("../generated/worst.json", () => ({ default: null }));
  vi.resetModules();
  const { Door } = await import("./Door"), h = renderToStaticMarkup(<Door arg="" />);
  expect(h).toContain("No outside firm has audited it, and no real pool uses it.");
  expect(h).toContain("What it can&#x27;t do");
  for (const x of ["<button", "$", "February", "attack log", "/tx/"]) expect(h).not.toContain(x);
});

const PAIR = { collateral: id("X"), token_xlm: id("U"), feed_a: id("A"), feed_b: id("B"), present_pool: id("E"), present_lock: id("F"), new_pool: id("G"), new_lock: id("H") };
const pair = { asset: { code: "sUSTRY", issuer: `G${"A".repeat(55)}` }, loans: [{ symbol: "XLM", amount: "6124927831", usd: 98.57 }], collateral: "15300324", small_loan: "50000000", prices: record.prices, contracts: Object.fromEntries(Object.entries(PAIR).map(([k, v]) => [k, { id: v, wasm_sha256: k }])) };
const worst = (steps: object[]) => ({ contracts: pair.contracts, story: { finished_at: "2026-12-28T00:10:00.000Z", steps } });
const attack = [{ ...step("1", PAIR.present_lock, "Done", 9857.14), pool: "present", attack: true, step: "THE ATTACK" }, { ...step("2", PAIR.new_lock, "contract #8", 0), pool: "new", attack: true, step: "THE ATTACK" }, { ...step("3", PAIR.new_lock, "Done", 9857.14), pool: "new", step: "A LOSS: every source false" }];

test("the visitor's result says what happened at both locks, and nothing more", () => {
  const d = asPair(pair)!, at = (run: Run | null) => renderToStaticMarkup(<Scene d={d} run={run} />).replace(/<!-- -->/g, "");
  const said = (run: Run | null) => at(run).match(/role="status">(.*?)<\/p>/)![1];
  const h = (c: string) => c.repeat(64), lent = { hash: h("e"), verdict: "lent" as const, got: 612.4927831 }, refused = { hash: h("f"), verdict: "refused" as const, got: 0 };
  expect(at(null)).not.toContain("/tx/");
  expect(at(null)).toContain("you leave 1.53 sUSTRY, a test token worth $1.62. At the false price it counts as $163.32, enough for 612.49 XLM, worth $98.57.");
  const won: Run = { stage: "over", jump: [h("1"), h("2")], before: { present: 49_000, new: 49_000 }, loans: { present: lent, new: refused }, after: { present: 48_387.51, new: 49_000 }, back: [h("3"), h("4")], honest: { present: { ...lent, hash: h("5"), got: 5 }, new: { ...lent, hash: h("6"), got: 5 } } };
  expect(said(won)).toBe("The old lock let 612.49 XLM go. At the new lock the same loan failed. Both paid the honest 5 XLM.");
  expect(at(won)).toContain('<strong class="bad">$106.74</strong> instead of $1.057');
  expect(at(won)).toContain("49,000 XLM<br/>48,387.51 XLM</td><td>49,000 XLM<br/>49,000 XLM</td>");
  // Whoever opens the refused loan finds a failed transaction. The page says it, and only there.
  expect(at(won).split("failed on the ledger").length).toBe(2);
  expect(at(won).indexOf("failed on the ledger")).toBeGreaterThan(at(won).indexOf(`/testnet/tx/${h("f")}`));
  for (const c of "ef123456") expect(at(won)).toContain(`/testnet/tx/${h(c)}`);
  expect(said({ ...won, loans: { present: lent, new: lent } })).toContain("The new lock did not help here");
  const stuck: Run = { ...won, honest: undefined, loans: { new: { hash: null, verdict: "unclear", got: 0 } }, trouble: "Somebody was faster." };
  expect(said(stuck)).toBe("Somebody was faster. Nothing is broken. You can try again.");
  expect(at(stuck)).toContain("Unclear");
  expect(at(stuck)).not.toContain("failed on the ledger");
});

test("the new lock's error 8 is a refusal, its ceiling is not", () => {
  expect([verdict("contract #8", 0), verdict("contract #2", 0), verdict("contract #8", 1)]).toEqual(["refused", "unclear", "lent"]);
});

test("a pair that visitors can't use gives no button, and a rehearsal or a story with a gap gives no numbers", () => {
  expect(asPair(pair)!.contracts.new_lock.id).toBe(PAIR.new_lock);
  for (const x of [undefined, null, {}, record, { ...pair, contracts: { ...pair.contracts, new_lock: { id: "" } } }, { ...pair, small_loan: 10 }, { ...pair, loans: [] }, { ...pair, asset: undefined }]) expect(asPair(x)).toBeNull();
  const story = worstStory(worst(attack))!;
  expect([story.sudden.present, story.sudden.new, story.held].map((s) => s.answer)).toEqual(["Done", "contract #8", "Done"]);
  // The new lock paid at the sudden lie: then the page must not say that it didn't.
  expect(worstStory(worst([attack[0], { ...attack[1], answer: "Done" }, attack[2]]))).toBeNull();
  const same = { ...pair.contracts.new_lock, wasm_sha256: pair.contracts.present_lock.wasm_sha256 }, full = worst(attack);
  for (const x of [null, worst([]), worst(attack.slice(0, 2)), worst(attack.slice(1)), { ...full, contracts: { ...full.contracts, new_lock: same } }, { ...full, story: { ...full.story, finished_at: undefined } }]) expect(worstStory(x)).toBeNull();
});

// Before the pools with the new lock are in the repository there is nothing to hold these against. A rehearsal, with the same lock at both pools, must never be online.
const realPair = asPair(visitorsJson), realStory = worstStory(worstJson);
test.skipIf(!visitorsJson)("the visitors' pair is a real one: two locks with different code", () => {
  expect(realPair!.contracts.present_lock.wasm_sha256).toBe(doorJson.contracts.door.wasm_sha256);
  expect(realPair!.contracts.new_lock.wasm_sha256).toMatch(/^[0-9a-f]{64}$/);
  expect(realPair!.contracts.new_lock.wasm_sha256).not.toBe(realPair!.contracts.present_lock.wasm_sha256);
});
test.skipIf(!worstJson)("the recorded story: a sudden lie of both sources is paid by the old lock and fails at the new one, a lie for the whole 95 minutes is paid", () => {
  expect([realStory!.sudden.present, realStory!.sudden.new, realStory!.held].map((s) => s.tx.ok)).toEqual([true, false, true]);
});

// If the final record ends another way, this says so before a visitor does.
const real = asDoor(doorJson);
test.skipIf(!real?.run)("the recorded run: three loans lent without the door, none with it, and the loss is on the page", () => {
  const h = renderToStaticMarkup(<February d={real!} run={real!.run!} />);
  expect(h).toContain("<p>Without Firebreak</p><h3>Lent $10,871</h3>");
  expect(h).toContain("<p>With Firebreak</p><h3>Lent nothing</h3>");
  expect(words(h, "Lent", "Refused")).toEqual([3, 3]);
  expect(h).toContain("All 3 were refused");
  expect(real!.run!.loss!.usd).toBeGreaterThan(9000);
});

test("a pool that is already open: shows the same loan paid and refused, with what stays open beside it, and nothing if one of the two is missing", () => {
  const steps = [step("1", C.open_pool, "Done", 14, 0), step("2", C.open_pool, "Done", 1000.2, 1), step("3", C.open_pool, "contract #1206", 0, 1), step("4", C.door, "Refused: Abnormal", 0, 1)];
  const show = (s: typeof steps) => renderToStaticMarkup(<OpenPools story={{ finished_at: "2026-12-28T00:10:00.000Z", steps: s }} />);
  expect(show(steps)).toMatch(/got \$1,000(\.20)? before the lock was in .*tx\/2{64}.* nothing after .*tx\/4{64}/);
  expect(show(steps)).toContain("People already in debt can still take collateral out at a false price.");
  expect([show(steps.slice(2)), show(steps.slice(0, 3)), renderToStaticMarkup(<OpenPools story={null} />)]).toEqual(["", "", ""]);
});
