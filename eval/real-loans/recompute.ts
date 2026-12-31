// Judges every saved loan with the prices that were on-chain before it, and tries a limit on how much may leave a pool in an hour.
// Offline, needs nothing installed:  node eval/real-loans/recompute.ts   writes results.json and verdicts.csv
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
import { decide, type DecideCfg, type Reason, type RefPrice, type Round, type Verdict } from "../../packages/web/src/lib/decide.ts";

const here = (f: string) => new URL(f, import.meta.url);
const json = (f: string) => JSON.parse(readFileSync(here(f), "utf8"));

export const SYMBOLS: Record<string, string> = {
  CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA: "XLM", CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75: "USDC", CDTKPWPLOURQA2SGTKTUQOWRCBZEORB4BWBOMJ3D3ZTQQSGE5F6JBQLV: "EURC",
  CAUIKL3IYGMERDRUN6YSCLWVAKIFG5Q4YJHUKM4S4NJZQIA3BAS6OJPK: "AQUA", CB226ZOEYXTBPD3QEGABTJYSKZVBP2PASEISLG3SBMTN5CE4QZUVZ3CE: "USDGLO", CBLV4ATSIWU67CFSQU2NVRKINQIKUZ2ODSZBUJTJ43VJVRSBTZYOPNUR: "USTRY",
  CAL6ER2TI6CTRAY6BFXWNWA7WTYXUXTQCHUBCIBU5O6KM3HJFG6Z6VXV: "CETES", CCCRWH6Q3FNP3I2I57BDLM5AFAT7O6OF6GKQOC6SSJNDAVRZ57SPHGU2: "PYUSD", CBSJZEIO5C7KC2SF3MKSNXXJSW5G3VTNBX4ATMKUI3B2MR4JKM4R26YF: "USDT0",
  CBIJBDNZNF4X35BJ4FFZWCDBSCKOP5NB4PLG4SNENRMLAPYG4P5FM6VN: "SolvBTC",
};
type FeedName = "dex" | "exchanges";
/** `reserves` in the pool's own order, which is how it numbers a person's positions. `fixed`: the pool's price adapter always answers 1 for it, there is no feed behind it.
 * Read from the pools and their adapters on 27 December 2026. The adapters were last changed at ledgers 56569360 and 65319857, long before the first loan. */
export const POOLS: Record<string, { name: string; oracle: string; feed: FeedName; fixed: string[]; reserves: string[] }> = {
  CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO: { name: "Fixed v2.1", oracle: "CCVTVW2CVA7JLH4ROQGP3CU4T3EXVCK66AZGSM4MUQPXAI4QHCZPOATS", feed: "exchanges", fixed: [], reserves: ["XLM", "USDC", "EURC"] },
  CAUTPSQDAJEUV5XEU3EXFVYRGDJLEJGVTFJCFZCSPTDCREAMZ573VF4D: { name: "YieldBlent", oracle: "CDN7JD6SP32RZHB3DHK4S4AWCCQF6GYIUO455UCR4RGRZILZDRD24N36", feed: "dex", fixed: ["USDC"], reserves: ["XLM", "USDC", "EURC", "AQUA", "USDGLO", "USTRY", "CETES", "PYUSD", "USDT0", "SolvBTC"] },
  CACSQWCMKG45TUHCQ3LXHOB7YEEJH4W376ZHQPXH2IZ3TE4NJHFZMCY7: { name: "BLNT Fixed", oracle: "CCVTVW2CVA7JLH4ROQGP3CU4T3EXVCK66AZGSM4MUQPXAI4QHCZPOATS", feed: "exchanges", fixed: [], reserves: ["XLM", "USDC", "EURC"] },
};
const poolNamed = (name: string) => Object.values(POOLS).find((p) => p.name === name)!;

/** One asset in one transaction, in the token's smallest unit. `supply` is what the pool's lenders had in it just before.
 * `collateral`: the person's collateral shares before and after, and the shares taken out. Kept when some was taken out and a debt stayed. */
