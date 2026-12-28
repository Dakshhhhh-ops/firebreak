// Offline, needs nothing installed:  node --test eval/second-sources/second-sources.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { maxRefDev, policyProblems, recommendedRefDev } from "../../packages/sdk/src/policy.ts";
import { ASSETS, cases, CHOICES, compute, type Feeds, judge, newest, policies, poolPrice, saved } from "./recompute.ts";

const text = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
const all = cases(), { results, verdicts } = compute();

test("the saved results are what the saved prices give", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(results)), JSON.parse(text("results.json")));
  assert.equal(verdicts, text("verdicts.csv"));
});

test("the README shows what recompute.ts gives", () => {
  const { requests: q, since_both_sources: all3, since_redstones_settings: now, wrong_prices: w, ustry: u, new_pool } = results, n = (x: number) => x.toLocaleString("en-US"), pct = (bps: number) => `${(bps / 100).toFixed(2)}%`;
  const time = (s: number) => (s < 7200 ? `${Math.round(s / 60)} minutes` : `${Number((s / 3600).toFixed(1))} hours`), signed = ([low, high]: number[]) => `${low}% to +${high}%`, each = <T>(x: Record<string, Record<string, T>>) => Object.entries(x).flatMap(([name, assets]) => ASSETS.map((a) => [name, a, assets[a]] as const));
  const stood = w.two_together_if_xlms_second_price_stood_still, both = all3.every_round["RedStone and Chainlink"], alone = all3.every_round["RedStone alone"], chain = all3.every_round["Chainlink alone"].XLM;
  const later = now.every_round, none = (x: Record<string, { no_second_price: number }>) => ASSETS.every((a) => !x[a].no_second_price);
  assert(none(later["RedStone and Chainlink"]) && none(later["RedStone alone"]) && Object.values(all3.every_round).every((x) => ASSETS.every((a) => !x[a].refused.length && !x[a].other_reasons)), "the text about the older weeks no longer holds");
  assert.deepEqual([both.XLM.last_time_without!.slice(0, 10), u.refused.map((t) => t.slice(0, 16)), u.next_round_after.slice(0, 16)], ["2026-11-01", ["2026-02-22T00:15", "2026-02-22T00:20"], "2026-02-22T00:25"]);
  assert(ASSETS.every((a) => new_pool[a].allowed + new_pool[a].too_little_history === new_pool[a].rounds && new_pool[a].allowed === new_pool.XLM.allowed && new_pool[a].rounds === new_pool.XLM.rounds) && new_pool.XLM.refused_if_the_median_counts_too.every((t: string) => t.startsWith("2026-12-04")) && new_pool.XLM.refused_if_the_median_counts_too.length === 3);
  const say = {
    "README.md": [
      ...Object.entries(q.by_source).map(([k, { all: x, need_the_door: d }]) => `| ${k} | ${x.requests} | ${x.allowed} | ${x.refused} | ${x["can't be judged"]} | ${d.requests} | ${d.allowed} |`),
      `The other ${q.total.requests - q.need_the_door.requests} are flash loans`, `${q.need_the_door_by_pool["Fixed v2.1"].requests} on Fixed v2.1 and ${q.need_the_door_by_pool["BLNT Fixed"].requests} on BLNT Fixed`,
      ...ASSETS.map((a) => `| ${a} | ${q.largest_seen_bps[a].judged} | ${pct(q.largest_seen_bps[a].from_the_median)} | ${pct(q.largest_seen_bps[a].from_the_closest_second_price)} |`),
      `That is ${n(all3.rounds)} rounds`, ...each(all3.every_round).map(([name, a, x]) => `| ${name} | ${a} | ${n(x.rounds)} | ${n(x.allowed)} | ${x.refused.length} | ${n(x.no_second_price)} | ${x.no_price_for_the_pool_either} |`),
      ...each(now.sources).map(([name, a, x]) => `| ${name} | ${a} | ${x.a_day} | ${time(x.longest_gap_s)} | ${x.older_than_pct_of_the_time[3600]}% | ${x.off_from_the_feed_pct.median}% | ${x.off_from_the_feed_pct["99%"]}% | ${x.off_from_the_feed_pct.max}% |`),
      `than ${ASSETS.map((a) => `${all3.sources.RedStone[a].off_from_the_feed_pct.max}% (${a})`).join(", ").replace(/, ([^,]*)$/, " or $1")}`, `In the ${n(now.rounds)} rounds since 10 November`, `closed for ${n(alone.USDC.no_second_price)} rounds`,
      `| ${n(u.rounds)} | ${n(u.allowed)} | ${u.refused.length} | ${u.no_second_price} | ${u.too_little_history} |`, `was ${u.off_from_the_issuers_price_pct["without the refused ones"].max}% off, half of them less than ${u.off_from_the_issuers_price_pct["without the refused ones"].median}%`,
      `${u.issuer.at_the_first_false_round.price}, [12 seconds old]`, `${u.redstone.its_price_then.price}, [${(u.redstone.its_price_then.age_at_the_first_false_round_s / 3600).toFixed(1)} hours old]`, `In all ${u.redstone.compared} pairs`, `silent for ${u.issuer.longest_silence_s / 3600} hours`, `last week: ${n(u.redstone.december.longest_gap_s)} seconds`,
      `At ${n(new_pool.XLM.allowed)} of the ${n(new_pool.XLM.rounds)} rounds`, `At the other ${new_pool.XLM.too_little_history} the feed had missed rounds`, `XLM with ${pct(new_pool.XLM.furthest_from_redstone_bps)}`,
      ASSETS.map((a) => `${a} ${signed(w.pass_between_pct[a])}`).join(", "),
      ...Object.entries(w.two_together).map(([k, x]) => `| ${k} | ${[x.worth_up_to, stood["21600 s"].pairs[k].worth_up_to, stood["90000 s"].pairs[k].worth_up_to, x.pays_from].map((v) => v.toFixed(2)).join(" | ")} |`),
      `all ${q.total.requests} real requests`,
      `| Longest silence since 10 November | ${Object.values(now.sources).map((x) => ASSETS.map((a) => `${a} ${time(x[a].longest_gap_s)}`).join(", ")).join(" | ")} |`,
      `| Furthest from the pools' feed since 22 September | ${Object.values(all3.sources).map((x) => ASSETS.map((a) => `${a} ${x[a].off_from_the_feed_pct.max}%`).join(", ")).join(" | ")} |`,
      `${((100 * chain.no_second_price) / chain.rounds).toFixed(1)}% of the time`, `closed at ${n(alone.USDC.no_second_price)} of ${n(all3.rounds)} rounds`, `no second price at ${both.XLM.no_second_price} rounds`,
    ],
    "../../docs/DOOR.md": [`at ${n(new_pool.XLM.rounds)} rounds`, `would have allowed ${n(new_pool.XLM.allowed)} of them`],
    "../../docs/NEW-POOL.md": [`At ${n(new_pool.XLM.allowed)} of ${n(new_pool.XLM.rounds)} rounds`],
  };
  const missing = Object.entries(say).flatMap(([file, lines]) => lines.filter((s) => !text(file).includes(s)).map((s) => `${file} should say: ${s}`));
  assert(!missing.length, missing.join("\n"));
});

