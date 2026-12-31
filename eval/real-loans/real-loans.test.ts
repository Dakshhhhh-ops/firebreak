// Offline, needs nothing installed:  node --test eval/real-loans/real-loans.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { count, paidBack } from "./callers.ts";
import { asks, type Ask, ceiling, compute, type Count, judge, known, loadFeed, type Request, SYMBOLS, together, tooFast } from "./recompute.ts";

const text = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
/** The recorders' logs. A last line without its newline is half written. */
const log = (f: string) => { const t = text(f); return t.slice(0, t.lastIndexOf("\n")).split("\n").map((l) => JSON.parse(l)).filter((l) => l.type === "round"); };
const feeds = { dex: loadFeed("dex"), exchanges: loadFeed("exchanges") };
const requests: Request[] = text("requests.jsonl").trim().split("\n").map((l) => JSON.parse(l));

test("the saved results are what the saved records give", () => {
  const { results, verdicts } = compute();
  assert.deepEqual(JSON.parse(JSON.stringify(results)), JSON.parse(text("results.json")));
  assert.equal(verdicts, text("verdicts.csv"));
});

test("the README shows what recompute.ts gives", () => {
  const { results: r } = compute(), page = text("README.md"), n = (x: number) => Math.round(x).toLocaleString("en-US"), one = (x: number) => (Math.round(x * 10) / 10).toFixed(1);
  const { net, door, gross } = r.hourly_limit, five = net.refused["5%"], atDoor = door.refused["5%"], pools = ["Fixed v2.1", "BLNT Fixed", "YieldBlent"], leaving = five.list!.filter((x) => x.pool === "YieldBlent" && !x.loan);
  const [all, kept] = [gross, net].map((x) => x.refused["5%"].loans_on_pools_above_100000_usd), big = r.largest_request, flash = r.flash_loans, feb = r.february, [two, most, ten] = ["2%", "5%", "10%"].map((k) => feb.limits[k].most_that_could_leave_in_one_hour);
  for (const s of [
    `**${r.headline}.**`, `all ${r.by_kind.borrow.loans} loans and ${r.by_kind.flash_loan.loans} flash loans`, `All ${r.total["can't be judged"]} have one reason`,
    ...Object.entries(r.by_pool_and_asset).map(([k, v]) => `| ${k.split(", ")[1]} | ${v.loans} | ${v.allowed} | ${v.refused} | ${v["can't be judged"]} |`),
    `distance from a median was ${Math.max(...Object.values(r.largest_distance_from_median_pct))}%`, `about ${n(Math.round(r.every_round.rounds.dex / 1000) * 1000)} per feed`, `tripped in ${r.every_round.not_fine.length} rounds`,
    `${flash.fully_repaid_in_the_same_transaction} of the ${flash.total} flash loans`, `The other ${flash.total - flash.fully_repaid_in_the_same_transaction} left ${n(flash.tokens_left_as_debt)} XLM`,
    `${net.requests} real requests`, `Refused, of ${net.requests} | ${pools.map((p) => `${p}, of ${five.by_pool[p].of}`).join(" | ")} |`,
    ...Object.keys(net.refused).map((k) => [door, net].map((x, i) => `| ${i ? "" : `${k} `}| ${i ? "any 60 minutes" : "as the lock does it"} | ${x.refused[k].requests} | ${pools.map((p) => x.refused[k].by_pool[p].refused).join(" | ")} |`).join("\n")),
    `had ${n(JSON.parse(text("supply-at-start.json"))["YieldBlent USDGLO"] / 1e7)} tokens in it then, so ${atDoor.list!.filter((x) => x.asset === "USDGLO").length} withdrawals of it are refused at 5%`, `paying back in ${atDoor.collateral_while_paying_back_debt} of the lock's ${atDoor.requests}`,
    `already owed ${one(big.already_owed_tokens / 1e6)} million USDC [borrowed ${big.tokens / 1e6} million more](https://stellar.expert/explorer/public/tx/${big.tx}), ${one(big.pct_of_supply)}% of the USDC in ${big.pool}`, `needed ${big.hours_needed_at_5_pct} separate hours, and at the lock ${big.slices_at_the_door_at_5_pct} slices two hours apart`,
    `no hour on this pool was above ${Math.max(...["XLM", "USDC", "EURC"].map((a) => five.largest_hour_that_passed_pct![`Fixed v2.1 ${a}`]))}%`,
    `${all.pass} of ${all.of} loans pass at 5% (${one(all.pct)}%)`, `it is ${kept.pass} of ${kept.of} (${one(kept.pct)}%), at the lock ${atDoor.loans_on_pools_above_100000_usd.pass} (${one(atDoor.loans_on_pools_above_100000_usd.pct)}%)`,
    `a pool of $${n(r.pool_size_usd.YieldBlent)}, ${leaving.length} of the ${five.by_pool.YieldBlent.refused} refusals are people withdrawing collateral, ${leaving.filter((x) => x.paying_back).length} of them while paying back debt`,
    `borrowed $${n(feb.borrowed_usd)} from YieldBlox in three loans`, ...feb.loans.map((l) => `${n(l.tokens)} ${l.asset} (${l.pct_of_supply}%`), `The feed was wrong for ${feb.wrong_price_minutes} minutes`,
    `${n(most.USDC)} USDC and ${n(most.XLM)} XLM an hour. That is $${n(most.usd)}, or ${n((most.usd / feb.borrowed_usd) * 100)}% of what the three loans came to ($${n(two.usd)} at 2%, $${n(ten.usd)} at 10%)`,
    `For ${r.judged_on_the_borrowed_asset_alone} loans the borrowed asset was the only one`, `Fixed v2.1 holds $${n(r.pool_size_usd["Fixed v2.1"])}, BLNT Fixed $${n(r.pool_size_usd["BLNT Fixed"])} and YieldBlent $${n(r.pool_size_usd.YieldBlent)}`,
    `gives ${r.other_choices["also judging what the borrower already owed"]["can't be judged"]} loans that can't be judged`, `5% refuses ${gross.refused["5%"].requests} of ${n(gross.requests)} requests`,
  ]) assert(page.includes(s), `README.md should say: ${s}`);
  // Each of the door's changes alone: the fixed limit makes the whole difference, the other two make none.
  assert("refused_with_one_change_alone" in door);
  const alone = door.refused_with_one_change_alone, refused = (x: typeof net) => Object.fromEntries(Object.entries(x.refused).map(([k, v]) => [k, v.requests]));
  assert.deepEqual([alone["a fixed number of tokens"], alone["clock hours"], alone["collateral may leave in step with the debt"]], [refused(door), refused(net), refused(net)]);
});