export interface Part { asset: string; lent: number; repaid: number; taken: number; supply: number; collateral?: [before: string, after: string, out: string] }
/** What one person did in one pool in one transaction. `held`: collateral before, during or after it. `owed`: debts before or after it. */
export interface Request {
  tx: string; ledger: number; at: number; pool: string; owed_before: boolean; owed_after: boolean;
  /** Whether some debt, in any asset, was paid back in it. */
  repaying: boolean;
  /** Shares of every debt before and after. Kept when collateral was taken out and a debt stayed. */
  debts?: Record<string, [before: string, after: string]>;
  /** `debt`: the person's debt shares in this asset before and after the transaction. */
  loans: { kind: "borrow" | "flash_loan"; asset: string; amount: number; debt: [string, string] }[];
  held: string[]; owed: string[]; parts: Part[];
}

// ---- Prices ----
/** `ts` is the round's own time, `closed` when its ledger closed. */
interface Row { ledger: number; ts: number; closed: number; prices: Record<string, bigint> }
const COLUMNS: Record<FeedName, string[]> = { dex: ["XLM", "EURC", "AQUA", "USDGLO", "USTRY", "CETES", "PYUSD", "USDT0", "SolvBTC"], exchanges: ["XLM", "USDC", "EURC"] };
export function loadFeed(name: FeedName): Row[] {
  return gunzipSync(readFileSync(here(`prices-${name}.csv.gz`))).toString().trim().split("\n").map((line) => {
    const [ledger, lag, ts, ...cells] = line.split(",");
    return { ledger: Number(ledger), ts: Number(ts), closed: Number(ts) + Number(lag), prices: Object.fromEntries(COLUMNS[name].flatMap((a, i) => (cells[i] ? [[a, BigInt(cells[i])]] : []))) };
  });
}
/** How many rounds were written in a ledger before this one. A round in the same ledger doesn't count: it may have come after the loan. */
export function known(feed: { ledger: number }[], ledger: number): number {
  let lo = 0, hi = feed.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (feed[mid].ledger < ledger) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
/** The newest 20 prices of one asset, newest first, as the recorder keeps them. */
export function rounds(feed: Row[], asset: string, ledger: number, keep = 20): Round[] {
  const out: Round[] = [];
  for (let i = known(feed, ledger) - 1; i >= 0 && out.length < keep; i--) if (asset in feed[i].prices) out.push({ price: feed[i].prices[asset], ts: feed[i].ts });
  return out;
}

// ---- The rule ----
const frozen: DecideCfg = json("../thresholds.json").policy;
/** The policies the recorder watches Fixed v2.1 with. XLM is refused when a second feed disagrees, and can't be judged without one. */
const watched: Record<string, DecideCfg & { reference: { max_age: number } | null }> = Object.fromEntries(
  JSON.parse(readFileSync(here("../live-shadow-fixed-v2.1.jsonl"), "utf8").split("\n", 1)[0]).config.reserves.map((r: { name: string; policy: DecideCfg; reference: { max_age: number } | null }) => [r.name, { ...r.policy, resolution: 300, reference: r.reference }]));

export type Answer = "allowed" | "refused" | "can't be judged";
export interface Judged { asset: string; answer: Answer; reason: Reason | "no_feed" | "second_source_missing"; verdict: Verdict | null; second?: bigint }
type Feeds = Record<FeedName, Row[]>;

/** Same answers as judgeAll in packages/web/src/api/verdict.ts, for a moment in the past. eval/settings asks another `rule` than ours, with more prices. */
export function judge(feeds: Feeds, pool: string, asset: string, ledger: number, at: number, plain = false, rule = decide, keep = 20): Judged {
  const p = poolNamed(pool), policy = !plain && pool === "Fixed v2.1" ? watched[asset] : { ...frozen, reference: null };
  if (p.fixed.includes(asset)) return { asset, answer: "can't be judged", reason: "no_feed", verdict: null };
  const refs: RefPrice[] = [];
  if (policy.reference) {
    const newest = feeds.dex[known(feeds.dex, ledger) - 1];
    if (newest && asset in newest.prices) refs.push({ price: newest.prices[asset], ts: newest.ts, max_age: policy.reference.max_age });
  }
  const verdict = rule(at, rounds(feeds[p.feed], asset, ledger, keep), refs, policy);
  const say = (answer: Answer, reason: Judged["reason"] = verdict.reason) => ({ asset, answer, reason, verdict, second: refs[0]?.price });
  if (verdict.tripped) return say("refused");
  if (verdict.reason !== "Ok") return say("can't be judged");
  return policy.require_ref && !verdict.refs_used ? say("can't be judged", "second_source_missing") : say("allowed");
}
/** One refused asset refuses the loan. Otherwise one that can't be judged leaves the loan unjudged. */
export const together = (xs: Judged[]): Answer => (xs.some((x) => x.answer === "refused") ? "refused" : xs.some((x) => x.answer !== "allowed") ? "can't be judged" : "allowed");

// ---- The hourly limit ----
/** Dollars, at the newest price the pool's feed had. Only for sizes, never for a verdict. */
function dollars(feeds: Feeds, pool: string, asset: string, units: number, ledger: number): number {
  const p = poolNamed(pool), price = p.fixed.includes(asset) ? 1 : Number(rounds(feeds[p.feed], asset, ledger)[0].price) / 1e14;
  return (units / (asset === "SolvBTC" ? 1e8 : 1e7)) * price;
}
export interface Ask { at: number; ledger: number; loan: boolean; repaying: boolean; pool: string; tx: string; parts: { asset: string; amount: number; supply: number }[] }
const ONE = 10n ** 12n, up = (n: bigint, d: bigint) => (n + d - 1n) / d;
/** `still_owed` and `counted` in contracts/firebreak-door: collateral that left faster than the debt was paid back. `k` is what is left of the debt paid back least,
 * 1 if any debt is new, grew or stayed. Keeping k times the earlier shares counts for nothing, what goes below that counts. */
export function tooFast(r: Request, p: Part): number {
  const [before, after, out] = p.collateral!.map(BigInt), left = Object.values(r.debts!).map(([was, is]) => (BigInt(is) >= BigInt(was) ? ONE : up(BigInt(is) * ONE, BigInt(was))));
  const k = left.reduce((a, b) => (b > a ? b : a)), short = up(before * k, ONE) - after;
  return short > 0n ? Number(up(short * BigInt(p.taken), out)) : 0;
}
export type Count = "net" | "gross" | "door";
/** What leaves with a debt behind it. `gross` counts a flash loan even if it came back in the same transaction, and collateral of anyone who owed before or after.
 * `door` is `net`, except that collateral may leave in step with the debt. */
export function asks(requests: Request[], count: Count = "net"): Ask[] {
  const gross = count === "gross";
  return requests.map((r) => ({
    at: r.at, ledger: r.ledger, loan: r.loans.length > 0, repaying: r.repaying, pool: r.pool, tx: r.tx,
    parts: r.parts.map((p) => {
      const taken = p.taken && (gross ? r.owed_before || r.owed_after : r.owed_after) ? (count === "door" ? tooFast(r, p) : p.taken) : 0;
      return { asset: p.asset, supply: p.supply, amount: (gross ? p.lent : Math.max(0, p.lent - p.repaid)) + taken };
    }).filter((p) => p.amount > 0),
  })).filter((a) => a.parts.length);
}
/** Walks through the requests in order. One that would lift the last 60 minutes above the limit is refused whole, and counts for nothing afterwards. `peak`: the largest hour among those that passed.
 * The door has no sliding hour: with `clock`, this UTC clock hour and the whole one before it count. Its limit is a fixed number of tokens: with `start`, the share of what the lenders had then. */
export function ceiling(list: Ask[], limit: number, { clock = false, start }: { clock?: boolean; start?: Record<string, number> } = {}) {
  const past = new Map<string, { at: number; amount: number }[]>(), refused: { ask: Ask; asset: string; share: number }[] = [], peak: Record<string, { share: number; tx: string; at: number }> = {};
  for (const ask of list) {
    const parts = ask.parts.map((p) => {
      const key = `${ask.pool} ${p.asset}`, from = clock ? (Math.floor(ask.at / 3600) - 1) * 3600 : ask.at - 3599, hour = (past.get(key) ?? []).filter((x) => x.at >= from);
      past.set(key, hour);
      return { ...p, key, hour, share: (hour.reduce((n, x) => n + x.amount, 0) + p.amount) / (start ? start[key] : p.supply) };
    });
    const most = parts.reduce((a, b) => (b.share > a.share ? b : a));
    if (most.share > limit) refused.push({ ask, asset: most.asset, share: most.share });
    else for (const { key, hour, share, amount } of parts) {
      hour.push({ at: ask.at, amount });
      if (share > (peak[key]?.share ?? 0)) peak[key] = { share, tx: ask.tx, at: ask.at };
    }
  }
  return { refused, peak };
}

// ---- February ----
/** The three loans of 22 February 2026, with what the lenders had in the pool just before each, and that night's prices. */
export function february() {
  const steps: { kind: string; ledger: number; ts: number; tx: string; asset: string; amount: string }[] = json("../../fixtures/yieldblox-2026-02/requests.json").filter((r: { kind: string; ledger: number }) => r.kind === "borrow" && r.ledger > 61_340_000);
  const before: Record<string, { supply: number }> = json("february.json");
  const list: Ask[] = steps.map((s) => ({ at: s.ts, ledger: s.ledger, loan: true, repaying: false, pool: "YieldBlox", tx: s.tx, parts: [{ asset: s.asset, amount: Number(s.amount), supply: before[s.tx].supply }] }));
  const recorded: { kind: string; symbol: string; closed_at: number; price: number }[] = readFileSync(here("../../fixtures/recorded-ledgers/yieldblox-2026-02-22.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  const of = (symbol: string) => recorded.filter((r) => r.kind === "price" && r.symbol === symbol);
  // USTRY's median was 1.0574 (eval/README.md) and the rule allows 7.5%.
  const ustry = of("USTRY"), first = ustry.findIndex((r) => r.price > 1.0574 * 1.075), back = ustry.find((r, i) => i > first && r.price <= 1.0574 * 1.075)!;
  // What the lenders had before the first loan of each asset.
  const start: Record<string, number> = {};
  for (const { pool, parts: [p] } of list) start[`${pool} ${p.asset}`] ??= p.supply;
  return { list, start, wrong_from: ustry[first].closed_at, wrong_to: back.closed_at, xlm: of("XLM").findLast((r) => r.closed_at <= list.at(-1)!.at)!.price };
}

// ---- All of it ----
const iso = (s: number) => new Date(s * 1000).toISOString().slice(0, 19) + "Z";
const pct = (x: number) => Math.round(x * 10_000) / 100;
/** What the rule looked at for one asset, in dollars, for a reader. */
function shown(j: Judged): string {
  const short = (p: bigint) => String(Number((Number(p) / 1e14).toPrecision(7)));
  return j.verdict ? `${j.asset} ${short(j.verdict.current)} median ${short(j.verdict.median)}${j.second ? ` second ${short(j.second)}` : ""}` : `${j.asset} no price`;
}
const tally = <T>(xs: T[], key: (x: T) => string) => xs.reduce<Record<string, number>>((n, x) => ({ ...n, [key(x)]: (n[key(x)] ?? 0) + 1 }), {});

export function compute() {
  const requests: Request[] = readFileSync(here("requests.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  const feeds: Feeds = { dex: loadFeed("dex"), exchanges: loadFeed("exchanges") };
  const loans = requests.flatMap((r) => r.loans.map((l) => {
    const assets = [...new Set([l.asset, ...r.held])], each = assets.map((a) => judge(feeds, r.pool, a, r.ledger, r.at));
    const answer = together(each), why = each.filter((x) => x.answer === answer);
    const other = (assets: string[], plain = false, ledger = r.ledger) => together(assets.map((a) => judge(feeds, r.pool, a, ledger, r.at, plain)));
    return {
      r, l, each, answer, reason: answer === "allowed" ? "" : why.map((x) => `${x.asset} ${x.reason}`).join("; "),
      with_debts: other([...assets, ...r.owed]), whole_pool: other(poolNamed(r.pool).reserves.filter((a) => !poolNamed(r.pool).fixed.includes(a))), plain: other(assets, true), same_ledger: other(assets, false, r.ledger + 1),
      repaid: BigInt(l.debt[1]) <= BigInt(l.debt[0]),
    };
  }));
  const count = (xs: { answer: Answer }[]) => ({ loans: xs.length, allowed: 0, refused: 0, "can't be judged": 0, ...tally(xs, (x) => x.answer) });
  const groups = (key: (x: (typeof loans)[number]) => string) => Object.fromEntries([...new Set(loans.map(key))].sort().map((k) => [k, count(loans.filter((x) => key(x) === k))]));
  const total = count(loans), flash = loans.filter((x) => x.l.kind === "flash_loan");

  // The emergency stop ends new loans in the whole pool when one of its assets trips, so every asset is judged at every round as well, loan or no loan.
  const seen = (name: FeedName) => feeds[name].filter((r) => r.ledger >= requests[0].ledger);
  const not_fine = Object.values(POOLS).flatMap((p) => p.reserves.filter((a) => !p.fixed.includes(a)).flatMap((asset) => seen(p.feed).map((r) => ({ r, j: judge(feeds, p.name, asset, r.ledger + 1, r.closed) })).filter(({ j }) => j.answer !== "allowed")
    .map(({ r, j }) => ({ at: iso(r.closed), pool: p.name, answer: j.answer, reason: j.reason, prices: shown(j) }))));

  // The size of each pool at the end: what the lenders had in each asset, at the last price.
  const state: { entries: { pool: string; asset?: string; b_supply: string; b_rate: string }[] } = json("state.json"), latest = feeds.dex.at(-1)!.ledger + 1;
  const size = Object.fromEntries(Object.entries(POOLS).map(([id, p]) => [p.name, Math.round(state.entries.filter((e) => e.pool === id && e.asset).reduce((n, e) => n + dollars(feeds, p.name, SYMBOLS[e.asset!], Number((BigInt(e.b_supply) * BigInt(e.b_rate)) / 10n ** 12n), latest), 0))]));
  const usd = (xs: Ask[]) => Math.round(xs.reduce((n, a) => n + a.parts.reduce((m, p) => m + dollars(feeds, a.pool, p.asset, p.amount, a.ledger), 0), 0));
  const start: Record<string, number> = json("supply-at-start.json"), tried = <T>(f: (limit: number) => T) => Object.fromEntries([0.02, 0.05, 0.1].map((limit) => [`${limit * 100}%`, f(limit)]));
  const limits = (count: Count) => {
    // The door lets some of the same requests pass uncounted. They stay in the totals, so that both counts are out of the same number.
    const door = count === "door", list = asks(requests, count), all = door ? asks(requests) : list, names = Object.keys(size), of = (xs: Ask[], pool: string) => xs.filter((a) => a.pool === pool);
    const refusals = (xs: Ask[], how: Parameters<typeof ceiling>[2]) => tried((limit) => ceiling(xs, limit, how).refused.length);
    return {
      requests: all.length,
      ...(door ? { not_counted_at_all: all.length - list.length, refused_with_one_change_alone: { "collateral may leave in step with the debt": refusals(list, {}), "clock hours": refusals(all, { clock: true }), "a fixed number of tokens": refusals(all, { start }) } }
        : { largest_hour_pct: Object.fromEntries(Object.entries(ceiling(list, Infinity).peak).sort().map(([k, v]) => [k, { pct: pct(v.share), at: iso(v.at), tx: v.tx }])) }),
      refused: tried((limit) => {
        const { refused, peak } = ceiling(list, limit, door ? { clock: true, start } : {}), no = refused.map((x) => x.ask), big = (xs: Ask[]) => xs.filter((a) => a.loan && size[a.pool] > 100_000).length;
        return {
          requests: no.length, loans: no.filter((a) => a.loan).length, collateral_only: no.filter((a) => !a.loan).length, collateral_while_paying_back_debt: no.filter((a) => !a.loan && a.repaying).length,
          by_pool: Object.fromEntries(names.map((n) => [n, { refused: of(no, n).length, of: of(all, n).length, refused_usd: usd(of(no, n)), of_usd: usd(of(list, n)) }])),
          loans_on_pools_above_100000_usd: { pass: big(all) - big(no), of: big(all), pct: pct(1 - big(no) / big(all)) },
          ...(door ? {} : { largest_hour_that_passed_pct: Object.fromEntries(Object.entries(peak).sort().map(([k, v]) => [k, pct(v.share)])) }),
          ...(count === "gross" ? {} : { list: refused.map((x) => ({ at: iso(x.ask.at), pool: x.ask.pool, asset: x.asset, loan: x.ask.loan, paying_back: x.ask.repaying, hour_pct: pct(x.share), usd: usd([x.ask]), tx: x.ask.tx })) }),
        };
      }),
    };
  };

  const net = asks(requests), top = net.reduce((a, b) => (usd([b]) > usd([a]) ? b : a)), { loans: [loan], parts: [part] } = requests.find((r) => r.tx === top.tx)!;
  // Debts are kept in shares. What this loan added for its amount tells what the older shares were worth.
  const already_owed = (Number(loan.debt[0]) * loan.amount) / Number(BigInt(loan.debt[1]) - BigInt(loan.debt[0]));

  const feb = february(), worth = (asset: string, units: number) => Math.round((units / 1e7) * (asset === "XLM" ? feb.xlm : 1));
  const borrowed = feb.list.map((a) => ({ at: iso(a.at), asset: a.parts[0].asset, tokens: a.parts[0].amount / 1e7, usd: worth(a.parts[0].asset, a.parts[0].amount), pct_of_supply: pct(a.parts[0].amount / a.parts[0].supply), tx: a.tx }));
  const supply = Object.fromEntries(feb.list.map((a) => [a.parts[0].asset, a.parts[0].supply]));

  return {
    results: {
      headline: `${total.loans} real loans: the price check would have passed ${total.allowed}. The other ${total["can't be judged"]} it could not judge, and the lock would refuse those`,
      from: iso(requests[0].at), to: iso(requests.at(-1)!.at), transactions: new Set(loans.map((x) => x.r.tx)).size,
      total, by_kind: groups((x) => x.l.kind), by_pool: groups((x) => `${x.r.pool}, ${x.l.kind}`), by_pool_and_asset: groups((x) => `${x.r.pool}, ${x.l.asset}`),
      cannot_judge_reasons: tally(loans.filter((x) => x.answer === "can't be judged"), (x) => `${x.r.pool}: ${x.reason}`),
      judged_on_the_borrowed_asset_alone: loans.filter((x) => x.each.length === 1).length,
      refused: loans.filter((x) => x.answer === "refused").map((x) => ({ tx: x.r.tx, at: iso(x.r.at), pool: x.r.pool, kind: x.l.kind, borrowed: x.l.asset, amount: x.l.amount, reasons: x.each.filter((j) => j.answer === "refused").map((j) => ({ asset: j.asset, reason: j.reason, price: String(j.verdict!.current), median: String(j.verdict!.median), off_by_pct: j.verdict!.dev_bps / 100 })) })),
      largest_distance_from_median_pct: Object.fromEntries(Object.keys(POOLS).flatMap((id) => POOLS[id].reserves.flatMap((a) => {
        const d = loans.filter((x) => x.r.pool === POOLS[id].name).flatMap((x) => x.each).filter((j) => j.asset === a && j.verdict?.reason === "Ok").map((j) => j.verdict!.dev_bps);
        return d.length ? [[`${POOLS[id].name}, ${a}`, Math.max(...d) / 100]] : [];
      }))),
      largest_distance_between_the_two_xlm_feeds_pct: Math.max(...loans.flatMap((x) => x.each).map((j) => (j.verdict?.refs_used ? j.verdict.ref_dev_bps : 0))) / 100,
      other_choices: { "also judging what the borrower already owed": count(loans.map((x) => ({ answer: x.with_debts }))), "judging every asset of the pool that has a feed": count(loans.map((x) => ({ answer: x.whole_pool }))), "frozen numbers for every pool, no second price": count(loans.map((x) => ({ answer: x.plain }))), "counting a price written in the loan's own ledger": count(loans.map((x) => ({ answer: x.same_ledger }))) },
      every_round: { rounds: { dex: seen("dex").length, exchanges: seen("exchanges").length }, not_fine },
      flash_loans: { total: flash.length, fully_repaid_in_the_same_transaction: flash.filter((x) => x.repaid).length, not_repaid: tally(flash.filter((x) => !x.repaid), (x) => `${x.r.pool}, ${x.l.asset}`), tokens_left_as_debt: flash.filter((x) => !x.repaid).reduce((n, x) => { const p = x.r.parts.find((p) => p.asset === x.l.asset)!; return n + (p.lent - p.repaid) / 1e7; }, 0) },
      pool_size_usd: size,
      hourly_limit: { net: limits("net"), door: limits("door"), gross: limits("gross") },
      largest_request: { tx: top.tx, at: iso(top.at), pool: top.pool, asset: loan.asset, tokens: loan.amount / 1e7, already_owed_tokens: Math.round(already_owed / 1e7), pct_of_supply: pct(loan.amount / part.supply), hours_needed_at_5_pct: Math.ceil(loan.amount / part.supply / 0.05), slices_at_the_door_at_5_pct: Math.ceil(loan.amount / start[`${top.pool} ${loan.asset}`] / 0.05) },
      february: {
        loans: borrowed, limits: tried((limit) => {
          const { refused } = ceiling(feb.list, limit), no = new Set(refused.map((x) => x.ask.tx)), door = ceiling(feb.list, limit, { clock: true, start: feb.start }).refused;
          return {
            refused: borrowed.filter((b) => no.has(b.tx)).map((b) => `${Math.round(b.tokens)} ${b.asset}`), still_lent_usd: borrowed.filter((b) => !no.has(b.tx)).reduce((n, b) => n + b.usd, 0),
            the_door_refuses_the_same: door.length === no.size && door.every((x) => no.has(x.ask.tx)),
            most_that_could_leave_in_one_hour: { USDC: Math.floor((supply.USDC * limit) / 1e7), XLM: Math.floor((supply.XLM * limit) / 1e7), usd: worth("USDC", supply.USDC * limit) + worth("XLM", supply.XLM * limit) },
          };
        }),
        borrowed_usd: borrowed.reduce((n, b) => n + b.usd, 0), wrong_price_from: iso(feb.wrong_from), wrong_price_to: iso(feb.wrong_to), wrong_price_minutes: Math.round((feb.wrong_to - feb.wrong_from) / 60),
      },
    },
    verdicts: ["tx,ledger,time,pool,kind,borrowed,prices judged,answer,reason", ...loans.map((x) => [x.r.tx, x.r.ledger, iso(x.r.at), x.r.pool, x.l.kind, x.l.asset, x.each.map(shown).join("; "), x.answer, x.reason].join(","))].join("\n") + "\n",
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { results, verdicts } = compute();
  writeFileSync(here("results.json"), JSON.stringify(results, null, 1) + "\n");
  writeFileSync(here("verdicts.csv"), verdicts);
  const { net, door } = results.hourly_limit, f = results.flash_loans, feb = results.february.limits["5%"];
  console.log(`${results.headline}.`);
  console.table(results.by_pool);
  console.log(`Flash loans fully repaid in the same transaction: ${f.fully_repaid_in_the_same_transaction} of ${f.total}.`);
  console.log(`A limit per asset and hour would have refused, of ${net.requests} requests:`, Object.entries(net.refused).map(([k, v]) => `${v.requests} at ${k}`).join(", ") + ".");
  console.log("The door would have refused:", Object.entries(door.refused).map(([k, v]) => `${v.requests} at ${k}`).join(", ") + ".");
  console.log(`February at 5%: ${feb.refused.join(" and ")} refused, $${feb.still_lent_usd} of $${results.february.borrowed_usd} still lent.`);
  console.log("Everything else in README.md is in results.json.");
}