test("the engine would take these policies", () => {
  for (const a of ASSETS) {
    const { policy: p } = policies[a];
    assert.deepEqual(policyProblems(p), []);
    assert(p.ref_max_dev_bps === recommendedRefDev(p.band_bps) && p.ref_max_dev_bps < maxRefDev(p.band_bps));
  }
});

test("a feed price that is 20% off is refused at every one of these requests", () => {
  for (const percent of [80n, 120n]) for (const asset of ASSETS) {
    // Every round is wrong for the request that comes after it, and right for the ones after that.
    for (const { r } of all.filter((c) => c.assets.includes(asset))) {
      const last = saved.pools.findLast((x) => x.ledger < r.ledger)!.ledger;
      const wrong = { ...saved, pools: saved.pools.filter((x) => x.ledger <= last && x.ledger > last - 1300).map((x) => (x.ledger === last ? { ...x, prices: { ...x.prices, [asset]: (x.prices[asset] * percent) / 100n } } : x)) };
      const j = judge(wrong, asset, r.ledger, r.at);
      assert.deepEqual([j.answer, j.reason], ["refused", "Abnormal"], `${r.tx} ${asset}`);
    }
  }
});

test("no request is judged with a price from its own ledger or a later one", () => {
  const { r, assets } = all.find((c) => c.assets.length === 3)!;
  const later = <T extends { ledger: number; price: bigint }>(xs: T[]) => xs.map((x) => (x.ledger >= r.ledger ? { ...x, price: 1n } : x));
  const spoiled: Feeds = { pools: saved.pools.map((x) => (x.ledger >= r.ledger ? { ...x, prices: { XLM: 1n, USDC: 1n, EURC: 1n } } : x)), second: Object.fromEntries(Object.entries(saved.second).map(([k, v]) => [k, Object.fromEntries(ASSETS.map((a) => [a, later(v[a])]))])) as Feeds["second"] };
  for (const a of assets) for (const choice of Object.values(CHOICES)) assert.deepEqual(judge(spoiled, a, r.ledger, r.at, choice), judge(saved, a, r.ledger, r.at, choice));
});

