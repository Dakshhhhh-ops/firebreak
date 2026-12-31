// What the price door would have said to every real loan of Fixed v2.1 and BLNT Fixed, with RedStone and Chainlink as second prices.
// Offline, needs nothing installed:  node eval/second-sources/recompute.ts   writes results.json and verdicts.csv
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
import { type PolicyJson, recommendedRefDev } from "../../packages/sdk/src/policy.ts";
import { decide, type RefPrice, rescale, type Round, type Verdict } from "../../packages/web/src/lib/decide.ts";
import { type Answer, known, loadFeed, type Request, rounds } from "../real-loans/recompute.ts";

const here = (f: string) => new URL(f, import.meta.url);
export const ASSETS = ["XLM", "USDC", "EURC"];
export const policies: Record<string, { token: string; max_gap_bps: number; policy: PolicyJson }> = JSON.parse(readFileSync(here("policies.json"), "utf8"));

// ---- Prices ----
/** One price that a source wrote on the ledger, at the feed's 14 decimals, as the engine reads it. `ts`: the time the source itself gives it. */
export interface Write { ledger: number; ts: number; price: bigint }
type Rounds = ReturnType<typeof loadFeed>;
type Source = "RedStone" | "Chainlink";
export type Feeds = { pools: Rounds; second: Record<Source, Record<string, Write[]>> };
const table = (file: string) => (file.endsWith(".gz") ? gunzipSync(readFileSync(here(file))) : readFileSync(here(file))).toString().trim().split("\n").map((line) => line.split(","));
function load(file: string, decimals: number): Record<string, Write[]> {
  const out: Record<string, Write[]> = Object.fromEntries(ASSETS.map((a) => [a, []]));
  for (const [asset, ledger, ts, price] of table(file)) {
    out[asset].push({ ledger: Number(ledger), ts: Number(ts), price: rescale(BigInt(price), decimals, 14) });
  }
  return out;
}
export const saved: Feeds = { pools: loadFeed("exchanges"), second: { RedStone: load("redstone.csv.gz", 8), Chainlink: load("chainlink.csv.gz", 18) } };
/** The pools' feed for as long as this repo has its rounds, 14 November 2025 and later: the older ones are the price history in crates/backfill/data. */
export function longFeed(): Rounds {
  const data = "../../crates/backfill/data/", eurc = new Map(table(data + "reference-cex.csv.gz").map(([ts, , , price]) => [ts, price]));
  const older = ["fixed-external-early", "etherfuse-reflector-external"].flatMap((file) => table(`${data}${file}.csv.gz`)).map(([ledger, lag, ts, XLM, USDC, EURC = eurc.get(ts)]) => ({ ledger: Number(ledger), ts: Number(ts), closed: Number(ts) + Number(lag), prices: Object.fromEntries(Object.entries({ XLM, USDC, EURC }).flatMap(([a, p]) => (p ? [[a, BigInt(p)]] : []))) }));
  return [...new Map([...older, ...saved.pools].map((r) => [r.ts, r])).values()]; // the files overlap
}
/** The source's newest price that was written in a ledger before this one. */
export const newest = <W extends Write>(writes: W[], ledger: number): W | undefined => writes[known(writes, ledger) - 1];

/** The contract that both pools ask for prices, CCVTVW2C…: the feed's newest round at 7 decimals. Nothing if that is older than 15 minutes, or a larger step from the round before than it accepts (eval/fixed-v2.1-example.md). */
const LARGEST_STEP: Record<string, bigint> = { XLM: 60n, USDC: 20n, EURC: 20n };
const apart = (a: bigint, b: bigint) => (a > b ? a - b : b - a);
export function poolPrice(asset: string, [now, before]: Round[], at: number): bigint | null {
  if (!now || !before || at - now.ts > 900 || now.ts - before.ts > 900 || apart(now.price, before.price) * 100n > before.price * LARGEST_STEP[asset]) return null;
  return rescale(now.price, 14, 7);
}