test("our prices and our judge give every verdict the Rust recorder stored for Fixed v2.1", () => {
  let compared = 0, withSecond = 0;
  // The recorder started its log without older prices, so its first 20 rounds knew less than we do.
  const covered = log("../live-shadow-fixed-v2.1.jsonl").slice(20).filter((l) => l.ledger <= feeds.exchanges.at(-1)!.ledger);
  for (const l of covered) for (const [asset, r] of Object.entries<{ verdict: Record<string, unknown> }>(l.reserves)) {
    // It judged each round as it was written. We ask one ledger later, because we never count a price from the loan's own ledger.
    const v = judge(feeds, "Fixed v2.1", asset, l.ledger + 1, l.closed_at).verdict!, w = r.verdict;
    assert.deepEqual([v.tripped, v.reason, String(v.current), String(v.median), v.dev_bps, v.history, v.refs_used, v.refs_used ? v.ref_dev_bps : null], [w.tripped, w.reason, w.current, w.median, w.dev_bps, w.history, w.refs_used, w.ref_dev_bps], `${l.ts} ${asset}`);
    compared++;
    withSecond += v.refs_used;
  }
  console.log(`${compared} stored verdicts match, ${withSecond} of them with a second price`);
  assert(compared > 6000 && withSecond > 2000);
});

test("the other feed has the recorder's prices, and each asset is fine or not fine exactly where the Rust code said so", () => {
  let prices = 0, judged = 0, notFine = 0;
  const byLedger = new Map(feeds.dex.map((r) => [r.ts, r]));
  for (const l of log("../live-shadow.jsonl")) {
    const row = byLedger.get(l.ts);
    if (!row) continue;
    for (const [id, symbol] of Object.entries(SYMBOLS)) if (symbol !== "USDC") {
      assert.equal(l.prices[id] ?? null, row.prices[symbol]?.toString() ?? null, `${l.ts} ${symbol}`);
      prices++;
      if (!l.verdict) continue;
      assert.equal(judge(feeds, "YieldBlent", symbol, l.ledger + 1, l.closed_at).answer !== "allowed", id in l.verdict.not_ok, `${l.ts} ${symbol}`);
      judged++;
      if (id in l.verdict.not_ok) notFine++;
    }
  }
  console.log(`${prices} prices and ${judged} stored answers match, ${notFine} of them not fine`);
  assert(prices > 15_000 && judged > 6000);
});