test("a second price counts until it is too old, and without one nothing passes", () => {
  const { r } = all.at(-1)!, ask = (asset: string, choice: (typeof CHOICES)[string], at: number) => { const j = judge({ ...saved, pools: saved.pools.map((x) => ({ ...x, ts: x.ts + at - r.at })) }, asset, r.ledger, at, choice); return [j.answer, j.reason]; };
  for (const [name, choice] of Object.entries(CHOICES).filter(([k]) => k.endsWith("alone"))) for (const a of ASSETS) {
    const [[source, max_age]] = choice[a], until = newest(saved.second[source][a], r.ledger)!.ts + max_age;
    assert.deepEqual([ask(a, choice, until), ask(a, choice, until + 1)], [["allowed", ""], ["can't be judged", "NoSecondSource"]], `${name} ${a}`);
  }
  assert.deepEqual(ask("USDC", { USDC: [] }, r.at), ["can't be judged", "NoSecondSource"]);
});

test("two wrong prices together don't pay for an attack, also if XLM's second price stood still. If that counted for a day, they could", () => {
  const { two_together, two_together_if_xlms_second_price_stood_still: stood } = results.wrong_prices, pays = (x: typeof two_together) => Object.values(x).filter((p) => p.worth_up_to >= p.pays_from).length;
  assert.deepEqual([two_together, stood["21600 s"].pairs, stood["90000 s"].pairs].map(pays), [0, 0, 4]);
});

test("the pools' own price: 7 decimals, not older than 15 minutes, and no step that is too large", () => {
  const at = 1_000_000, p = (now: bigint, before: bigint, age = 20, apart = 300) => poolPrice("USDC", [{ price: now, ts: at - age }, { price: before, ts: at - age - apart }], at);
  const one = 10n ** 14n;
  assert.equal(p(one + 19_999_999n, one), 10_000_001n);
  assert.deepEqual([p((one * 12n) / 10n, one), p((one * 8n) / 10n, one)], [12_000_000n, 8_000_000n]);
  assert.deepEqual([p((one * 121n) / 100n, one), p((one * 79n) / 100n, one), p(one, one, 901), p(one, one, 20, 901)], [null, null, null, null]);
  assert.equal(poolPrice("XLM", [{ price: (one * 159n) / 100n, ts: at }, { price: one, ts: at - 300 }], at), 15_900_000n);
});