// ---- The door's price check ----
export type Reason = "" | "Abnormal" | "NoSecondSource" | "CannotJudge" | "PoolPriceDiffers";
/** `used`: what the pool itself would count with. Null if its price contract has nothing to say, and then the pool can't lend either. */
export interface Judged { asset: string; answer: Answer; reason: Reason; verdict: Verdict; used: bigint | null; gap: number | null }
/** Which second prices to ask, by asset, with the age in seconds up to which each counts. */
export type Choice = Record<string, [Source, number][]>;
const named = (address: string): Source => ({ CBMGLKUQZVSAIL5CPDDAWSUY7MAKXISHMOZEVLMBUWBMFGHRJSR4WYRF: "RedStone", CDQBHEUGLDHMSUHG4IH33RJBUTMNCZOT4JIAQR4WZFRDZW6DR6S32ZLZ: "Chainlink" } as const)[address]!;
const proposed: Choice = Object.fromEntries(ASSETS.map((a) => [a, policies[a].policy.refs.map((r) => [named(("Sep40" in r.source ? r.source.Sep40 : r.source.Chainlink)[0]), r.max_age])]));
const only = (s: Source): Choice => Object.fromEntries(ASSETS.map((a) => [a, proposed[a].filter(([name]) => name === s)]));
export const CHOICES: Record<string, Choice> = { "RedStone and Chainlink": proposed, "RedStone alone": only("RedStone"), "Chainlink alone": only("Chainlink") };
/** `judge` in contracts/firebreak-door/src/lib.rs, for a moment in the past. */
export function judge(feeds: Feeds, asset: string, ledger: number, at: number, choice: Choice = proposed): Judged {
  const history = rounds(feeds.pools, asset, ledger), refs: RefPrice[] = choice[asset].flatMap(([name, max_age]) => { const w = newest(feeds.second[name][asset], ledger); return w ? [{ price: w.price, ts: w.ts, max_age }] : []; });
  const { policy, max_gap_bps } = policies[asset], verdict = decide(at, history, refs, { ...policy, resolution: 300 }), used = poolPrice(asset, history, at);
  const say = (answer: Answer, reason: Reason, gap: number | null = null) => ({ asset, answer, reason, verdict, used, gap });
  if (verdict.tripped) return say("refused", "Abnormal");
  if (verdict.reason === "Ok" && !verdict.refs_used) return say("can't be judged", "NoSecondSource");
  if (verdict.reason !== "Ok") return say("can't be judged", "CannotJudge");
  if (used === null) return say("can't be judged", "CannotJudge");
  const gap = Number((apart(rescale(used, 7, 14), verdict.current) * 10_000n) / verdict.current);
  return gap > max_gap_bps ? say("refused", "PoolPriceDiffers", gap) : say("allowed", "", gap);
}
/** The lowest and the highest price on the feed that this check would still let through, as a factor of the feed's real price. Null if nothing passes. */
export function room(feeds: Feeds, asset: string, ledger: number, at: number, choice: Choice = proposed): [low: number, high: number] | null {
  const { policy: p } = policies[asset], { current, median } = judge(feeds, asset, ledger, at, choice).verdict;
  const fresh = choice[asset].flatMap(([name, max_age]) => { const w = newest(feeds.second[name][asset], ledger); return w && w.ts + max_age >= at ? [Number(w.price)] : []; });
  if (!fresh.length) return null;
  // Distances are cut to whole basis points, so almost one more passes.
  const ref = (p.ref_max_dev_bps + 1) / 10_000, own = p.require_ref ? Infinity : (p.max_dev_bps + 1) / 10_000, real = Number(current);
  return [Math.max(Math.min(...fresh) * (1 - ref), Number(median) * (1 - own)) / real, Math.min(Math.max(...fresh) * (1 + ref), Number(median) * (1 + own)) / real];
}
/** One refused asset refuses the request. Otherwise one that can't be judged leaves it unjudged. The door lends in neither case. */
const together = (xs: Judged[]): Answer => (xs.some((x) => x.answer === "refused") ? "refused" : xs.some((x) => x.answer !== "allowed") ? "can't be judged" : "allowed");

// ---- All of it ----
/** The first day after RedStone's own settings changed (9 November 2026, 14:35 UTC, commit 4a5d818 of redstone-oracles-monorepo). Before that XLM and USDC could be silent for 12 hours. */
const REDSTONES_SETTINGS = "2026-11-10T00:00:00Z";
const iso = (s: number) => new Date(s * 1000).toISOString().slice(0, 19) + "Z";
const usd = (p: bigint) => String(Number((Number(p) / 1e14).toPrecision(7)));
const quantile = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
const spread = (xs: number[], digits: number) => { const s = [...xs].sort((a, b) => a - b); return Object.fromEntries(([["median", 0.5], ["99%", 0.99], ["max", 1]] as const).map(([k, p]) => [k, Number(quantile(s, p).toFixed(digits))])); };
const pct = (factor: number) => Number(((factor - 1) * 100).toFixed(2));
const share = (xs: boolean[]) => Number(((100 * xs.filter(Boolean).length) / xs.length).toFixed(2));