test("no loan is judged with a price from its own ledger or a later one", () => {
  for (const r of requests.filter((r) => r.loans.length)) for (const feed of Object.values(feeds)) {
    const n = known(feed, r.ledger);
    assert(feed[n - 1].ledger < r.ledger && (n === feed.length || feed[n].ledger >= r.ledger));
    assert(feed[n - 1].ts <= r.at);
  }
  // Every later price replaced by nonsense: the answers stay.
  const r = requests.find((r) => r.loans.length && r.pool === "Fixed v2.1" && r.held.includes("XLM"))!;
  const spoiled = { dex: feeds.dex, exchanges: feeds.exchanges.map((x) => (x.ledger >= r.ledger ? { ...x, prices: { XLM: 1n, USDC: 1n, EURC: 1n } } : x)) };
  for (const a of ["XLM", "USDC", "EURC"]) assert.deepEqual(judge(spoiled, r.pool, a, r.ledger, r.at), judge(feeds, r.pool, a, r.ledger, r.at));
});

test("a wrong price is refused, and a missing one is never called fine", () => {
  const r = requests.find((r) => r.loans.length)!, n = known(feeds.exchanges, r.ledger) - 1;
  const change = (name: "dex" | "exchanges", at: number, asset: string, price: bigint | null) => ({ ...feeds, [name]: feeds[name].map((x, i) => { if (i !== at) return x; const p = { ...x.prices }; if (price === null) delete p[asset]; else p[asset] = price; return { ...x, prices: p }; }) });
  const ask = (f: typeof feeds, pool: string, asset: string, at = r.at) => { const j = judge(f, pool, asset, r.ledger, at); return [j.answer, j.reason]; };
  const doubled = (asset: string) => change("exchanges", n, asset, feeds.exchanges[n].prices[asset] * 2n), d = known(feeds.dex, r.ledger) - 1;
  assert.deepEqual(ask(feeds, "Fixed v2.1", "XLM"), ["allowed", "Ok"]);
  assert.deepEqual(ask(doubled("USDC"), "Fixed v2.1", "USDC"), ["refused", "Deviation"]);
  assert.deepEqual(ask(doubled("XLM"), "Fixed v2.1", "XLM"), ["refused", "Deviation"]);
  assert.deepEqual(ask(change("dex", d, "XLM", feeds.dex[d].prices.XLM * 2n), "Fixed v2.1", "XLM"), ["refused", "RefDivergence"]);
  assert.deepEqual(ask(change("dex", d, "XLM", null), "Fixed v2.1", "XLM"), ["can't be judged", "second_source_missing"]);
  assert.deepEqual(ask(feeds, "Fixed v2.1", "EURC", r.at + 3600), ["can't be judged", "Stale"]);
  assert.deepEqual(ask(feeds, "YieldBlent", "USDC"), ["can't be judged", "no_feed"]);
  const j = (answer: "allowed" | "refused" | "can't be judged") => ({ asset: "", answer, reason: "Ok" as const, verdict: null });
  assert.equal(together([j("allowed"), j("can't be judged"), j("refused")]), "refused");
  assert.equal(together([j("allowed"), j("can't be judged")]), "can't be judged");
});

test("the hourly limit counts per pool and asset, forgets after an hour, and a refusal uses up nothing", () => {
  const ask = (at: number, amount: number, asset = "USDC", pool = "A"): Ask => ({ at, ledger: 0, loan: true, repaying: false, pool, tx: String(at), parts: [{ asset, amount, supply: 1000 }] });
  const no = (...list: Ask[]) => ceiling(list, 0.05).refused.map((x) => x.ask.at);
  assert.deepEqual(no(ask(0, 50)), []); // exactly at the limit
  assert.deepEqual(no(ask(0, 51)), [0]);
  assert.deepEqual(no(ask(0, 30), ask(10, 30), ask(20, 20)), [10]);
  assert.deepEqual(no(ask(0, 50), ask(3599, 1), ask(3600, 50)), [3599]);
  assert.deepEqual(no(ask(0, 50), ask(1, 50, "XLM"), ask(2, 50, "USDC", "B")), []);
  // Two assets in one transaction: one over the limit refuses both.
  const both: Ask = { ...ask(1, 60), parts: [{ asset: "XLM", amount: 40, supply: 1000 }, { asset: "USDC", amount: 60, supply: 1000 }] };
  assert.deepEqual(no(both, ask(2, 50, "XLM")), [1]);
  // The largest hour is 30 and 20: the refused 30 in between isn't in it.
  assert.equal(ceiling([ask(0, 30), ask(10, 30), ask(20, 20)], 0.05).peak["A USDC"].share, 0.05);
  // The door: what left at 0:00 still counts at 1:59:59, not at 2:00. Its limit is a share of the start, whatever is in the pool now.
  const door = (start: number, ...list: Ask[]) => ceiling(list, 0.05, { clock: true, start: { "A USDC": start } }).refused.map((x) => x.ask.at);
  assert.deepEqual(door(1000, ask(0, 50), ask(7199, 1), ask(7200, 50)), [7199]);
  assert.deepEqual(door(1000, ask(3599, 50), ask(7199, 1), ask(7200, 50)), [7199]);
  assert.deepEqual([door(2000, ask(0, 100)), door(500, ask(0, 26))], [[], [0]]);
});

test("the door lets collateral leave in step with the debt", () => {
  /** What counts of the collateral, for debt and collateral shares before and after. A share is worth one token here. */
  const counts = (debts: Request["debts"], before: number, after: number) => tooFast({ ...requests[0], debts }, { ...requests[0].parts[0], taken: before - after, collateral: [String(before), String(after), String(before - after)] });
  assert.equal(counts({ XLM: ["100", "70"] }, 100, 60), 10); // pays back 30%, takes out 40%
  assert.equal(counts({ XLM: ["100", "70"] }, 100, 70), 0);
  assert.equal(counts({ XLM: ["100", "100"] }, 100, 60), 40); // pays back nothing
  assert.deepEqual([counts({ XLM: ["100", "150"] }, 100, 60), counts({ XLM: ["100", "70"], USDC: ["0", "5"] }, 100, 60)], [40, 40]); // borrows more, or something new
  assert.equal(counts({ XLM: ["100", "50"], USDC: ["100", "80"] }, 100, 60), 20); // the debt paid back least decides
  assert.equal(counts({ XLM: ["3", "1"] }, 3e12, 1e12), 2); // a third at 12 decimals, rounded up: rather too much than too little
  // Real ones. 302cbbc5 paid back 6% of its debt and took out 0.3% of its collateral. 493c959b paid back its whole USDC debt, but still owed as much USDT0 as before.
  const real = (tx: string) => { const r = requests.find((r) => r.tx.startsWith(tx))!; return [tooFast(r, r.parts[0]), r.parts[0].taken]; };
  assert.deepEqual([real("302cbbc5"), real("493c959b")], [[0, 695_994], [95_696_910, 95_696_910]]);
  // That account is behind all refusals of somebody who was paying back.
  const { results } = compute(), refused = new Set(results.hourly_limit.door.refused["5%"].list!.filter((x) => x.paying_back).map((x) => x.tx));
  assert.deepEqual([...new Set(requests.filter((r) => refused.has(r.tx)).map((r) => `${Object.keys(r.debts!)} ${r.debts!.USDT0}`))], ["USDC,USDT0 326718766,326718766"]);
  // February: nobody took collateral out, so nothing changes there.
  assert(JSON.parse(text("../../fixtures/yieldblox-2026-02/requests.json")).every((x: { kind: string }) => x.kind !== "withdraw_collateral"));
  assert(Object.values(results.february.limits).every((x) => x.the_door_refuses_the_same && x.refused.length === 2));
});

test("what counts against the limit", () => {
  const r = (lent: number, repaid: number, taken: number, owed_before: boolean, owed_after: boolean): Request => ({ tx: "", ledger: 0, at: 0, pool: "", owed_before, owed_after, repaying: repaid > 0, loans: [], held: [], owed: [], parts: [{ asset: "XLM", lent, repaid, taken, supply: 1 }] });
  const amount = (x: Request, count: Count = "net") => asks([x], count)[0]?.parts[0].amount ?? 0;
  assert.equal(amount(r(100, 101, 0, false, false)), 0); // a flash loan that came back
  assert.equal(amount(r(100, 101, 0, false, false), "gross"), 100);
  assert.deepEqual([amount(r(100, 30, 0, false, true)), amount(r(100, 30, 0, false, true), "door")], [70, 70]);
  assert.equal(amount(r(0, 0, 40, true, true)), 40);
  assert.equal(amount(r(0, 9, 40, true, false)), 0); // paid everything back first
  assert.equal(amount(r(0, 0, 40, false, false), "gross"), 0); // never owed anything
});

test("who borrowed, and through what: every loan is counted once, and the README says what callers.csv gives", () => {
  const csv = (f: string) => text(f).trim().split("\n").slice(1).map((l) => l.split(",")), key = (r: string[]) => r.join();
  assert.deepEqual(csv("callers.csv").map((r) => key([r[0], r[1], r[2]])).sort(), csv("verdicts.csv").map((r) => key([r[0], r[3], r[4]])).sort());
  const open = ["Fixed v2.1", "BLNT Fixed"], all = count(open), back = paidBack(open), page = text("README.md");
  assert.equal(all.loans, back.at_once + back.stayed_open);
  assert.equal(all.straight.loans + all.through.loans, all.loans);
  assert.equal(count(open, "flash_loan").straight.loans, 0);
  for (const s of [
    `${all.loans} loans to ${all.borrowers} accounts`, `${back.at_once} of the ${all.loans} were paid back inside the same transaction`, `${back.stayed_open} stayed open`,
    `${all.through.loans} loans came through ${all.through.contracts} other contracts`, `${all.straight.loans} went straight to the pool, from ${all.straight.borrowers} accounts`,
  ]) assert(page.includes(s), `README.md should say: ${s}`);
});