export interface Case { r: Request; kind: "borrow" | "flash_loan" | "withdrawal"; asset: string; assets: string[] }
/** Every loan, and every other request that took collateral out and left a debt. The door judges what the person held or owed before, and what the request asks for. */
export function cases(): Case[] {
  const requests: Request[] = readFileSync(here("../real-loans/requests.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((r) => r.pool === "Fixed v2.1" || r.pool === "BLNT Fixed");
  return requests.flatMap((r): Case[] => {
    const taken = r.parts.filter((p) => p.taken > 0).map((p) => p.asset), assets = ASSETS.filter((a) => r.held.includes(a) || r.owed.includes(a) || taken.includes(a) || r.loans.some((l) => l.asset === a));
    if (r.loans.length) return r.loans.map((l) => ({ r, kind: l.kind, asset: l.asset, assets }));
    return taken.length && r.owed_after ? [{ r, kind: "withdrawal", asset: taken.join(" "), assets }] : [];
  });
}

/** How often a source wrote, and at every one of these rounds of the pools' feed: how old its newest price was, how far off, and how often too old. */
function freshness(writes: Write[], asset: string, rounds: Rounds) {
  const [first, last] = [rounds[0], rounds.at(-1)!], from = known(writes, first.ledger), kept = writes.filter((x) => x.ledger <= last.ledger), days = (last.closed - first.closed) / 86_400;
  const seen = rounds.filter((r) => asset in r.prices).map((r) => { const s = newest(writes, r.ledger + 1)!; return { age: r.closed - s.ts, off: Math.abs(Number(r.prices[asset]) / Number(s.price) - 1) * 100 }; });
  return {
    prices: kept.length - from, a_day: Number(((kept.length - from) / days).toFixed(1)), longest_gap_s: Math.max(...kept.slice(from).map((x, i) => x.ts - kept[from + i - 1].ts)), age_s: spread(seen.map((s) => s.age), 0), off_from_the_feed_pct: spread(seen.map((s) => s.off), 3),
    older_than_pct_of_the_time: Object.fromEntries([600, 1800, 3600, 21_600, 46_800, 90_000].map((s) => [s, share(seen.map((x) => x.age > s))])),
  };
}
/** Every asset at every one of these rounds, loan or no loan: how many the door lets through, and when it was the door alone that said no. */
function everyRound(feeds: Feeds, rounds: Rounds, choice: Choice) {
  return Object.fromEntries(ASSETS.map((a) => {
    const js = rounds.filter((r) => a in r.prices).map((r) => ({ at: iso(r.closed), ...judge(feeds, a, r.ledger + 1, r.closed, choice) })), closed = js.filter((j) => j.answer === "can't be judged" && j.used !== null);
    return [a, {
      rounds: js.length, allowed: js.filter((j) => j.answer === "allowed").length, refused: js.filter((j) => j.answer === "refused").map((j) => j.at),
      no_second_price: closed.filter((j) => j.reason === "NoSecondSource").length, last_time_without: closed.at(-1)?.at ?? null, other_reasons: closed.filter((j) => j.reason !== "NoSecondSource").length,
      no_price_for_the_pool_either: js.filter((j) => j.answer !== "allowed" && j.used === null).length,
    }];
  }));
}

/** A source that breaks keeps its last price until that is too old to count. How far from the real one can it be by then? The largest moves of the feed within that time, as factors. */
function movedWithin(rounds: Rounds, asset: string, seconds: number): [low: number, high: number] {
  const rs = rounds.filter((r) => asset in r.prices), ts = Float64Array.from(rs, (r) => r.ts), price = Float64Array.from(rs, (r) => Number(r.prices[asset]));
  let low = 1, high = 1;
  for (let i = 1; i < ts.length; i++) for (let k = i - 1; k >= 0 && ts[i] - ts[k] <= seconds; k--) {
    const then = price[k] / price[i];
    if (then < low) low = then;
    if (then > high) high = then;
  }
  return [low, high];
}
/** What a wrong price of the collateral and one of the debt are worth together to somebody who borrows and walks away, and from where that pays. Both pools count XLM at 0.75, USDC and EURC at 0.95, as collateral and as debt. */
function worth(passes: Record<string, number[]>) {
  const factor: Record<string, number> = { XLM: 0.75, USDC: 0.95, EURC: 0.95 };
  return Object.fromEntries(ASSETS.flatMap((c) => ASSETS.filter((d) => d !== c).map((d) => [`${c} as collateral, ${d} borrowed`, { worth_up_to: Number((passes[c][1] / passes[d][0]).toFixed(3)), pays_from: Number((1 / (factor[c] * factor[d])).toFixed(3)) }])));
}

// ---- Reflector's feed of Stellar's own exchange ----
/** Every round of it that this repo has. A new Blend pool can read it without a price contract of its own. It counts in USDC, so its price of USDC is always 1. */
function stellarFeed(newer: Rounds = []): Rounds {
  const COLUMN = { XLM: 7, EURC: 9, USTRY: 13 }, USDC = 10n ** 14n, last: Record<string, string> = {}; // "=" is the price of the round before, nothing is no price
  const older = ["calibration", "holdout"].flatMap((file) => table(`../../crates/backfill/data/${file}.csv.gz`)).map(([ledger, lag, ts, ...cells]) => {
    const prices: Record<string, bigint> = { USDC };
    for (const [a, i] of Object.entries(COLUMN)) if (cells[i]) prices[a] = BigInt((last[a] = cells[i] === "=" ? last[a] : cells[i]));
    return { ledger: Number(ledger), ts: Number(ts), closed: Number(ts) + Number(lag), prices };
  });
  return [...new Map([...older, ...newer.map((r) => ({ ...r, prices: { ...r.prices, USDC } }))].map((r) => [r.ts, r])).values()]; // the files overlap
}
/** The pool of examples/new-pool.json at every one of these rounds: that feed, and RedStone as the only second price. The file also has Chainlink, but one that agrees is enough, so with both the door closes no more often than here. `median_too`: the feed's own median has to be normal as well. */
export function newPool(since: number) {
  const { assets } = JSON.parse(readFileSync(here("../../examples/new-pool.json"), "utf8")), all = stellarFeed(loadFeed("dex"));
  return Object.fromEntries(assets.map(({ symbol, second_prices: [{ max_age }], price_rule: { band_bps, require_ref, min_history } }: { symbol: string; second_prices: { max_age: number }[]; price_rule: { band_bps: number; require_ref: boolean; min_history: number } }) => {
    const policy = { ...policies[symbol].policy, min_history, max_dev_bps: band_bps, band_bps, ref_max_dev_bps: recommendedRefDev(band_bps), resolution: 300 }, seen = all.filter((r) => symbol in r.prices && r.closed >= since);
    const judged = (require_ref: boolean) => seen.map((r) => { const { ts, price } = newest(saved.second.RedStone[symbol], r.ledger + 1)!; return { at: iso(r.closed), v: decide(r.closed, rounds(all, symbol, r.ledger + 1), [{ price, ts, max_age }], { ...policy, require_ref }) }; });
    const refused = (xs: ReturnType<typeof judged>) => xs.filter((x) => x.v.tripped).map((x) => x.at), js = judged(require_ref);
    return [symbol, { from: js[0].at, to: js.at(-1)!.at, rounds: js.length, allowed: js.filter((x) => x.v.reason === "Ok" && x.v.refs_used).length, too_little_history: js.filter((x) => x.v.reason === "ShortHistory").length, refused: refused(js), refused_if_the_median_counts_too: refused(judged(false)), furthest_from_redstone_bps: Math.max(...js.map((x) => x.v.ref_dev_bps)) }];
  }));
}

// ---- The token whose price was false in February ----
/** At every round of Reflector's Stellar feed that this repo has: what the door would have said to a loan against USTRY, with the price that its issuer writes on the network itself as the second one. */
export function ustry(limits: Partial<PolicyJson> = {}) {
  const data = "../../crates/backfill/data/", policy: PolicyJson = { ...JSON.parse(readFileSync(here("ustry.json"), "utf8")).USTRY.policy, ...limits };
  const issuer = table(`${data}etherfuse-issuer-feed.csv.gz`).map(([ledger, lag, ts, price]) => ({ ledger: Number(ledger), closed: Number(ts) + Number(lag), ts: Number(ts), price: BigInt(price) }));
  const feed = stellarFeed();
  const both = feed.filter((r) => r.prices.USTRY && r.ledger > issuer[0].ledger && r.ledger <= issuer.at(-1)!.ledger), { max_age } = policy.refs[1];
  const said = both.map((r) => { const { ts, price } = newest(issuer, r.ledger)!; return { r, off: Math.abs(Number(r.prices.USTRY) / Number(price) - 1) * 100, v: decide(r.closed, rounds(feed, "USTRY", r.ledger + 1), [{ price, ts, max_age }], { ...policy, resolution: 300 }) }; });
  const refused = said.filter((x) => x.v.tripped), honest = said.filter((x) => !x.v.tripped), closed = (reason: string) => honest.filter((x) => (x.v.reason === "Ok" && !x.v.refs_used ? "NoSecondSource" : x.v.reason) === reason).length;
  // RedStone's own writes, against the issuer's newest price at that moment.
  const redstone = table("redstone-ustry.csv").map(([ledger, ts, price]) => ({ ledger: Number(ledger), ts: Number(ts), price: BigInt(price) * 1_000_000n })), same = redstone.filter((w) => w.ledger <= issuer.at(-1)!.ledger).map((w) => Math.abs(Number(w.price) / Number(newest(issuer, w.ledger)!.price) - 1) * 100);
  return {
    from: iso(both[0].closed), to: iso(both.at(-1)!.closed), rounds: said.length, allowed: honest.filter((x) => x.v.reason === "Ok" && x.v.refs_used).length, refused: refused.map((x) => iso(x.r.closed)), next_round_after: iso(feed.find((r) => r.ts > refused.at(-1)!.r.ts)!.closed),
    no_second_price: closed("NoSecondSource"), too_little_history: closed("ShortHistory"), off_from_the_issuers_price_pct: { "without the refused ones": spread(honest.map((x) => x.off), 3), refused: refused.map((x) => Number(x.off.toFixed(0))) },
    issuer: { longest_silence_s: Math.max(...issuer.slice(1).map((x, i) => x.ts - issuer[i].ts)), at_the_first_false_round: { written: iso(newest(issuer, refused[0].r.ledger)!.closed), price: usd(newest(issuer, refused[0].r.ledger)!.price), feed: usd(refused[0].r.prices.USTRY) } },
    redstone: { its_price_then: { of: iso(redstone[0].ts), price: usd(redstone[0].price), age_at_the_first_false_round_s: refused[0].r.closed - redstone[0].ts }, next: iso(redstone[1].ts), december: { prices: redstone.length - 2, longest_gap_s: Math.max(...redstone.slice(3).map((x, i) => x.ts - redstone[i + 2].ts)) }, off_from_the_issuers_price_at_most_pct: Number(Math.max(...same).toFixed(5)), compared: same.length },
  };
}

export function compute() {
  const all = cases(), feeds: Feeds = { ...saved, pools: longFeed() }, start = Math.max(...Object.values(saved.second).flatMap((s) => ASSETS.map((a) => s[a][0].ledger)));
  const judged = Object.fromEntries(Object.entries(CHOICES).map(([name, choice]) => [name, all.map((c) => { const each = c.assets.map((a) => judge(feeds, a, c.r.ledger, c.r.at, choice)); return { c, each, answer: together(each) }; })]));
  type One = (typeof judged)[string][number];
  const count = (xs: One[]) => ({ requests: xs.length, allowed: 0, refused: 0, "can't be judged": 0, ...xs.reduce<Record<string, number>>((n, x) => ({ ...n, [x.answer]: (n[x.answer] ?? 0) + 1 }), {}) });
  const groups = (xs: One[], key: (x: One) => string) => Object.fromEntries([...new Set(xs.map(key))].sort().map((k) => [k, count(xs.filter((x) => key(x) === k))]));
  const main = judged["RedStone and Chainlink"], needs = (x: One) => x.c.r.owed_after;

  // Ten quiet days say little, so the same questions about every round since both sources have prices on Stellar.
  const over = (rounds: Rounds) => ({
    from: iso(rounds[0].closed), to: iso(rounds.at(-1)!.closed), rounds: rounds.length,
    sources: Object.fromEntries(Object.entries(feeds.second).map(([name, writes]) => [name, Object.fromEntries(ASSETS.map((a) => [a, freshness(writes[a], a, rounds)]))])),
    every_round: Object.fromEntries(Object.entries(CHOICES).map(([name, choice]) => [name, everyRound(feeds, rounds, choice)])),
  });
  const longer = feeds.pools.filter((r) => r.ledger > start), since = Date.parse(REDSTONES_SETTINGS) / 1000;

  // How wrong the feed could have been at the worst of these rounds without being refused.
  const passes = Object.fromEntries(ASSETS.map((a) => { const rs = longer.flatMap((r) => room(feeds, a, r.ledger + 1, r.closed) ?? []); return [a, [Math.min(...rs.filter((_, i) => i % 2 === 0)), Math.max(...rs.filter((_, i) => i % 2))]]; }));
  // And if XLM's second price had stood still for so long, at the worst moment. For USDC and EURC the feed's own median has a say as well, so there it changes little.
  const stood = (seconds: number) => { const [low, high] = movedWithin(feeds.pools, "XLM", seconds), ref = (policies.XLM.policy.ref_max_dev_bps + 1) / 10_000; return { old_price_off_by_pct: [pct(low), pct(high)], pairs: worth({ ...passes, XLM: [low * (1 - ref), high * (1 + ref)] }) }; };

  return {
    results: {
      requests: {
        from: iso(all[0].r.at), to: iso(all.at(-1)!.r.at), total: count(main), need_the_door: count(main.filter(needs)), by_pool_and_kind: groups(main, (x) => `${x.c.r.pool}, ${x.c.kind}`), need_the_door_by_pool: groups(main.filter(needs), (x) => x.c.r.pool),
        by_source: Object.fromEntries(Object.entries(judged).map(([k, xs]) => [k, { all: count(xs), need_the_door: count(xs.filter(needs)) }])),
        largest_seen_bps: Object.fromEntries(ASSETS.map((a) => { const js = main.flatMap((x) => x.each).filter((j) => j.asset === a); return [a, { judged: js.length, from_the_median: Math.max(...js.map((j) => j.verdict.dev_bps)), from_the_closest_second_price: Math.max(...js.map((j) => j.verdict.ref_dev_bps)), pool_price_from_the_feed: Math.max(...js.map((j) => j.gap ?? -1)) }]; })),
      },
      ten_days: over(feeds.pools.filter((r) => r.ledger >= all[0].r.ledger)), since_both_sources: over(longer), since_redstones_settings: over(longer.filter((r) => r.closed >= since)),
      wrong_prices: {
        pass_between_pct: Object.fromEntries(ASSETS.map((a) => [a, passes[a].map(pct)])), two_together: worth(passes),
        feed_moved_at_most_pct: { since: iso(feeds.pools[0].closed), ...Object.fromEntries(ASSETS.map((a) => [a, Object.fromEntries(proposed[a].map(([name, seconds]) => [`within the ${seconds} s that ${name} counts`, movedWithin(feeds.pools, a, seconds).map(pct)]))])) },
        two_together_if_xlms_second_price_stood_still: { [`${Math.max(...proposed.XLM.map(([, s]) => s))} s`]: stood(Math.max(...proposed.XLM.map(([, s]) => s))), "90000 s": stood(90_000) },
      },
      new_pool: newPool(since),
      ustry: ustry(),
    },
    verdicts: ["tx,ledger,time,pool,kind,asset,needs the door,prices judged,answer,reason", ...main.map((x) => [x.c.r.tx, x.c.r.ledger, iso(x.c.r.at), x.c.r.pool, x.c.kind, x.c.asset, needs(x) ? "yes" : "no",
      x.each.map((j) => `${j.asset} ${usd(j.verdict.current)} median ${usd(j.verdict.median)} second off by ${j.verdict.ref_dev_bps} bps of ${j.verdict.refs_used}`).join("; "), x.answer, x.each.filter((j) => j.answer === x.answer && j.reason).map((j) => `${j.asset} ${j.reason}`).join("; ")].join(","))].join("\n") + "\n",
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { results, verdicts } = compute();
  writeFileSync(here("results.json"), JSON.stringify(results, null, 1) + "\n");
  writeFileSync(here("verdicts.csv"), verdicts);
  console.table(results.requests.by_pool_and_kind);
  console.table(Object.fromEntries(Object.entries(results.requests.by_source).map(([k, v]) => [k, v.all])));
}
